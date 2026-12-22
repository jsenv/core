import {
  canScroll,
  closestOpenableAncestor,
  dispatchPublicCustomEvent,
  getElementSignature,
  getScrollContainer,
  isAncestorOpen,
  isScrollable,
  observeAncestorOpenState,
  scrollIntoViewScoped,
} from "@jsenv/dom";
import { batch, signal } from "@preact/signals";
import { createContext } from "preact";
import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

// Imported for its side effect: it is what writes navi-scrolling on whatever
// scrolls, which the CSS below reads.
import "../../utils/scroll_activity.js";
import { afterPaint } from "../../utils/after_paint.js";
import { scrollByUnlessInterrupting } from "../../utils/scroll_in_flight.js";
import {
  endSnapLeftRunning,
  isEndingSnap,
  isTakenFromSnap,
} from "../../utils/snap_left_running.js";
import { holdOffWheelTail, isWheelTailHeld } from "../../utils/wheel_tail.js";

import {
  createComponentResolver,
  useNextResolver,
} from "@jsenv/navi/src/resolver/resolver.jsx";
import {
  Box,
  BoxForwardedPropsContext,
  isScrollingOverflow,
} from "../../box/box.jsx";
import { stringifySpacingStyle } from "../../box/box_style_util.js";
import { isGeneratedId } from "../../nav/browser_integration/document_state_signal.js";
import { addListRead } from "../../nav/list_reads.js";
import { RoutePageContext } from "../../nav/route_page_context.js";
import {
  forgetScrollerPosition,
  forgetScrollerUnlessPageLeft,
  holdScroller,
  recallScrollerPosition,
  recallScrollerPositionOnReturn,
  rememberScrollerPosition,
  scrollerReturnSignal,
} from "../../nav/browser_integration/scroll_restoration.js";
import { useWarnSharedScrollerName } from "../../nav/browser_integration/scroller_name_warning.js";
import { LoadingParkContext } from "../../state/async/loading_park.js";
import { LoadingIndicator } from "../../graphic/loading/loading_indicator.jsx";
import { LoadingOutline } from "../../graphic/loading/loading_outline.jsx";
import { openCallout } from "../rules/callout/callout.js";
import { findControlHost, isControlRoot } from "../control_dom.js";
import { ReadOnlyContext, ReadOnlyMessageContext } from "../control_context.js";
import { dispatchRequestInteraction } from "../rules/control_interaction.js";
import {
  getSheetOfBody,
  isInSheetLettingGoOfScroll,
} from "../../layout/bottom_sheet_body.js";
import { Separator } from "../../layout/separator.jsx";
import { isDebugNoop, useDebugScroll } from "../../navi_debug.jsx";
import { keepPictureInView } from "../../transition/kept_in_view.js";
import { buttonI18n, listI18n } from "../../text/navi_i18n.js";
import { Text } from "../../text/text.jsx";
import { LeaveWatcher } from "../../utils/leave_watcher.jsx";
import { withPropsClassName } from "../../utils/with_props_class_name.js";
import { useDisplayedLayoutEffect } from "../../utils/use_displayed_layout_effect.js";
import { showRangeReader } from "../../state/rest/kept_reads.js";
import { markErrorAsDisplayedBy } from "../../action/action_error_report.js";
import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";
import { getUIStateControllerById } from "../controller_registry.js";
import { ParallelGuardContext, useParallelGuard } from "../parallel_guard.js";
import { ListItemHeaderOrFooterResolver } from "./list_item_header_footer.jsx";
import { createListItems } from "./list_items.js";
import { listItemBlockedMessage } from "./list_item_blocked_message.js";
import {
  ListItemPositionContext,
  ListItemSelectableResolver,
  ListSelectableResolver,
} from "./list_selectable.jsx";
import { useSearchHighlight } from "./search_highlight.js";
import { useGeneratedId } from "../../utils/use_generated_id.js";

// Everything the list knows about its items — see list_items.js. Filled in by
// the children as they render, read by everything that must reserve room for
// what is not rendered, count what is, or know what stands above it.
const ListItemsContext = createContext(null);
// The group an item is declared in, by id (see ListItemGroup): what its count
// and its separator are scoped to.
const ListGroupContext = createContext(undefined);
const PendingScrollRefContext = createContext(null);
// Controls how List.Item behaves when match=false (set via List searchNoMatchMode prop):
//   "remove"              — remove from DOM (default)
//   "invisible_and_inert" — keep in DOM, invisible and non-interactive (preserves layout, no content visible)
//   "muted"               — keep in DOM, visible but opacified and still interactive
const SearchNoMatchModeContext = createContext("remove");

// How much of the items a run draws (see ListItems) the list puts in the DOM at
// once: the render window [start, end), which slides as the user scrolls. Said
// with a unit, since items do not all weigh the same: "100item" is a count,
// "300px" and "150%" (of the box that scrolls the list) are sizes, and the
// window then holds whatever number of items that size takes — a few cards, a
// few dozen one-line items (see evaluateWindow). Items declared one by one
// (<List.Item>) are all drawn, whatever the budget.
// The default is a size, so a run is a window whatever its count: a count
// draws every item of a run that fits it before the first paint — an inbox of
// 100 conversations for a screen showing twelve. Its first picture is the
// screen alone (see settleWindow), the half screen more comes after the paint.
const RENDER_BUDGET_DEFAULT = {
  initial: { value: 100, unit: "%" },
  after: { value: 150, unit: "%" },
};
// The items of the very first commit when what it is to hold is a size:
// nothing is laid out yet to measure one with. A few are drawn to be measured,
// and the window is sized on the screen before the browser paints.
const FIRST_WINDOW_ITEM_COUNT = 3;
// How many items a run asks its source for at a time (see List.Items'
// `pageSize`): a page is what the network is asked for, which the screen does
// not decide.
const PAGE_SIZE_DEFAULT = 100;
// An item drawn by the list carries its index in it: what the render window
// reads its geometry from (see readWindowGeometry).
const LIST_ITEM_INDEX_ATTRIBUTE = "navi-list-item-index";

// Attribute used on <li> elements rendered by ListItemReal so the scroll listener
// and filler-height calculation can find real items without matching presentation ones.
const REAL_LIST_ITEM_SELECTOR = `[navi-list-item-real]`;
// Items standing in for content that has not arrived (see List's renderSkeleton).
const SKELETON_LIST_ITEM_CLASS = "navi_list_item_skeleton";

// Carries the render window {start, end} from List down to the runs of items
// inside it (see ListItems): a run draws the items it frames and holds the room
// of the others.
const RenderWindowContext = createContext(null);
// Carries List's own `itemColumns` prop (a grid-template-columns value, e.g.
// "1fr auto auto") down to each ListItem/filler/fallback so they can render
// as a subgrid row instead of a flex row — see ListItem's own use of this
// context, and List's own `itemColumns` doc, for the full rationale (table-like
// column sizing that stays correct across a virtualized, windowed item set).
// List's own `columns` never reaches here: it lays the items themselves into
// the track's columns, and an item then occupies a cell like anything else.
const ListItemColumnsContext = createContext(null);
// Carries the separator element/function down to each ListItem so separators
// are only rendered between items that actually mount (post-filter, post-window).
const SeparatorContext = createContext(null);
// Set by <List itemTransition>: each item then gets a view-transition-name of
// its own, so a change wrapped in a view transition animates item by item.
const ItemTransitionContext = createContext(false);
// Set around each item a run renders (see ListItems): which item of the
// collection it is, where it stands among the items the list holds, and which
// run it belongs to. Carried by context rather than injected into whatever
// vnode renderItem returned, so that returning a component of one's own —
// instead of a bare <List.Item> — works the same way.
const ListRunItemContext = createContext(null);
// The slot a child of the list stands in, by id (see ListDeclaredChildren). An
// item takes its place in the collection by slot: the place is then the list's
// to move, and the item's to follow — see list_items.js.
const ListSlotContext = createContext(null);

const css = /* css */ `
  /* The height of a group's sticky label, written on the group once it is
     measured — as the group mounts — and read by the group's items alone (their
     scroll-margin, below). Inherited, it would be taken by every element in
     the group, and writing it would restyle all of them: a list's worth of items
     and everything inside each. Handed down the two levels that lead to the
     items instead. */
  @property --list-group-label-height {
    syntax: "<length>";
    inherits: false;
    initial-value: 0px;
  }
  @layer navi {
    .navi_list_container {
      --list-outline-width: 1px;
      --list-border-radius: 4px;
      /* A list is a box with items in it: it says where it starts and where it
         ends. The default is on the -default var, not on --list-border-width
         itself, so that the borderWidth prop (which writes the latter inline)
         wins wherever a default is put in its way — see the popup case. */
      --list-border-width-default: 1px;
      --list-border-color: light-dark(#ccc, #555);
      --list-background-color: light-dark(#fff, #1e1e1e);

      /* A sticky part paints over the items only while it IS stuck — which is
         what --navi-z-index-sticky says it is for ("kept stuck while something
         scrolls under it"). At rest it is a block in the flow with nothing
         passing under it, and a 10 there is what slices whatever a neighbouring
         item lets out of its box: a focus ring, a badge, a stamp. See
         useStuckStickyParts for the navi-stuck attribute these read.

         With "auto" at rest, a card whose badge overflows into the label
         below it gets past it by saying z-index: 1 on that badge — a literal,
         in the card, against its own neighbour, which is what docs/z_index.md
         asks for. These variables are the escape hatch for what that cannot
         reach, not the usual answer. Mind that a negative value here is
         compared against the page: it needs a stacking context between the
         label and the nearest opaque background, or the label goes behind that
         background and disappears. */
      --list-header-z-index: auto;
      --list-header-z-index-stuck: var(--navi-z-index-sticky);
      --list-footer-z-index: auto;
      --list-footer-z-index-stuck: var(--navi-z-index-sticky);
      --list-group-label-z-index: auto;
      --list-group-label-z-index-stuck: var(--navi-z-index-sticky);
    }
    .navi_list_item {
      --list-item-padding-x-default: 0px;
      --list-item-padding-y-default: 0px;
      --list-item-color: inherit;
      --list-item-font-weight: inherit;
      --list-item-background-color: transparent;

      /* Highlight (CSS Highlight API match) */
      --list-item-color-highlight: inherit;
      --list-item-background-color-highlight: #ffe066;

      /* Here to be overridable by box layout props such as flex */
      display: inline-block;
    }
    /* Offered back: a group label in the flow (groupLabelSticky={false}) is a
       boundary the app paints, so a groupLabelProps class of any weight takes
       its display and background. A sticking label paints the list's own
       background, outside the layer: it has items passing under it. */
    .navi_list_item_group[data-label-in-flow] > .navi_list_item_group_label {
      display: block;
      background-color: transparent;
    }
  }

  .navi_list_item_group_label {
    --list-group-label-background-color: var(--list-background-color);
  }
  .navi_list_item_header {
    background: var(--list-background-color);
  }
  .navi_list_item_footer {
    background: var(--list-background-color);
  }

  /* A list that IS the content of a popup draws no border of its own: the popup
     already drew it, and two frames around the same items read as a box in a box
     (the Picker's list, a select's suggestions). Only the default is dropped —
     a borderWidth asked for explicitly still applies. */
  :where([popover], dialog:not([navi-popup-group])) > .navi_list_container,
  .navi_list_container[popover] {
    --list-border-width-default: 0px;
  }

  /* Same reasoning, for the corners: a dialog squares off whatever corner
     lands on its container's own (see the data-flush-* rules in dialog.jsx —
     a sheet from dockedOnSmallTouchScreen squares the two on its edge). A list
     drawn right against that corner has to square the same one, otherwise its
     own radius carves a notch out of the popup's square corner. Direct child
     only: any deeper and the list is presumably inset from the popup's edge,
     where its own radius is the right one. */
  .navi_dialog[data-flush-top][data-flush-left] > .navi_list_container {
    border-top-left-radius: 0;
  }
  .navi_dialog[data-flush-top][data-flush-right] > .navi_list_container {
    border-top-right-radius: 0;
  }
  .navi_dialog[data-flush-bottom][data-flush-right] > .navi_list_container {
    border-bottom-right-radius: 0;
  }
  .navi_dialog[data-flush-bottom][data-flush-left] > .navi_list_container {
    border-bottom-left-radius: 0;
  }

  .navi_list_container {
    --x-list-border-radius: var(--list-border-radius);
    --x-list-border-width: var(
      --list-border-width,
      var(--list-border-width-default)
    );
    --x-list-border-color: var(--list-border-color);
    --x-list-background-color: var(--list-background-color);
    /* When typing inside an input browser tries to keep caret visible */
    /* For input within a sticky element inside a scrollable container */
    /* Browser will try to scroll that input into view */
    /* When that scrollable container has a scroll padding it causes scroll on each keystroke */
    /* Even putting a scroll margin on the input won't fix */
    /* The only solution is to use scroll-margins on each item that can scroll */
    /* This is why these props are named list-scroll-spacing-top and applied via scroll-margin on items */
    --x-list-scroll-spacing-top: calc(
      var(--list-header-height, 0px) + var(--list-scroll-padding-top, 0px)
    );
    --x-list-scroll-spacing-bottom: calc(
      var(--list-footer-height, 0px) + var(--list-scroll-padding-bottom, 0px)
    );
    --x-list-scroll-spacing-left: calc(
      var(--list-header-width, 0px) + var(--list-scroll-padding-left, 0px)
    );
    --x-list-scroll-spacing-right: calc(
      var(--list-footer-width, 0px) + var(--list-scroll-padding-right, 0px)
    );
    /* The place an item takes in its scroll box once a hand lets go (snap),
       declared on every list so that a list inside an item of a snapping one
       does not take it. */
    --x-list-snap-align: none;

    display: flex;
    min-width: 0;
    /* fit-content by default, but never wider than the parent. A maxWidth is
       the width of the LIST — its border, its background, the box a margin
       centers — and not only of the scroll box inside it, so the cap lands
       here as well as on .navi_list_scroll_container below. */
    max-width: var(--list-max-width, 100%);
    flex-direction: column;
    background-color: var(--x-list-background-color);
    border: var(--x-list-border-width) solid var(--x-list-border-color);
    /* Squared from the outside, corner by corner: whoever draws the surface
       the list is laid on says which corners are the list's to draw (a popup's
       body does, see box.jsx), and each corner falls back to the list's own
       radius when nothing asks for anything. */
    border-top-left-radius: var(
      --x-corner-top-left-radius,
      var(--x-list-border-radius)
    );
    border-top-right-radius: var(
      --x-corner-top-right-radius,
      var(--x-list-border-radius)
    );
    border-bottom-right-radius: var(
      --x-corner-bottom-right-radius,
      var(--x-list-border-radius)
    );
    border-bottom-left-radius: var(
      --x-corner-bottom-left-radius,
      var(--x-list-border-radius)
    );

    transition: opacity 0.2s ease;
    /* Running leftward, a list has its header at the right and its footer at
       the left (see the sticky parts below). */
    &:dir(rtl) {
      --x-list-scroll-spacing-left: calc(
        var(--list-footer-width, 0px) + var(--list-scroll-padding-left, 0px)
      );
      --x-list-scroll-spacing-right: calc(
        var(--list-header-width, 0px) + var(--list-scroll-padding-right, 0px)
      );
    }

    /* The frame does not clip to its rounded corners: Chrome cannot hit-test a
       rounded clip (overflow or clip-path) on the compositor, so a scroll box
       inside one sends every touch scroll start to the main thread, where it
       waits for whatever the page is running. Anything painted over the scroll
       box does the same where it covers it, so the edge is not redrawn above
       the items either: one with a background in a corner covers the inside of
       the curve, and past a radius of ~3.4 times the border width its square
       corner shows outside it. */
    &:not([data-overflow-visible], [data-scroller]) {
      /* A flex or grid item that does not clip takes its content's height as
         its minimum: a frame given a height (expandY) would grow to all its
         items, and the page would scroll instead of the list. */
      min-height: 0;
    }

    /* The default radius is the border's. A list asked for no border draws no
       edge, and a curve kept on it only cuts into the items sitting there — a
       grid of framed cards loses its outer corners. */
    &[data-borderless] {
      --x-list-border-radius: 0px;
    }

    /* overflow="visible" on one axis: the content may paint outside the list's
       box along it, and the frame still clips along the other.
       "clip" rather than "hidden" there: mixing visible with a scrollport value
       makes the browser compute the visible one to "auto" (a scrollport
       again), while visible/clip is the one pairing it keeps as written. */
    &[data-overflow-visible="x"] {
      overflow-x: visible;
      overflow-y: clip;
    }
    &[data-overflow-visible="y"] {
      overflow-x: clip;
      overflow-y: visible;
    }

    /* Direct child throughout: this box is the list's own scroll box (see
       ListContent), and a list holding another list would otherwise style the
       inner list's one as if it were its own. */
    > .navi_list_scroll_container {
      /* The ask stops here: this element is inside the list's frame, so an item
         or a control it holds is not at the surface's corner. */
      --x-corner-top-left-radius: initial;
      --x-corner-top-right-radius: initial;
      --x-corner-bottom-right-radius: initial;
      --x-corner-bottom-left-radius: initial;
      /* The list's padding (see LIST_PADDING_PROP_SET), written by its props
         into these variables, which a list that snaps adds to where its items
         land (see data-snap below). Declared here so that a list inside an
         item does not take the padding of the list around it. */
      --x-list-padding-top: 0px;
      --x-list-padding-right: 0px;
      --x-list-padding-bottom: 0px;
      --x-list-padding-left: 0px;
      /* This box carries the list's padding while the sizes it takes are the
         sizes of the list itself: the padding has to fit inside them rather
         than grow the box past its frame. */
      box-sizing: border-box;
      width: inherit;
      min-width: inherit;
      max-width: var(--list-max-width, inherit);
      max-height: var(--list-max-height, inherit);
      padding-top: var(--x-list-padding-top);
      padding-right: var(--x-list-padding-right);
      padding-bottom: var(--x-list-padding-bottom);
      padding-left: var(--x-list-padding-left);
      overflow: auto;
      /* The list keeps its own items still (see the scroll anchoring in
         list.jsx): two of them doing it at once compensate for each other's
         compensation, and the browser's own is blind to the fillers resizing
         under it anyway. */
      overflow-anchor: none;
      overscroll-behavior: inherit; /* inherit select behavior */
      scrollbar-width: inherit;
    }

    /* A horizontal list scrolls along x only. Its y left to "auto" takes the
       wheel as soon as a pixel sticks out there, and macOS stretches it even
       when nothing does: either way the page under it does not move.
       Not for items laid on several lines (flexWrap, columns), which add up
       along y and may have to scroll there, nor for a list asked for both axes
       (overflow="auto", see data-scrollable-overflow in box.jsx).
       A vertical list keeps both: its width is the one it is given, and
       scrolling is the only way to what is wider (the columns of a table). */
    &[data-horizontal]:not([data-scroller], [data-flex-wrap], [data-grid]) {
      > .navi_list_scroll_container:not([data-scrollable-overflow]) {
        overflow-x: auto;
        overflow-y: hidden;
      }
    }

    /* Any scroller other than "self": the list does not scroll, something
       around it does. Its own scroll box must then be transparent to
       layout — otherwise it would cap the list at a height of its own and
       start a second, nested scroll inside the page's. */
    &[data-scroller] {
      max-height: none;
      overflow: visible;

      > .navi_list_scroll_container {
        max-height: none;
        overflow: visible;
      }
    }

    /* snap: once the hand lets go, the list's own scroll box lands an item
       where its alignment says, past the list's padding and its sticky header
       or footer: what places an item when navi scrolls to it (its
       scroll-margin, see getItemScrollInset) is what the snap aligns, so the
       two never disagree. Off while the list glides to a place (a step written
       at every frame would be snapped). */
    &[data-snap]:not([data-scroller]) {
      > .navi_list_scroll_container {
        --x-list-scroll-spacing-top: calc(
          var(--list-header-height, 0px) + var(--x-list-padding-top) +
            var(--list-scroll-padding-top, 0px)
        );
        --x-list-scroll-spacing-bottom: calc(
          var(--list-footer-height, 0px) + var(--x-list-padding-bottom) +
            var(--list-scroll-padding-bottom, 0px)
        );
        --x-list-scroll-spacing-left: calc(
          var(--list-header-width, 0px) + var(--x-list-padding-left) +
            var(--list-scroll-padding-left, 0px)
        );
        --x-list-scroll-spacing-right: calc(
          var(--list-footer-width, 0px) + var(--x-list-padding-right) +
            var(--list-scroll-padding-right, 0px)
        );

        &:dir(rtl) {
          --x-list-scroll-spacing-left: calc(
            var(--list-footer-width, 0px) + var(--x-list-padding-left) +
              var(--list-scroll-padding-left, 0px)
          );
          --x-list-scroll-spacing-right: calc(
            var(--list-header-width, 0px) + var(--x-list-padding-right) +
              var(--list-scroll-padding-right, 0px)
          );
        }
        &:not([navi-list-gliding]) {
          scroll-snap-type: y mandatory;
        }
      }
      &[data-horizontal]
        > .navi_list_scroll_container:not([navi-list-gliding]) {
        scroll-snap-type: x mandatory;
      }
    }
    &[data-snap="start"]:not([data-scroller]) {
      --x-list-snap-align: start;
    }
    &[data-snap="center"]:not([data-scroller]) {
      --x-list-snap-align: center;
    }
    &[data-snap="end"]:not([data-scroller]) {
      --x-list-snap-align: end;
    }

    /* A scroll moves the items under a motionless pointer: the browser then
       fires mouseenter/mouseleave for every item crossing the cursor, and
       whoever reacts to hover (a highlight elsewhere, a prefetch, a map) pays
       for those while the scroll animation runs. Out of hit-testing, the
       browser suppresses them all — see utils/scroll_activity.js for who
       writes navi-scrolling. The scroller itself keeps its own hit-testing, so
       the wheel and the scrollbar go on reaching it.
       One selector per place the scroller can be (above the list, the frame,
       its scroll box), each ending on .navi_list, never on
       :is([navi-scrolling] *): see utils/scroll_activity.js for what that
       form costs. */
    [navi-scrolling]
      &:not([navi-hover-while-scrolling])
      > .navi_list_scroll_container
      > .navi_list,
    &[navi-scrolling]:not([navi-hover-while-scrolling])
      > .navi_list_scroll_container
      > .navi_list,
    &:not([navi-hover-while-scrolling])
      > .navi_list_scroll_container[navi-scrolling]
      > .navi_list {
      pointer-events: none;
    }

    /* Scrolling with the page means sticking to the viewport, and whatever the
       app puts in front of that viewport — a FixedBar, a band of its own — is
       in front of the label too: without the offset a sticky label lands behind
       it. The safe area is what that adds up to (see layout/safe_area.js) and
       it is 0px when nothing covers the top. */
    &[data-scroller="document"] {
      --x-list-group-label-top: var(--navi-safe-area-inset-top);
      --x-list-group-label-inline-start: var(--navi-safe-area-inset-left);

      &:dir(rtl) {
        --x-list-group-label-inline-start: var(--navi-safe-area-inset-right);
      }
    }

    &[data-expand-x] {
      width: 100%;
    }
    &[data-expand-y] {
      --list-max-height: none;

      /* expandY grows the container to fill its parent (flex-grow, applied by
         Box). The scroll container must then fill that grown height and take
         over the internal scroll — flex:1 fills it, min-height:0 lets it shrink
         below its content so overflow:auto scrolls instead of the content
         pushing past the container. */
      > .navi_list_scroll_container {
        min-height: 0;
        flex: 1;
      }
    }
    /* :not(:has(...)) — a header or a footer is content of its own (a title, a
       count, an "add" call to action) and is often most useful exactly when the
       items are gone, so a list carrying one is never "nothing to display".
       nothingToDisplay only ever counts items, which is right for it: this is
       the one place that knows the chrome is there too. */
    &[navi-nothing-to-display]:not(
        :has(.navi_list_item_header, .navi_list_item_footer)
      ) {
      display: none;
    }
    &[popover] {
      position: absolute;
      inset: unset;
      display: none;
      max-width: 95vw;
      margin: 0;
      padding: 0;

      &:popover-open {
        display: flex;
      }
      .navi_list {
        width: 100%;
      }
    }
  }

  .navi_list {
    /* Written on the list once two of its items are drawn (see
       readSpaceBetweenItems); declared here so a list inside an item does
       not size its skeletons with what stands between the outer items. */
    --x-list-item-between: 0px;

    box-sizing: border-box;
    margin: 0;
    padding: 0;
    list-style: none;
    outline: none; /* Focus is displayed on the container */
  }

  .navi_list_item {
    --x-list-item-color: var(--list-item-color);
    --x-list-item-background-color: var(--list-item-background-color);
    --x-list-item-font-weight: var(--list-item-font-weight);
    --x-list-item-border-width: var(--list-item-border-width, 0px);
    --x-list-item-border-color: var(--list-item-border-color, black);

    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    padding-top: var(
      --list-item-padding-top,
      var(
        --list-item-padding-y,
        var(--list-item-padding, var(--list-item-padding-y-default))
      )
    );
    padding-right: var(
      --list-item-padding-right,
      var(
        --list-item-padding-x,
        var(--list-item-padding, var(--list-item-padding-x-default))
      )
    );
    padding-bottom: var(
      --list-item-padding-bottom,
      var(
        --list-item-padding-y,
        var(--list-item-padding, var(--list-item-padding-y-default))
      )
    );
    padding-left: var(
      --list-item-padding-left,
      var(
        --list-item-padding-x,
        var(--list-item-padding, var(--list-item-padding-x-default))
      )
    );
    color: var(--x-list-item-color);
    font-weight: var(--x-list-item-font-weight);
    background-color: var(--x-list-item-background-color);
    border: var(--x-list-item-border-width) var(--list-item-border-style, solid)
      var(--x-list-item-border-color);
    border-radius: var(--list-item-border-radius, 0px);
    /*
    CSS impossible d'obtenir un layout qui ferait en gros:
    width = max(min(max-content, 100%), unbreakable-content)
    Donc 3 options:
    - Laisser le contenu overflow
      - moche, background ne suit pas
      -> NOPE
    - Force overflow hidden + ellipsis
      - casse la lisibilité des mots insécables
      - possible d'optin en utilisant maxLines sur le ListItem
      -> Bien mais pas par défaut
    - Forcer le retour a la ligne des mot inécables
      - Aucun des inconvénient ci dessus 
      -> Comportement par défaut
    */
    overflow-wrap: anywhere;
    /* When list has sticky header/footer, put a scroll padding */
    scroll-margin-top: var(--x-list-scroll-spacing-top);
    scroll-margin-right: var(--x-list-scroll-spacing-right);
    scroll-margin-bottom: var(--x-list-scroll-spacing-bottom);
    scroll-margin-left: var(--x-list-scroll-spacing-left);

    /* The "invisible_and_inert" search no-match mode keeps items in the DOM
       (to preserve layout) but hides them — it sets BOTH aria-hidden and inert.
       Scope to that pair so the presentation placeholders that are only
       aria-hidden (skeleton items, the loader) stay visible. */
    &[aria-hidden="true"][inert] {
      opacity: 0;
    }

    &[navi-muted] {
      opacity: 0.35;
    }

    /* An item that cannot be acted on right now (see ListItemReal): it says so
       by dimming, and stops taking orders — including through the buttons it
       holds, which is the whole point (the item is what is read-only, not one
       of its parts). Positioned so the loading outline it may draw has a box
       to sit on. */
    /* Same inline callout as the list's own error (.navi_list_error), scoped to
       one item. The message takes the room, the way out sits at the end. */
    .navi_list_item_error_message {
      flex: 1;
    }
    .navi_list_item_error_dismiss {
      padding: 2px 8px;
      flex: none;
      color: inherit;
      font: inherit;
      background: transparent;
      border: 1px solid currentColor;
      border-radius: 4px;
      opacity: 0.8;
      cursor: pointer;

      &:hover {
        opacity: 1;
      }
    }

    &[navi-error] {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      color: light-dark(#b91c1c, #fca5a5);
      background: light-dark(#fef2f2, rgba(127, 29, 29, 0.25));
    }

    &[navi-readonly] {
      position: relative;
      opacity: 0.6;
      cursor: default;
      /* NOT pointer-events: none — the press has to reach the item so it can
         say why it does nothing (see ListItemReal). What the item holds is
         neutralized by the capture-phase handlers there instead. */
      user-select: none;
    }
  }

  /* The size of a line of items, written on the track when the list first
     measures one (see measureFirstSize): what a filler drawn before that holds
     its lines at. Zero on every track until then, so that a list nested in an
     item of another does not hold its lines at the outer list's. */
  .navi_list {
    --x-item-line-size: 0px;
  }
  /* Virtual scroll fillers — must remain invisible.
     The browser may briefly flash them during scroll before the render window
     updates, so giving them a visible background would cause visual glitches. */
  .navi_list_virtual_filler {
    position: relative;
    display: inline-block;
    height: var(--size-to-fill, 0px);
    flex-shrink: 0; /* prevent eventual flex parent from shrinking fillers */
    list-style: none;
  }
  /* What a list that snaps lands on (see data-snap): an item drawn, or one
     standing for an item — a skeleton, or a stand-in in a filler. Never a
     header, a footer or a message. */
  .navi_list_item:is([navi-list-item-real], .navi_list_item_skeleton),
  .navi_list_snap_stand_in {
    scroll-snap-align: var(--x-list-snap-align);
  }
  /* One box per item a filler holds the room of, at the room it holds for it,
     laid over the filler without taking any room in it. The browser decides
     where a fling ends when the finger lifts, among the places to snap to it
     knows then: a filler without them would pull a fling crossing it back to
     the last item drawn. */
  .navi_list_snap_stand_ins {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    pointer-events: none;
  }
  /* A room runs from the end of the item before to the item's own end (see
     List.Items' itemSize): the gap before the item is in it. A filler before
     the items drawn starts where the room of its first item does, a filler
     after them where that item's box does, past the gap between it and the
     items drawn. So a stand-in ends where its item ends in the first, starts
     where it starts in the second, and its margin takes the gap back on the
     other side: its snap area is its item's. The list's first item has no gap
     before it. */
  .navi_list_snap_stand_in {
    --x-snap-gap-before: 0px;
    --x-snap-gap-after: 0px;

    flex: 0 0 var(--x-snap-room);
    scroll-margin-top: calc(
      var(--x-list-scroll-spacing-top) - var(--x-snap-gap-before)
    );
    scroll-margin-right: var(--x-list-scroll-spacing-right);
    scroll-margin-bottom: calc(
      var(--x-list-scroll-spacing-bottom) - var(--x-snap-gap-after)
    );
    scroll-margin-left: var(--x-list-scroll-spacing-left);
  }
  .navi_list_virtual_filler[navi-virtual-filler="before"]
    .navi_list_snap_stand_in:not([navi-list-first]) {
    --x-snap-gap-before: var(--x-list-item-between);
  }
  .navi_list_virtual_filler[navi-virtual-filler="after"]
    .navi_list_snap_stand_in {
    --x-snap-gap-after: var(--x-list-item-between);
  }
  /* The text of the items a filler holds the room of (List.Items findText),
     one line per item at the room the filler holds for it — the item size,
     its share of its line in a grid, the room it took when it was drawn: a
     match found there is where its item will be drawn. Transparent once revealed — the item drawn over that place
     is what the user sees. No display of its own: a browser without
     hidden="until-found" reads it as plain hidden and draws nothing. */
  .navi_list_find_stand_in {
    height: calc(var(--x-find-line-count) * var(--x-find-line-size));
    color: transparent;
    line-height: var(--x-find-line-size);
    white-space: pre;
    overflow: clip;
  }
  /* The track of a horizontal list that scrolls itself is as wide as its items
     can be made, never narrower than its box: a scroll container lays its end
     padding after its own content — the track — so a track kept at the box's
     width puts that room in the middle of the items, and the last one touches
     the edge. min-content and not max-content: items that can shrink still fit
     the box as they did, down to their widest letter since they break anywhere
     (see .navi_list_item). A grid of columns is sized by its columns. A wrapping
     track has no item past the edge, so no end room to place, and in a frame
     sized by its content min-content would give each item a line of its own. */
  .navi_list_container[data-horizontal]:not(
      [data-scroller],
      [data-overflow-visible],
      [data-flex-wrap]
    )
    > .navi_list_scroll_container
    > .navi_list:not([navi-box-flow="grid"]) {
    width: min-content;
    min-width: 100%;
  }
  .navi_list_container[data-horizontal] {
    --list-max-height: none;

    /* The whole chain down to the track, because the axis is the axis of THIS
       list: a vertical list nested in an item of a horizontal one fills along y
       and must keep the default above. */
    > .navi_list_scroll_container > .navi_list > .navi_list_virtual_filler {
      display: flex;
      width: var(--size-to-fill, 0px);
      height: 100%;

      > .navi_list_find_stand_in {
        width: calc(var(--x-find-line-count) * var(--x-find-line-size));
        height: auto;
        flex-shrink: 0;
        writing-mode: vertical-lr;
      }
      > .navi_list_snap_stand_ins {
        flex-direction: row;

        > .navi_list_snap_stand_in {
          scroll-margin-top: var(--x-list-scroll-spacing-top);
          scroll-margin-right: calc(
            var(--x-list-scroll-spacing-right) - var(--x-snap-gap-after)
          );
          scroll-margin-bottom: var(--x-list-scroll-spacing-bottom);
          scroll-margin-left: calc(
            var(--x-list-scroll-spacing-left) - var(--x-snap-gap-before)
          );

          &:dir(rtl) {
            scroll-margin-right: calc(
              var(--x-list-scroll-spacing-right) - var(--x-snap-gap-before)
            );
            scroll-margin-left: calc(
              var(--x-list-scroll-spacing-left) - var(--x-snap-gap-after)
            );
          }
        }
      }
    }
  }

  /* Either of List's column props makes .navi_list a grid — Box reflects that
     as navi-box-flow="grid" (see box.jsx), which this keys off directly rather
     than threading the value through React just for this. A grid track only
     ever spans the single column it is placed in by default, so without this
     the filler — or the band of items that never came — would collapse into
     just the first column's width instead of reserving height across the
     whole row. */
  .navi_list[navi-box-flow="grid"] > .navi_list_virtual_filler,
  .navi_list[navi-box-flow="grid"] > .navi_list_failed_items {
    grid-column: 1 / -1;
  }

  /* Same reasoning as the filler rule above, for the separator (the default
     Separator rendered between items when List's own separator prop is
     set): a grid track only ever spans the single column it is placed in
     by default, so without this it would collapse into just the first
     column's width instead of the full row. */
  .navi_list[navi-box-flow="grid"] > .navi_separator,
  .navi_list[navi-box-flow="grid"]
    > [data-list-separator-hidden]
    > .navi_separator {
    grid-column: 1 / -1;
  }

  /* The separator of a hidden item, hidden with it: the wrapper has no box, so
     the separator keeps its place in the flow and its height, and the
     visibility it takes from here hides whatever it is made of. */
  [data-list-separator-hidden] {
    display: contents;
    visibility: hidden;
  }

  /* Empty state — hidden by default, shown when no list items are rendered.
     order: 1 pushes fallbacks after all regular items in flex column layout.
     The list children are open-ended (headers, presentation items, real items),
     so we cannot control where the consumer places the fallback nodes in the DOM.
     Using order ensures fallbacks always appear after items regardless of DOM order.
     matchFallback intentionally shares the same order as fallback so it appears
     at the same visual position — after an input if present but before any items
     still displayed (non-matching items remain in DOM, invisible_and_inert or muted):
       1. Input (sticky header, order: -2)
       2. searchFallback (order: -1)
       3. invisible/dim items (regular order, after DOM flow)
       4. HOT FIX OF THE DEAD for bottom filler + preact issue: order: 1
       5. sticky footer (order: 2)
  */
  /* order: 0 keeps the header pinned before fallbacks (order: 1) in flex order,
     ensuring the header (e.g. a search input) always appears above them. */
  .navi_list_item_header {
    position: sticky;
    top: 0;
    inset-inline-start: 0;
    z-index: var(--list-header-z-index);
    order: -2;

    &[navi-stuck] {
      z-index: var(--list-header-z-index-stuck);
    }
  }
  .navi_list_fallback,
  .navi_list_search_fallback {
    order: -1;
    color: light-dark(#888, #aaa);
    &[navi-default] {
      display: inline;
      padding-top: var(
        --list-item-padding-top,
        var(
          --list-item-padding-y,
          var(--list-item-padding, var(--list-item-padding-y-default))
        )
      );
      padding-right: var(
        --list-item-padding-right,
        var(
          --list-item-padding-x,
          var(--list-item-padding, var(--list-item-padding-x-default))
        )
      );
      padding-bottom: var(
        --list-item-padding-bottom,
        var(
          --list-item-padding-y,
          var(--list-item-padding, var(--list-item-padding-y-default))
        )
      );
      padding-left: var(
        --list-item-padding-left,
        var(
          --list-item-padding-x,
          var(--list-item-padding, var(--list-item-padding-x-default))
        )
      );
      text-align: center;
      user-select: none;
    }
  }
  /* Loading placeholders (see List's loading / loadingFallback / renderSkeleton).
     A skeleton item reuses <Text loading> for the shimmer bar; the loader item
     centers a spinner; a custom loadingFallback is only given an item to live in,
     its own markup does the layout. */
  .navi_list_loader {
    display: flex;
    padding: 12px;
    align-items: center;
    justify-content: center;
    color: light-dark(#888, #aaa);
  }
  .navi_list_loading_fallback {
    display: flex;
  }
  /* The room of items that were asked for and never came (see List.Items), with
     what it says stuck to the top of it, so it is on screen for as long as the
     hole is. That room is a floor and not a height: it holds the scrollbar
     still when those items have ranks of their own, and it is nothing at all for
     a run that never received anything — the windowful it stands for is a
     placeholder, not a place, and the sentence is then the only thing with a
     size. A sentence taller than the hole grows the band rather than spilling
     over the items below it. */
  .navi_list_failed_items {
    display: block;
    min-height: var(--size-to-fill, 0px);
    flex-shrink: 0;
    list-style: none;

    > * {
      position: sticky;
      top: 0;
    }
  }

  /* Error state (List error prop): an inline callout describing why the list
     failed to load, shown in place of the items. */
  .navi_list_error {
    display: flex;
    margin: 8px;
    padding: 10px 12px;
    align-items: flex-start;
    gap: 8px;
    color: light-dark(#b91c1c, #fca5a5);
    font-size: 0.9em;
    line-height: var(--navi-line-height);
    background: light-dark(#fef2f2, rgba(127, 29, 29, 0.25));
    border: 1px solid light-dark(#fecaca, rgba(248, 113, 113, 0.4));
    border-radius: 6px;
  }
  .navi_list_error_icon {
    flex: none;
    font-size: 1em;
    line-height: var(--navi-line-height);
  }
  /* Same rule as [data-scrollable] in box.jsx, said again for this scroller:
     what an item holds IS against the edge of the scroll container — the list
     element between the two is markup, not spacing — so its loading outline
     stays inside its own box rather than raising a scrollbar. */
  .navi_list_item > .navi_loading_outline_wrapper,
  .navi_list_item > * > .navi_loading_outline_wrapper,
  .navi_list_item_header > * > .navi_loading_outline_wrapper,
  .navi_list_item_footer > * > .navi_loading_outline_wrapper {
    --loading-outline-min-inset: 0px;
  }

  /* order: 2 pins the footer after fallbacks (order: 1) and all items. */
  .navi_list_item_footer {
    position: sticky;
    bottom: 0;
    inset-inline-end: 0;
    z-index: var(--list-footer-z-index);
    order: 2;

    &[navi-stuck] {
      z-index: var(--list-footer-z-index-stuck);
    }
  }

  /* Written for the items and what they hold, never for every element: with a
     ::highlight() rule every element matches, a view transition starting
     restyles the whole document (Chrome), in the frame the page being left is
     photographed. Both selectors, for a browser without highlight
     inheritance. */
  .navi_list_item::highlight(navi-search-match),
  .navi_list_item ::highlight(navi-search-match) {
    color: var(--list-item-color-highlight);
    background-color: var(--list-item-background-color-highlight);
  }

  /* A group is a band across the list, with its label capping it at the edge
     the list scrolls from. Written here along y, for the vertical list; the
     rule after this one reads the same structure along x. */
  .navi_list_item_group {
    min-width: 100%;

    .navi_list_item_group_label {
      user-select: none;

      &[navi-default] {
        padding: 4px 12px 2px;
        color: light-dark(#888, #aaa);
        font-weight: 600;
        font-size: 0.75em;
        text-transform: uppercase;
        letter-spacing: 0.05em;
      }

      /* A group whose items all failed the search keeps its height (its items are
         still there, invisible) — the label must disappear with them, otherwise
         the list shows a title standing over nothing. Same aria-hidden + inert
         pair as the items themselves. */
      &[aria-hidden="true"][inert] {
        opacity: 0;
      }
    }
    &:not([data-label-in-flow]) > .navi_list_item_group_label {
      position: sticky;
      top: var(--list-group-label-top, var(--x-list-group-label-top, 0px));
      z-index: var(--list-group-label-z-index);
      display: block;
      background-color: var(--list-group-label-background-color);

      &[navi-stuck] {
        z-index: var(--list-group-label-z-index-stuck);
      }
    }
    .navi_list_item_group_list {
      --list-group-label-height: inherit;
      display: flex;
      width: 100%;
      margin: 0;
      padding: 0;
      flex-direction: column;
      /* The list's spacing reaches the items of a group as it reaches the
         groups: a list spaced as a whole, its separators drawn inside groups
         too, and the skeletons a run draws outside any group all say so. */
      gap: var(--x-list-gap, 0px);
      list-style: none;

      > .navi_list_item {
        --list-group-label-height: inherit;
      }
      /* Items inside a group must account for the sticky group label height
         on top of the list's global header/scroll-padding spacing. */
      .navi_list_item {
        scroll-margin-top: calc(
          var(--x-list-scroll-spacing-top) + var(--list-group-label-height)
        );
      }
    }

    /* A label in the flow (groupLabelSticky={false}) scrolls away with what
       is above the group: only the item right under it has it to keep in
       view. A window cutting the group hides it rather than laying it over an
       item, which only a label that sticks has a reason to accept.
       In a group the window cuts, the first item drawn does not open the
       group and has no label above it. Its inset stays the spacing alone, so
       that it does not change with where the window starts: a kept position
       is measured from that inset. */
    &[data-label-in-flow] {
      .navi_list_item_group_list .navi_list_item {
        scroll-margin-top: var(--x-list-scroll-spacing-top);
      }
      &:not([data-continued])
        .navi_list_item_group_list
        > .navi_list_item:first-child {
        scroll-margin-top: calc(
          var(--x-list-scroll-spacing-top) + var(--list-group-label-height)
        );
      }
      &[data-continued] > .navi_list_item_group_label {
        visibility: hidden;
      }
    }

    /* Hide groups that have no rendered items. */
    &[data-hidden-while-empty]:not(:has([navi-list-item-real])) {
      display: none;
    }

    /* A group the window cuts: its label is held by the filler above it, in
       the room of the item that opens the group (see readItemRooms). Drawn
       here with room of its own, it would push what is below down as soon as
       the window cuts a group: when a page lands under a screen of stand-ins.
       The label is laid over the items instead, in the same cell, which takes
       no measuring: it holds from the first layout. It still rides the top of
       the screen; at the edge of the window, off screen, it covers the first
       item drawn. The gap before the group is the gap before that item, as
       between any two items of the group: what the filler holds ends where
       the item before it ends. */
    &[data-continued] {
      display: grid;
      /* The group's width, never its content's: an implicit (auto) column
         grows to the widest item's min-content and every item follows it,
         where the same items in a block box stay at the list's width. */
      grid-template-columns: minmax(0, 1fr);

      > .navi_list_item_group_label,
      > .navi_list_item_group_list {
        grid-area: 1 / 1;
      }
      > .navi_list_item_group_label {
        align-self: start;
      }
    }
    /* Begun above the window, its own start is held by the filler too, in
       the room of the item opening it: a margin, a border or a padding a
       groupProps class gives the group would otherwise be counted twice, and
       move every item on screen by its size. Off screen, nothing is lost. A
       group begun in a hole keeps its start: the items not held before it
       take the room they are drawn at, which never held it. */
    &[data-continued="above"] {
      margin-block-start: 0;
      padding-block-start: 0;
      border-block-start-width: 0;
    }
    /* Begun in the items not held just before it: its label stands where the
       group does not start, over an item, and it is drawn again where the
       group starts once those items land. */
    &[data-continued="hole"] > .navi_list_item_group_label {
      visibility: hidden;
    }
  }

  /* The same group, in a list whose items run along x: the groups stand side by
     side, each one its label over its own run of items, and the label rides the
     edge the list starts from (the right one under direction: rtl) for as long
     as its group is on screen.

     The whole chain down to the group, because the axis is the axis of THIS
     list: a vertical list nested in an item of a horizontal one keeps the rules
     above. */
  .navi_list_container[data-horizontal]
    > .navi_list_scroll_container
    > .navi_list
    > .navi_list_item_group {
    /* An item is never wider than the list it is in (see .navi_list_item), but a
       group is a run of them: what it takes along x is what its items add up
       to, and the list scrolls to the rest. */
    min-width: auto;
    max-width: none;

    > .navi_list_item_group_label {
      top: auto;
      inset-inline-start: var(
        --list-group-label-inline-start,
        var(--x-list-group-label-inline-start, 0px)
      );
    }

    > .navi_list_item_group_list {
      width: auto;
      flex-direction: row;
    }
  }

  /* <List itemTransition>: the items are named — a change the application wraps
     in a view transition is then seen item by item — and the pictures of the items
     are drawn INSIDE the picture of the list, which is what lets the list's edge
     cut them. What hides part of the list itself in the page — the box it
     scrolls in, a fixed bar — is given back to that picture by the transition
     (see keepPictureInView).

     Whether any of it happens is decided HERE and not in JS: items that are named
     without being contained animate across the page (the pictures live in the
     top layer, where no overflow of the document reaches them), which is worse
     than not animating at all. So a browser with no nested groups gets no name
     either, and the change simply happens.

     Named for a change of the list's own, and for that alone: while the PAGES
     are the ones moving — a route transition (a RouteTravel row is a scroll
     and photographs nothing) — the list is part of what travels, and a picture of its own is precisely what does not
     travel. A page is carried by its own picture; anything named inside it is
     lifted out of that picture into a group of its own, which stays where it
     was captured while the page slides away under it. So the names are dropped
     for the length of such a movement and the list crosses the screen with the
     page, as a block. Nor under an open modal, over which the pictures would be
     drawn (see transition/photographed_apart.js). */
  @supports (view-transition-group: contain) {
    :root:not([data-navi-route-transition])
      .navi_list_container[data-item-transition]:not([data-navi-under-modal]) {
      /* The list needs a name to be a group at all, one no other element in the
         document carries. Written by the list rather than made up by the
         browser (match-element): its group is found by it. */
      view-transition-name: attr(data-item-transition type(<custom-ident>));
      view-transition-class: navi_list_transition;
      view-transition-group: contain;

      /* An item is paired across the change by the id of the item it holds, never
         by the element that happens to hold it: items are recycled as the list
         scrolls, and pairing on the element would pair the wrong two. */
      [data-view-transition-name] {
        view-transition-name: attr(
          data-view-transition-name type(<custom-ident>)
        );
        view-transition-class: navi_list_item;
      }

      /* A part stuck over the items (useStuckStickyParts) stays over them: left
         in the list's picture, it is under every item's. Only while it is stuck:
         at rest nothing passes under it, and it is the list's own. This list's
         parts alone: one of a list nested in an item is that item's picture. */
      > .navi_list_scroll_container > .navi_list {
        > .navi_list_item_header[navi-stuck],
        > .navi_list_item_footer[navi-stuck],
        > .navi_list_item_group > .navi_list_item_group_label[navi-stuck] {
          view-transition-name: match-element;
        }
      }
    }
  }

  /* What navi stands over the list, marked for the length of a transition (see
     transition/photographed_apart.js). No specificity: a name the application
     gives the element is the one it wears. */
  @supports (view-transition-group: contain) {
    :where([data-navi-photographed-apart]) {
      view-transition-name: attr(
        data-navi-photographed-apart type(<custom-ident>)
      );
    }
    /* Its picture stands for it, and the page arriving would show it a second
       time under that. A filter, which no popup animates and which leaves the
       focus where it is. Until the pictures are dropped and not until the mark
       is, a frame later. */
    :root:active-view-transition [data-navi-picture-held] {
      filter: opacity(0) !important;
    }
  }

  /* The browser's own cross-fade, with both ends of each fade written. The
     browser leaves one end to the base style, and Chrome then restarts the fades
     on the compositor at each main frame: on a busy page (Android) the two can
     land a frame apart, and what does not move — a bar, a card staying where it
     is — is see-through for that frame, the more often the more pictures there
     are. The page's own picture too, hence every name.

     The blend is an animation, as it is in the browser's: what replaces the
     fades replaces it with them, and two pictures drawn whole are not added up.
     A picture with no other to add up to fades alone, over the page. */
  @supports (view-transition-group: contain) {
    @layer navi {
      ::view-transition-old(*) {
        animation-name: navi-picture-fade-out, navi-picture-add-up;
      }
      ::view-transition-new(*) {
        animation-name: navi-picture-fade-in, navi-picture-add-up;
      }
      ::view-transition-old(*):only-child {
        animation-name: navi-picture-fade-out;
      }
      ::view-transition-new(*):only-child {
        animation-name: navi-picture-fade-in;
      }
    }
  }
  @keyframes navi-picture-fade-out {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  @keyframes navi-picture-fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  @keyframes navi-picture-add-up {
    from {
      mix-blend-mode: plus-lighter;
    }
    to {
      mix-blend-mode: plus-lighter;
    }
  }

  /* The list's edge, during the transition. */
  ::view-transition-group-children(.navi_list_transition) {
    overflow: clip;
  }
  /* The list box is the same thing before and after — only its items moved — and
     a cross-fade of something onto itself is a flicker. */
  ::view-transition-old(.navi_list_transition),
  ::view-transition-new(.navi_list_transition) {
    mix-blend-mode: normal;
    animation: none;
  }
`;

/* A padding on a list is space between its frame and its items, so it belongs on
   the scroll box and not on the frame around it: on the frame it insets the
   scroll box as a whole, and the scrollbar — which is drawn at the edge of what
   scrolls — comes off the list's edge by that same amount, floating in the
   middle of the padding. On the scroll box the scrollbar stays against the
   border and the padding is what separates the items from it. */
const LIST_PADDING_PROP_SET = new Set([
  "padding",
  "paddingX",
  "paddingY",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
]);
// Written as variables rather than inline, so that a list that snaps can add
// its padding to where its items land (see data-snap in the css).
const LIST_SCROLL_BOX_CSS_VARS = {
  paddingTop: "--x-list-padding-top",
  paddingRight: "--x-list-padding-right",
  paddingBottom: "--x-list-padding-bottom",
  paddingLeft: "--x-list-padding-left",
};
const SNAP_SET = new Set(["start", "center", "end"]);

// "100item", "300px", "150%", or a number of items. A bare numeric string
// counts items too (renderBudget="50" from an HTML attribute): the arithmetic
// on the budget would silently misbehave on a raw string ("+" concatenates).
const RENDER_BUDGET_PATTERN = /^(\d+(?:\.\d+)?)(item|px|%)?$/;
const parseRenderBudget = (value, fallback) => {
  if (value === undefined) {
    return fallback;
  }
  let budget = null;
  if (typeof value === "number") {
    budget = { value, unit: "item" };
  } else if (typeof value === "string") {
    const match = RENDER_BUDGET_PATTERN.exec(value.trim());
    if (match) {
      budget = { value: Number(match[1]), unit: match[2] || "item" };
    }
  }
  // A window of nothing draws nothing to measure, so it never moves: the list
  // would stay blank for good.
  if (budget && budget.value > 0) {
    return budget;
  }
  console.warn(
    `List: renderBudget ${JSON.stringify(value)} is not understood; it takes a number of items or a size greater than 0: "100item", "300px", "150%" (of the box that scrolls the list).`,
  );
  return fallback;
};
const resolveRenderBudget = (renderBudget) => {
  if (renderBudget === undefined) {
    return RENDER_BUDGET_DEFAULT;
  }
  if (renderBudget && typeof renderBudget === "object") {
    return {
      initial: parseRenderBudget(renderBudget.initial, undefined),
      after: parseRenderBudget(renderBudget.after, RENDER_BUDGET_DEFAULT.after),
    };
  }
  return {
    initial: undefined,
    after: parseRenderBudget(renderBudget, RENDER_BUDGET_DEFAULT.after),
  };
};

const ListUI = (props) => {
  import.meta.css = css;
  const {
    ref,
    renderBudget: renderBudgetProp,
    role,
    fallback,
    searchFallback,
    separator,
    itemTransition,
    children,
    popover,
    expandX,
    expandY,
    expand,
    onListVisibleItemsChange,
    virtualItemSize,
    scrolled,
    defaultScrolled: defaultScrolledProp = "start",
    onScrolledChange,
    scroller = "self",
    hoverWhileScrolling = false,
    scrollResetOnNavigation = false,
    scrollResetKey,
    lockSize,
    columns,
    itemColumns,
    searchText,
    searchNoMatchMode = "remove",
    loading,
    loadingFallback = "skeleton",
    loadingSkeletonCount = 3,
    renderSkeleton,
    error,
    horizontal,
    snap,
    spacing,
    overflow,
    overflowX,
    overflowY,
    listItems,
    ...rest
  } = props;
  if (import.meta.dev && snap !== undefined && !SNAP_SET.has(snap)) {
    console.warn(
      `List: snap ${JSON.stringify(snap)} is not an alignment; it takes "start", "center" or "end".`,
    );
  }
  // Remembered by name, and a name made up at render (see ListFirstResolver)
  // names no list a later mount would recognize.
  const listId = rest.id;
  const rememberScroll = !scrollResetOnNavigation && !isGeneratedId(listId);
  // Where the list was when its screen was left, when this is the way back
  // (see scroll_restoration.js). Read once: `defaultScrolled` is held by
  // reference, and a place read again each render would be a list moved each
  // render. A list held by its caller (`scrolled`) is where the caller says.
  const [scrolledRemembered] = useState(() => {
    if (!rememberScroll || (scrolled !== undefined && scrolled !== null)) {
      return undefined;
    }
    return recallScrollerPosition(listId);
  });
  const defaultScrolled = scrolledRemembered || defaultScrolledProp;
  // Where a `scrollResetKey` sends the list: read off the prop, since what is
  // remembered is a place in what the list no longer shows.
  const scrollResetPlace =
    defaultScrolledProp === "scroller-start"
      ? "scroller-start"
      : "back_to_start";
  // Where a list with nothing kept opens, as a place to go to: its start is no
  // hold at all, which a scroller already moved does not give (an `id` changing
  // on a mounted list, see useListScrollSync).
  const openingPlace =
    defaultScrolledProp === "start" || defaultScrolledProp === null
      ? scrollResetPlace
      : defaultScrolledProp;
  const scrollBoxPaddingProps = {};
  for (const name of LIST_PADDING_PROP_SET) {
    if (name in rest) {
      scrollBoxPaddingProps[name] = rest[name];
      delete rest[name];
    }
  }
  // `renderBudget` is the window, or `{ initial, after }`: `initial` for the
  // first picture, until the browser has painted it, and `after` from then on.
  // A list opening inside a popup draws in the click that opens it, and the
  // browser paints nothing before that render ends: items below the fold cost
  // the same as items on screen there, and are drawn to be seen one frame
  // later just as well.
  const { initial: initialBudgetProp, after: renderBudget } =
    resolveRenderBudget(renderBudgetProp);
  // Opening on a position that says how many items were on screen from its item
  // on (the way back to where the list was, see reportPosition): that is what
  // the first picture shows, whatever `initial` guessed — with the items that
  // showed before it. The rest waits for the paint like any
  // `initial`: a page coming back in a route transition builds it inside the
  // update callback, and every item below the fold delays the movement.
  const openingPosition = scrolled ?? defaultScrolled;
  const initialBudget =
    openingPosition &&
    typeof openingPosition === "object" &&
    typeof openingPosition.visibleCount === "number"
      ? {
          value:
            openingPosition.visibleCount +
            readVisibleCountBefore(openingPosition),
          unit: "item",
        }
      : initialBudgetProp;

  // Of this very list and not of its `id`, which two lists mounted at once can
  // share (a popup over the page): a name worn twice skips the transition.
  const transitionName = `navi_list_transition_${useGeneratedId()}`;
  useLayoutEffect(() => {
    if (!itemTransition) {
      return undefined;
    }
    return keepPictureInView(ref.current, transitionName);
  }, [Boolean(itemTransition), transitionName]);

  // lockSize: capture the container's dimensions on first render so filtering
  // cannot collapse the layout. Measurement happens on the initial (unfiltered)
  // state because the parent controls hidden props before any search is applied.
  // Let go when lockSize turns false or the list leaves: the two minimums are
  // taken back, unless something else wrote them since (a minWidth of the
  // app's own, given while the lock held).
  useDisplayedLayoutEffect(
    ref,
    (listContainerEl) => {
      if (!lockSize) {
        return undefined;
      }
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        // Use borderBoxSize (outer width) not contentRect (which excludes the
        // scrollbar width). If we used contentRect, min-width would be set to
        // outerWidth − scrollbarWidth, and the container would shrink by exactly
        // the scrollbar width when the scrollbar disappears.
        const borderBoxEntry = entry.borderBoxSize
          ? entry.borderBoxSize[0]
          : null;
        const width = borderBoxEntry
          ? borderBoxEntry.inlineSize
          : entry.contentRect.width;
        const height = borderBoxEntry
          ? borderBoxEntry.blockSize
          : entry.contentRect.height;
        if (width === 0 && height === 0) {
          return;
        }
        lockedMinWidth = `${width}px`;
        lockedMinHeight = `${height}px`;
        listContainerEl.style.minWidth = lockedMinWidth;
        listContainerEl.style.minHeight = lockedMinHeight;
        observer.disconnect();
      });
      let lockedMinWidth = null;
      let lockedMinHeight = null;
      observer.observe(listContainerEl);
      return () => {
        observer.disconnect();
        if (listContainerEl.style.minWidth === lockedMinWidth) {
          listContainerEl.style.minWidth = "";
        }
        if (listContainerEl.style.minHeight === lockedMinHeight) {
          listContainerEl.style.minHeight = "";
        }
      };
    },
    [lockSize],
  );

  listItems.onChange = () => {
    onListVisibleItemsChange?.(listItems.visibleItemsSignal.peek());
  };
  listItems.getElement = () => ref.current;
  // Code in a layout effect of the list reads the items as they stand after
  // the commit; the items settle on a microtask, which preact does not wait for.
  useLayoutEffect(() => {
    listItems.flushSync();
  });
  // What the runs ask for and stand for, in items: a source paginates in items,
  // and asks for the first picture's items and the rest in one round trip.
  listItems.pageSize = PAGE_SIZE_DEFAULT;

  const {
    virtualItemSizeSignal,
    renderWindow,
    scrollToItem,
    holdAt,
    pendingScrollRef,
    captureAnchor,
    onListLeave,
  } = useListScrollSync({
    ref,
    listItems,
    initialBudget,
    renderBudget,
    virtualItemSize,
    scrolled,
    defaultScrolled,
    onScrolledChange,
    scrollResetKey,
    scrollResetPlace,
    openingPlace,
    rememberScroll,
    listId,
    scroller,
    searchText,
    horizontal,
    columns,
  });

  // renderBudget frames the items of a run; a list whose items are all declared
  // one by one draws every one of them, and the prop looks exactly like it is
  // doing something. Said once per list, when there is something drawn to
  // judge it on — a run mounting later (items behind a loading state) is not a
  // list without one.
  const renderBudgetWarnedRef = useRef(false);
  useLayoutEffect(() => {
    if (renderBudgetProp === undefined || renderBudgetWarnedRef.current) {
      return;
    }
    if (listItems.hasRuns() || listItems.itemsSignal.peek().length === 0) {
      return;
    }
    renderBudgetWarnedRef.current = true;
    console.warn(
      `List: renderBudget has no effect here. The render window frames the items a run draws (<List.Items itemsAction>); items declared one by one (<List.Item>) are all rendered. Move the items to <List.Items> to cap the number of DOM nodes, or drop the prop.`,
    );
  });

  listItems.captureAnchor = captureAnchor;
  listItems.virtualItemSizeSignal = virtualItemSizeSignal;
  listItems.horizontal = Boolean(horizontal);
  // Its own scroll box only (see data-snap in the css): what a run's fillers
  // put snap stand-ins in for.
  listItems.snaps = Boolean(snap) && scroller === "self";
  listItems.renderSkeleton = renderSkeleton;

  // An item is addressed by its name from outside (--navi-scroll, the item the
  // keyboard moved to): the ones drawn have said so (see list_items.js), and
  // the ones a run holds without drawing are known only to that run (see
  // List.Items' item locator). Both answer here, so an item is reachable
  // whether or not the window happens to frame it. A name is compared as the
  // text it is in the DOM (see locateItem).
  const getItemById = (itemId) => {
    const name = String(itemId);
    const itemDrawn = listItems.itemsSignal
      .peek()
      .find((item) => String(item.itemId) === name);
    if (itemDrawn) {
      return itemDrawn;
    }
    const itemIndex = listItems.locateItem(itemId);
    if (itemIndex === null) {
      return undefined;
    }
    return { id: itemId, itemId, index: itemIndex };
  };

  // The children say what they stand for while they render (see
  // listItems.take), and they render after the list: on its first render it
  // has heard from none of them, and an empty state drawn then would stand in
  // the first commit next to the items they draw — or hide the list, items
  // included — under every layout effect measuring it. Unknown until they
  // have rendered once; the list renders again for it, which it does anyway
  // when they declared anything.
  const [childrenDeclared, setChildrenDeclared] = useState(false);
  useLayoutEffect(() => {
    setChildrenDeclared(true);
  }, []);
  const noMatchCount = listItems.noMatchCountSignal.value;
  // What the list stands for, which is not always what it holds: a run saying
  // it covers 60 items is not an empty list while it waits for the first of
  // them (see List.Items).
  // eslint-disable-next-line no-unused-expressions
  listItems.pagesSignal.value;
  const itemCount = listItems.countSignal.value || listItems.totalSignal.value;
  const allNoMatch = noMatchCount > 0 && noMatchCount === itemCount;
  const searching = Boolean(searchText);
  const fallbackDisabled = fallback !== undefined && !fallback;
  const searchFallbackDisabled =
    searchFallback !== undefined && !searchFallback;
  // No item is visible when the list is empty (filtering may happen outside the
  // list, dropping itemCount to 0) or when a search removed them all — only the
  // "remove" mode empties the view; "muted"/"invisible_and_inert" keep items on
  // screen.
  const noVisibleItems =
    childrenDeclared &&
    (itemCount === 0 || (allNoMatch && searchNoMatchMode === "remove"));
  // Which fallback message actually renders (mirrors SearchFallback / Fallback
  // below): during a search an empty/no-match result is a "no match" state (the
  // search fallback), otherwise an empty list is the "empty" state.
  const searchFallbackShown =
    childrenDeclared &&
    (allNoMatch || (searching && itemCount === 0)) &&
    !searchFallbackDisabled;
  const emptyFallbackShown =
    childrenDeclared && !searching && itemCount === 0 && !fallbackDisabled;
  // A loading state only holds the list on screen when it has something to
  // draw. A count of 0 (or no loadingFallback at all) says the list is known to
  // be empty before the response arrives, so the empty state can already be
  // shown — nothing jumps when the response lands, exactly as three skeletons
  // become three items.
  const loadingPlaceholderShown =
    Boolean(loading) &&
    Boolean(loadingFallback) &&
    (loadingFallback !== "skeleton" || loadingSkeletonCount > 0);
  // Hide the whole list — border included — when there is genuinely nothing to
  // show: no visible items AND no fallback message. Never while a loading
  // placeholder or an error message is on screen (they ARE the content to
  // display).
  const nothingToDisplay =
    !loadingPlaceholderShown &&
    !error &&
    noVisibleItems &&
    !searchFallbackShown &&
    !emptyFallbackShown;

  // Placeholder content replaces the real children: an error message when the
  // load failed (takes precedence), otherwise — while loading — whatever
  // loadingFallback asks for.
  let content = children;
  if (error) {
    content = (
      <ListItem
        role="presentation"
        baseClassName="navi_list_item navi_list_error"
      >
        <span className="navi_list_error_icon" aria-hidden="true">
          ⚠
        </span>
        <span>{error === true ? "Something went wrong." : error}</span>
      </ListItem>
    );
  } else if (loading && loadingFallback) {
    if (loadingFallback === "skeleton") {
      // Held to the render budget like the items they stand for: a list
      // expecting a hundred items draws the ones its window frames, and the
      // room of the others is there, so nothing moves when they arrive.
      content = (
        <ListLoadingItems
          key="navi-list-loading-items"
          count={loadingSkeletonCount}
        />
      );
    } else if (loadingFallback === "loader") {
      content = (
        <ListItem
          role="presentation"
          aria-hidden="true"
          baseClassName="navi_list_item navi_list_loader"
        >
          <LoadingIndicator />
        </ListItem>
      );
    } else {
      // Custom content is not aria-hidden (unlike the bare spinner): it usually
      // carries a message worth announcing.
      content = (
        <ListItem
          role="presentation"
          baseClassName="navi_list_item navi_list_loading_fallback"
        >
          {loadingFallback}
        </ListItem>
      );
    }
  }

  const scrollerAttribute = getScrollerAttribute(scroller);
  const overflowVisibleAttribute = getOverflowVisibleAttribute(
    overflow,
    overflowX,
    overflowY,
  );
  // The track of a horizontal list that scrolls itself is sized by its own
  // rule (min-content, never narrower than its box — see the css), which
  // already gives it what expandX asks. An inline width from expandX would beat
  // that rule and lay the end room among the items again.
  const trackSizedByItsRule =
    horizontal &&
    !scrollerAttribute &&
    !overflowVisibleAttribute &&
    !rest.flexWrap &&
    !(columns || itemColumns);
  // A Box given one scrolling axis scrolls along that one only. A list that
  // scrolls itself keeps scrolling along its items when the axis named is the
  // other one.
  let scrollBoxOverflowX = overflowX;
  let scrollBoxOverflowY = overflowY;
  if (!scrollerAttribute && overflow === undefined) {
    if (horizontal) {
      if (overflowX === undefined && isScrollingOverflow(overflowY)) {
        scrollBoxOverflowX = "auto";
      }
    } else if (overflowY === undefined && isScrollingOverflow(overflowX)) {
      scrollBoxOverflowY = "auto";
    }
  }

  return (
    <Box
      {...rest}
      ref={ref}
      baseClassName="navi_list_container"
      data-item-transition={itemTransition ? transitionName : undefined}
      popover={popover}
      data-horizontal={horizontal ? "" : undefined}
      data-snap={snap}
      data-borderless={isBorderless(rest) ? "" : undefined}
      data-scroller={scrollerAttribute}
      data-overflow-visible={overflowVisibleAttribute}
      data-flex-wrap={rest.flexWrap ? "" : undefined}
      data-grid={columns || itemColumns ? "" : undefined}
      navi-hover-while-scrolling={hoverWhileScrolling ? "" : undefined}
      data-expand-x={expandX || expand ? "" : undefined}
      data-expand-y={expandY || expand ? "" : undefined}
      expandX={expandX}
      expandY={expandY}
      expand={expand}
      navi-nothing-to-display={nothingToDisplay ? "" : undefined}
      navi-loading={loading ? "" : undefined}
      navi-refreshing={listItems.refreshingSignal.value ? "" : undefined}
      navi-error={error ? "" : undefined}
      styleCSSVars={LIST_STYLE_CSS_VARS}
      pseudoClasses={LIST_PSEUDO_CLASSES}
      hasChildUsingForwardedProps
      childPropSet={LIST_TRACK_PROP_SET}
      // --navi-scroll: a place the list is held at, as `scrolled` says one.
      onnavi_request_scroll={(e) => {
        const wanted = resolveScrollRequest(e.detail.to);
        if (wanted === undefined) {
          console.warn(
            `--navi-scroll: ${JSON.stringify(e.detail.to)} is not a place in a list. It takes what "scrolled" takes — "start", "end", "scroller-start", an index, { id, offset, align }, { index, offset, align } — or an item's id.`,
          );
          return;
        }
        holdAt(wanted, { smooth: e.detail.smooth });
      }}
      // The item the keyboard moved to, brought into view by the nearest edge:
      // nothing is held, the keyboard keeps going. Named, or at an index when
      // the keyboard walked there by position (an item a run stands for
      // without holding it yet has no name to give). `onRevealed` is handed
      // the item's element once it is drawn and in view.
      onnavi_request_reveal={(e) => {
        const { id, index, onRevealed } = e.detail;
        const item =
          index === undefined
            ? getItemById(id)
            : { itemId: id === undefined ? undefined : String(id), index };
        scrollToItem(item, {
          event: e,
          reason: "navi_request_reveal",
          onRevealed,
        });
      }}
    >
      <ListContent
        role={role}
        fallback={fallback}
        fallbackShown={emptyFallbackShown}
        searchFallback={searchFallback}
        searchFallbackShown={searchFallbackShown}
        loadingPlaceholderShown={loadingPlaceholderShown}
        error={error}
        searchNoMatchMode={searchNoMatchMode}
        separator={separator}
        itemTransition={itemTransition}
        expandX={trackSizedByItsRule ? undefined : expandX || expand}
        horizontal={horizontal}
        spacing={spacing}
        columns={columns}
        itemColumns={itemColumns}
        listItems={listItems}
        renderWindow={renderWindow}
        pendingScrollRef={pendingScrollRef}
        overflow={overflow}
        overflowX={scrollBoxOverflowX}
        overflowY={scrollBoxOverflowY}
        scrollBoxPaddingProps={scrollBoxPaddingProps}
      >
        {content}
      </ListContent>
      <LeaveWatcher onLeave={onListLeave} />
    </Box>
  );
};
/**
 * Takes an entry out of the list's registry when its component leaves the list
 * — not when a Suspense park runs its cleanups. A park keeps the component with
 * its hooks and runs its effects again at the reveal (see loading_park.js).
 * Emptied meanwhile, the registry would have the list, rendering while parked,
 * find nothing and put its fallback in; and after the reveal it would hold only
 * what rendered again — the items of a group whose wrapper did not would find
 * their group gone, and stop drawing their separators. A cleanup cannot tell
 * the two apart as it runs (the park starts after the cleanups it runs), so
 * the leaving waits for the commit to be over: the effect running again (the
 * reveal) calls it off, and a park puts it off until it ends.
 *
 * @param {() => void} leave
 */
const useLeaveListAtUnmount = (leave) => {
  const loadingPark = useContext(LoadingParkContext);
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const presentRef = useRef(false);
  useLayoutEffect(() => {
    presentRef.current = true;
    return () => {
      presentRef.current = false;
      const leaveUnlessKept = () => {
        if (presentRef.current) {
          return;
        }
        if (loadingPark && loadingPark.isParked()) {
          loadingPark.whenRevealed(() => {
            queueMicrotask(leaveUnlessKept);
          });
          return;
        }
        leaveRef.current();
      };
      queueMicrotask(leaveUnlessKept);
    };
  }, []);
};
// How many of a list's own items may be acting at once, when the items are what
// carry the action. Four rather than none: a list is a place where the same
// gesture is available many times over, and nothing else stops a long one from
// putting a request out for every item it draws.
const PARALLEL_GUARD_DEFAULT = 4;

const ListFirstResolver = (props) => {
  const Next = useNextResolver();
  const refDefault = useRef(null);
  props.ref = props.ref || refDefault;
  const idDefault = useGeneratedId();
  props.id = props.id || idDefault;
  const listItemsRef = useRef(null);
  if (!listItemsRef.current) {
    listItemsRef.current = createListItems();
  }
  props.listItems = listItemsRef.current;
  const parallelGuard = useParallelGuard(
    props.parallelGuard ?? PARALLEL_GUARD_DEFAULT,
  );

  return (
    <ParallelGuardContext.Provider value={parallelGuard}>
      <Next {...props} parallelGuard={undefined} />
    </ParallelGuardContext.Provider>
  );
};

const ListContent = ({
  role,
  fallback,
  fallbackShown,
  searchFallback,
  searchFallbackShown,
  loadingPlaceholderShown,
  error,
  searchNoMatchMode,
  separator,
  itemTransition,
  expandX,
  horizontal,
  spacing,
  columns,
  itemColumns,
  listItems,
  renderWindow,
  pendingScrollRef,
  overflow,
  overflowX,
  overflowY,
  scrollBoxPaddingProps,
  children,
}) => {
  const listProps = useContext(BoxForwardedPropsContext);
  return (
    // Every provider the list puts around its items stands OUTSIDE the <ul>:
    // the walk that gives the items their places (see ListDeclaredChildren) is
    // over the <ul>'s children, and one component between it and the caller's
    // items is one child — all the items would then stand in a single slot, and
    // reordering them would move nothing.
    <PendingScrollRefContext.Provider value={pendingScrollRef}>
      <Box
        className="navi_list_scroll_container"
        overflow={overflow}
        overflowX={overflowX}
        overflowY={overflowY}
        styleCSSVars={LIST_SCROLL_BOX_CSS_VARS}
        {...scrollBoxPaddingProps}
      >
        <UnorderedList
          role={role}
          fallback={fallback}
          fallbackShown={fallbackShown}
          searchFallback={searchFallback}
          searchFallbackShown={searchFallbackShown}
          loadingPlaceholderShown={loadingPlaceholderShown}
          error={error}
          searchNoMatchMode={searchNoMatchMode}
          separator={separator}
          itemTransition={itemTransition}
          expandX={expandX}
          // Deliberately not expandY here (unlike expandX above): the outer
          // .navi_list_container already gets its own expandY treatment (see
          // ListUI's own Box above) to fill whatever space its *own* parent
          // gives it (e.g. a flex-column ancestor's flex-grow) — the <ul>
          // itself must stay auto-height regardless, or it gets capped to
          // match .navi_list_scroll_container's own (possibly much smaller)
          // flex-resolved height instead of its real content height. That
          // breaks two things at once: virtual scroll's own filler sizing
          // (nothing to overflow into the scroll container in the first
          // place) and any sticky List.Item header/footer inside it (their
          // sticky "containing block" — the <ul>'s own box — would be
          // artificially small, so they run out of room to stay stuck well
          // before the user has actually scrolled through all the content).
          horizontal={horizontal}
          spacing={spacing}
          columns={columns}
          itemColumns={itemColumns}
          {...listProps}
          listItems={listItems}
          renderWindow={renderWindow}
        >
          {children}
        </UnorderedList>
      </Box>
    </PendingScrollRefContext.Provider>
  );
};
// Where the items sit is a question about the track (the <ul>), not about the
// frame around it: the frame's only child is the scroll box, which fills it and
// has nothing to arrange. Box moves these out of the container's own props and
// into BoxForwardedPropsContext, which ListContent reads and hands to the <ul>
// — the same route `horizontal`, `spacing` and the column props take by hand.
const LIST_TRACK_PROP_SET = new Set(["align", "alignX", "alignY", "flexWrap"]);
const LIST_STYLE_CSS_VARS = {
  maxHeight: "--list-max-height",
  maxWidth: "--list-max-width",
  borderColor: "--list-border-color",
  borderRadius: "--list-border-radius",
  borderWidth: "--list-border-width",
  backgroundColor: "--list-background-color",
};
const LIST_PSEUDO_CLASSES = [
  ":hover",
  ":focus",
  ":focus-visible",
  ":focus-within",
  ":read-only",
  ":disabled",
  ":-navi-void",
  ":-navi-expanded",
];

const useListScrollSync = ({
  ref,
  listItems,
  initialBudget,
  renderBudget,
  virtualItemSize,
  scrolled,
  defaultScrolled,
  onScrolledChange,
  scrollResetKey,
  scrollResetPlace,
  openingPlace,
  rememberScroll,
  listId,
  scroller,
  searchText,
  horizontal,
  columns,
}) => {
  const debugScroll = useDebugScroll();
  // The offset a search gives back once emptied (see below).
  const savedScrollRef = useRef(null);
  // Where the list must be: what the caller holds it at (`scrolled`), or where
  // it opens and then lets go (`defaultScrolled`). A `scrolled` that changes is
  // the caller moving the list, so the hold is armed again — that is what makes
  // it controlled. A `defaultScrolled` that changes is where the list opens,
  // read again from something that answered again (a count fresher than the
  // one kept from the previous visit): followed for as long as nobody has
  // moved the list, and compared by value, since it is said at every render.
  // Nothing to hold it at (a position not saved yet) is not a position: the
  // list opens where it opens.
  //
  // Where a list remembered under its `id` opens is its address's, not its
  // mount's: a return to the address it is shown under — the list staying
  // mounted, its page kept under a search param that went and came back —
  // holds it where it was there, and so does an `id` that changes (another list
  // drawn by the same component, see listIdRef). A `scrollResetKey` that
  // changes sends it to `scrollResetPlace`, its start ("back_to_start", see
  // placeBackAtStart) or its scroller's, unless that place says where it goes,
  // or a `scrolled` changing in the same render does.
  const startPlaceRef = useRef(null);
  // An item the list was asked to bring into view and has not drawn yet (see
  // scrollToItem): scrolled to as it mounts, unless the list was held
  // somewhere else since.
  const pendingScrollRef = useRef();
  // The hold changing, said to the runs (see holdSignal). Written during this
  // render too, on purpose: the runs read it in theirs, which comes after.
  const sayHoldChanged = () => {
    listItems.holdSignal.value = listItems.holdSignal.peek() + 1;
  };
  // The list held at a place anew: by its caller (`scrolled`), where it opens
  // (`defaultScrolled`, a place kept for its address, a reset), at its reveal,
  // by a press (holdAt), or at the fallback of an item gone (placeWhereHeld).
  // One way in, so a hold starts from nothing the previous one left: the way
  // to the previous place says nothing about whose the next scrolls are, a
  // hand reaching for the list before is not reaching for this one, and an
  // item the list was going to bring into view is not where it goes now.
  const armPlace = (wanted, { smooth = false } = {}) => {
    const place = startPlaceRef.current;
    place.wanted = resolvePlaceToHold(wanted);
    place.userTookOver = false;
    place.way = null;
    place.arrived = false;
    place.placedAt = null;
    place.smooth = smooth;
    place.glide = null;
    place.reachedAt = -Infinity;
    place.handDown = false;
    pendingScrollRef.current = null;
    sayHoldChanged();
  };
  // Whether the list holds itself somewhere right now. Read live by whatever
  // runs between two renders — a resize, a filler, a run about to take a page
  // in — since the hold ends there too (see letGo).
  const holdStands = () => {
    const place = startPlaceRef.current;
    return (
      !place.userTookOver &&
      place.wanted !== "start" &&
      place.wanted !== undefined
    );
  };
  // Where the list was as its effects went down (see the cleanup that sets
  // it): at its unmount, or at a Suspense park, which keeps the list and runs
  // every cleanup all the same. Only a park renders the list again, so a render
  // finding it set is the reveal, once the boundary says the park is over —
  // the list renders while parked too, signals moving under it.
  const parkedPlaceRef = useRef(null);
  const loadingPark = useContext(LoadingParkContext);
  const routePage = useContext(RoutePageContext);
  // Read through a ref by what the effects installed once call (see
  // reportPosition): the `id` can change while the list stays mounted.
  const listIdRef = useRef(listId);
  listIdRef.current = listId;
  const scrollerReturn = rememberScroll ? scrollerReturnSignal.value : null;
  if (startPlaceRef.current === null) {
    startPlaceRef.current = {
      userTookOver: false,
      wanted: resolvePlaceToHold(scrolled ?? defaultScrolled),
      scrolled,
      defaultScrolled,
      scrollResetKey,
      listId,
      scrollerReturn,
      way: null,
      arrived: false,
      // Where the hold's last placement put the scroller, when its write
      // landed at once (see letGoUnlessHeldScroll).
      placedAt: null,
      // Whether the hold's writes glide (--navi-scroll:smooth).
      smooth: false,
      // The glide on its way there, driven by the list (see glideStepRef).
      glide: null,
      // The user reaching for the list: when last (a wheel, a key, a press),
      // and whether a hand is on it now (see letGoUnlessHeldScroll).
      reachedAt: -Infinity,
      handDown: false,
    };
  } else {
    const place = startPlaceRef.current;
    const parked = parkedPlaceRef.current;
    if (parked && !(loadingPark && loadingPark.isParked())) {
      // The reveal: the scroller the list comes back in is not where the
      // reader left it — an own box returns at its start, the document was
      // clamped to the fallback. A return to a known place, held like one.
      parkedPlaceRef.current = null;
      if (parked.wanted !== null) {
        armPlace(parked.wanted);
      }
    }
    let keptPlace;
    if (place.scrollerReturn !== scrollerReturn) {
      place.scrollerReturn = scrollerReturn;
      // Not for a list on a page being left (kept hidden while its route
      // transition plays): the address returned to is not where it is shown.
      const pageLeft =
        routePage !== null &&
        (routePage.hasLeft() || routePage.leavingSignal.peek());
      if (!pageLeft) {
        keptPlace = recallScrollerPositionOnReturn(listId, scrollerReturn);
      }
    }
    if (place.listId !== listId) {
      const listIdLeft = place.listId;
      place.listId = listId;
      if (rememberScroll) {
        // The list named before leaves, the one named now arrives: what an
        // unmount and a mount would say (see LeaveWatcher). It opens where it
        // was left, or where it opens with nothing kept, and a search gives
        // back no place of the list left.
        forgetScrollerUnlessPageLeft(listIdLeft);
        keptPlace = recallScrollerPosition(listId) ?? openingPlace;
        savedScrollRef.current = null;
      }
    }
    // A list held by its caller is where the caller says.
    const heldAtKeptPlace =
      keptPlace !== undefined && (scrolled === undefined || scrolled === null);
    if (heldAtKeptPlace) {
      armPlace(keptPlace);
    }
    if (!compareTwoJsValues(place.scrollResetKey, scrollResetKey)) {
      place.scrollResetKey = scrollResetKey;
      // What the list said it was reading, and what a search would give back,
      // are places in what it no longer shows.
      savedScrollRef.current = null;
      if (!heldAtKeptPlace) {
        armPlace(scrollResetPlace);
        if (rememberScroll) {
          forgetScrollerPosition(listId);
        }
      }
    }
    // Compared by value, as defaultScrolled is: a place written inline is the
    // same place at every render. Asking again for the place the list already
    // holds, once the user moved it away, is a press's (--navi-scroll).
    if (!compareTwoJsValues(place.scrolled, scrolled)) {
      place.scrolled = scrolled;
      place.defaultScrolled = defaultScrolled;
      armPlace(scrolled ?? defaultScrolled);
    } else if (
      (scrolled === undefined || scrolled === null) &&
      !compareTwoJsValues(place.defaultScrolled, defaultScrolled)
    ) {
      place.defaultScrolled = defaultScrolled;
      if (!place.userTookOver && place.wanted !== "back_to_start") {
        // Placed again from where it stands.
        armPlace(defaultScrolled);
      }
    }
  }
  // A press sending the list somewhere (--navi-scroll) arms the hold a
  // `scrolled` that changes arms: the place is measured and kept until the user
  // takes over, on an item not fetched yet too, and the same place can be
  // asked for again once the list was moved away from it. Rendered for, since
  // the hold frames its window during the render (holdWindow) and places the
  // list in a layout effect (placeWhereHeld).
  const [, setHoldRequestCount] = useState(0);
  const holdAt = (wanted, { smooth: smoothAsked = false } = {}) => {
    if (endSnapLeftRunningThen(() => holdAt(wanted, { smooth: smoothAsked }))) {
      return;
    }
    // Nothing to glide in a closed box: the list is placed once it opens.
    const smooth = smoothAsked && !scrollerClosedRef.current;
    armPlace(wanted, { smooth });
    // A trackpad thrown just before the press keeps sending the wheel events
    // of its momentum, which would carry the list off the place asked for.
    holdOffWheelTail(getScroller());
    if (
      smooth &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      const glide = { start: null };
      startPlaceRef.current.glide = glide;
      requestAnimationFrame((now) => {
        glideStepRef.current(glide, now);
      });
    }
    setHoldRequestCount((count) => count + 1);
  };
  const scrolledWanted = startPlaceRef.current.wanted;
  listItems.scrolled = scrolledWanted;
  // The items drawn, [start, end) among the list's own. A ref as well as a
  // state: the render moves it where the list is held (holdWindow) without a
  // commit of its own.
  const renderWindowRef = useRef(null);
  // A window was asked for that no render has drawn yet (see settleWindow).
  const windowAskedRef = useRef(false);
  listItems.windowOnItsWay = () => windowAskedRef.current;
  const windowLeavesItemsOut = () => {
    const renderWindow = renderWindowRef.current;
    if (!renderWindow) {
      return false;
    }
    return (
      renderWindow.start > 0 || renderWindow.end < listItems.totalSignal.peek()
    );
  };
  // Which way the list runs (see VERTICAL_AXIS): a style, read again where the
  // box that scrolls the list is (see resolveScroller), since a commit or a
  // resize is when a `dir` can have changed — and before that, at its first
  // use: a filler's layout effect runs ahead of the list's.
  const axisRef = useRef(null);
  const getAxis = () => {
    if (axisRef.current === null) {
      axisRef.current = readListAxis(ref.current, horizontal);
    }
    return axisRef.current;
  };
  const virtualItemSizeSignal = useVirtualItemSizeSignal(
    ref,
    virtualItemSize,
    getAxis,
    {
      listItems,
      inLines: Boolean(columns),
      windowLeavesItemsOut,
      scrolledWanted,
      // The fillers hold the room of items above the screen at this size: a
      // size that changes moves what is on screen, like items landing above it.
      beforeSizeChange: () => listItems.captureAnchor(),
    },
  );
  const getScroller = () => getScrollerEl(ref.current, scroller, horizontal);
  const getListEl = () => ref.current.querySelector(".navi_list");
  // What sends the list somewhere waits for a snap a lifted finger left
  // running on its own scroll box to be ended, which would otherwise overwrite
  // the place written meanwhile (see snap_left_running.js), and is asked again
  // once it is. Answers whether it waits. The box only: the list holds its own
  // items still while it ends, not a page it does not own.
  const endSnapLeftRunningThen = (callback) => {
    const scrollerEl = getScroller();
    if (!scrollerEl.classList.contains("navi_list_scroll_container")) {
      return false;
    }
    return endSnapLeftRunning(scrollerEl, getListEl(), () => {
      if (ref.current) {
        callback();
      }
    });
  };
  // Which box scrolls is measured (see getScrollerEl), so the answer holds
  // only for the geometry it was taken on: an ancestor that is bounded but
  // still waiting for its first items looks like it will never scroll. It is
  // taken again on every commit of the list, on every commit of a filler,
  // which resizes in one of its own (see fillerResized), on every resize, and
  // when an ancestor opens or closes (below); the state exists so the effects
  // below reattach their listeners to whatever it lands on.
  const [scrollerElResolved, setScrollerElResolved] = useState(null);
  // Whether that box is closed on the list (see isClosedScroller). A state too:
  // a place the list is held at is given to it once the box opens, in the
  // commit this causes (see placeWhereHeld).
  const [, setScrollerClosed] = useState(false);
  const scrollerClosedRef = useRef(null);
  const resolveScroller = () => {
    if (!ref.current) {
      return;
    }
    if (isInSheetLettingGoOfScroll(ref.current)) {
      return;
    }
    axisRef.current = readListAxis(ref.current, horizontal);
    const scrollerElNow = getScroller();
    setScrollerElResolved((current) =>
      current === scrollerElNow ? current : scrollerElNow,
    );
    const closedBefore = scrollerClosedRef.current;
    const closedNow = isClosedScroller(scrollerElNow, getAxis().name);
    if (closedNow === closedBefore) {
      return;
    }
    scrollerClosedRef.current = closedNow;
    setScrollerClosed(closedNow);
    if (closedBefore === null) {
      // Found closed or open, which is not closing nor opening: a sheet coming
      // back open mounts closed, with the place its list is held at.
      return;
    }
    if (closedNow) {
      startAgainIfSentBackRef.current();
    } else {
      // Its screen can have grown at once, with no resize heard before the
      // paint.
      evaluateWindowRef.current("scroller opened");
    }
  };
  // Closing, the box goes back to its start (a BottomSheet shows its head), and
  // the list with it: where it was is a place in what was open. It is not
  // carried to the address the closing leads to, nor given back on a return
  // there, and the list opens next from its start, whatever items it holds by
  // then — unless its caller holds it somewhere.
  const startAgainIfSentBackRef = useRef(null);
  startAgainIfSentBackRef.current = () => {
    if (getAxis().readScroll(getScroller()) !== 0) {
      return;
    }
    if (scrolled === undefined || scrolled === null) {
      letGo();
    }
    anchorRef.current = null;
    savedScrollRef.current = null;
    positionRef.current = null;
    announcedRef.current = null;
    reportOwedRef.current = false;
    if (rememberScroll) {
      forgetScrollerPosition(listId);
    }
    evaluateWindowRef.current("scroller closed");
  };
  useLayoutEffect(resolveScroller);
  // An ancestor opening or closing is a change of geometry nothing above
  // reports: the list neither commits nor resizes. Yet it opens or closes the
  // box that scrolls the list (see isClosedScroller), or makes it another one.
  // Every openable ancestor is heard: the walk may land on any of them.
  const resolveScrollerRef = useRef();
  resolveScrollerRef.current = resolveScroller;
  useLayoutEffect(() => {
    if (!ref.current) {
      return undefined;
    }
    const stops = [];
    let ancestor = closestOpenableAncestor(ref.current);
    while (ancestor) {
      stops.push(
        observeAncestorOpenState(ancestor, () => {
          resolveScrollerRef.current();
        }),
      );
      ancestor = closestOpenableAncestor(ancestor);
    }
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  }, []);
  useStickyScrollportWarning(ref, scroller, getScroller, horizontal);
  useDuplicateHeaderWarning(ref);
  useStuckWindowWarning({
    ref,
    getListEl,
    getScroller,
    renderWindowRef,
    windowLeavesItemsOut,
    totalSignal: listItems.totalSignal,
    virtualItemSizeSignal,
    getAxis,
  });
  useStuckStickyParts(ref, getScroller, scrollerElResolved, getAxis);

  // The item the scroll holds onto across a change of geometry, and where it
  // sat when that change was decided. Captured at the two moments the list
  // knows its own geometry is about to change — the window moving, a page
  // arriving — because at those moments the DOM still shows the state to
  // preserve. Capturing on every render instead would mean capturing at
  // moments where there is nothing to preserve, and missing the ones where
  // there is.
  const anchorRef = useRef(null);
  const captureAnchor = () => {
    if (anchorRef.current || !ref.current || pendingScrollRef.current) {
      return;
    }
    if (holdStands()) {
      // The list is holding itself somewhere; that is what owns the scroll.
      return;
    }
    const scrollerEl = getScroller();
    if (scrollerEl && getAxis().readScroll(scrollerEl) === 0) {
      // A scroller at its start has nothing above the view to keep still, and
      // items landing above the first one are what a list read from its start
      // (a journal newest first, a feed) is there to show: holding the item on
      // top would scroll past them. The browser's own scroll anchoring makes
      // the same exception at offset 0.
      return;
    }
    anchorRef.current = captureScrollAnchor({
      scrollerEl,
      listEl: getListEl(),
      items: listItems.visibleItemsSignal.peek(),
      axis: getAxis(),
    });
  };

  // How many items share a line: the tracks a grid of items (`columns`)
  // resolves to, one otherwise. A layout result under auto-fill, so it is read
  // off the list once laid out, at each commit and each resize — for the runs
  // alone, which draw in lines: items declared one by one are all drawn. A
  // line of another length rewraps every item drawn: the item at the top of
  // the view is held where it is across it.
  const itemsPerLineRef = useRef(1);
  const [itemsPerLine, setItemsPerLine] = useState(1);
  const updateItemsPerLine = () => {
    if (!ref.current) {
      return;
    }
    const itemsPerLineNow =
      columns && listItems.hasRuns() ? readItemsPerLine(getListEl()) : 1;
    if (
      itemsPerLineNow === null ||
      itemsPerLineNow === itemsPerLineRef.current
    ) {
      return;
    }
    captureAnchor();
    // What was measured is the room of an item alone on its line, and the
    // size estimated from the lines drawn: lines of another length hold
    // another room.
    listItems.roomById.clear();
    listItems.forgetSizeSamples();
    itemsPerLineRef.current = itemsPerLineNow;
    setItemsPerLine(itemsPerLineNow);
  };
  const updateItemsPerLineRef = useRef(null);
  updateItemsPerLineRef.current = updateItemsPerLine;
  useLayoutEffect(() => {
    if (columns || itemsPerLineRef.current !== 1) {
      updateItemsPerLine();
    }
  });

  // What stands between two items along the axis — the gap, a separator and
  // the gaps around it — which an item on its way takes out of the room it is
  // given (see getSkeletonItem): virtualItemSize is an item's room, from the
  // end of the item before to its own end, and a skeleton whose box took all
  // of it would be taller than the item replacing it, moving everything below
  // by the difference. Read before the anchoring of this commit runs, and
  // written to the list's own box so the skeletons follow without rendering.
  // Items side by side in a grid share a line: none stands between them.
  useLayoutEffect(() => {
    if (columns || !ref.current || !listItems.hasRuns()) {
      return;
    }
    const listEl = getListEl();
    if (!listEl) {
      return;
    }
    const spaceBetween = readSpaceBetweenItems(listEl, getAxis());
    if (spaceBetween === null) {
      return;
    }
    const value = `${spaceBetween}px`;
    if (listEl.style.getPropertyValue("--x-list-item-between") !== value) {
      listEl.style.setProperty("--x-list-item-between", value);
    }
  });

  // What the window holds goes through three stages (see settleWindow):
  // - "first": the first commit, a count of items since nothing is laid out
  //   yet to measure a size with — `initial` or the budget when they are one,
  //   a few items to measure otherwise;
  // - "picture": the first picture of its own `initial` asks for, sized on the
  //   screen before the browser paints it when `initial` is a size, held until
  //   it is painted;
  // - "steady": `after`, moved by the scroll alone (see evaluateWindow).
  // Without `initial`, the first commit goes straight to "steady" before the
  // paint: the first picture is the scrolling one.
  const initialBudgetRef = useRef(initialBudget);
  const firstWindowItemCountRef = useRef(
    initialBudget
      ? initialBudget.unit === "item"
        ? initialBudget.value
        : FIRST_WINDOW_ITEM_COUNT
      : renderBudget.unit === "item"
        ? renderBudget.value
        : FIRST_WINDOW_ITEM_COUNT,
  );
  const firstWindowItemCount = firstWindowItemCountRef.current;
  const stageRef = useRef("first");
  const paintedRef = useRef(false);

  // How many items the window keeps above the item the list is held at. The
  // first window is a picture of the list opening on an item: that item and what
  // is below it — with the ones a remembered position says showed before it.
  // After it, the quarter a window keeps behind the screen
  // (see evaluateWindow), until the screen sizes it around that item.
  const itemsAboveOpening = (openAt, windowSize) => {
    // An item placed in the middle of the view, or at its end, has the items
    // before it on screen from the first paint.
    const align =
      openAt && typeof openAt === "object" ? openAt.align : undefined;
    if (align === "center") {
      return Math.floor(windowSize / 2);
    }
    if (align === "end") {
      return windowSize - 1;
    }
    if (stageRef.current !== "steady") {
      return openAt && typeof openAt === "object"
        ? readVisibleCountBefore(openAt)
        : 0;
    }
    return Math.floor(windowSize / 4);
  };
  const [renderWindow, setRenderWindow] = useState(() => {
    // Opening somewhere else than the beginning starts by framing there: the
    // items the list will draw are the items it will ask for. A named item is
    // framed where it stood when it was written down, which is where holdWindow
    // aims before anyone can say where it is.
    const openAt = scrolledWanted;
    const openIndex =
      typeof openAt === "number"
        ? openAt
        : openAt &&
            typeof openAt === "object" &&
            typeof openAt.index === "number"
          ? openAt.index
          : null;
    const start =
      openIndex === null
        ? 0
        : openIndex - itemsAboveOpening(openAt, firstWindowItemCount);
    const startClamped = start < 0 ? 0 : start;
    return { start: startClamped, end: startClamped + firstWindowItemCount };
  });
  renderWindowRef.current = renderWindow;
  // A window running past the last item slides back instead of framing fewer
  // items than it was given: every item that fits in it stays drawn. Derived on
  // every render and not written once: the state keeps the window it had, and
  // a collection growing back gives it back. The same object is handed out for
  // as long as the numbers hold, so the items are not told about a window that
  // did not move.
  const framedWindowRef = useRef(null);
  {
    const { start, end } = renderWindowRef.current;
    const total = listItems.totalSignal.peek();
    if (total > 0 && end > total) {
      const windowSize = end - start;
      const framedStart = total - windowSize < 0 ? 0 : total - windowSize;
      const framedEnd = total;
      const framed = framedWindowRef.current;
      if (framed && framed.start === framedStart && framed.end === framedEnd) {
        renderWindowRef.current = framed;
      } else {
        framedWindowRef.current = renderWindowRef.current = {
          start: framedStart,
          end: framedEnd,
        };
      }
    }
  }
  // The items about to leave the window are still drawn: the room each takes
  // is kept, and the filler holding its place from then on holds exactly that
  // (see VirtualFiller). Nothing above the screen then changes as the window
  // slides, which matters most where the anchoring cannot write: a scroll in
  // flight (see holdAnchorStill). Every item drawn is read, since any may be
  // the next to leave. A room kept is the room of the last drawing: an item
  // that changed since is measured again when drawn again, and the anchoring
  // holds the view across the difference. Items laid side by side in a grid
  // share a line, which the fillers hold at the one size.
  const givenRoomWarnedRef = useRef(false);
  const rememberItemRooms = () => {
    if (!ref.current || itemsPerLineRef.current !== 1) {
      return;
    }
    const listEl = getListEl();
    if (!listEl) {
      return;
    }
    readItemRooms(listEl, getAxis(), (item, room, complete) => {
      listItems.roomById.set(item.id, room);
      if (!import.meta.dev || !complete || givenRoomWarnedRef.current) {
        return;
      }
      const givenRoom = listItems.givenRoomAt(item.index);
      if (givenRoom === undefined) {
        return;
      }
      const difference = room - givenRoom;
      if (difference > -0.5 && difference < 0.5) {
        return;
      }
      givenRoomWarnedRef.current = true;
      console.warn(
        `List.Items itemSize gives ${givenRoom}px to the item at index ${item.index}, which took ${Math.round(room * 10) / 10}px from the end of the item before it to its own end. The items not drawn are held at the room itemSize gives, so the screen moves by the difference when they are drawn above it — and nothing corrects it during a fling on iOS.`,
      );
    });
  };
  const updateRenderWindow = (newStart, newEnd, reason) => {
    const { start, end } = renderWindowRef.current;
    if (newStart === start && newEnd === end) {
      return null;
    }
    rememberItemRooms();
    captureAnchor();
    debugScroll(`updateRenderWindow(${newStart}, ${newEnd}, "${reason}")`);
    const renderWindow = { start: newStart, end: newEnd };
    renderWindowRef.current = renderWindow;
    windowAskedRef.current = true;
    setRenderWindow(renderWindow);
    return renderWindow;
  };

  // The index the list is held at, with the offset and alignment it is held
  // with. A named item is where a run has it; until one does, the `index` the
  // place carries is where it stood when it was written down — near enough to
  // frame, and to put the scrollbar roughly where it will end up rather than
  // at the top. Without an `id`, that index is the place itself. Null while
  // nothing says where the place is.
  const locateHeldPlace = (wanted) => {
    if (typeof wanted === "number") {
      return { index: wanted, offset: 0, align: undefined };
    }
    if (!wanted || typeof wanted !== "object") {
      return null;
    }
    let index =
      wanted.id === undefined ? null : listItems.locateItem(wanted.id);
    if (index === null && typeof wanted.index === "number") {
      index = wanted.index;
    }
    if (index === null) {
      return null;
    }
    return { index, offset: wanted.offset || 0, align: wanted.align };
  };
  // While the list is held somewhere, its window is not free state: it is
  // around that place. Deriving it rather than waiting for the scroll listener
  // to catch up is what keeps a list opening on its last items from asking for
  // its first ones — it would have drawn them, for the one commit before it
  // jumped.
  const holdWindow = () => {
    if (startPlaceRef.current.userTookOver) {
      listItems.holdPending = false;
      return;
    }
    if (startPlaceRef.current.glide) {
      // Gliding there, the window is the screen's: what the way passes is
      // drawn as it passes (see glideStepRef), and nothing is asked for it.
      listItems.holdPending = true;
      return;
    }
    // Held somewhere it has not reached yet: what the window frames right now
    // is not what it will frame, so nothing should be fetched for it.
    listItems.holdPending =
      scrolledWanted !== "start" && scrolledWanted !== undefined;
    // Zero until the runs have rendered — they count their items as they do,
    // after the list — which is not a collection fitting in the window: it is
    // one whose end is not known yet, and the window then frames the item the
    // list opens on, already in the first commit.
    const total = listItems.totalSignal.peek();
    const { start, end } = renderWindowRef.current;
    const windowSize = end - start;
    if (total > 0 && total <= windowSize) {
      // The whole collection is what the list draws: wherever in it the list is
      // held, the window is already its place. Nowhere to move to means nothing
      // to wait for — a hold left standing here is a list that never asks for
      // anything again.
      listItems.holdPending = false;
      return;
    }
    let heldItem = null;
    let wantedStart = null;
    if (scrolledWanted === "end") {
      heldItem = total - 1;
      wantedStart = total - windowSize;
    } else if (
      scrolledWanted === "back_to_start" ||
      scrolledWanted === "scroller-start"
    ) {
      heldItem = 0;
    } else {
      const held = locateHeldPlace(scrolledWanted);
      if (held) {
        heldItem = held.index;
      }
    }
    if (heldItem === null) {
      // Held on an item nobody can place yet: the window frames the start, which
      // is not where the list is going. The hold stands until the item comes
      // back — the run asks for it by name (see useRequestMissing).
      return;
    }
    if (stageRef.current !== "first" && heldItem >= start && heldItem < end) {
      // Around the item it holds, the window is the screen's to size (see
      // evaluateWindow): the hold only brings that item into it. Framing it
      // exactly on that item would undo the sizing at every render, and the
      // sizing would answer at every frame.
      listItems.holdPending = false;
      return;
    }
    if (wantedStart === null) {
      wantedStart = heldItem - itemsAboveOpening(scrolledWanted, windowSize);
    }
    if (total > 0 && wantedStart + windowSize > total) {
      wantedStart = total - windowSize;
    }
    if (wantedStart < 0) {
      wantedStart = 0;
    }
    // The window the hold frames goes into the state, not into this render
    // alone: the next render starts from the state, and once the item stands
    // inside the window the hold stops framing it — a window left where the
    // state had it would draw around another place.
    updateRenderWindow(
      wantedStart,
      wantedStart + windowSize,
      `held on item ${heldItem}`,
    );
    listItems.holdPending = false;
  };

  const scrollToItem = (
    item,
    { event, reason, block: blockRequested, onRevealed },
  ) => {
    if (!item) {
      return;
    }
    const items = listItems.itemsSignal.peek();
    const itemCount = items.length;
    if (itemCount === 0) {
      return;
    }
    const index = item.index;
    if (index === undefined) {
      return;
    }
    if (
      endSnapLeftRunningThen(() =>
        scrollToItem(item, {
          event,
          reason,
          block: blockRequested,
          onRevealed,
        }),
      )
    ) {
      return;
    }
    // The list going somewhere on purpose — the best matches of a search, the
    // item the keyboard moved to — is the one thing moving it: a place it was
    // held at gives way, or the hold would put it back at its next commit (see
    // placeWhereHeld), and frame its window back over the item on its way.
    letGo();

    const scrollItemIntoView = (itemEl) => {
      if (scrollerClosedRef.current) {
        return;
      }
      // When we display the list we prefer to have selected item at the center
      // otherwise, usually when focused by arrow nav, we want to keep it into view close to the nearest edge
      const align =
        blockRequested ||
        (event.type === "navi_displayed" ? "center" : "nearest");
      if (!isDebugNoop(debugScroll)) {
        const trigger = `"${event.type}" on ${getElementSignature(event.target)} (${reason})`;
        const scrollToItemCall = `${getElementSignature(itemEl)}.scrollIntoView({ block: "${align}", inline: "${align}", container: "nearest" })`;
        debugScroll(`${trigger} -> ${scrollToItemCall}`);
      }
      // The list is going somewhere on purpose, so there is no view to hold
      // still any more: an anchor captured before this drop it, or it would
      // put the list back where it was the moment the items move under it.
      anchorRef.current = null;
      // One alignment, said on both axes: the axis the list scrolls on is the
      // one that reads it, and the other has nothing to move.
      scrollIntoViewScoped(itemEl, {
        container: getScroller(),
        block: align,
        inline: align,
      });
      const listEl = getListEl();
      dispatchPublicCustomEvent(listEl, "navi_scroll", {
        event,
        item,
      });
      if (onRevealed) {
        onRevealed(itemEl);
      }
    };

    // Whether the item is drawn is asked of the dom, not of the render window:
    // the window says what a run draws, and a list whose items are declared one
    // by one has them all in the dom whatever the window says. An item asked
    // for by its index alone (one a run does not hold yet) is found there.
    const itemEl =
      item.itemId === undefined
        ? findRealItemElementAt(getListEl(), index)
        : findItemElement(getListEl(), item.itemId);
    if (itemEl) {
      scrollItemIntoView(itemEl);
      return;
    }
    // Not in DOM — shift the render window. The item will read
    // pendingScrollRef on mount and scroll into view.
    pendingScrollRef.current = {
      id: item.itemId === undefined ? undefined : String(item.itemId),
      index,
      resolve: (itemEl) => {
        pendingScrollRef.current = null;
        scrollItemIntoView(itemEl);
      },
    };
    const { start, end } = renderWindowRef.current;
    const windowSize = end - start;
    const half = Math.floor(windowSize / 2);
    const newStart = index > half ? index - half : 0;
    const newEnd = newStart + windowSize;
    updateRenderWindow(
      newStart,
      newEnd,
      `item to scroll (at ${index}) is out of render window`,
    );
  };

  const scrolledFallback =
    scrolled === undefined || scrolled === null
      ? "start"
      : (defaultScrolled ?? "start");
  // Only one thing owns the scroll at a time: while the list is holding itself
  // somewhere, the anchoring stays out of it (holding an item still is precisely
  // not being at the end anymore once what is above it shrinks).
  const heldSomewhere = holdStands();
  listItems.heldSomewhere = heldSomewhere;
  if (heldSomewhere) {
    // Subscribing on purpose: the item size is measured by this list but read
    // by the runs, so a size that settles re-renders THEM — their fillers grow,
    // the end of the list moves, and nothing would tell this list to aim at it
    // again.
    // eslint-disable-next-line no-unused-expressions
    virtualItemSizeSignal.value;
  }
  // The hold ending — the user reaching for the list, something else moving
  // it, the item it opens on never coming — ends its hold on the scroller with
  // it (see holdScroller), rather than at the next render, which nothing
  // owes: an offset put back on this page meanwhile is the reader's.
  const releaseScrollerHoldRef = useRef(null);
  // Said the moment it happens, not at the next render, which nothing owes
  // either: the runs ask nothing for a window the list is on its way out of
  // (holdPending), and a hand stopping a glide leaves them on such a window.
  // Told, they ask for the one they draw.
  const letGo = () => {
    const held = holdStands();
    startPlaceRef.current.userTookOver = true;
    startPlaceRef.current.glide = null;
    const releaseScrollerHold = releaseScrollerHoldRef.current;
    if (releaseScrollerHold) {
      releaseScrollerHoldRef.current = null;
      releaseScrollerHold();
    }
    if (held) {
      listItems.heldSomewhere = false;
      listItems.holdPending = false;
      sayHoldChanged();
    }
  };
  // Where a scroll the list performs itself left the scroller (see
  // holdAnchorStill). What it protects against is not the scroll event as
  // such, but what the listener would conclude from it: the position it is
  // about to read was chosen to keep the items where they are, so re-deriving
  // the window from it — through an estimate that is precisely what needed
  // compensating — would send the window somewhere the user never asked to go.
  // Told by the position, not by the event coming next: a write that moves
  // nothing (less than the pixel the scroller rounds to, an edge it is clamped
  // at) sends no event, and the next one, whoever caused it, would be taken
  // for the list's; one that lands together with a wheel's is the wheel's.
  const scrolledByListRef = useRef(null);
  const currentScrollRef = useRef(null);
  const updateCurrentScroll = () => {
    const scrollerEl = getScroller();
    const currentScrollLeft = scrollerEl.scrollLeft;
    const currentScrollTop = scrollerEl.scrollTop;
    const renderWindow = renderWindowRef.current;
    currentScrollRef.current = {
      left: currentScrollLeft,
      top: currentScrollTop,
      // Along the list's axis (see VERTICAL_AXIS), where the two above are
      // what the scroller is put back at.
      position: getAxis().readScroll(scrollerEl),
      renderWindow: { ...renderWindow },
    };
    if (!isDebugNoop(debugScroll)) {
      debugScroll(
        `store currentScroll: scrollTop=${currentScrollTop}, renderWindow=[${renderWindow.start}, ${renderWindow.end})`,
      );
    }
  };

  // Scroll to the selected item only the FIRST time the list is presented on screen,
  // so the user can see what's selected on initial open. On subsequent re-displays
  // (e.g. reopening a popover containing the list), we intentionally keep the previous
  // scroll position — it's less disruptive UX to land where the user last was, even
  // if that means the selected item isn't currently visible.
  // Skipped when inside a closed <dialog>/<details> (scrollIntoView is a no-op
  // on hidden elements); re-runs automatically every time the ancestor opens.
  const hasBeenDisplayedRef = useRef(false);
  useDisplayedLayoutEffect(
    ref,
    (el, openEvent) => {
      updateCurrentScroll();
      // Shown: a hold that could not place the list while it had no layout
      // (see placeWhereHeld) places it now, before the opening paints.
      if (holdStands()) {
        placeWhereHeld();
      }
      if (hasBeenDisplayedRef.current) {
        return;
      }
      hasBeenDisplayedRef.current = true;
      if (holdStands() || startPlaceRef.current.way !== null) {
        // Held somewhere: where the list opens is the hold's to say (see
        // placeWhereHeld). Scrolled here too, the list would go to the top or
        // the selected item for as long as the hold takes to put it back. And
        // for good when the hold is over already: an item gone by the time the
        // list is back leaves it where that item stood.
        return;
      }
      if (scrollerClosedRef.current) {
        // On screen by its strip alone: nothing of the list is shown yet.
        return;
      }
      if (getScroller() === document.scrollingElement) {
        // Where the document opens is the arrival's (see scroll_restoration.js),
        // and a list asks for a place in it through `defaultScrolled`. A box
        // around the list (a popup's body) has no other owner, so the selected
        // item is still centered there.
        return;
      }
      const items = listItems.itemsSignal.peek();
      const firstSelected = items.find((i) => {
        if (i.selected) {
          return true;
        }
        const inputController = getUIStateControllerById(`${i.id}_input`);
        return inputController ? inputController.uiStateSignal.peek() : false;
      });
      if (firstSelected) {
        scrollToItem(firstSelected, {
          event: new CustomEvent("navi_displayed", {
            detail: { originalEvent: openEvent },
          }),
          reason: "scroll to selected",
        });
      } else {
        scrollToItem(items[0], {
          event: new CustomEvent("navi_displayed", {
            detail: { originalEvent: openEvent },
          }),
          reason: "scroll to top (no selected item)",
        });
      }
    },
    [],
  );
  // Watch the best matches of an active search, and scroll to the top when they change.
  // They are the list's first items, as many as the window draws, read at their places
  // and not among the items drawn: the window slides and resizes as the user scrolls,
  // and a scroll changes no match.
  // When search becomes empty, put the list back at the offset (and the render
  // window) it was at when the search started — see docs/scroll.md.

  // NOTE: with a multiselect, an item selected during a search must stay in
  // view as the search is emptied, so the offset from before the search is not
  // put back. A select in a dialog closes it as it selects: there the case does
  // not arise.
  // The first items as the last commit found them, null while nothing is searched.
  const bestMatchesRef = useRef(null);
  const restoreScrollRafRef = useRef(null);
  // The frame reads the list's ref, which an unmount empties.
  useLayoutEffect(() => {
    return () => {
      cancelAnimationFrame(restoreScrollRafRef.current);
    };
  }, []);
  const searchSeenRef = useRef(false);
  useLayoutEffect(() => {
    const listScrollContainerEl = ref.current ? getScroller() : null;
    if (!listScrollContainerEl) {
      return undefined;
    }
    const mounting = !searchSeenRef.current;
    searchSeenRef.current = true;
    if (!searchText) {
      // no search -> try to restore scroll position
      bestMatchesRef.current = null;
      const savedScroll = savedScrollRef.current;
      if (!savedScroll) {
        // nothing to restore
        return undefined;
      }
      savedScrollRef.current = null;
      if (holdStands()) {
        // Held somewhere since the search started — a press, a place given
        // by the caller: the last place the list was sent to is where it
        // stays.
        return undefined;
      }
      debugScroll("Restoring scroll to", savedScroll);
      updateRenderWindow(
        savedScroll.renderWindow.start,
        savedScroll.renderWindow.end,
        "restore scroll window",
      );
      // Tracked in a ref rather than cancelled via this effect's own cleanup:
      // updateRenderWindow above triggers a re-render, which re-runs this
      // effect (it has no dependency array — it needs to reactively poll
      // tracker state on every render) *before* the RAF below fires. That
      // second invocation sees savedScrollRef.current already nulled and
      // bails out early — if the RAF were tied to this invocation's cleanup,
      // it would get cancelled right there with nothing to replace it,
      // silently dropping the scroll restore (renderWindow ends up correct,
      // but scrollTop stays wherever it was, showing blank filler space).
      if (restoreScrollRafRef.current) {
        cancelAnimationFrame(restoreScrollRafRef.current);
      }
      restoreScrollRafRef.current = requestAnimationFrame(() => {
        restoreScrollRafRef.current = null;
        const left = savedScroll.left;
        const top = savedScroll.top;
        // use scrollTo to respect eventual css scroll-behavior: smooth;
        if (!isDebugNoop(debugScroll)) {
          debugScroll(
            `restore scroll: ${getElementSignature(listScrollContainerEl)}.scrollTo({ left: ${left}, top: ${top} })`,
          );
        }
        // The reliable way to restore scroll is to use scrollTop because otherwise we will estimate the item to scroll
        // based on virtual item height which can wrongly restore the scroll.
        // However we have a contract with outside to inside which item is scrolled
        // (used by keyboard nav to enable anchoring the item for list item nav with arrow keys)
        // so we do our best to give that item back: there is none to give when
        // the list has no visible part, and the restore happens all the same.
        const scrollInfo = getScrollInfo({
          scrollValues: savedScroll,
          scrollerEl: listScrollContainerEl,
          listEl: getListEl(),
          listItems,
          virtualItemSizeSignal,
          itemsPerLine: itemsPerLineRef.current,
          renderWindowRef,
          axis: getAxis(),
        });
        listScrollContainerEl.scrollTo({
          left: savedScroll.left,
          top: savedScroll.top,
        });
        const listEl = getListEl();
        dispatchPublicCustomEvent(listEl, "navi_scroll", {
          item: scrollInfo?.item,
          event: new CustomEvent("navi_scroll_restore"),
        });
      });
      return undefined;
    }
    const { start, end } = renderWindowRef.current;
    const bestMatches = listItems.readFirstItems(end - start);
    const bestMatchesBefore = bestMatchesRef.current;
    const changed =
      bestMatchesBefore === null ||
      firstItemsChanged(
        bestMatchesBefore,
        bestMatches,
        listItems.totalSignal.peek(),
      );
    if (bestMatchesBefore) {
      // An item on its way says nothing of who stood there: the name is kept
      // for the one that lands to be compared to.
      for (const match of bestMatches) {
        if (match.name === undefined) {
          match.name = bestMatchesBefore[match.index]?.name;
        }
      }
    }
    bestMatchesRef.current = bestMatches;
    if (!changed) {
      return undefined;
    }
    if (mounting && holdStands()) {
      // A list coming back searched, held where the reader was among these
      // matches (a place kept for its address): they are the matches it left,
      // not a change of them. A change from here on is the search moving the
      // list, which the hold gives way to (see scrollToItem).
      return undefined;
    }
    if (bestMatchesBefore === null && !mounting) {
      // search just started -> save the currently scrolled item id to restore later
      const currentScroll = currentScrollRef.current;
      savedScrollRef.current = currentScroll;
      // A list never shown nor scrolled (inside a closed dialog) has no scroll
      // noted: nothing to put back when the search is emptied.
      if (currentScroll && !isDebugNoop(debugScroll)) {
        debugScroll(
          `Saving scroll: { top: ${currentScroll.top}, renderWindowStart: ${currentScroll.renderWindow.start}, renderWindowEnd: ${currentScroll.renderWindow.end} }`,
        );
      }
    }
    // -> scroll to the top
    const bestMatch = bestMatches.find(({ drawn }) => !drawn || drawn.visible);
    if (bestMatch) {
      const { index, name, drawn } = bestMatch;
      scrollToItem(
        { id: drawn ? drawn.id : name, itemId: name, index },
        {
          event: new CustomEvent("navi_list_top_match_change"),
          reason: "top match changed",
        },
      );
    }
    return undefined;
  });

  // Where the list opens when it has no reason to be anywhere else: at the end
  // for a thread one reads backwards, on a named item when one is coming back
  // to where they were, at the start otherwise.
  //
  // Held until the user takes over rather than done once: where that place is
  // keeps moving while the list is still finding out how many items it has and
  // how tall one is, so landing there once would land next to it. What ends the
  // hold is the list moved by anyone but itself: the user — a wheel, a finger,
  // a key, a hand on the scrollbar — or anything else. A scroll event alone
  // does not say which: the list provokes as many as the user does, so only
  // one landing off the way of the list's own placement ends it (see
  // sendHeldScroll), and a hand reaching for the list without moving it ends
  // nothing.
  const placeWhereHeld = () => {
    if (
      scrolledWanted === "start" ||
      scrolledWanted === undefined ||
      startPlaceRef.current.userTookOver ||
      // The glide is the placement on its way: it hands the list back to the
      // hold where it lands.
      startPlaceRef.current.glide ||
      !ref.current
    ) {
      return;
    }
    if (getListEl().getClientRects().length === 0) {
      // Not laid out (display:none: a closed <details>, a `hidden` box): every
      // item measures 0×0 at the viewport's corner, and placed from there the
      // list would move its scroller — the page, for a list scrolling it — by
      // the offset it is held at, again at every commit. Placed once it shows:
      // its list growing from nothing is a resize (see putTopItemBack), and an
      // ancestor opening says so (see the display effect).
      return;
    }
    if (scrollerClosedRef.current) {
      // Its strip would be scrolled, and the head it shows with it. Placed in
      // the commit its opening causes (see resolveScroller).
      return;
    }
    // Held somewhere while a lifted finger's snap still plays (a `scrolled` a
    // press changed): placed once it is ended.
    if (
      endSnapLeftRunningThen(() => {
        setHoldRequestCount((count) => count + 1);
      })
    ) {
      return;
    }
    if (scrolledWanted === "back_to_start") {
      placeBackAtStart();
      return;
    }
    if (scrolledWanted === "scroller-start") {
      // A position, not an item: nothing to measure, nothing to wait for.
      sendHeldScroll(readScrollerStart(getScroller(), ref.current));
      return;
    }
    if (
      listItems.totalSignal.peek() === 0 ||
      virtualItemSizeSignal.peek() === 0
    ) {
      return;
    }
    // Coming back to a named item: it has to be on screen to be put back where
    // it was — measured, not computed from an estimate, which is what makes
    // the position exact whatever the items in between turn out to weigh. Until
    // it is drawn, the most this can do is aim the window at it.
    const openAt = scrolledWanted;
    if (typeof scrolledWanted === "object" && scrolledWanted.id !== undefined) {
      // Only whoever holds the items can say where that one sits: the list
      // itself knows the items it has drawn, and this one is precisely the one
      // it has not drawn yet.
      const itemIndex = listItems.locateItem(scrolledWanted.id);
      if (itemIndex === null) {
        // Not there yet, but where it stood is drawn already: the item
        // standing in for it at that index (see holdWindow). The list is placed
        // on that one, measured like any other, and the named item takes over
        // where it lands. Without an index nothing stands in for it, and the
        // list stays where it is meanwhile. Held while it can still come: the
        // item is gone only once every run answered its ask by name and the
        // page where it stood is in, both without it. A list no run answered
        // has said nothing yet (declared items come with the app's own data).
        const standInIndex = scrolledWanted.index;
        const hasStandIn = typeof standInIndex === "number";
        if (
          listItems.pagesSignal.peek() === 0 ||
          listItems.namedItemOnItsWay() ||
          (hasStandIn && listItems.itemOnItsWayAt(standInIndex))
        ) {
          if (hasStandIn) {
            placeItem(
              findItemElementAt(getListEl(), standInIndex),
              scrolledWanted.offset || 0,
              scrolledWanted.align,
            );
          }
          return;
        }
        // Gone. Held there by its caller (`scrolled`), the list is held at
        // its fallback instead, `defaultScrolled`: a hold of its own, its
        // window framed there (see holdWindow) and placed there here — the
        // default "start" being the list's start, gone back to when a
        // stand-in moved it. Held there by anything else — where it opens, a
        // press — it stays where the item was looked for.
        let fallback = scrolledFallback;
        if (compareTwoJsValues(fallback, scrolledWanted)) {
          // The fallback names the item gone: nowhere else to go.
          letGo();
          return;
        }
        if (fallback === "start" || fallback === undefined) {
          if (
            scrolled === undefined ||
            scrolled === null ||
            startPlaceRef.current.way === null
          ) {
            letGo();
            return;
          }
          fallback = "back_to_start";
        }
        holdAt(fallback);
        return;
      }
      const { start, end } = renderWindowRef.current;
      if (itemIndex < start || itemIndex >= end) {
        const above = itemsAboveOpening(scrolledWanted, end - start);
        const wantedStart = itemIndex - above < 0 ? 0 : itemIndex - above;
        updateRenderWindow(
          wantedStart,
          wantedStart + (end - start),
          `opening on item ${scrolledWanted.id}`,
        );
        return;
      }
    }
    const scrollerEl = getScroller();
    if (openAt === "end") {
      const total = listItems.totalSignal.peek();
      const { start, end } = renderWindowRef.current;
      if (end < total) {
        // The window was framed before the runs said how many items there are
        // (see holdWindow): the end of the document is the end of a filler.
        // Aimed at the last items first, like a named item.
        const windowSize = end - start;
        const wantedStart = total - windowSize < 0 ? 0 : total - windowSize;
        updateRenderWindow(wantedStart, total, "opening at the end");
        return;
      }
      sendHeldScroll(
        horizontal ? scrollerEl.scrollWidth : scrollerEl.scrollHeight,
      );
      return;
    }
    if (typeof openAt === "number") {
      placeItem(findItemElementAt(getListEl(), openAt), 0);
      return;
    }
    if (typeof openAt === "object") {
      placeItem(
        openAt.id === undefined
          ? findItemElementAt(getListEl(), openAt.index)
          : findItemElement(getListEl(), openAt.id),
        openAt.offset || 0,
        openAt.align,
      );
    }
  };
  // An item is placed by measuring it where it is drawn — named, or at the
  // place a number says — so it lands where it should whatever the items
  // above it weigh, and wherever the list starts in the box that scrolls it.
  // The window frames it from the first commit on (see holdWindow).
  const placeItem = (itemEl, offset, align = "start") => {
    if (!itemEl) {
      return;
    }
    const scrollerEl = getScroller();
    const axis = getAxis();
    // Measured in the scroller's own pixels, the ones a scroll is written in.
    const scale = readScrollerScale(scrollerEl, horizontal);
    const viewportRect = getScrollerViewportRect(scrollerEl);
    const itemRect = itemEl.getBoundingClientRect();
    const viewportSize = axis.size(viewportRect) / scale;
    const itemSize = axis.size(itemRect) / scale;
    const offsetWanted = resolveHeldOffset({
      align,
      offset,
      scrollInset: getItemScrollInset(scrollerEl, itemEl, axis),
      viewportSize,
      itemSize,
    });
    const offsetNow = (axis.start(itemRect) - axis.start(viewportRect)) / scale;
    const scrollNow = axis.readScroll(scrollerEl);
    const delta = offsetNow - offsetWanted;
    if (delta > -0.5 && delta < 0.5) {
      sendHeldScroll(scrollNow);
      return;
    }
    sendHeldScroll(scrollNow + delta);
  };
  // The start of the list, what comes before its first item included, not an
  // item: a box of its own goes to 0. A box the list is further down of also
  // shows what stands above it, the control that asked for this among others, so
  // the list is brought back to the box's start and never sent forward to it.
  const placeBackAtStart = () => {
    const scrollerEl = getScroller();
    if (ref.current.contains(scrollerEl)) {
      sendHeldScroll(0);
      return;
    }
    const axis = getAxis();
    const scale = readScrollerScale(scrollerEl, horizontal);
    const viewportRect = getScrollerViewportRect(scrollerEl);
    const listRect = ref.current.getBoundingClientRect();
    const offsetNow = (axis.start(listRect) - axis.start(viewportRect)) / scale;
    const delta = offsetNow - getItemScrollInset(scrollerEl, ref.current, axis);
    const scrollNow = axis.readScroll(scrollerEl);
    sendHeldScroll(delta < 0 ? scrollNow + delta : scrollNow);
  };
  // Every placement goes through here, the ones that find the list in place
  // too: it keeps the way from where the scroller was to where it is sent,
  // which is how a scroll event tells the hold's own scrolls from anyone
  // else's (see letGoUnlessHeldScroll). The whole way, not just its end: under
  // `scroll-behavior: smooth` the write glides, and every position on the way
  // is the list's until it gets there.
  const sendHeldScroll = (position) => {
    const scrollerEl = getScroller();
    const axis = getAxis();
    const from = axis.readScroll(scrollerEl);
    const max = axis.scrollMax(scrollerEl);
    let to = position;
    if (to > max) {
      to = max;
    }
    if (to < 0) {
      to = 0;
    }
    anchorRef.current = null;
    const place = startPlaceRef.current;
    place.way = { from, to };
    if (to === from) {
      place.arrived = true;
      place.placedAt = to;
      return;
    }
    // Asked to glide, the list glides whatever scroll-behavior says — and
    // never for someone who asked for less motion, whatever scroll-behavior
    // says either.
    if (place.smooth) {
      scrollerEl.scrollTo({
        ...axis.scrollToOptions(to),
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    } else {
      axis.writeScroll(scrollerEl, to);
    }
    // A write that glides leaves the scroller where it was, for now.
    const scrollNow = axis.readScroll(scrollerEl);
    place.placedAt = scrollNow > to - 1 && scrollNow < to + 1 ? to : null;
  };
  useLayoutEffect(placeWhereHeld);
  // A hold asked to glide (--navi-scroll:smooth) writes the scroll itself, a
  // frame at a time. A glide the browser runs is painted where the list has
  // drawn nothing: the window follows a scroll event a frame late at best, and
  // a hold frames it on where it is going — the whole way shows blank, and only
  // where it lands is drawn. Written from the frame, each step's screen is
  // drawn before that frame paints: what the way passes is shown, items or the
  // skeletons of those not fetched, and nothing is asked for them (see
  // holdWindow) — only for where it goes.
  //
  // A way longer than GLIDE_SHOWN_SCREENS screens shows the screens it leaves
  // and the screens it arrives at, and skips its middle at full speed: a
  // hundred screens crossed in under a second are a blur nobody reads as a
  // scroll, and crossed slowly enough to be read, they are a wait. Where it
  // goes is estimated from the room the fillers hold, again at every frame of
  // the arrival; once there, the hold measures the item and places it exactly.
  // A list that snaps snaps every position written to it: the glide's steps
  // are no places to stop (see data-snap in the css). Its own scroll box only,
  // which is the one it snaps.
  const markGliding = (gliding) => {
    if (!ref.current) {
      return;
    }
    const scrollerEl = getScroller();
    if (scrollerEl.classList.contains("navi_list_scroll_container")) {
      scrollerEl.toggleAttribute("navi-list-gliding", gliding);
    }
  };
  const glideStepRef = useRef(null);
  glideStepRef.current = (glide, now) => {
    const place = startPlaceRef.current;
    if (place.glide !== glide) {
      // Ended by whatever let it go (a hand, another place asked for): the step
      // it had asked for is the first to hear it.
      if (!place.glide) {
        markGliding(false);
      }
      return;
    }
    if (!ref.current) {
      place.glide = null;
      return;
    }
    const scrollerEl = getScroller();
    // Every frame of the glide is written here, and nothing else writes the
    // scroller while it runs (the hold's own placements wait for it to land).
    // Found anywhere but where the last frame left it, the scroller was moved
    // by someone else with no input event to say so — a scrollbar dragged in
    // Firefox, the status bar tapped on iOS, find in page, the app's own
    // scrollTo: the scroll is theirs, and so is the list from then on. The
    // browser's scroll anchoring would move it too, but under a glide it
    // never does (measured in Chromium, WebKit and Firefox, the document
    // scrolling or the list's own box). Except while a wheel's momentum is
    // held off the scroller: Chrome scrolls it off the main thread and takes
    // the hold at its next commit, so a step already on its way still lands
    // (wheel_tail.js). The step after it writes the list back on its way.
    if (glide.written !== undefined) {
      const scrollNow = getAxis().readScroll(scrollerEl);
      if (
        (scrollNow < glide.written - 1 || scrollNow > glide.written + 1) &&
        !isWheelTailHeld(scrollerEl)
      ) {
        letGo();
        markGliding(false);
        return;
      }
    }
    // Walked to through every item not drawn on the way (see
    // estimateItemStart): read when it says where the glide is, not while it
    // is still leaving a long way.
    const readTarget = () =>
      stageRef.current === "steady" ? estimateHeldScroll(scrollerEl) : null;
    if (glide.start === null) {
      const target = readTarget();
      if (target === null) {
        // Nothing says yet where that place stands: the hold places the list
        // there itself, the way it opens on a place.
        place.glide = null;
        setHoldRequestCount((count) => count + 1);
        sayHoldChanged();
        return;
      }
      const scrollNow = getAxis().readScroll(scrollerEl);
      const viewportRect = getScrollerViewportRect(scrollerEl);
      const screenSize =
        getAxis().size(viewportRect) /
        readScrollerScale(scrollerEl, horizontal);
      const distance =
        target > scrollNow ? target - scrollNow : scrollNow - target;
      const shownMax = GLIDE_SHOWN_SCREENS * screenSize;
      glide.start = now;
      glide.from = scrollNow;
      glide.target = target;
      glide.skips = distance > shownMax;
      glide.shown = glide.skips ? shownMax : distance;
      // Already there: the hold takes it from this frame.
      glide.duration =
        distance < 1 || screenSize < 1
          ? 0
          : GLIDE_BASE_MS + (GLIDE_MS_PER_SCREEN * glide.shown) / screenSize;
    }
    const elapsed = now - glide.start;
    const t =
      glide.duration > 0 && elapsed < glide.duration
        ? elapsed / glide.duration
        : 1;
    const progress = easeInOutCubic(t);
    const way = glide.shown * progress;
    const arriving = !glide.skips || way >= glide.shown / 2;
    if (arriving && elapsed > 0) {
      const target = readTarget();
      if (target !== null) {
        glide.target = target;
      }
    }
    const goingForward = glide.target > glide.from;
    let position;
    if (!glide.skips) {
      position = glide.from + (glide.target - glide.from) * progress;
    } else if (!arriving) {
      position = goingForward ? glide.from + way : glide.from - way;
    } else {
      const left = glide.shown - way;
      position = goingForward ? glide.target - left : glide.target + left;
    }
    markGliding(t < 1);
    scrollerEl.scrollTo({
      ...getAxis().scrollToOptions(position),
      behavior: "instant",
    });
    glide.written = getAxis().readScroll(scrollerEl);
    // The scroll events these writes cause are the hold's own (see
    // letGoUnlessHeldScroll), and the window keeps its spare on the side the
    // glide goes to.
    place.way = { from: glide.from, to: glide.target };
    place.arrived = false;
    scrollDirectionRef.current = goingForward ? 1 : -1;
    if (t === 1) {
      // Landed: placed exactly by the hold from here on, at once.
      place.glide = null;
      place.smooth = false;
    }
    evaluateWindowRef.current("glide");
    if (t === 1) {
      setHoldRequestCount((count) => count + 1);
      // The glide over is the hold changing: the runs held back their asks
      // for its way (see holdWindow), and the window it lands on can be the
      // one its last step drew, which renders no run.
      sayHoldChanged();
      return;
    }
    requestAnimationFrame((time) => {
      glideStepRef.current(glide, time);
    });
  };
  useLayoutEffect(() => {
    return () => {
      startPlaceRef.current.glide = null;
    };
  }, []);
  // Where the scroll puts the place the list is held on, from what is drawn and
  // the room the fillers hold for the items that are not (see
  // estimateItemStart). Null while nothing can say.
  const estimateHeldScroll = (scrollerEl) => {
    const wanted = startPlaceRef.current.wanted;
    const axis = getAxis();
    const max = axis.scrollMax(scrollerEl);
    if (wanted === "end") {
      return max;
    }
    if (wanted === "scroller-start") {
      return readScrollerStart(scrollerEl, ref.current);
    }
    const held = locateHeldPlace(wanted);
    const total = listItems.totalSignal.peek();
    if (!held || held.index < 0 || held.index >= total) {
      return null;
    }
    const { index, offset, align } = held;
    const itemSize = virtualItemSizeSignal.peek() / itemsPerLineRef.current;
    if (!(itemSize > 0)) {
      return null;
    }
    const listEl = getListEl();
    const roomOf = (itemIndex) => {
      const room = listItems.roomAt(itemIndex);
      return room === undefined ? itemSize : room;
    };
    const geometry = readWindowGeometry(scrollerEl, listEl, axis, roomOf);
    if (!geometry) {
      return null;
    }
    const itemStart = estimateItemStart(geometry.items, index, roomOf);
    const itemEl = findItemElementAt(listEl, index);
    let itemRoom = roomOf(index);
    if (itemEl) {
      itemRoom = axis.size(itemEl.getBoundingClientRect());
    }
    const scale = readScrollerScale(scrollerEl, horizontal);
    const viewportRect = getScrollerViewportRect(scrollerEl);
    const offsetWanted = resolveHeldOffset({
      align,
      offset,
      scrollInset: getItemScrollInset(scrollerEl, itemEl, axis),
      viewportSize: axis.size(viewportRect) / scale,
      itemSize: itemRoom / scale,
    });
    const scrollNow = axis.readScroll(scrollerEl);
    const viewportStart = axis.start(viewportRect);
    const to = scrollNow + (itemStart - viewportStart) / scale - offsetWanted;
    if (to > max) {
      return max;
    }
    if (to < 0) {
      return 0;
    }
    return to;
  };
  // The window leaves its first stage where the list stands once it is placed
  // — tried at every commit until the list is laid out somewhere it can be
  // measured (a closed popup is not) — and a first picture of its own leaves
  // its stage once the browser has painted it: afterPaint rather than an
  // effect, since preact runs a component's pending effects early whenever it
  // renders again, and something always does before a popup has painted.
  const settleWindow = () => {
    const stage = stageRef.current;
    if (stage === "steady") {
      return;
    }
    if (windowAskedRef.current) {
      // The hold has just aimed the window where the list opens — its end, an
      // item it found — and the next commit draws it. Sized now, the window
      // would weigh the items there by the ones drawn here, nowhere near them:
      // the one-line items at the start of a thread opening on its cards.
      return;
    }
    const initialBudget = initialBudgetRef.current;
    if (initialBudget && !paintedRef.current) {
      if (stage === "picture" || scrollerClosedRef.current) {
        // Closed, the box may be about to open, before the paint too (a sheet
        // come back to open): sized on its strip, the picture would drop the
        // items drawn to be measured and build them again.
        return;
      }
      stageRef.current = "picture";
      if (initialBudget.unit === "item") {
        // A count is the picture already.
        return;
      }
      if (!evaluateWindowRef.current("first picture", { force: true })) {
        stageRef.current = stage;
      }
      return;
    }
    stageRef.current = "steady";
    if (!evaluateWindowRef.current("sized on the screen", { force: true })) {
      stageRef.current = stage;
    }
  };
  useLayoutEffect(settleWindow);
  useLayoutEffect(() => {
    if (!initialBudgetRef.current) {
      return undefined;
    }
    return afterPaint(() => {
      paintedRef.current = true;
      settleWindow();
    });
  }, []);
  // Held on an item: where the document, or the box around the list, goes is
  // this list's to say, measured on the item, not the offset in pixels kept for
  // them (see holdScroller). The hold read again: a layout effect of this
  // commit may have let go already (see placeWhereHeld).
  useLayoutEffect(() => {
    if (!heldSomewhere || startPlaceRef.current.userTookOver) {
      return undefined;
    }
    const releaseScrollerHold = holdScroller(getScroller(), routePage, () => {
      placeIfHeldRef.current();
    });
    releaseScrollerHoldRef.current = releaseScrollerHold;
    return () => {
      releaseScrollerHoldRef.current = null;
      releaseScrollerHold();
    };
  }, [heldSomewhere, scrolledWanted, scrollerElResolved]);
  // A page kept while its route transition plays is hidden until it is taken
  // down: nothing of the list can be measured there any more, and its scroller
  // shows the page arriving (see route_page_context.js). So the list lets go of
  // it, and stops answering its resizes and scrolls: measured hidden, every
  // item stands at 0×0, and the top item put back where it was would scroll
  // the page arriving by that item's offset. Kept mounted on purpose, so the
  // listeners stay; what they would do is what ends.
  const pageLeftRef = useRef(false);
  useLayoutEffect(() => {
    if (!routePage) {
      return undefined;
    }
    return routePage.leavingSignal.subscribe((leaving) => {
      pageLeftRef.current = leaving;
      if (leaving) {
        letGo();
      }
    });
  }, []);
  // A parked list is out of the document the same way, until its reveal (see
  // parkedPlaceRef): a list rendered while parked installs its listeners on
  // the scroller again, and the document goes on scrolling — clamped to the
  // fallback, for one.
  const outOfDocument = () =>
    pageLeftRef.current || parkedPlaceRef.current !== null;
  // What to do when the list's own geometry moves under it, kept fresh for the
  // observer below (which is installed once). A held list is placed inside the
  // resize delivery, so the browser paints it where it lands; answers whether
  // it was.
  const onGeometryChangeRef = useRef(null);
  onGeometryChangeRef.current = () => {
    if (!holdStands()) {
      return false;
    }
    settleWindow();
    placeWhereHeld();
    return true;
  };
  // Items that came in at another size than what stood in for them (a
  // skeleton becoming its item) leave the window short of the screen, or past
  // it, and nothing scrolled to say so. So does the screen growing around a
  // list that stays where it is: a window made taller, a phone turned, a sheet
  // growing around the list it scrolls. A held list too: its hold places it
  // but leaves the window to the screen (see holdWindow), and a placement that
  // moves nothing — a document too short to scroll — fires no scroll that
  // would size it. Asked on the next frame, not inside the resize delivery:
  // the window it frames is a render, which resizes what is observed once
  // more, and the browser gives up on the loop ("ResizeObserver loop
  // completed with undelivered notifications").
  const onResizedRef = useRef(null);
  onResizedRef.current = (reason, { closedAtRest }) => {
    settleWindow();
    // The window only grows with its screen: one that shrinks can grow back (a
    // keyboard leaving), and finds its items there. A box closed on the list
    // stays closed: the items it showed are let go of, or each change of the
    // collection would render them for nobody. At rest only: they are still
    // seen leaving until then.
    evaluateWindowRef.current(reason, { force: closedAtRest });
  };
  // The box around a held list changing shape is the hold's to answer too: it
  // places the list again, the way it writes every scroll of its own (see
  // sendHeldScroll) — written any other way, the scroll would read as someone
  // else moving the list, and end the hold.
  const placeIfHeldRef = useRef(null);
  placeIfHeldRef.current = () => {
    if (!holdStands()) {
      return false;
    }
    placeWhereHeld();
    return true;
  };
  useLayoutEffect(() => {
    if (
      scrolledWanted === "start" ||
      scrolledWanted === undefined ||
      !ref.current
    ) {
      return undefined;
    }
    // The user reaching for the list: a wheel, a key, a hand. Heard on the box
    // that scrolls it, which hears everything it contains as well — for a list
    // scrolling the page, every press and key of the page, a tap on a toggle
    // or a letter typed in a field among them. So reaching is not taking over:
    // it marks the scroll that follows as the user's, and that scroll, off the
    // hold's way, ends the hold (see letGoUnlessHeldScroll). Reaching stops a
    // glide, though: a hand on a list moving under it means stop, and the
    // glide's own scrolls would carry it on.
    const scrollerEl = getScroller();
    const reach = (e) => {
      if (e.type === "wheel" && isWheelTailHeld(scrollerEl)) {
        // The momentum of a hand that let go before the press: not reaching.
        return;
      }
      const place = startPlaceRef.current;
      if (place.glide) {
        letGo();
        return;
      }
      place.reachedAt = performance.now();
    };
    const putHandDown = (e) => {
      reach(e);
      startPlaceRef.current.handDown = true;
    };
    const liftHand = () => {
      const place = startPlaceRef.current;
      if (!place.handDown) {
        return;
      }
      place.handDown = false;
      place.reachedAt = performance.now();
    };
    const reachEvents = ["wheel", "keydown"];
    const handDownEvents = ["touchstart", "pointerdown"];
    // Lifted anywhere: a hand that went down on the list can come up off it.
    const handUpEvents = [
      "touchend",
      "touchcancel",
      "pointerup",
      "pointercancel",
    ];
    for (const type of reachEvents) {
      scrollerEl.addEventListener(type, reach, { passive: true });
    }
    for (const type of handDownEvents) {
      scrollerEl.addEventListener(type, putHandDown, { passive: true });
    }
    for (const type of handUpEvents) {
      window.addEventListener(type, liftHand, { passive: true, capture: true });
    }
    return () => {
      for (const type of reachEvents) {
        scrollerEl.removeEventListener(type, reach);
      }
      for (const type of handDownEvents) {
        scrollerEl.removeEventListener(type, putHandDown);
      }
      for (const type of handUpEvents) {
        window.removeEventListener(type, liftHand, { capture: true });
      }
    };
  }, [scrolledWanted, scrollerElResolved]);

  // A reveal still waiting for its item to be drawn (see scrollToItem) is
  // overtaken by the user reaching for the list: the window goes where they
  // take it, and the item may never be drawn — kept, the reveal would leave
  // every later anchor uncaptured (see captureAnchor). Heard in the capture
  // phase, before whatever the reach itself asks: a key that reveals the next
  // item asks after this.
  useLayoutEffect(() => {
    if (!ref.current) {
      return undefined;
    }
    const scrollerEl = getScroller();
    const dropPendingReveal = (e) => {
      if (e.type === "wheel" && isWheelTailHeld(scrollerEl)) {
        return;
      }
      pendingScrollRef.current = null;
    };
    const reachEvents = ["wheel", "keydown", "touchstart", "pointerdown"];
    for (const type of reachEvents) {
      scrollerEl.addEventListener(type, dropPendingReveal, {
        passive: true,
        capture: true,
      });
    }
    return () => {
      for (const type of reachEvents) {
        scrollerEl.removeEventListener(type, dropPendingReveal, {
          capture: true,
        });
      }
    };
  }, [scrollerElResolved]);

  // Where the list is, said the way it can be given back to it: the item at the
  // top of what is on screen, and how far above the fold it sits. An index
  // would not do — items get inserted while a list is being read, and the item
  // one was looking at is then somewhere else.
  const onScrolledChangeRef = useRef(null);
  onScrolledChangeRef.current = onScrolledChange;
  const rememberScrollRef = useRef(false);
  rememberScrollRef.current = rememberScroll;
  // Where the last scroll left the list — the reader's, or one the list wrote.
  // Kept whether anyone asked for it or not: it is what a resize puts back (see
  // putTopItemBack), and where a park holds the list again. Not what the list
  // last said (announcedRef): that is read again whenever the screen is better
  // known, a resize included — and a reading taken after a resize is the very
  // position the resize moved the list to.
  const positionRef = useRef(null);
  // `atStart`: the box that scrolls the list is at its start. The first item is
  // on top there because it is the first, not because the list was read to it
  // (see resolvePlaceToHold).
  const captureListAnchor = (countVisible) => {
    const scrollerEl = getScroller();
    const listEl = getListEl();
    const axis = getAxis();
    const position = captureScrollAnchor({
      scrollerEl,
      listEl,
      items: listItems.visibleItemsSignal.peek(),
      axis,
      countVisible,
    });
    if (position) {
      position.atStart = isAtScrollerStart();
    }
    return position;
  };
  const isAtScrollerStart = () => {
    const scrollerEl = getScroller();
    const scrolledFromStart =
      getAxis().readScroll(scrollerEl) -
      readScrollerStart(scrollerEl, ref.current);
    return scrolledFromStart < 1;
  };
  // Said from where the item lands on its own, and with `visibleCount` and
  // `visibleCountBefore`: the items on screen from that one on and before it,
  // which is what a list given this position back draws first (see ListUI).
  const toScrolledPosition = (position) => {
    const itemEl = findItemElement(getListEl(), position.id);
    return {
      id: position.id,
      index: position.index,
      offset:
        position.offset - getItemScrollInset(getScroller(), itemEl, getAxis()),
      visibleCount: position.visibleCount,
      visibleCountBefore: position.visibleCountBefore,
      atStart: position.atStart,
    };
  };
  // Kept for a return, a position outlives the mount, and an id made up at
  // render does not (see isGeneratedId): asked for by it, the item reads as
  // gone. Its index says where it is.
  const keepPosition = (scrolledNow) => {
    rememberScrollerPosition(
      listIdRef.current,
      isGeneratedId(scrolledNow.id)
        ? { ...scrolledNow, id: undefined }
        : scrolledNow,
    );
  };
  // No item on screen says where the list is: the box that scrolls it shows what
  // stands before or after it. Its start is a place all the same; anywhere else
  // is left to the box's own offset, which the place kept before would override.
  const keepPlaceWithoutItem = () => {
    if (isAtScrollerStart()) {
      rememberScrollerPosition(listIdRef.current, { atStart: true });
      return;
    }
    forgetScrollerPosition(listIdRef.current);
  };
  // A position read at a scroll event is read before the window has drawn what
  // the scroll brought on screen: the items around the top one can still be
  // fillers then, and the items counted are the ones drawn. So it is read
  // again once the screen is better known — a window change on screen, items
  // landing or resizing — and said again when it reads differently (`ifChanged`):
  // the same scroll, the screen said right.
  const announcedRef = useRef(null);
  // A scroll landing past everything drawn (a key sending the list to its end,
  // a hand on the scrollbar) has no item to read a position from: it is said by
  // that re-read, even when it is the first thing the list has to say.
  const reportOwedRef = useRef(false);
  const reportPosition = ({ ifChanged } = {}) => {
    if (!ref.current || scrollerClosedRef.current) {
      return;
    }
    if (ifChanged && !announcedRef.current && !reportOwedRef.current) {
      return;
    }
    const remember = rememberScrollRef.current;
    const onScrolledChange = onScrolledChangeRef.current;
    const position = captureListAnchor(remember || Boolean(onScrolledChange));
    if (!position) {
      if (!ifChanged) {
        reportOwedRef.current = true;
        // The place the scroll left has nothing to read it from yet: the
        // previous one is a place it left.
        positionRef.current = null;
        announcedRef.current = null;
        if (remember && getListEl().getClientRects().length > 0) {
          keepPlaceWithoutItem();
        }
      }
      return;
    }
    // A scroll, or the re-read it was owed: where the scroll left the list. Any
    // other re-read is the same scroll said better, or something else moving
    // the screen — a resize, which is put back from the place before it.
    if (!ifChanged || reportOwedRef.current) {
      positionRef.current = position;
    }
    reportOwedRef.current = false;
    if (!remember && !onScrolledChange) {
      return;
    }
    const scrolledNow = toScrolledPosition(position);
    if (
      ifChanged &&
      announcedRef.current &&
      isSamePosition(scrolledNow, announcedRef.current)
    ) {
      return;
    }
    announcedRef.current = scrolledNow;
    if (remember) {
      keepPosition(scrolledNow);
    }
    if (onScrolledChange) {
      onScrolledChange(scrolledNow);
    }
  };
  // Nothing scrolled, yet what is on screen changed: the list has just been
  // laid out, its items have arrived, one of them grew. A list read where it
  // opened would otherwise come back with nothing kept — opening again as a
  // fresh arrival does, all of its window drawn in the first commit instead of
  // the items that were on screen. Kept, and told to nobody while nobody
  // scrolled; once a position was said, or is owed, it is said again (see
  // reportPosition).
  const rememberPosition = () => {
    if (announcedRef.current || reportOwedRef.current) {
      reportPosition({ ifChanged: true });
      return;
    }
    if (
      !rememberScrollRef.current ||
      !ref.current ||
      scrollerClosedRef.current
    ) {
      return;
    }
    const position = captureListAnchor(true);
    if (position) {
      keepPosition(toScrolledPosition(position));
    }
  };
  // The list's effects going down: at its unmount, or at a Suspense park, which
  // keeps the list and runs every cleanup all the same (see loading_park.js).
  // Nothing of the list can be measured out of the document, so it lets go of
  // whatever held it, says nothing until it is placed again, and keeps where it
  // was — the place it is held at again at the reveal (see parkedPlaceRef).
  // Leaving is the unmount's alone to say (see LeaveWatcher): a park
  // forgets nothing.
  useLayoutEffect(() => {
    return () => {
      const place = startPlaceRef.current;
      const position = positionRef.current;
      let wanted = null;
      if (holdStands()) {
        wanted = place.wanted;
      } else if (position) {
        wanted = toScrolledPosition(position);
      }
      parkedPlaceRef.current = { wanted };
      announcedRef.current = null;
      reportOwedRef.current = false;
      letGo();
    };
  }, []);
  // Said by the list as it unmounts (see LeaveWatcher): it leaves with its
  // page, or alone (see forgetScrollerUnlessPageLeft).
  const onListLeave = () => {
    if (rememberScrollRef.current) {
      forgetScrollerUnlessPageLeft(listIdRef.current);
    }
  };
  useWarnSharedScrollerName(listId, {
    tag: "List",
    remembers: rememberScroll,
    ref,
  });

  // A list that gets narrower rewraps every item it holds, so everything below
  // moves and the reader loses their place — the very thing scrolling a long
  // list is supposed to protect. The item that was at the top goes back to
  // where it was, measured on the new layout.
  useLayoutEffect(() => {
    if (!ref.current) {
      return undefined;
    }
    const scrollerEl = getScroller();
    const listEl = getListEl();
    // Two things resize here, and they call for opposite answers. The LIST
    // growing is its own content settling: only a list holding itself
    // somewhere cares (the end it aims at has moved), and a list the user is
    // reading must not be touched — its items are held still by the anchoring,
    // which this would undo. The SCROLLER resizing is the window around it
    // changing shape, and then the item that was at the top goes back where it
    // was. Either way the window is sized again on the next frame (see
    // onResizedRef).
    let resizedFrame;
    const readClosedSize = () =>
      scrollerClosedRef.current
        ? getAxis().size(getScrollerViewportRect(scrollerEl))
        : null;
    const sizeWindowNextFrame = (reason) => {
      cancelAnimationFrame(resizedFrame);
      const closedSize = readClosedSize();
      resizedFrame = requestAnimationFrame(() => {
        if (outOfDocument()) {
          return;
        }
        onResizedRef.current(reason, {
          // The same size a frame later: neither a hand nor a glide moves it.
          closedAtRest: closedSize !== null && readClosedSize() === closedSize,
        });
      });
    };
    const putTopItemBack = (entries) => {
      const listResized = entries.some((entry) => entry.target === listEl);
      const scrollerResized = entries.some(
        (entry) => entry.target === scrollerEl,
      );
      if (listResized) {
        sizeWindowNextFrame("items resized");
      } else if (scrollerResized) {
        sizeWindowNextFrame("scroller resized");
      }
      if (listResized && onGeometryChangeRef.current()) {
        return;
      }
      if (!scrollerResized) {
        return;
      }
      if (placeIfHeldRef.current()) {
        return;
      }
      const position = positionRef.current;
      if (!position) {
        return;
      }
      const itemEl = findItemElement(getListEl(), position.id);
      if (!itemEl) {
        return;
      }
      const axis = getAxis();
      if (axis.readScroll(scrollerEl) === 0) {
        // At its start, as for the anchoring (see captureAnchor): nothing
        // above the view to put back, and the start is what is held. The
        // window drawing the top items after a scroll there resizes the
        // document's box, and the item read at the scroll — before they were
        // drawn — would be moved to the top edge, past what stands above it.
        return;
      }
      const viewportRect = getScrollerViewportRect(scrollerEl);
      const itemRect = itemEl.getBoundingClientRect();
      const offsetNow = axis.start(itemRect) - axis.start(viewportRect);
      const delta =
        offsetNow -
        resolveOpenOffset(
          position.offset,
          axis.size(viewportRect),
          axis.size(itemRect),
        );
      if (delta > -0.5 && delta < 0.5) {
        return;
      }
      // Not into a scroll it would cut short, as the anchoring's write (see
      // holdAnchorStill). The document's box is the scroller of a list
      // scrolling the page, and it resizes with every item drawn taller than
      // its filler: while the page scrolls, that is at every window move.
      if (
        scrollByUnlessInterrupting(scrollerEl, axis.sign * delta, {
          horizontal,
        })
      ) {
        anchorRef.current = null;
      }
    };
    const observer = new ResizeObserver((entries) => {
      if (outOfDocument()) {
        return;
      }
      // A box that grows may be a box that starts to scroll — the scroller is
      // resolved again before anything is done about the resize, so that a
      // list which has outgrown a bounded ancestor stops holding on to the
      // page.
      resolveScroller();
      // Put back first, from where the last scroll left the list; what is
      // kept and said after is the place it is put back at (see positionRef).
      putTopItemBack(entries);
      rememberPosition();
      // Once the top item is back where it was: that is the place a line of
      // another length has to keep, and putting it back drops any anchor
      // captured before.
      updateItemsPerLineRef.current();
    });
    // Observed on the next frame (as createWatchAfterCheck in @jsenv/dom): a
    // resize that switches the scroller runs this effect again from inside the
    // frame's ResizeObserver deliveries, where an element observed anew — the
    // document's box above all — is skipped and reported as "ResizeObserver
    // loop completed with undelivered notifications". Animation frames run
    // before that step, so a mount is still notified in its own frame.
    const observeFrame = requestAnimationFrame(() => {
      observer.observe(scrollerEl);
      observer.observe(listEl);
    });
    // The document's box is as tall as its content, not as the screen it
    // scrolls: a viewport growing resizes no box the observer could see.
    const screenIsViewport = scrollerEl === document.scrollingElement;
    const onViewportResize = () => {
      sizeWindowNextFrame("screen resized");
    };
    if (screenIsViewport) {
      window.addEventListener("resize", onViewportResize);
    }
    return () => {
      cancelAnimationFrame(observeFrame);
      observer.disconnect();
      if (screenIsViewport) {
        window.removeEventListener("resize", onViewportResize);
      }
      cancelAnimationFrame(resizedFrame);
    };
  }, [scrollerElResolved]);

  // Inserting items above what the user is looking at must not move it by a
  // single pixel. The browser will not do it for us — overflow-anchor gives up
  // on changes it attributes to a scroll, and the fillers resize in the very
  // same commit — so the item at the top of the viewport is measured before the
  // commit and put back at the same offset after it. Asked after every commit
  // of the list, and of a filler, which can resize in a commit of its own (see
  // VirtualFiller).
  const holdAnchorStill = () => {
    const anchor = anchorRef.current;
    if (!anchor || !ref.current || holdStands()) {
      anchorRef.current = null;
      return;
    }
    const items = listItems.visibleItemsSignal.peek();
    const itemNow = items.find((i) => i.itemId === anchor.id);
    if (!itemNow) {
      anchorRef.current = null;
      return;
    }
    const indexShift = itemNow.index - anchor.index;
    if (indexShift !== 0) {
      // The render window addresses items by their place in the collection:
      // items inserted before the anchor renumbered everything after them, so
      // the window must follow or it would frame a different part of the list
      // entirely. The anchor is kept — where it must land does not change —
      // but its index is now the new one, so the commit that follows compares
      // against it and moves on to the scroll correction.
      anchor.index = itemNow.index;
      const { start, end } = renderWindowRef.current;
      const windowSize = end - start;
      const startShifted = start + indexShift;
      let startWanted = startShifted < 0 ? 0 : startShifted;
      const total = listItems.totalSignal.peek();
      // Same normalization as the scroll listener: a window running past the
      // last item slides back instead of framing fewer items than its budget
      // allows — every item that fits in it must stay rendered.
      if (startWanted + windowSize > total) {
        startWanted = total - windowSize;
        if (startWanted < 0) {
          startWanted = 0;
        }
      }
      const endWanted = startWanted + windowSize;
      if (startWanted !== start || endWanted !== end) {
        updateRenderWindow(
          startWanted,
          endWanted,
          `${indexShift} item(s) inserted before the anchored item`,
        );
        return;
      }
    }
    const anchorEl = findItemElement(getListEl(), anchor.id);
    if (!anchorEl) {
      anchorRef.current = null;
      return;
    }
    const scrollerEl = getScroller();
    const axis = getAxis();
    const viewportRect = getScrollerViewportRect(scrollerEl);
    const anchorRect = anchorEl.getBoundingClientRect();
    const offsetNow = axis.start(anchorRect) - axis.start(viewportRect);
    const drift = offsetNow - anchor.offset;
    if (drift > -0.5 && drift < 0.5) {
      // Nothing moved in this commit, or less than the pixel a scroll is
      // written in (as placeItem and putTopItemBack judge it) — which does
      // not mean nothing will: what was captured is a change that has not
      // landed yet (a page merged into a run re-renders the run, and this list
      // a commit later). The anchor is kept until it has something to
      // correct, and dropped the moment the user scrolls, which is the one
      // thing that makes it stale.
      return;
    }
    anchorRef.current = null;
    // Not written into a scroll nobody is looking at: its items are passing
    // by, on their way somewhere the browser takes them (a key, a smooth
    // scrollTo, the status bar, a fling on iOS). The write would stop that
    // scroll short of where it was going. Left alone, the items drawn above
    // push the rest by `drift` while all of it moves, and the scroll lands.
    const scrollBefore = axis.readScroll(scrollerEl);
    if (
      scrollByUnlessInterrupting(scrollerEl, axis.sign * drift, { horizontal })
    ) {
      const scrollAfter = axis.readScroll(scrollerEl);
      if (scrollAfter !== scrollBefore) {
        scrolledByListRef.current = scrollAfter;
      }
    }
  };
  useLayoutEffect(holdAnchorStill);
  // What a filler resizing in a commit of its own asks for (see VirtualFiller):
  // the box that scrolls the list, taken on the geometry the filler makes, and
  // the view put back the way the list keeps it — where the list holds itself,
  // or on the item the anchor captured.
  listItems.fillerResized = () => {
    resolveScroller();
    if (holdStands()) {
      placeWhereHeld();
      return;
    }
    holdAnchorStill();
  };

  // The window the budget asks for around the screen: what is on screen, and
  // the rest of the budget three quarters ahead of the direction the user goes
  // and one quarter behind — the whole of it on one side when the other is the
  // edge of the collection. A budget in items counts each item as one; a
  // budget that is a size ("300px", "150%") weighs each item on screen (see
  // createItemSizeReader), so the same budget holds a few cards or a few dozen
  // one-line items. Which items the screen shows is read off the items drawn
  // either way, not estimated from an average size: items ten times apart in
  // height put the average nowhere near any of them.
  // It moves once what it keeps ahead of the screen has dropped by a screen,
  // or by half of what it keeps there when that is less: re-framed, it holds
  // enough ahead that the next move is a while away, instead of drawing items
  // at every scroll event while the user waits for them, and a move draws
  // about a screen of items, not the whole budget at once. What it keeps
  // behind is judged the same way, for the user turning around.
  // The budget is `after`, or `initial` while the first picture is (see
  // settleWindow). `force` places it whatever it holds, which is how it leaves
  // a stage; `grow` only adds to what it holds (see the "after slide" effect).
  // Answers whether the list could be measured.
  const scrollDirectionRef = useRef(1);
  // The window a slide asked for, until a commit shows it.
  const windowSlidRef = useRef(null);
  const budgetWarnedRef = useRef(false);
  const evaluateWindow = (reason, { force, grow } = {}) => {
    const stage = stageRef.current;
    const renderBudgetNow =
      stage === "picture" ? initialBudgetRef.current : renderBudget;
    if (stage === "first" || renderBudgetNow.unit === "item") {
      if (stage !== "steady") {
        // A count of items is the first commit's, or a first picture of its
        // own: it holds what it was given until the next stage.
        return false;
      }
    }
    const total = listItems.totalSignal.peek();
    if (total === 0 || !ref.current) {
      return false;
    }
    const scrollerEl = getScroller();
    const listEl = getListEl();
    if (!scrollerEl || !listEl) {
      return false;
    }
    // What an item not drawn weighs: its share of a line, which the items side
    // by side on it take together.
    const itemsPerLineNow = itemsPerLineRef.current;
    const itemSize = virtualItemSizeSignal.peek() / itemsPerLineNow;
    // In the room a filler holds, an item is counted at what the filler gives
    // it.
    const fillerSizeOf =
      itemSize > 0
        ? (index) => {
            const room = listItems.roomAt(index);
            return room === undefined ? itemSize : room;
          }
        : null;
    const geometry = readWindowGeometry(
      scrollerEl,
      listEl,
      getAxis(),
      fillerSizeOf,
    );
    if (!geometry) {
      return false;
    }
    const { screenSize, bandFrom, bandTo, items } = geometry;
    const { start, end } = renderWindowRef.current;
    const pixelsOf = createItemSizeReader(items, start, end, itemSize);
    const walkBefore = (from, sizeWanted, sizeOf) => {
      let index = from;
      let size = 0;
      while (index > 0 && size < sizeWanted) {
        index--;
        size += sizeOf(index);
      }
      return { index, sizeLeft: size < sizeWanted ? sizeWanted - size : 0 };
    };
    const walkAfter = (from, sizeWanted, sizeOf) => {
      let index = from;
      let size = 0;
      while (index < total && size < sizeWanted) {
        size += sizeOf(index);
        index++;
      }
      return { index, sizeLeft: size < sizeWanted ? sizeWanted - size : 0 };
    };
    // Which items are on screen. While the list holds itself on an item (see
    // placeWhereHeld), the screen is where that item is going to stand, not
    // where the scroll happens to be while it is placed — items landing,
    // fillers resizing, the placement catching up a commit later: framed on
    // such a moment, the window would be somewhere the screen is not by the
    // time it paints. The screen is then counted from the item, with the room
    // the hold leaves above it, and the list goes forward from there.
    let bandStart;
    let bandEnd;
    let forward;
    const hold = readHold(scrollerEl, listEl, screenSize, total);
    if (hold && hold.atEnd) {
      bandEnd = total;
      bandStart = walkBefore(total, screenSize, pixelsOf).index;
      forward = false;
    } else if (hold) {
      bandStart = walkBefore(hold.index, hold.above, pixelsOf).index;
      bandEnd = walkAfter(hold.index, screenSize - hold.above, pixelsOf).index;
      forward = true;
    } else {
      bandStart = findBandStart(items, bandFrom, fillerSizeOf, total);
      bandEnd =
        bandTo > bandFrom
          ? findBandEnd(items, bandTo, fillerSizeOf, total)
          : bandStart;
      forward = scrollDirectionRef.current > 0;
    }
    if (bandStart > total) {
      bandStart = total;
    }
    if (bandEnd > total) {
      bandEnd = total;
    }
    if (bandEnd < bandStart) {
      bandEnd = bandStart;
    }
    const countsItems = renderBudgetNow.unit === "item";
    const sizeOf = countsItems ? () => 1 : pixelsOf;
    // The screen and the budget in the budget's own unit.
    const screen = countsItems ? bandEnd - bandStart : screenSize;
    const budget =
      renderBudgetNow.unit === "%"
        ? (renderBudgetNow.value / 100) * screenSize
        : renderBudgetNow.value;
    const spare = budget > screen ? budget - screen : 0;
    const behindSize = countsItems ? Math.floor(spare / 4) : spare / 4;
    const aheadSize = spare - behindSize;
    // Said only when the budget holds nothing past the screen: the blank is
    // then certain. Past the screen, whether a fling outruns the window is
    // what the device and the rest of the main thread's work decide, and a
    // number of items cannot tell it — two one-line items are 76 px, two
    // cards a whole screen. That is measured on the list, not guessed here.
    if (
      import.meta.dev &&
      stage === "steady" &&
      !budgetWarnedRef.current &&
      bandEnd > bandStart &&
      spare === 0
    ) {
      budgetWarnedRef.current = true;
      console.warn(
        `List: renderBudget=${renderBudget.value}${renderBudget.unit} holds no more than what the screen shows (${bandEnd - bandStart} items on it): the screen goes blank past it as soon as the list scrolls. Give it more than a screen — "150%" of the box that scrolls it, say.`,
      );
    }
    if (!force) {
      const roomAround = readRoomAround({
        hold,
        items,
        start,
        end,
        bandStart,
        bandEnd,
        bandFrom,
        bandTo,
        countsItems,
        sizeOf,
      });
      if (roomAround) {
        let { roomBefore, roomAfter } = roomAround;
        if (start <= 0) {
          roomBefore = Infinity;
        }
        if (end >= total) {
          roomAfter = Infinity;
        }
        const roomAhead = forward ? roomAfter : roomBefore;
        const roomBehind = forward ? roomBefore : roomAfter;
        // Slid once the room ahead has dropped, from the lookahead it is
        // framed with, by a screen — or by half that lookahead when it is less
        // than two screens, as with a "150%" budget: the slide tops it back up
        // by that much, so what one commit mounts is
        // about a screen, whatever the budget. Waiting until it is nearly
        // used up would mount it all at once: a budget of 100 items with 8 on
        // screen slid with 3 items left ahead and mounted 66 in one commit.
        const aheadDrop = screen < aheadSize / 2 ? screen : aheadSize / 2;
        const behindDrop = screen < behindSize / 2 ? screen : behindSize / 2;
        const aheadNeeded = aheadSize - aheadDrop;
        const behindNeeded = behindSize - behindDrop;
        if (roomAhead >= aheadNeeded && roomBehind >= behindNeeded) {
          return true;
        }
      }
    }
    let newStart;
    let newEnd;
    if (budget <= screen) {
      // A budget the screen alone exceeds is still the budget: it is drawn
      // from the edge the user goes away from, and the rest of the screen
      // stays blank (said once, above). The item that edge cuts through
      // counts for what is on screen of it.
      if (forward && hold && !countsItems) {
        // Held on an item: the screen is that much above it, the rest below.
        newStart = bandStart;
        newEnd = walkAfter(hold.index, budget - hold.above, sizeOf).index;
      } else if (forward) {
        const bandFirst = hold
          ? null
          : items.find((item) => item.index === bandStart);
        const cut =
          !countsItems && bandFirst && bandFirst.from < bandFrom
            ? bandFrom - bandFirst.from
            : 0;
        const after = walkAfter(bandStart, budget + cut, sizeOf);
        newEnd = after.index;
        // What the collection's end leaves of the budget is drawn before the
        // band. A band at that end — a list off screen above it, met at its
        // last item (see readWindowGeometry) — would frame no item at all.
        newStart =
          after.sizeLeft > 0
            ? walkBefore(bandStart, after.sizeLeft, sizeOf).index
            : bandStart;
      } else {
        const bandLast = hold
          ? null
          : items.find((item) => item.index === bandEnd - 1);
        const cut =
          !countsItems && bandLast && bandLast.to > bandTo
            ? bandLast.to - bandTo
            : 0;
        const before = walkBefore(bandEnd, budget + cut, sizeOf);
        newStart = before.index;
        // The same at the collection's start, for a list off screen below it.
        newEnd =
          before.sizeLeft > 0
            ? walkAfter(bandEnd, before.sizeLeft, sizeOf).index
            : bandEnd;
      }
    } else {
      const before = walkBefore(
        bandStart,
        forward ? behindSize : aheadSize,
        sizeOf,
      );
      const after = walkAfter(
        bandEnd,
        (forward ? aheadSize : behindSize) + before.sizeLeft,
        sizeOf,
      );
      newStart =
        after.sizeLeft > 0
          ? walkBefore(before.index, after.sizeLeft, sizeOf).index
          : before.index;
      newEnd = after.index;
    }
    if (grow) {
      if (newStart > start) {
        newStart = start;
      }
      if (newEnd < end) {
        newEnd = end;
      }
    }
    if (newStart === start && newEnd === end) {
      return true;
    }
    windowSlidRef.current = updateRenderWindow(
      newStart,
      newEnd,
      `${reason}: items ${bandStart}-${bandEnd} on screen, going ${forward ? "forward" : "backward"}`,
    );
    return true;
  };
  // The item the list holds itself on, and the room the hold leaves above it
  // (see placeWhereHeld) — `null` once the user took the list over, or while
  // nobody can say where that item stands.
  const readHold = (scrollerEl, listEl, screenSize, total) => {
    const place = startPlaceRef.current;
    const wanted = place.wanted;
    if (
      place.userTookOver ||
      place.glide ||
      wanted === "start" ||
      wanted === undefined
    ) {
      return null;
    }
    if (wanted === "end") {
      return { atEnd: true };
    }
    if (wanted === "scroller-start") {
      // The scroller's first screen: the first item stands below whatever
      // comes before the list in it.
      const axis = getAxis();
      const viewportRect = getScrollerViewportRect(scrollerEl);
      const listRect = listEl.getBoundingClientRect();
      const scrolledFromStart =
        axis.readScroll(scrollerEl) - readScrollerStart(scrollerEl, listEl);
      const listOffsetNow = axis.start(listRect) - axis.start(viewportRect);
      return {
        index: 0,
        above:
          scrolledFromStart * readScrollerScale(scrollerEl, horizontal) +
          listOffsetNow,
      };
    }
    const held = locateHeldPlace(wanted);
    if (!held || held.index < 0 || held.index >= total) {
      return null;
    }
    const { index, offset, align } = held;
    const itemEl = findItemElementAt(listEl, index);
    let itemSize = 0;
    if (itemEl) {
      itemSize = getAxis().size(itemEl.getBoundingClientRect());
    }
    // Not drawn yet, the item weighs nothing and has no inset: centred, it
    // stands half the screen down, which is where it will be put.
    const above = resolveHeldOffset({
      align,
      offset,
      scrollInset: getItemScrollInset(scrollerEl, itemEl, getAxis()),
      viewportSize: screenSize,
      itemSize,
    });
    return { index, above };
  };
  const evaluateWindowRef = useRef(null);
  evaluateWindowRef.current = evaluateWindow;
  // A slide is judged again once its items are laid out: the scroll had moved
  // on while the items were being drawn, or the anchoring of this very commit
  // moved it, and a window that stops short of the screen's edge with no
  // scroll event to come would stay short for good. On the next frame, after
  // the layout this commit's anchoring settles on — except for a first picture
  // (see settleWindow), which is painted once: what its sizing guessed about
  // items it had not drawn yet is measured, and what it fell short of is drawn
  // before the browser paints it. Added to, never taken from: each pass then
  // grows the window, so the passes end by themselves — by the time the
  // screen is covered, at the latest when the collection runs out — however
  // the items resize as their neighbours are drawn. A pass that could also
  // take items away could swing between two windows without end, and nothing
  // is painted while it runs.
  useLayoutEffect(() => {
    if (windowSlidRef.current !== renderWindow) {
      return undefined;
    }
    windowSlidRef.current = null;
    if (stageRef.current === "picture") {
      evaluateWindowRef.current("first picture, measured", { grow: true });
      return undefined;
    }
    const frameId = requestAnimationFrame(() => {
      evaluateWindowRef.current("after slide");
    });
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [renderWindow]);

  // Scroll listener — slides the window as the user scrolls.
  useLayoutEffect(() => {
    const listContainerEl = ref.current;
    if (!listContainerEl) {
      return undefined;
    }
    const scrollerEl = getScroller();
    const onScroll = () => {
      if (outOfDocument()) {
        return;
      }
      // What the box says while a snap is ended is not where it stands (see
      // endSnapLeftRunningThen).
      if (isEndingSnap(scrollerEl)) {
        return;
      }
      // Which way the user is going, read before the position is stored: what
      // the window keeps ahead is ahead of this.
      const previousScroll = currentScrollRef.current;
      if (previousScroll) {
        const delta =
          getAxis().readScroll(scrollerEl) - previousScroll.position;
        if (delta > 0) {
          scrollDirectionRef.current = 1;
        } else if (delta < 0) {
          scrollDirectionRef.current = -1;
        }
      }
      updateCurrentScroll();
      // Where the user is now is where things must be held from now on.
      anchorRef.current = null;
      const scrolledByList = scrolledByListRef.current;
      scrolledByListRef.current = null;
      if (
        scrolledByList !== null &&
        getAxis().readScroll(scrollerEl) === scrolledByList
      ) {
        // The window stays where it is — the position it would be re-derived
        // from was chosen to keep the items still — but where the list is has
        // genuinely changed, and whoever keeps that position must hear it.
        reportPosition();
        return;
      }
      if (scrollerClosedRef.current) {
        startAgainIfSentBackRef.current();
        return;
      }
      letGoUnlessHeldScroll();
      reportPosition();
      evaluateWindowRef.current("scroll");
    };
    // A scroll the hold did not write is someone else moving the list, which
    // ends the hold: the user's, right after they reached for the list (see
    // the reach listeners), and the ones that come with no input event at all —
    // the status bar tap on iOS, find in page, a script. Those only once the
    // list has stood where it holds itself, though. Until then the page is
    // still settling around it, and what that moves (a document still too
    // short for the offset clamps it) the hold puts back at its next commit.
    const letGoUnlessHeldScroll = () => {
      const place = startPlaceRef.current;
      if (
        place.userTookOver ||
        place.wanted === "start" ||
        place.wanted === undefined
      ) {
        return;
      }
      const way = place.way;
      const position = getAxis().readScroll(scrollerEl);
      const placedAt = place.placedAt;
      if (
        placedAt !== null &&
        isWheelTailHeld(scrollerEl) &&
        (position < placedAt - 1 || position > placedAt + 1)
      ) {
        // A step of a wheel's momentum that landed after the placement, the
        // hold on the wheel not taken yet (wheel_tail.js): nobody's scroll.
        sendHeldScroll(placedAt);
        return;
      }
      if (way && position > way.to - 1 && position < way.to + 1) {
        // From then on only that place is the list's, or a scroll back the
        // way it came would pass for its own.
        place.way = { from: way.to, to: way.to };
        place.arrived = true;
        return;
      }
      const reaching =
        place.handDown || performance.now() - place.reachedAt < REACH_SCROLL_MS;
      if (!way) {
        // Nothing written yet (the item not drawn, nothing standing in for
        // it): a scroll the user reached for is theirs.
        if (reaching) {
          letGo();
        }
        return;
      }
      if (!place.arrived && !reaching) {
        return;
      }
      const low = way.from < way.to ? way.from : way.to;
      const high = way.from < way.to ? way.to : way.from;
      if (position < low - 1 || position > high + 1) {
        letGo();
      }
    };
    // A page-level scroller does not emit "scroll" on the element itself
    // (document.scrollingElement); the document does.
    const scrollEventTarget =
      scrollerEl === document.scrollingElement ? document : scrollerEl;
    scrollEventTarget.addEventListener("scroll", onScroll, {
      passive: true,
    });
    return () => {
      scrollEventTarget.removeEventListener("scroll", onScroll);
    };
  }, [scrollerElResolved]);

  holdWindow();
  // Whatever was asked for until now is what this render draws.
  const windowWasAsked = windowAskedRef.current;
  windowAskedRef.current = false;
  const { start: windowStart, end: windowEnd } = renderWindowRef.current;
  useLayoutEffect(() => {
    reportPosition({ ifChanged: true });
  }, [windowStart, windowEnd]);
  // What the runs draw: the window widened to whole lines. The window itself
  // moves an item at a time, and a grid lays the first item drawn in its first
  // column — started anywhere but on a line, every item drawn would sit in the
  // column of another. Started on one, an item is in the column its place says
  // whatever the window frames. The same object while the numbers hold, so the
  // runs are not told about a window that did not move — except after a window
  // was asked for: a run waiting for it to ask (see useRequestMissing) must be
  // told, even when the window framed comes back to the same numbers.
  const windowDrawnRef = useRef(null);
  const drawnStart = windowStart - (windowStart % itemsPerLine);
  const endPastLine = windowEnd % itemsPerLine;
  const drawnEnd =
    endPastLine === 0 ? windowEnd : windowEnd + itemsPerLine - endPastLine;
  let windowDrawn = windowDrawnRef.current;
  if (
    !windowDrawn ||
    windowWasAsked ||
    windowDrawn.start !== drawnStart ||
    windowDrawn.end !== drawnEnd ||
    windowDrawn.itemsPerLine !== itemsPerLine
  ) {
    windowDrawn = { start: drawnStart, end: drawnEnd, itemsPerLine };
    windowDrawnRef.current = windowDrawn;
  }
  return {
    virtualItemSizeSignal,
    renderWindow: windowDrawn,
    pendingScrollRef,
    scrollToItem,
    holdAt,
    captureAnchor,
    onListLeave,
  };
};
// Whether the list's first items are others than they were (see readFirstItems
// in list_items.js): another item at a place, none where there was one, or the
// search making something else of the same item. Judged on what both readings
// know. A place only one of them reaches, an item on its way, what an item not
// drawn would say of itself: none of these is a change, or scrolling would make
// one.
const firstItemsChanged = (before, now, total) => {
  let someNamedBefore = false;
  for (const { index, name, drawn } of before) {
    if (name === undefined) {
      continue;
    }
    someNamedBefore = true;
    if (index >= total) {
      return true;
    }
    if (index >= now.length) {
      return false;
    }
    const itemNow = now[index];
    if (itemNow.name === undefined) {
      continue;
    }
    if (itemNow.name !== name) {
      return true;
    }
    const drawnNow = itemNow.drawn;
    if (
      drawn &&
      drawnNow &&
      (drawnNow.id !== drawn.id ||
        drawnNow.visible !== drawn.visible ||
        drawnNow.score !== drawn.score)
    ) {
      return true;
    }
  }
  // The first matches to come, after none.
  return !someNamedBefore && now.some(({ name }) => name !== undefined);
};
// The axis a list scrolls along, read from where its flow starts: downward, or
// along the inline direction — rightward, or leftward under `direction: rtl`,
// where an item further on stands further left and scrollLeft runs from 0 down
// to negative values. Every position the list reads or writes goes through
// one, so that whichever way the list runs, a position grows with the index, a
// scroll offset runs from 0 at the start, and "start" is the side its first
// item stands on: read in screen pixels, a list running leftward has items of
// negative size, a band search running backwards and a hold pinned at its
// start. The box that scrolls the list is taken to run the same way, which it
// does unless a `dir` is set between the two.
const VERTICAL_AXIS = {
  horizontal: false,
  name: "y",
  sign: 1,
  start: (rect) => rect.top,
  end: (rect) => rect.bottom,
  size: (rect) => rect.height,
  readScroll: (scrollerEl) => scrollerEl.scrollTop,
  // A position kept as the scroller gave it ({ left, top }).
  scrollOf: (scrollValues) => scrollValues.top,
  scrollMax: (scrollerEl) => scrollerEl.scrollHeight - scrollerEl.clientHeight,
  scrollToOptions: (position) => ({ top: position }),
  writeScroll: (scrollerEl, position) => {
    scrollerEl.scrollTop = position;
  },
  // Where the padding box of a box starts, and the room its content runs on.
  paddingBoxStart: (boxEl, boxRect) => boxRect.top + boxEl.clientTop,
  clientSize: (boxEl) => boxEl.clientHeight,
  scrollSize: (boxEl) => boxEl.scrollHeight,
  gap: "rowGap",
  borderStart: "borderTopWidth",
  paddingStart: "paddingTop",
  paddingEnd: "paddingBottom",
  marginStart: "marginTop",
  marginEnd: "marginBottom",
  scrollPaddingStart: "scrollPaddingTop",
  scrollMarginStart: "scrollMarginTop",
};
const createInlineAxis = (rtl) => {
  const sign = rtl ? -1 : 1;
  return {
    horizontal: true,
    name: "x",
    sign,
    start: rtl ? (rect) => -rect.right : (rect) => rect.left,
    end: rtl ? (rect) => -rect.left : (rect) => rect.right,
    size: (rect) => rect.width,
    readScroll: (scrollerEl) => sign * scrollerEl.scrollLeft,
    scrollOf: (scrollValues) => sign * scrollValues.left,
    scrollMax: (scrollerEl) => scrollerEl.scrollWidth - scrollerEl.clientWidth,
    scrollToOptions: (position) => ({ left: sign * position }),
    writeScroll: (scrollerEl, position) => {
      scrollerEl.scrollLeft = sign * position;
    },
    paddingBoxStart: rtl
      ? (boxEl, boxRect) =>
          -(boxRect.left + boxEl.clientLeft + boxEl.clientWidth)
      : (boxEl, boxRect) => boxRect.left + boxEl.clientLeft,
    clientSize: (boxEl) => boxEl.clientWidth,
    scrollSize: (boxEl) => boxEl.scrollWidth,
    gap: "columnGap",
    borderStart: rtl ? "borderRightWidth" : "borderLeftWidth",
    paddingStart: rtl ? "paddingRight" : "paddingLeft",
    paddingEnd: rtl ? "paddingLeft" : "paddingRight",
    marginStart: rtl ? "marginRight" : "marginLeft",
    marginEnd: rtl ? "marginLeft" : "marginRight",
    scrollPaddingStart: rtl ? "scrollPaddingRight" : "scrollPaddingLeft",
    scrollMarginStart: rtl ? "scrollMarginRight" : "scrollMarginLeft",
  };
};
const INLINE_AXIS = createInlineAxis(false);
const INLINE_AXIS_RTL = createInlineAxis(true);
const readListAxis = (listContainerEl, horizontal) => {
  if (!horizontal) {
    return VERTICAL_AXIS;
  }
  return getComputedStyle(listContainerEl).direction === "rtl"
    ? INLINE_AXIS_RTL
    : INLINE_AXIS;
};
// A scroller drawn under a transform (a popup scaling in from its trigger)
// shows a rect of another size than the box it scrolls: the ratio of the two
// turns what the screen measures into the scroller's own pixels. A rounding
// of the box's size is not a scale.
const readScrollerScale = (scrollerEl, horizontal) => {
  if (scrollerEl === document.scrollingElement) {
    return 1;
  }
  const rect = scrollerEl.getBoundingClientRect();
  return horizontal
    ? scaleOfShownSize(rect.width, scrollerEl.offsetWidth)
    : scaleOfShownSize(rect.height, scrollerEl.offsetHeight);
};
const scaleOfShownSize = (shownSize, size) => {
  if (!size) {
    return 1;
  }
  const scale = shownSize / size;
  if (!scale || (scale > 0.99 && scale < 1.01)) {
    return 1;
  }
  return scale;
};
// The band of the scroller the user actually sees: inside its borders, short
// of its scrollbars, where what it scrolls shows. A page-level scroller is the
// viewport itself — its own box is the whole document, which says nothing
// about what is on screen.
const getScrollerViewportRect = (scrollerEl) => {
  if (scrollerEl === document.scrollingElement) {
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    return { top: 0, left: 0, right: width, bottom: height, width, height };
  }
  const rect = scrollerEl.getBoundingClientRect();
  const scaleX = scaleOfShownSize(rect.width, scrollerEl.offsetWidth);
  const scaleY = scaleOfShownSize(rect.height, scrollerEl.offsetHeight);
  const left = rect.left + scrollerEl.clientLeft * scaleX;
  const top = rect.top + scrollerEl.clientTop * scaleY;
  const width = scrollerEl.clientWidth * scaleX;
  const height = scrollerEl.clientHeight * scaleY;
  return {
    top,
    left,
    right: left + width,
    bottom: top + height,
    width,
    height,
  };
};
// The tracks a grid resolved its template to, as its computed
// grid-template-columns lists them once laid out: "150px 150px [end] 150px".
// Not laid out (a closed popup), that is the template as written, which says
// nothing yet under auto-fill: `null`.
const readItemsPerLine = (listEl) => {
  const tracks = getComputedStyle(listEl).gridTemplateColumns;
  if (tracks === "none" || tracks.includes("(")) {
    return null;
  }
  const sizes = tracks.replace(/\[[^\]]*\]/g, " ").trim();
  if (!sizes) {
    return null;
  }
  return sizes.split(/\s+/).length;
};
// A window that cannot move is the one failure of a virtualized list that
// looks like nothing: the items outside it are fillers holding their room, so
// the list simply ends on blank space, at exactly the height of the items never
// drawn. It happens when the box the window follows (see getScrollerEl) scrolls
// nothing — a list given no height of its own inside an ancestor that clips
// instead of scrolling — and there is no event missing to notice it by.
const useStuckWindowWarning = ({
  ref,
  getListEl,
  getScroller,
  renderWindowRef,
  windowLeavesItemsOut,
  totalSignal,
  virtualItemSizeSignal,
  getAxis,
}) => {
  const doneRef = useRef(false);
  // Asked at each commit, not subscribed to: this reports a geometry, and a
  // commit is when there is a new one to look at. Read on the next frame, once
  // what a commit of the list causes below it has landed — the fillers taking
  // a new item size in a commit of their own (see VirtualFiller), the items a
  // run takes in: read before, the list can stand short of the room it holds.
  useLayoutEffect(() => {
    if (!import.meta.dev || doneRef.current) {
      return undefined;
    }
    const frame = requestAnimationFrame(() => {
      if (!ref.current) {
        return;
      }
      if (!windowLeavesItemsOut() || !virtualItemSizeSignal.peek()) {
        // Nothing is held outside the window yet, or the room it takes is not
        // measured: there is no blank tail to report.
        return;
      }
      // Measured as the window's evaluation measures it (see evaluateWindow).
      const scrollerEl = getScroller();
      const axis = getAxis();
      const viewportRect = getScrollerViewportRect(scrollerEl);
      const viewportSize = axis.size(viewportRect);
      if (!viewportSize) {
        // Not on screen — a list inside a closed popup, a parked subtree.
        return;
      }
      if (isUnderClosedAncestor(ref.current)) {
        // Closed with part of it still on screen — a collapsed BottomSheet
        // showing its head: what keeps the items out of view is the ancestor,
        // and what scrolls the list is known once it opens (see
        // resolveScroller). A list still stuck then warns at its next commit.
        return;
      }
      if (canScrollerScroll(scrollerEl, axis.name)) {
        return;
      }
      // Scrolling nothing, the box keeps out of reach only the items past what
      // it shows. A list standing whole on the window's screen is one the
      // window covers at its next evaluation: an item added in this commit is
      // drawn on the resize it causes (see onResizedRef), after this
      // check.
      const listEl = getListEl();
      if (!listEl) {
        return;
      }
      const screen = readWindowScreen(scrollerEl, axis);
      const listRect = listEl.getBoundingClientRect();
      const listFrom = axis.start(listRect);
      const listTo = axis.end(listRect);
      // A pixel of slack, like canScroll.
      if (listFrom > screen.from - 1 && listTo < screen.to + 1) {
        return;
      }
      doneRef.current = true;
      const { start, end } = renderWindowRef.current;
      console.warn(
        `<List> draws ${end - start} of ${totalSignal.peek()} items and holds the room of the others, and the box its render window follows, ${getElementSignature(
          scrollerEl,
        )}, scrolls nothing: the window never moves and those items stay blank. Give the list a bounded height so its own scroll box scrolls, or name the box that scrolls it with scroller="parent" / "document" / {element}.`,
        { list: ref.current, scroller: scrollerEl },
      );
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  });
};
const isUnderClosedAncestor = (element) => {
  let ancestor = closestOpenableAncestor(element);
  while (ancestor) {
    // A trigger (a picker's root) names in aria-controls the popup its
    // aria-expanded speaks for: closed, it keeps its own subtree on screen
    // (see isDisplayedDespiteClosedAncestor).
    if (!isAncestorOpen(ancestor) && !ancestor.hasAttribute("aria-controls")) {
      return true;
    }
    ancestor = closestOpenableAncestor(ancestor);
  }
  return false;
};
// canScroll reads the declared overflow, which the root element answers
// "visible" to however much the page scrolls.
const canScrollerScroll = (scrollerEl, axis) => {
  if (isWheelTailHeld(scrollerEl)) {
    // Hidden for the length of a wheel's tail only (wheel_tail.js).
    return true;
  }
  if (scrollerEl !== document.scrollingElement) {
    return canScroll(scrollerEl, axis);
  }
  const scrollSize =
    axis === "x" ? scrollerEl.scrollWidth : scrollerEl.scrollHeight;
  const clientSize =
    axis === "x" ? scrollerEl.clientWidth : scrollerEl.clientHeight;
  return scrollSize - clientSize > 1;
};
// What a sticky part of the list sticks to is the nearest scroll container in
// the DOM; `scroller` has no say in it. A list scrolled by a box around it can
// therefore have its group labels and its header stuck to a wrapper between
// the two that never scrolls along that axis — and pushed down by that
// wrapper's scroll-padding on top of it. The usual culprit is a wrapper
// carrying `overflow-x: auto`: to keep the document from overflowing
// horizontally on mobile, where `overflow-x: clip` keeps that guarantee without
// making a scroll container, or to let a wide table scroll sideways, where the
// header cannot stick to both boxes.
const STICKY_LIST_PART_SELECTOR = `.navi_list_item_header, .navi_list_item_footer, .navi_list_item_group:not([data-label-in-flow]) > .navi_list_item_group_label`;
const useStickyScrollportWarning = (ref, scroller, getScroller, horizontal) => {
  const doneRef = useRef(false);
  useLayoutEffect(() => {
    if (!import.meta.dev || doneRef.current) {
      return;
    }
    const scrollerNamed = scroller && typeof scroller === "object";
    if (scroller !== "document" && scroller !== "parent" && !scrollerNamed) {
      // The list scrolls itself: its sticky parts stick to its own box.
      return;
    }
    if (scrollerNamed && !(scroller.nodeType === 1 || scroller.current)) {
      // The ref is not set yet: the box that scrolls is not known.
      return;
    }
    const listContainerEl = ref.current;
    if (!listContainerEl) {
      return;
    }
    const scrollerEl = getScroller();
    if (
      scroller === "parent" &&
      scrollerEl !== document.scrollingElement &&
      !canScroll(scrollerEl, horizontal ? "x" : "y")
    ) {
      // Measured: until the box around scrolls, which one it is is not known.
      return;
    }
    const scrollportEl = findScrollportEl(listContainerEl);
    if ((scrollportEl || document.scrollingElement) === scrollerEl) {
      doneRef.current = true;
      return;
    }
    // Groups arrive with the items: nothing sticky yet only means "not yet".
    const stickyEl = listContainerEl.querySelector(STICKY_LIST_PART_SELECTOR);
    if (!stickyEl) {
      return;
    }
    doneRef.current = true;
    const scrolledBy =
      scrollerEl === document.scrollingElement
        ? "the page"
        : getElementSignature(scrollerEl);
    console.warn(
      `<List> is scrolled by ${scrolledBy}, but it is inside ${getElementSignature(
        scrollportEl,
      )}, a scroll container closer to it: its sticky header and group labels stick to that box instead. A box there to clip: give it "overflow: clip", which clips without creating a scroll container. A box that scrolls the list: name it, scroller={element}. A box there to scroll a wide list sideways: the sticky parts cannot stick to both boxes — let ${scrolledBy} scroll sideways too, or keep the header at the top of the list.`,
      {
        list: listContainerEl,
        scroller: scrollerEl,
        scrollport: scrollportEl,
        sticky: stickyEl,
      },
    );
  });
};
// A list has one header: the item that caps it — the line of column titles
// over a table —
// and the box the list measures to keep the others from scrolling under it. A
// second one takes that same place, so both sit at the capped edge before
// every item and the items declared between them read as belonging to the last:
// a title meant to open a run of items ends up titling nothing. That title is a
// group label, which is why this points at List.Group rather than at the
// stacking.
const useDuplicateHeaderWarning = (ref) => {
  const doneRef = useRef(false);
  useLayoutEffect(() => {
    if (!import.meta.dev || doneRef.current) {
      return;
    }
    const listContainerEl = ref.current;
    if (!listContainerEl) {
      return;
    }
    const headerEls = listContainerEl.querySelectorAll(
      ".navi_list_item_header",
    );
    if (headerEls.length < 2) {
      return;
    }
    doneRef.current = true;
    console.warn(
      `<List> has ${headerEls.length} items carrying "header", and a list has one: they all stick to the edge it caps, before every item, and the items declared between them read as belonging to the last one. A title standing over a run of items is a group: <List.Group label="...">{items}</List.Group>.`,
      { list: listContainerEl, headers: [...headerEls] },
    );
  });
};

/**
 * "Am I stuck?" — the question a `position: sticky` element cannot ask about
 * itself. There is no selector for it, and `scroll-state(stuck: top)` does not
 * answer it either: that query styles a container's DESCENDANTS, so a part
 * cannot read its own stuck state, which is exactly the one a background, a
 * shadow or a stacking order has to depend on.
 *
 * So the list says it, on the three parts it makes sticky: `navi-stuck` while a
 * part stands away from its place in the flow — held at the edge it sticks to
 * while what is under it scrolls — and gone while it is where the flow puts it.
 * Not "at the edge": a header at the top of a list that has not scrolled is AT
 * that edge, and at its place in the flow too, with nothing passing under it.
 * The list is the right place for it because it is the only one that knows
 * WHICH box its parts stick to — an app writing this outside would listen to
 * the window and be right only for `scroller="document"` (see getScrollerEl,
 * and useStickyScrollportWarning for the case where even the list is wrong
 * about it: a scroll container between the two, which dev mode reports).
 *
 * What reads it is navi's own z-index rule first (see --list-*-z-index above:
 * the sticky band is for a part with something scrolling under it, not for a
 * block at rest in the flow), and an app second, for anything it wants to say
 * about a part being stuck.
 */
// Fractional layout is the rule, not the exception — zoom, screen density, a
// scroller at a half-pixel offset. A part at its place in the flow can render
// a fraction away from it, and without this slack it reads as stuck: a bug
// that shows up on one machine and not the next.
const STUCK_SLACK = 1;
// Whether a part stands away from its place in the flow. Each part has one the
// box holding it decides: the header comes first in the list (order: -2), a
// group label first in its group, the footer last in the list (order: 2). So
// its place is that box's content edge, less its own margin — what sticky can
// only move it away from: the edge the list scrolls FROM for the header and a
// group label, the one it scrolls toward for the footer. A box that is itself
// the scroller holds its content where its scroll offset puts it.
const readPartStuck = (partEl, scrollerEl, axis) => {
  const boxEl = partEl.parentElement;
  const boxRect = boxEl.getBoundingClientRect();
  const boxStyle = getComputedStyle(boxEl);
  const partStyle = getComputedStyle(partEl);
  const partRect = partEl.getBoundingClientRect();
  const scrolls = boxEl === scrollerEl;
  const lengthOf = (value) => parseFloat(value) || 0;
  const contentStart =
    axis.paddingBoxStart(boxEl, boxRect) -
    (scrolls ? axis.readScroll(boxEl) : 0);
  if (!partEl.classList.contains("navi_list_item_footer")) {
    const flowStart =
      contentStart +
      lengthOf(boxStyle[axis.paddingStart]) +
      lengthOf(partStyle[axis.marginStart]);
    return axis.start(partRect) - flowStart > STUCK_SLACK;
  }
  const flowEnd =
    contentStart +
    (scrolls ? axis.scrollSize(boxEl) : axis.clientSize(boxEl)) -
    lengthOf(boxStyle[axis.paddingEnd]) -
    lengthOf(partStyle[axis.marginEnd]);
  return flowEnd - axis.end(partRect) > STUCK_SLACK;
};
const useStuckStickyParts = (ref, getScroller, scrollerElResolved, getAxis) => {
  // Rewritten on every render so the listeners below, registered once per
  // scroller, always run against the current geometry.
  const updateRef = useRef(null);
  updateRef.current = () => {
    const listContainerEl = ref.current;
    if (!listContainerEl) {
      return;
    }
    // This list's own parts: a list nested in one of its items answers for
    // its parts, against its own scroller.
    const partEls = [];
    for (const partEl of listContainerEl.querySelectorAll(
      STICKY_LIST_PART_SELECTOR,
    )) {
      if (partEl.closest(".navi_list_container") === listContainerEl) {
        partEls.push(partEl);
      }
    }
    if (partEls.length === 0) {
      return;
    }
    const scrollerEl = getScroller();
    if (!scrollerEl) {
      return;
    }
    // One reading per RENDERED part: virtualization already bounds how many of
    // them exist, which is what keeps this affordable on every scroll event.
    // Every part read before any is written: an attribute written is a style
    // the next reading would have to resolve again.
    const axis = getAxis();
    const stuckList = partEls.map((partEl) =>
      readPartStuck(partEl, scrollerEl, axis),
    );
    partEls.forEach((partEl, index) => {
      partEl.toggleAttribute("navi-stuck", stuckList[index]);
    });
  };

  // Every commit, because a virtualized list changes which parts exist without
  // anything scrolling: group labels enter and leave the DOM as the window
  // moves, and one that arrives already at the edge has never been measured.
  useLayoutEffect(() => {
    updateRef.current();
  });

  // Synchronously, not on a rAF: scroll events are dispatched while the frame
  // is being put together, so the attribute lands in the same paint as the
  // scroll that caused it. A frame late is a frame of flicker.
  const update = () => {
    updateRef.current();
  };
  useLayoutEffect(() => {
    if (!ref.current) {
      return undefined;
    }
    // A page-level scroller does not emit "scroll" on the element itself
    // (document.scrollingElement); the document does.
    const scrollerEl = getScroller();
    const scrollEventTarget =
      !scrollerEl || scrollerEl === document.scrollingElement
        ? document
        : scrollerEl;
    scrollEventTarget.addEventListener("scroll", update, { passive: true });
    return () => {
      scrollEventTarget.removeEventListener("scroll", update);
    };
  }, [scrollerElResolved]);
  // Not tied to the scroller, which can change from inside a resize delivery
  // (see resolveScroller): an observer made again there observes the list
  // where the browser skips it ("ResizeObserver loop completed with
  // undelivered notifications").
  useLayoutEffect(() => {
    const listContainerEl = ref.current;
    if (!listContainerEl) {
      return undefined;
    }
    window.addEventListener("resize", update);
    // The list growing under a scroller that has not moved — items loaded by
    // scroll, a group unfolding — changes which parts sit at an edge.
    const observer = new ResizeObserver(update);
    observer.observe(listContainerEl);
    return () => {
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, []);
};

// Anything but visible and clip makes a scroll container, hidden included.
const isScrollportOverflow = (overflow) =>
  overflow !== "visible" && overflow !== "clip";
const findScrollportEl = (el) => {
  const { documentElement, body } = document;
  let ancestor = el.parentElement;
  while (ancestor && ancestor !== documentElement) {
    const { overflowX, overflowY } = getComputedStyle(ancestor);
    if (isScrollportOverflow(overflowX) || isScrollportOverflow(overflowY)) {
      // <body> keeps its overflow for itself only when <html> declares one of
      // its own; otherwise it hands it to the viewport, which is the page.
      if (ancestor === body) {
        const rootStyle = getComputedStyle(documentElement);
        if (
          !isScrollportOverflow(rootStyle.overflowX) &&
          !isScrollportOverflow(rootStyle.overflowY)
        ) {
          return null;
        }
      }
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
  return null;
};

// The CSS needs to tell "the page scrolls me" from "some box around me
// scrolls me": only the first one sticks to the viewport, where the fixed bars
// are.
const getScrollerAttribute = (scroller) => {
  if (scroller === "self") {
    return undefined;
  }
  if (scroller === "document") {
    return "document";
  }
  return "parent";
};

// A radius asked for explicitly is kept: a borderless list painting a
// background of its own may want that surface rounded (the items are not
// clipped to it, see the frame's CSS).
const isBorderless = ({ border, borderWidth, borderRadius }) => {
  if (borderRadius !== undefined) {
    return false;
  }
  if (borderWidth !== undefined) {
    return parseFloat(borderWidth) === 0;
  }
  if (border === undefined) {
    return false;
  }
  return border === "none" || parseFloat(border) === 0;
};

// overflow lands as an inline style on the inner scroll element, which is
// enough for every value but "visible": that one only means anything once the
// frame around it stops clipping too. Reading the per-axis props over the
// shorthand mirrors how CSS itself resolves them.
const getOverflowVisibleAttribute = (overflow, overflowX, overflowY) => {
  const x = overflowX === undefined ? overflow : overflowX;
  const y = overflowY === undefined ? overflow : overflowY;
  const xVisible = x === "visible";
  const yVisible = y === "visible";
  if (xVisible && yVisible) {
    return "both";
  }
  if (xVisible) {
    return "x";
  }
  if (yVisible) {
    return "y";
  }
  return undefined;
};

// Which box the render window follows, and which box a scroll position is read
// from and written to. The list's own scroll box by default — but "self" is a
// promise about geometry, not a fact: a box given no height of its own is
// exactly as tall as its items and scrolls nothing, so what shows the list is
// then the scroll box around it. Which box that is can only be measured, and a
// measurement holds for the geometry it was taken on — see resolveScroller in
// useListScrollSync, which takes it again whenever the geometry moves.
const getScrollerEl = (listContainerEl, scroller, horizontal) => {
  if (scroller === "document") {
    return document.scrollingElement;
  }
  if (scroller && typeof scroller === "object") {
    // The caller names the scroller: an element, or a ref holding one.
    // Detection is a heuristic forever; being told is not.
    const el = scroller.nodeType === 1 ? scroller : scroller.current;
    return el || document.scrollingElement;
  }
  const axis = horizontal ? "x" : "y";
  if (scroller !== "parent") {
    const ownScrollBoxEl = listContainerEl.querySelector(
      `:scope > .navi_list_scroll_container`,
    );
    if (
      !ownScrollBoxEl ||
      // Its overflow reads hidden while a wheel's tail is kept off it
      // (wheel_tail.js), clip while a snap is ended (snap_left_running.js): it
      // still is the box that scrolls.
      isWheelTailHeld(ownScrollBoxEl) ||
      isTakenFromSnap(ownScrollBoxEl) ||
      canScroll(ownScrollBoxEl, axis)
    ) {
      return ownScrollBoxEl;
    }
    const outerScrollerEl = getOuterScrollerEl(listContainerEl, axis);
    if (overflowsScroller(ownScrollBoxEl, outerScrollerEl, horizontal)) {
      // The list stands taller than the box showing it: the items past that
      // box's edge are reachable only by scrolling IT, and a window following
      // a box that never moves would leave them as fillers — a list ending on
      // blank space, at exactly the height of the items never drawn.
      return outerScrollerEl;
    }
    // The whole list is in view. Its own box scrolling nothing is then the
    // truth of it, and where the list is remains a question about that box.
    return ownScrollBoxEl;
  }
  return getOuterScrollerEl(listContainerEl, axis);
};
// A row of pages (route_travel.jsx, slide_container.jsx) scrolls between its
// pages: moving it shows another page, never more of the one holding the list.
// Taken for the list's scroller, the scroll a list makes when first shown
// travels the row, and a hand snapping onto a page goes one page further.
const PAGE_ROW_SELECTOR = "[data-route-travel-row], [data-slide-container]";
// Where the box that scrolls the list is at its start: 0, except for a page a
// RouteTravel over the document is bringing in. The document is still at the
// offset of the page on screen, and that page is pinned as far down as it takes
// to stand where it lands (see pinPanes in route_travel.jsx): written 0, the
// document would move both in the middle of the travel.
const readScrollerStart = (scrollerEl, listEl) => {
  if (scrollerEl !== document.scrollingElement) {
    return 0;
  }
  const pageEl = listEl.closest("[data-route-row-pane], [data-route-row-live]");
  if (!pageEl) {
    return 0;
  }
  // "auto" at rest.
  return parseFloat(getComputedStyle(pageEl).top) || 0;
};
// The scroll box the list is inside of, measured: the nearest ancestor whose
// content actually overflows it.
const getOuterScrollerEl = (listContainerEl, axis) => {
  let element = listContainerEl;
  let nearestScrollContainer = null;
  while (true) {
    const scrollContainer = getScrollContainer(element, {
      includeHidden: true,
    });
    if (
      !scrollContainer ||
      scrollContainer === element ||
      scrollContainer === document.documentElement ||
      scrollContainer === document.scrollingElement
    ) {
      break;
    }
    if (scrollContainer.matches(PAGE_ROW_SELECTOR)) {
      element = scrollContainer;
      continue;
    }
    // A scroll container that declares an overflow it does not have is not the
    // one to listen to (see canScroll): the box that scrolls is above it.
    if (
      canScroll(scrollContainer, axis) ||
      isClosedScroller(scrollContainer, axis)
    ) {
      return scrollContainer;
    }
    // Hidden and not closed, it clips: it is not waiting to scroll.
    if (!nearestScrollContainer && isScrollable(scrollContainer)) {
      nearestScrollContainer = scrollContainer;
    }
    element = scrollContainer;
  }
  // Nothing scrolls yet. A bounded box waiting for its first items is the one
  // that will, and until it does, holding it changes nothing — where holding
  // the page instead would drag the whole document to the end of a list that
  // is not even scrollable.
  return nearestScrollContainer || document.scrollingElement;
};
// A box that scrolls the list while it is open, and holds its scroll back while
// it is closed: a BottomSheet, whose collapsed strip is overflow hidden. Closed,
// it still is the box the list stands in — what it shows is the list's screen,
// and where it is put is where the list is. Passed over for what scrolls around
// it, the page would be the screen of a list it does not show, and scrolled to
// the place that list is held at. A body scrolling in the sheet's place is one
// too, closed with the sheet (see bottom_sheet_body.js). A closed <dialog> or
// popover is not one: it is not on screen at all.
const isClosedScroller = (scrollerEl, axis) => {
  const openableEl = getSheetOfBody(scrollerEl) || scrollerEl;
  if (
    openableEl.getAttribute("aria-expanded") !== "false" ||
    openableEl.tagName === "DIALOG" ||
    openableEl.hasAttribute("popover")
  ) {
    return false;
  }
  const { overflowX, overflowY } = getComputedStyle(scrollerEl);
  return (axis === "x" ? overflowX : overflowY) === "hidden";
};
// Whether the list stands past the edges of the box showing it — on that box's
// viewport, not its box: a page-level scroller is as tall as the document.
const overflowsScroller = (listScrollBoxEl, scrollerEl, horizontal) => {
  const viewportRect = getScrollerViewportRect(scrollerEl);
  const listRect = listScrollBoxEl.getBoundingClientRect();
  // A pixel of slack, like canScroll: a box whose content fits rounds up.
  return horizontal
    ? listRect.width - viewportRect.width > 1
    : listRect.height - viewportRect.height > 1;
};
// An item must be worth looking at once put back where it was. The offset comes
// from wherever the position was taken — another screen, another window size,
// items that wrap differently — so it is not necessarily a place this view has:
// keep enough of the item on screen for it to be the answer to "take me back
// there".
const OPEN_ITEM_MIN_VISIBLE = 24;
const resolveOpenOffset = (offset, viewportSize, itemSize) => {
  const lowest = -itemSize + OPEN_ITEM_MIN_VISIBLE;
  const highest = viewportSize - OPEN_ITEM_MIN_VISIBLE;
  if (offset < lowest) {
    return lowest < 0 ? lowest : 0;
  }
  if (offset > highest) {
    return highest < 0 ? 0 : highest;
  }
  return offset;
};
// The way a hold glides (see glideStepRef): all of it up to this many screens,
// past them the screens it leaves and the screens it arrives at.
const GLIDE_SHOWN_SCREENS = 4;
// What it takes: a short way is still seen leaving, a long one is not a wait.
const GLIDE_BASE_MS = 250;
const GLIDE_MS_PER_SCREEN = 120;
// How long after the user reached for a held list (a wheel, a key, a hand
// lifted) a scroll off the hold's way is theirs (see letGoUnlessHeldScroll):
// the scroll a wheel or a key makes comes a frame or two after it, a smooth one
// keeps coming for a few hundred milliseconds, and its first event is enough.
const REACH_SCROLL_MS = 500;
const easeInOutCubic = (t) =>
  t < 0.5
    ? 4 * t * t * t
    : 1 - ((-2 * t + 2) * (-2 * t + 2) * (-2 * t + 2)) / 2;
// Where an item starts along the scroll axis (see VERTICAL_AXIS), in viewport
// coordinates: read off it when it is drawn, otherwise walked to from the
// nearest item drawn through the room each item between them is held at — what
// the fillers hold, so where the item will be drawn (findBandStart walks the
// same way, from a position).
const estimateItemStart = (items, index, roomOf) => {
  let before = null;
  let after = null;
  for (const item of items) {
    if (item.index === index) {
      return item.from;
    }
    if (item.index < index) {
      before = item;
    } else if (!after) {
      after = item;
    }
  }
  if (before) {
    let position = before.to;
    let itemIndex = before.index + 1;
    while (itemIndex < index) {
      position += roomOf(itemIndex);
      itemIndex++;
    }
    return position;
  }
  let position = after.from;
  let itemIndex = after.index - 1;
  while (itemIndex >= index) {
    position -= roomOf(itemIndex);
    itemIndex--;
  }
  return position;
};
// How far from the start of the view an item held at `{ offset, align }`
// stands: read the same way where the list is placed (placeItem) and where the
// window is sized around it (readHold), or the window frames a screen the
// item is not on. Centred in what the room at the start leaves of the view (a
// fixed bar, a sticky header), not in the whole of it.
const resolveHeldOffset = ({
  align,
  offset,
  scrollInset,
  viewportSize,
  itemSize,
}) => {
  const alignedOffset =
    align === "center"
      ? scrollInset + (viewportSize - scrollInset - itemSize) / 2
      : align === "end"
        ? viewportSize - itemSize
        : scrollInset;
  return resolveOpenOffset(alignedOffset + offset, viewportSize, itemSize);
};

// The room an item must be given at the start of the view: the
// scroller's own scroll-padding — where a fixed bar publishes the space it
// takes — plus the item's scroll-margin, where the list puts its sticky header
// and the height of the group label it lives under. `scrollIntoView()` on an item
// lands past both; a position given as `{id, offset}` means the same place, so
// `offset` is the caller's own few pixels and not a number restating what the
// CSS already measures.
const getItemScrollInset = (scrollerEl, itemEl, axis) => {
  if (!itemEl) {
    return 0;
  }
  const viewportRect = getScrollerViewportRect(scrollerEl);
  const viewportSize = axis.size(viewportRect);
  const scrollerStyle = window.getComputedStyle(scrollerEl);
  const rowStyle = window.getComputedStyle(itemEl);
  const scrollPadding = resolveScrollInset(
    scrollerStyle[axis.scrollPaddingStart],
    viewportSize,
  );
  const scrollMargin = resolveScrollInset(
    rowStyle[axis.scrollMarginStart],
    viewportSize,
  );
  return scrollPadding + scrollMargin;
};
// scroll-padding is a length, a percentage of the scrollport, or "auto" (the
// browser decides, which for placing an item means nothing).
const resolveScrollInset = (value, viewportSize) => {
  const number = parseFloat(value);
  if (!number) {
    return 0;
  }
  if (value.endsWith("%")) {
    return (number * viewportSize) / 100;
  }
  return number;
};

// The item of that name, IN THIS LIST — by the name the list knows it under
// (see ListItemUI), not the element's id. Not document.getElementById either:
// a name is only ever unique within a list — two lists on the same page can be
// showing the same collection — and a list acting on an item that belongs to
// another one is a spectacular kind of wrong (it scrolls to hold still
// something it is not even showing).
// Where `--navi-scroll` sends a list, read the way `scrolled` reads it, plus a
// bare string naming an item by its id — what a command's value most often
// is. "start" is held on the first item: the hold at "start" is the absence of
// one, and a press asking for the start must go there.
const resolveScrollRequest = (to) => {
  if (to === "start") {
    return 0;
  }
  if (to === "end" || to === "scroller-start" || typeof to === "number") {
    return to;
  }
  if (typeof to === "string") {
    return { id: to };
  }
  if (
    to &&
    typeof to === "object" &&
    (to.id !== undefined || typeof to.index === "number")
  ) {
    return to;
  }
  return undefined;
};
// What the list holds for a place it is given. A position read with the scroller
// at its start is that start, whichever item stood first there: held on that
// item, a list whose items change (another order, items landing above) would
// follow it, and one whose head grows would scroll the head out of view.
const resolvePlaceToHold = (place) => {
  if (place && typeof place === "object" && place.atStart) {
    return "scroller-start";
  }
  return place;
};
const findItemElement = (listEl, id) => {
  for (const itemEl of listEl.querySelectorAll(
    `[navi-list-item-real="${CSS.escape(id)}"]`,
  )) {
    if (isOwnItem(itemEl, listEl)) {
      return itemEl;
    }
  }
  return null;
};
const getItemName = (itemEl) => itemEl.getAttribute("navi-list-item-real");

// The item the user is looking at, and where it sits: what must not move when
// the list is rebuilt around it. Read off the items' own boxes, not by
// hit-testing the screen: a scrolling list takes its items out of hit-testing
// (see the navi-scrolling rule in the css above), and the scroll event is
// precisely when this is asked. `countVisible` adds how many items are on
// screen from that one on, and before it: what a list coming back there has to
// draw before anything else (see the first paint in ListUI).
const captureScrollAnchor = ({
  scrollerEl,
  listEl,
  items,
  axis,
  countVisible,
}) => {
  if (!scrollerEl || !listEl) {
    return null;
  }
  const viewportRect = getScrollerViewportRect(scrollerEl);
  const listRect = listEl.getBoundingClientRect();
  const range = getListVisibleRange(viewportRect, listRect, axis);
  if (!range) {
    return null;
  }
  const viewportFrom = axis.start(viewportRect);
  const { itemEls, index } = findItemsFrom(listEl, range.from, axis);
  let fallbackAnchor = null;
  for (let i = index; i < itemEls.length; i++) {
    const itemEl = itemEls[i];
    const itemRect = itemEl.getBoundingClientRect();
    const itemStart = axis.start(itemRect);
    if (itemStart >= range.to) {
      break;
    }
    const itemName = getItemName(itemEl);
    const item = items.find((i) => i.itemId === itemName);
    if (!item) {
      continue;
    }
    const offset = itemStart - viewportFrom;
    const anchor = { id: item.itemId, index: item.index, offset };
    if (offset >= 0) {
      if (countVisible) {
        anchor.visibleCount = countItemsStartingBefore(
          itemEls,
          i,
          range.to,
          axis,
        );
        // The fallback is the first item on screen.
        anchor.visibleCountBefore = fallbackAnchor
          ? item.index - fallbackAnchor.index
          : 0;
      }
      return anchor;
    }
    // The item under the top of the view starts above it. Good enough to hold
    // the list still, but as a position to hand out and come back to, the item
    // that STARTS in the view says it better — "this item, that far below the
    // top" reads, and can be drawn. Keep looking; this one is the fallback.
    if (!fallbackAnchor) {
      fallbackAnchor = anchor;
      if (countVisible) {
        anchor.visibleCount = countItemsStartingBefore(
          itemEls,
          i,
          range.to,
          axis,
        );
        anchor.visibleCountBefore = 0;
      }
    }
  }
  return fallbackAnchor;
};
// How many items showed before the one a position names. Counted where the
// position was read: nothing in the offset says it, as it is measured from
// where the item lands on its own, past a padding the items before show
// through. A position written by hand does not count them: an item it puts
// further down than that leaves one partly in view.
const readVisibleCountBefore = ({ offset, visibleCountBefore }) => {
  if (typeof visibleCountBefore === "number") {
    return visibleCountBefore;
  }
  return offset > 0 ? 1 : 0;
};
// Two positions handed out say the same thing (see reportPosition): the same
// item, as far below the top within a pixel, as many items on screen.
const isSamePosition = (a, b) => {
  if (a.id !== b.id || a.index !== b.index || a.atStart !== b.atStart) {
    return false;
  }
  if (
    a.visibleCount !== b.visibleCount ||
    a.visibleCountBefore !== b.visibleCountBefore
  ) {
    return false;
  }
  const offsetDelta = a.offset - b.offset;
  return offsetDelta > -0.5 && offsetDelta < 0.5;
};
// How many of the items from `fromIndex` on start before `to` along the scroll
// axis — the ones on screen, when `to` is where the view ends.
const countItemsStartingBefore = (itemEls, fromIndex, to, axis) => {
  let index = fromIndex;
  while (index < itemEls.length) {
    const rect = itemEls[index].getBoundingClientRect();
    if (axis.start(rect) >= to) {
      break;
    }
    index++;
  }
  return index - fromIndex;
};
// The part of the list that is on screen, along the scrolling axis. Both edges
// matter: the scroller may be larger than the list (scroller="parent") as well
// as smaller (the list scrolls inside its own box).
const getListVisibleRange = (viewportRect, listRect, axis) => {
  const viewportFrom = axis.start(viewportRect);
  const viewportTo = axis.end(viewportRect);
  const listFrom = axis.start(listRect);
  const listTo = axis.end(listRect);
  const from = listFrom > viewportFrom ? listFrom : viewportFrom;
  const to = listTo < viewportTo ? listTo : viewportTo;
  if (to - from < 2) {
    return null;
  }
  return { from, to };
};
// The real items of the list, and the first of them reaching past `from` along
// the scroll axis. A binary search over their boxes: the items stand in
// document order along that axis, so their far edges only grow.
const findItemsFrom = (listEl, from, axis) => {
  // The items of a list nested in one of these wear the same attribute: they
  // are not this list's, and their boxes are not in its order.
  const itemEls = Array.prototype.filter.call(
    listEl.querySelectorAll(REAL_LIST_ITEM_SELECTOR),
    (itemEl) => isOwnItem(itemEl, listEl),
  );
  let low = 0;
  let high = itemEls.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const rect = itemEls[mid].getBoundingClientRect();
    const end = axis.end(rect);
    if (end > from) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return { itemEls, index: low };
};
// Whether an item belongs to this list and not to a list nested in one of its
// items (a card holding a list of its own): both carry the same attributes.
// Groups nest the items in a list of their own class, not in another list.
const isOwnItem = (itemEl, listEl) => itemEl.closest(".navi_list") === listEl;
// From where an item ends to where the item after it starts, read on the first
// two that follow each other in the same container (a group's label stands
// between two items of different groups). Null when no two items do.
const readSpaceBetweenItems = (listEl, axis) => {
  let previous = null;
  for (const itemEl of listEl.querySelectorAll(
    `[${LIST_ITEM_INDEX_ATTRIBUTE}]`,
  )) {
    if (!isOwnItem(itemEl, listEl)) {
      continue;
    }
    const rect = itemEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      previous = null;
      continue;
    }
    const index = Number(itemEl.getAttribute(LIST_ITEM_INDEX_ATTRIBUTE));
    if (
      previous &&
      previous.index === index - 1 &&
      previous.containerEl === itemEl.parentElement
    ) {
      return axis.start(rect) - previous.to;
    }
    previous = {
      index,
      containerEl: itemEl.parentElement,
      to: axis.end(rect),
    };
  }
  return null;
};
// The item drawn at an index of the list, a stand-in or a real one.
const findItemElementAt = (listEl, index) => {
  for (const itemEl of listEl.querySelectorAll(
    `[${LIST_ITEM_INDEX_ATTRIBUTE}="${index}"]`,
  )) {
    if (isOwnItem(itemEl, listEl)) {
      return itemEl;
    }
  }
  return null;
};
// The item drawn at an index of the list, never a stand-in: what an item asked
// for by its index is, once it has arrived.
const findRealItemElementAt = (listEl, index) => {
  const itemEl = findItemElementAt(listEl, index);
  return itemEl && itemEl.hasAttribute("navi-list-item-real") ? itemEl : null;
};
// The screen the render window is framed on, along the scroll axis (see
// VERTICAL_AXIS) and in viewport coordinates: the viewport of the box that scrolls the list — what
// "150%" is a percentage of. A box that does not scroll — a list given no
// height, as tall as its items — shows no more of them than the browser does:
// its viewport is cut by the browser's, or a budget in % would draw items to
// fill a screen they make grow.
const readWindowScreen = (scrollerEl, axis) => {
  const scrollerRect = getScrollerViewportRect(scrollerEl);
  let from = axis.start(scrollerRect);
  let to = axis.end(scrollerRect);
  if (!canScrollerScroll(scrollerEl, axis.name)) {
    const browserRect = getScrollerViewportRect(document.scrollingElement);
    const browserFrom = axis.start(browserRect);
    const browserTo = axis.end(browserRect);
    if (from < browserFrom) {
      from = browserFrom;
    }
    if (to > browserTo) {
      to = browserTo;
    }
  }
  return { from, to: to + readGrowthToCome(scrollerEl, axis) };
};
// How much taller the box that scrolls the list is about to stand: a
// BottomSheet gliding up says the height it goes to (see glideFrom in
// bottom_sheet.jsx), for itself and for the body it stretches. Framed on the
// height it has meanwhile, the window would draw each item once the glide has
// uncovered its room. Counted past the screen's end, whichever way the sheet
// grows: the list stands at its start and moves with it.
const readGrowthToCome = (scrollerEl, axis) => {
  if (axis.name !== "y") {
    return 0;
  }
  const sheetEl = getSheetOfBody(scrollerEl) || scrollerEl;
  // Empty under a finger: nobody knows where it takes the sheet.
  const heightToCome = Number(sheetEl.getAttribute("data-moving"));
  if (!heightToCome) {
    return 0;
  }
  const growth = heightToCome - sheetEl.getBoundingClientRect().height;
  return growth > 0 ? growth : 0;
};
// What the render window is placed and sized on (see evaluateWindow), along
// the scroll axis (see VERTICAL_AXIS) and in viewport coordinates: the size of the screen (see
// readWindowScreen), the part of the list on it (the band), and the items
// drawn, in the order they stand. A list off screen is met at its edge nearest
// to the screen, where it comes in. A window drawing no item — a collection
// shrunk under it, items rendering nothing — is read off its fillers' edges,
// each item there at the room `roomOf` gives it: without them it would have
// nothing to be moved from, and no scroll would ever draw an item again.
const readWindowGeometry = (scrollerEl, listEl, axis, roomOf) => {
  const { from: screenFrom, to: screenTo } = readWindowScreen(scrollerEl, axis);
  const screenSize = screenTo - screenFrom;
  if (screenSize < 1) {
    return null;
  }
  const listRect = listEl.getBoundingClientRect();
  const listFrom = axis.start(listRect);
  const listTo = axis.end(listRect);
  if (listTo - listFrom < 1) {
    return null;
  }
  let bandFrom = screenFrom < listFrom ? listFrom : screenFrom;
  if (bandFrom > listTo) {
    bandFrom = listTo;
  }
  let bandTo = screenTo > listTo ? listTo : screenTo;
  if (bandTo < bandFrom) {
    bandTo = bandFrom;
  }
  const items = [];
  for (const itemEl of listEl.querySelectorAll(
    `[${LIST_ITEM_INDEX_ATTRIBUTE}], [navi-list-failed-from]`,
  )) {
    if (!isOwnItem(itemEl, listEl)) {
      continue;
    }
    const rect = itemEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      // Not laid out (display: none): it stands nowhere.
      continue;
    }
    const from = axis.start(rect);
    const to = axis.end(rect);
    const failedFrom = itemEl.getAttribute("navi-list-failed-from");
    if (failedFrom !== null) {
      // The band standing for items whose page failed: read as those items,
      // each its share of the band. A window drawing nothing but the band
      // still knows where it stands, and slides off it like off anything
      // drawn.
      const failedIndex = Number(failedFrom);
      const failedCount = Number(itemEl.getAttribute("navi-list-failed-count"));
      const share = (to - from) / failedCount;
      let i = 0;
      while (i < failedCount) {
        items.push({
          index: failedIndex + i,
          from: from + i * share,
          to: from + (i + 1) * share,
        });
        i++;
      }
      continue;
    }
    items.push({
      index: Number(itemEl.getAttribute(LIST_ITEM_INDEX_ATTRIBUTE)),
      from,
      to,
    });
  }
  if (items.length === 0 && roomOf) {
    items.push(...readFillerEdgeItems(listEl, axis, roomOf));
  }
  if (items.length === 0) {
    return null;
  }
  return { screenSize, bandFrom, bandTo, items };
};
// The items next to the window, standing where its fillers end: the last item
// a filler before it holds, at that filler's end, and the first one a filler
// after it holds, at its start. Each is given its whole room, so that
// findBandStart walks on from it as it walks across a filler from an item
// drawn — a zero-size stand-in would put the band an item off past it.
const readFillerEdgeItems = (listEl, axis, roomOf) => {
  const items = [];
  for (const fillerEl of listEl.querySelectorAll("[navi-virtual-filler]")) {
    if (!isOwnItem(fillerEl, listEl)) {
      continue;
    }
    const rect = fillerEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      continue;
    }
    const itemFrom = Number(fillerEl.getAttribute("navi-virtual-filler-from"));
    const itemCount = Number(
      fillerEl.getAttribute("navi-virtual-filler-count"),
    );
    if (fillerEl.getAttribute("navi-virtual-filler") === "before") {
      const index = itemFrom + itemCount - 1;
      const to = axis.end(rect);
      items.push({ index, from: to - roomOf(index), to });
    } else {
      const from = axis.start(rect);
      items.push({ index: itemFrom, from, to: from + roomOf(itemFrom) });
    }
  }
  return items;
};
// The room each item drawn takes along the scroll axis (see
// rememberItemRooms): from where the item before it ends to where it ends, so
// that what stands between the two — a separator, the label of the group it
// opens — is counted with the item it comes with. A group the window cuts
// draws its label without room (see the data-continued rule above): that
// label's room is held by the item that opens the group, in the filler. The
// first item drawn is measured from the end of what stands before it in the
// list (a filler, a header); a stand-in is not measured, it takes the room it
// is given and not the room of its item, but an item after it ends where it
// ends. `complete` says whether the room was read up to an end before it.
const readItemRooms = (listEl, axis, onRoom) => {
  let previous = null;
  for (const itemEl of listEl.querySelectorAll(
    `[${LIST_ITEM_INDEX_ATTRIBUTE}]`,
  )) {
    if (!isOwnItem(itemEl, listEl)) {
      continue;
    }
    const rect = itemEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      continue;
    }
    const item = {
      id: getItemName(itemEl),
      index: Number(itemEl.getAttribute(LIST_ITEM_INDEX_ATTRIBUTE)),
      from: axis.start(rect),
      to: axis.end(rect),
    };
    if (item.id !== null) {
      const endBefore =
        previous && previous.index === item.index - 1
          ? previous.to
          : readEndBefore(itemEl, listEl, axis);
      if (endBefore === null) {
        onRoom(item, item.to - item.from, false);
      } else {
        onRoom(item, item.to - endBefore, true);
      }
    }
    previous = item;
  }
};
// Where what stands before an item in the list ends: the element before the
// item, or before its group when it is the first of it — or the start of the
// list's content when nothing does. Null when the element before is not laid
// out. It is where that element ends in the flow: where the item (or its
// group) starts, less the gap and the margins between the two. Its own box is
// where it is painted, which a sticky header stuck to the top of the screen
// puts thousands of pixels away from its place in the list.
const readEndBefore = (itemEl, listEl, axis) => {
  // The separator an item wears stands at the gap above it, and is part of its
  // room: what stands before the item is what stands before its separator.
  let slotEl =
    itemEl.hasAttribute("navi-list-item-separated") &&
    itemEl.previousElementSibling
      ? itemEl.previousElementSibling
      : itemEl;
  // A hidden item's separator stands in a wrapper with no box of its own: the
  // box is the separator's, the place in the flow the wrapper's.
  const slotBoxEl =
    slotEl.hasAttribute("data-list-separator-hidden") &&
    slotEl.firstElementChild
      ? slotEl.firstElementChild
      : slotEl;
  const groupListEl = slotEl.parentElement;
  if (
    groupListEl &&
    groupListEl.classList.contains("navi_list_item_group_list") &&
    groupListEl.firstElementChild === slotEl
  ) {
    slotEl = groupListEl.closest(".navi_list_item_group") || slotEl;
  }
  const beforeEl = slotEl.previousElementSibling;
  if (beforeEl) {
    const beforeRect = beforeEl.getBoundingClientRect();
    if (beforeRect.width === 0 && beforeRect.height === 0) {
      return null;
    }
    const slotRect = slotBoxEl.getBoundingClientRect();
    const containerStyle = window.getComputedStyle(slotEl.parentElement);
    const slotStyle = window.getComputedStyle(slotBoxEl);
    const beforeStyle = window.getComputedStyle(beforeEl);
    // A gap the browser computes as "normal" is none in a flex or grid list.
    const lengthOf = (value) => parseFloat(value) || 0;
    return (
      axis.start(slotRect) -
      lengthOf(containerStyle[axis.gap]) -
      lengthOf(slotStyle[axis.marginStart]) -
      lengthOf(beforeStyle[axis.marginEnd])
    );
  }
  if (slotEl.parentElement !== listEl) {
    return null;
  }
  const listRect = listEl.getBoundingClientRect();
  const listStyle = window.getComputedStyle(listEl);
  return (
    axis.start(listRect) +
    parseFloat(listStyle[axis.borderStart]) +
    parseFloat(listStyle[axis.paddingStart])
  );
};
// The first item the screen shows from `position` on, and the item after the
// last one it shows up to `position` (exclusive, like the window's end). An
// item drawn is read off its box; in the room a filler holds for items not
// drawn, each item is counted at the size the filler gives it (`sizeOf`) —
// the only way a scroll position there says which item it is. Without a size
// (`null`), the room a filler holds says nothing.
const findBandStart = (items, position, sizeOf, total) => {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (items[mid].to > position) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  const next = items[low];
  const previous = items[low - 1];
  if (!next) {
    if (!sizeOf) {
      return previous.index + 1;
    }
    return findIndexAfter(
      previous.index + 1,
      previous.to,
      position,
      sizeOf,
      total,
    );
  }
  if (next.from <= position) {
    return next.index;
  }
  if (!previous) {
    if (!sizeOf) {
      return next.index;
    }
    const index = findIndexBefore(next.index, next.from, position, sizeOf);
    return index < 0 ? 0 : index;
  }
  if (!sizeOf || next.index === previous.index + 1) {
    // Between two items that follow each other: a separator, a group label.
    return next.index;
  }
  return findIndexAfter(
    previous.index + 1,
    previous.to,
    position,
    sizeOf,
    next.index,
  );
};
const findBandEnd = (items, position, sizeOf, total) => {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (items[mid].from >= position) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  const previous = items[low - 1];
  const next = items[low];
  if (!previous) {
    if (!sizeOf) {
      return next.index;
    }
    return findIndexBefore(next.index, next.from, position, sizeOf) + 1;
  }
  if (previous.to >= position) {
    return previous.index + 1;
  }
  if (!sizeOf || (next && next.index === previous.index + 1)) {
    return previous.index + 1;
  }
  const index =
    findIndexAfter(
      previous.index + 1,
      previous.to,
      position,
      sizeOf,
      next ? next.index : total,
    ) + 1;
  if (next && index > next.index) {
    return next.index;
  }
  return index;
};
// The item whose room holds `position`, the rooms laid one after the other
// from `from` on, starting with the item at `index` — `limit` when `position`
// is past them all.
const findIndexAfter = (index, from, position, sizeOf, limit) => {
  let at = from;
  let itemIndex = index;
  while (itemIndex < limit) {
    const size = sizeOf(itemIndex);
    if (at + size > position) {
      return itemIndex;
    }
    at += size;
    itemIndex++;
  }
  return limit;
};
// The same, the rooms laid back from `to`, ending with the item before the
// one at `index` — -1 when `position` is before them all.
const findIndexBefore = (index, to, position, sizeOf) => {
  let at = to;
  let itemIndex = index;
  while (at > position) {
    if (itemIndex === 0) {
      return -1;
    }
    itemIndex--;
    at -= sizeOf(itemIndex);
  }
  return itemIndex;
};
// How much the window holds on each side of the screen, in the budget's unit:
// read off the items' boxes where they stand, or — while the list holds itself
// on an item, and the screen is where that item is going to stand (see
// evaluateWindow) — summed from what the items weigh. `null` when nothing of
// the window is drawn to be read.
const readRoomAround = ({
  hold,
  items,
  start,
  end,
  bandStart,
  bandEnd,
  bandFrom,
  bandTo,
  countsItems,
  sizeOf,
}) => {
  if (hold) {
    let roomBefore = 0;
    let roomAfter = 0;
    let index = start;
    while (index < bandStart) {
      roomBefore += sizeOf(index);
      index++;
    }
    index = bandEnd;
    while (index < end) {
      roomAfter += sizeOf(index);
      index++;
    }
    return {
      roomBefore: bandStart < start ? -1 : roomBefore,
      roomAfter: bandEnd > end ? -1 : roomAfter,
    };
  }
  if (countsItems) {
    return { roomBefore: bandStart - start, roomAfter: end - bandEnd };
  }
  let firstItem = null;
  let lastItem = null;
  for (const item of items) {
    if (item.index >= start && item.index < end) {
      if (!firstItem) {
        firstItem = item;
      }
      lastItem = item;
    }
  }
  if (!firstItem) {
    return null;
  }
  return {
    roomBefore: bandFrom - firstItem.from,
    roomAfter: lastItem.to - bandTo,
  };
};
// What each item weighs along the scroll axis, for a budget that is a size: an
// item drawn weighs the room it stands in — up to the next item, so a
// separator, or the label of a group opening above the next item, is counted
// too — and an item not drawn is taken to weigh what the drawn items at that
// edge of the window weigh. Items of one kind come together (the one-line
// items of the past, the cards ahead), and an item misjudged is weighed again
// once it is drawn (see "after slide"): a window that came up short is
// extended on the next frame, from what it measured. Weighing an item not drawn
// at the average of all items, or at the smallest an item can be so that the
// window never comes up short, walks into the cards at the one-line size,
// several at a time — the latter measured in wematch: no blank spared, 50–65 ms
// tasks while reading down through the cards.
const EDGE_SAMPLE_ITEM_COUNT = 8;
const createItemSizeReader = (items, start, end, itemSize) => {
  const sizeByIndex = new Map();
  const windowSizes = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    const next = items[i + 1];
    const size =
      next && next.index === item.index + 1
        ? next.from - item.from
        : item.to - item.from;
    sizeByIndex.set(item.index, size);
    if (item.index >= start && item.index < end) {
      windowSizes.push(size);
    }
    i++;
  }
  const averageOf = (sizes) => {
    let sum = 0;
    for (const size of sizes) {
      sum += size;
    }
    return sum / sizes.length;
  };
  const sizeOfAny =
    itemSize > 0 ? itemSize : averageOf([...sizeByIndex.values()]);
  const sizeBefore = windowSizes.length
    ? averageOf(windowSizes.slice(0, EDGE_SAMPLE_ITEM_COUNT))
    : sizeOfAny;
  const sizeAfter = windowSizes.length
    ? averageOf(windowSizes.slice(-EDGE_SAMPLE_ITEM_COUNT))
    : sizeOfAny;
  // A pixel at least: items laid side by side (columns) share a line, and all
  // but the last weigh nothing, which would walk the whole collection.
  const atLeastOnePixel = (size) => (size < 1 ? 1 : size);
  return (index) => {
    const measured = sizeByIndex.get(index);
    if (measured !== undefined) {
      return atLeastOnePixel(measured);
    }
    if (index < start) {
      return atLeastOnePixel(sizeBefore);
    }
    if (index >= end) {
      return atLeastOnePixel(sizeAfter);
    }
    return atLeastOnePixel(sizeOfAny);
  };
};
// Whether a filler (the room held for items outside the window) is what stands
// at that position along the scroll axis.
const isFillerAt = (listEl, position, axis) => {
  for (const fillerEl of listEl.querySelectorAll("[navi-virtual-filler]")) {
    if (!isOwnItem(fillerEl, listEl)) {
      continue;
    }
    const rect = fillerEl.getBoundingClientRect();
    const from = axis.start(rect);
    const to = axis.end(rect);
    if (position >= from && position < to) {
      return true;
    }
  }
  return false;
};

// Which item of the collection sits at the current scroll position. Read off
// the items' boxes when a real item is there (see captureScrollAnchor for why
// not hit-testing), and from the item size when what is on screen is only
// reserved room.
// Returns { index, item, reason } or null if nothing can be determined.
const getScrollInfo = ({
  scrollValues,
  scrollerEl,
  listEl,
  listItems,
  virtualItemSizeSignal,
  itemsPerLine,
  renderWindowRef,
  axis,
}) => {
  const items = listItems.itemsSignal.peek();
  const viewportRect = getScrollerViewportRect(scrollerEl);
  const listRect = listEl.getBoundingClientRect();
  const range = getListVisibleRange(viewportRect, listRect, axis);
  if (!range) {
    return null;
  }
  // Read from the center of the visible part of the list along the main axis.
  // The render window places half its budget before and half after the hit
  // index. Anchoring to the center maximises how many rendered items fall
  // within the visible area.
  const scanStart = (range.from + range.to) / 2;
  let hitEl = null;
  const hitFiller = isFillerAt(listEl, scanStart, axis);
  if (!hitFiller) {
    // The first real item from the center down, the way a probe walking down
    // from it would meet one — past a separator or a group label in between.
    const { itemEls, index } = findItemsFrom(listEl, scanStart, axis);
    const itemEl = itemEls[index];
    if (itemEl) {
      const itemStart = axis.start(itemEl.getBoundingClientRect());
      if (itemStart < range.to) {
        hitEl = itemEl;
      }
    }
  }
  // Shared by the "hit a filler" and "hit nothing at all" cases below: both
  // mean we don't know the real on-screen index, only the scroll position,
  // so estimate from it rather than assume nothing changed.
  const estimateFromScrollPos = (reasonPrefix) => {
    // An item's share of its line: the items side by side on it take it
    // together.
    const virtualItemSize = virtualItemSizeSignal.peek() / itemsPerLine;
    if (virtualItemSize === 0) {
      return null;
    }
    // How much of the list is before the start of the viewport — the list is
    // not necessarily flush against the start of the scroller.
    const listOffsetInViewport =
      axis.start(viewportRect) - axis.start(listRect);
    // scrollValues may describe a position the scroller is not at yet (a scroll
    // about to be restored): the difference is what the rects cannot show.
    const scrollNow = axis.readScroll(scrollerEl);
    const scrollAsked = axis.scrollOf(scrollValues);
    const positionInItems =
      (listOffsetInViewport + (scrollAsked - scrollNow)) / virtualItemSize;
    const estimatedIndex = Math.floor(positionInItems);
    const index = estimatedIndex < 0 ? 0 : estimatedIndex;
    return {
      item: items.find((i) => i.index === index),
      index,
      reason: `${reasonPrefix}, estimated at ${index}`,
    };
  };
  if (hitFiller) {
    return estimateFromScrollPos("hit filler");
  }
  if (hitEl) {
    const hitName = getItemName(hitEl);
    const item = items.find((i) => i.itemId === hitName);
    if (!item) {
      return null;
    }
    return {
      item,
      index: item.index,
      reason: `hit item at ${item.index} (${item.value})`,
    };
  }
  // No real item stands between the center and the end of what is visible.
  // Keeping the stale renderWindow here means the DOM never gets asked to
  // catch up with a scrollTop that may have jumped far away — the user ends
  // up staring at blank space. Same estimate as the hitFiller case is a safe
  // fallback: it only needs the scroll position.
  const estimated = estimateFromScrollPos("no hit");
  if (estimated) {
    return estimated;
  }
  const fallbackIndex = renderWindowRef.current.start;
  return {
    item: items.find((i) => i.index === fallbackIndex),
    index: fallbackIndex,
    reason: "no hit, no virtualItemSize yet",
  };
};

// Under this, rewriting the size would churn the fillers for a sub-pixel gain.
const VIRTUAL_ITEM_SIZE_EPSILON = 0.5;
// The room each line drawn in a grid takes, said for each item on it: from
// where the line starts to where the next one does, read only between two
// lines of the same container that follow each other — nothing that stands for
// other items (a filler, the failure band) lies between them. A line holding a
// stand-in is not read: it takes the room it is given. The last line drawn has
// no line after it to be read up to.
const readLineRooms = (listEl, axis, onRoom) => {
  const lines = [];
  let line = null;
  for (const itemEl of listEl.querySelectorAll(
    `[${LIST_ITEM_INDEX_ATTRIBUTE}]`,
  )) {
    if (!isOwnItem(itemEl, listEl)) {
      continue;
    }
    const rect = itemEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      line = null;
      continue;
    }
    const from = axis.start(rect);
    const index = Number(itemEl.getAttribute(LIST_ITEM_INDEX_ATTRIBUTE));
    const sameLine =
      line &&
      line.containerEl === itemEl.parentElement &&
      index === line.lastIndex + 1 &&
      from > line.from - 0.5 &&
      from < line.from + 0.5;
    if (!sameLine) {
      line = {
        from,
        firstIndex: index,
        lastIndex: index,
        containerEl: itemEl.parentElement,
        items: [],
        holdsStandIn: false,
      };
      lines.push(line);
    }
    line.lastIndex = index;
    const id = getItemName(itemEl);
    if (id === null) {
      line.holdsStandIn = true;
    } else {
      line.items.push({ id, index });
    }
  }
  let lineIndex = 0;
  while (lineIndex < lines.length - 1) {
    const lineNow = lines[lineIndex];
    const lineNext = lines[lineIndex + 1];
    lineIndex++;
    if (
      lineNow.holdsStandIn ||
      lineNext.containerEl !== lineNow.containerEl ||
      lineNext.firstIndex !== lineNow.lastIndex + 1
    ) {
      continue;
    }
    const room = lineNext.from - lineNow.from;
    for (const item of lineNow.items) {
      onRoom(item, room);
    }
  }
};
// The skeletons drawn while no item is there yet, edge to edge: a list that
// knows how many items it has draws them before it holds any, and their
// height is what it can reserve room with — a list arriving at its full height
// rather than growing into it. The size of a line of them: one in a list, the
// skeletons side by side in a grid (`inLines`), counted where a new line
// starts. Only ever the first size: once an item is drawn, its room says more,
// and the skeletons take the size they are given (see ListItems).
const measureSkeletonSize = (listEl, axis, inLines) => {
  const itemEls = listEl.querySelectorAll(`.${SKELETON_LIST_ITEM_CLASS}`);
  if (itemEls.length === 0) {
    return null;
  }
  const firstRect = itemEls[0].getBoundingClientRect();
  const lastRect = itemEls[itemEls.length - 1].getBoundingClientRect();
  const span = axis.end(lastRect) - axis.start(firstRect);
  if (span <= 0) {
    return null;
  }
  let lineCount = itemEls.length;
  if (inLines) {
    lineCount = 0;
    let lineFrom = -Infinity;
    for (const itemEl of itemEls) {
      const from = axis.start(itemEl.getBoundingClientRect());
      if (from > lineFrom + 0.5) {
        lineCount++;
        lineFrom = from;
      }
    }
  }
  return span / lineCount;
};

// The size the fillers hold an item at: `virtualItemSize` when given,
// otherwise measured on the items this mount draws. Never carried over from a
// previous visit, as the scroll position is: a returning visitor would see a
// list a first visit never shows, which hides what goes wrong only there, and
// a size kept across a release describes markup that is gone.
const useVirtualItemSizeSignal = (
  ref,
  virtualItemSizeProp = 0,
  getAxis,
  {
    listItems,
    inLines,
    windowLeavesItemsOut,
    scrolledWanted,
    beforeSizeChange,
  },
) => {
  const virtualSizeSignalRef = useRef(null);
  if (!virtualSizeSignalRef.current) {
    virtualSizeSignalRef.current = signal(virtualItemSizeProp);
  }
  const virtualSizeSignal = virtualSizeSignalRef.current;
  // The app changing the size it gives (a denser layout of the same items)
  // changes the room of every item: what is on screen is held where it is,
  // as for a measured size moving, and the rooms remembered for items drawn
  // in the other layout are let go of — kept, they would hold those items at
  // their old size (see roomById).
  if (virtualItemSizeProp && virtualSizeSignal.peek() !== virtualItemSizeProp) {
    if (virtualSizeSignal.peek() !== 0) {
      beforeSizeChange();
      listItems.roomById.clear();
    }
    virtualSizeSignal.value = virtualItemSizeProp;
  }
  // Every item ever measured has a say, and an equal one: the room it took
  // the last time it was drawn, counted once however many renders draw it. An
  // average over a growing sample settles; a running average of the last
  // window measured chases it, and since the fillers hold (total - window)
  // items, a moving average moves the whole scrollbar every time the window
  // slides over items that are a little taller than usual.
  //
  // What is measured is what a filler stands for: the items of the runs,
  // each read from where the item before it ends (see readItemRooms; a line
  // in a grid, see readLineRooms), so the gap, separator or label coming with
  // it counts with it. Never the span from one item to another: what stands
  // between two drawn items can be a filler, a stand-in or the failure band,
  // all held at this very size — measured, they would feed it to itself — or
  // an item declared one by one, which no filler stands for.
  const samplesRef = useRef(null);
  if (!samplesRef.current) {
    samplesRef.current = { sum: 0, count: 0, roomById: new Map() };
  }
  const sampleRooms = (listEl) => {
    const samples = samplesRef.current;
    const sample = (item, room) => {
      if (!listItems.isRunIndex(item.index)) {
        return;
      }
      const roomBefore = samples.roomById.get(item.id);
      if (roomBefore === undefined) {
        samples.count++;
        samples.sum += room;
      } else {
        samples.sum += room - roomBefore;
      }
      samples.roomById.set(item.id, room);
    };
    if (inLines) {
      readLineRooms(listEl, getAxis(), sample);
    } else {
      readItemRooms(listEl, getAxis(), sample);
    }
    return samples.count === 0 ? null : samples.sum / samples.count;
  };
  const feedSample = (next) => {
    const current = virtualSizeSignal.peek();
    if (Math.abs(next - current) > VIRTUAL_ITEM_SIZE_EPSILON) {
      beforeSizeChange();
      virtualSizeSignal.value = next;
    }
  };
  // Re-measured during render, not in a layout effect: the fillers read this
  // signal while rendering just below, so the new size lands in the same commit
  // as the items it was measured on. Written from a layout effect it would
  // resize them one commit later — after the scroll anchoring of that commit
  // had already run, which is exactly the jump anchoring exists to prevent.
  // And only while some items are held off screen: the fillers are what the
  // size is for, and a list drawing every item it has would pay a layout on
  // each of its renders for a number nothing reads.
  const sizeAlreadyKnown = virtualSizeSignal.peek() !== 0;
  const itemsHeldOffScreen = windowLeavesItemsOut();
  if (
    !virtualItemSizeProp &&
    sizeAlreadyKnown &&
    itemsHeldOffScreen &&
    ref.current
  ) {
    const listEl = ref.current.querySelector(".navi_list");
    const average = listEl ? sampleRooms(listEl) : null;
    if (average !== null) {
      feedSample(average);
    }
  }
  // Measured only for what reads the size: the fillers of items held off
  // screen, and a list held somewhere (placeWhereHeld) before it knows where
  // that is. A list drawing every item it has, opening at its start, would
  // pay a layout in every commit for a number nobody reads.
  const firstSizeWanted = () => {
    if (virtualSizeSignal.peek() !== 0) {
      return false;
    }
    return (
      windowLeavesItemsOut() ||
      (scrolledWanted !== undefined && scrolledWanted !== "start")
    );
  };
  // Fillers drawn before there was a size hold their lines at
  // --x-item-line-size (see VirtualFiller): written with the size, it gives
  // them their room at once, ahead of their next render.
  const takeFirstSize = (listEl, size) => {
    listEl.style.setProperty("--x-item-line-size", `${size}px`);
    virtualSizeSignal.value = size;
  };
  // The first size, on the first items drawn. Asked after each commit of the
  // list until there is one, and first by a filler drawn without it, whose
  // layout effect runs ahead of the list's: those read the list's geometry,
  // which is then already the one holding the room of the items left out.
  // Lines of another length (see updateItemsPerLine): what was sampled no
  // longer says anything about the rooms to come.
  listItems.forgetSizeSamples = () => {
    samplesRef.current = { sum: 0, count: 0, roomById: new Map() };
  };
  listItems.measureFirstSize = () => {
    if (!firstSizeWanted()) {
      return;
    }
    const listEl = ref.current?.querySelector(".navi_list");
    if (!listEl) {
      return;
    }
    const average = sampleRooms(listEl);
    if (average !== null) {
      takeFirstSize(listEl, average);
      return;
    }
    // No room read yet: skeletons alone, or a single line of a grid, which
    // has no line after it to be read up to. Their own size, until the first
    // room says more (see feedSample).
    const firstItemEl = listEl.querySelector(REAL_LIST_ITEM_SELECTOR);
    if (firstItemEl) {
      const size = getAxis().size(firstItemEl.getBoundingClientRect());
      if (size > 0) {
        takeFirstSize(listEl, size);
      }
      return;
    }
    const skeletonSize = measureSkeletonSize(listEl, getAxis(), inLines);
    if (skeletonSize !== null) {
      takeFirstSize(listEl, skeletonSize);
    }
  };
  useLayoutEffect(() => {
    listItems.measureFirstSize();
    if (!firstSizeWanted()) {
      return undefined;
    }
    const listEl = ref.current?.querySelector(".navi_list");
    if (!listEl) {
      return undefined;
    }
    const firstListItem =
      listEl.querySelector(REAL_LIST_ITEM_SELECTOR) ||
      listEl.querySelector(`.${SKELETON_LIST_ITEM_CLASS}`);
    if (!firstListItem) {
      return undefined;
    }
    // A real, mounted item never legitimately measures zero — this means
    // it isn't actually visible yet (e.g. still inside a SidePanel/Popover/
    // Dialog that hasn't finished opening), not that it's genuinely
    // zero-height. Left as 0, this would otherwise latch permanently: the
    // ancestor becoming visible is often a plain imperative DOM mutation
    // (removing a hidden attribute), not a Preact re-render, so nothing
    // would ever give this effect another chance to run. A ResizeObserver
    // re-measures the moment it actually gets a real size instead.
    const observer = new ResizeObserver(() => {
      const measuredSize = getAxis().size(
        firstListItem.getBoundingClientRect(),
      );
      if (measuredSize > 0) {
        takeFirstSize(listEl, measuredSize);
        observer.disconnect();
      }
    });
    observer.observe(firstListItem);
    return () => {
      observer.disconnect();
    };
  });
  return virtualSizeSignal;
};

// The track, the <ul>: the items, the fillers holding the room of the items
// left out (see VirtualFiller), and the messages standing in for items when
// there are none to show (see Fallback, SearchFallback).
const UnorderedList = ({
  listItems,
  renderWindow,
  fallback,
  fallbackShown,
  searchFallback,
  searchFallbackShown,
  loadingPlaceholderShown,
  error,
  searchNoMatchMode,
  separator,
  itemTransition,
  horizontal,
  spacing,
  columns,
  itemColumns,
  children,
  ...rest
}) => {
  // No empty/no-match message while a loading placeholder or an error message
  // is on screen — that IS the content, even though no items are tracked yet.
  // A loading state drawing nothing keeps the message: an announced count of 0
  // already tells us the list is empty (see ListUI's loadingPlaceholderShown).
  const suppressFallback = loadingPlaceholderShown || Boolean(error);

  // One track, one template: the two column props are the same
  // grid-template-columns seen from either end, and only differ in what an
  // item does with it (see useItemColumnsOverrideProps).
  if (columns && itemColumns) {
    console.warn(
      `List: "columns" and "itemColumns" cannot both be set — they define the same track. "columns" lays the items into the columns; "itemColumns" gives each item the columns its own children fill.`,
    );
  }
  const trackColumns = columns || itemColumns;

  return (
    <Box
      as="ul"
      flex={trackColumns ? undefined : horizontal ? "x" : "y"}
      grid={trackColumns ? true : undefined}
      gridTemplateColumns={trackColumns}
      {...rest}
      // The gap the items of a group keep between them (see
      // .navi_list_item_group_list).
      style={withListGap(rest.style, spacing)}
      spacing={spacing}
      baseClassName="navi_list"
    >
      {!suppressFallback && searchFallbackShown && (
        <SearchFallback searchFallback={searchFallback} />
      )}
      {!suppressFallback && fallbackShown && <Fallback fallback={fallback} />}
      <SearchNoMatchModeContext.Provider value={searchNoMatchMode}>
        <RenderWindowContext.Provider value={renderWindow}>
          <SeparatorContext.Provider value={separator ?? null}>
            <ItemTransitionContext.Provider value={Boolean(itemTransition)}>
              <ListItemsContext.Provider value={listItems}>
                <ListRunItemContext.Provider value={null}>
                  <ListItemColumnsContext.Provider
                    value={columns ? null : itemColumns || null}
                  >
                    {/* A list's slots and groups are its own: a list inside an
                        item of another starts from none, not from that item's. */}
                    <ListSlotContext.Provider value={null}>
                      <ListGroupContext.Provider value={undefined}>
                        <ListDeclaredChildren>{children}</ListDeclaredChildren>
                      </ListGroupContext.Provider>
                    </ListSlotContext.Provider>
                  </ListItemColumnsContext.Provider>
                </ListRunItemContext.Provider>
              </ListItemsContext.Provider>
            </ItemTransitionContext.Provider>
          </SeparatorContext.Provider>
        </RenderWindowContext.Provider>
      </SearchNoMatchModeContext.Provider>
    </Box>
  );
};
// The list's spacing as a variable, next to the style it is given (an object
// or a css string, as Box takes either).
const withListGap = (style, spacing) => {
  if (spacing === undefined) {
    return style;
  }
  const gap = stringifySpacingStyle(spacing, "gap");
  if (typeof style === "string") {
    return `${style};--x-list-gap:${gap}`;
  }
  return { ...style, "--x-list-gap": gap };
};

// The "no match" message. Whether it shows is decided by ListUI (see its
// searchFallbackShown): a search left nothing to display, and the caller did
// not disable it.
const SearchFallback = ({ searchFallback }) => {
  if (searchFallback === undefined) {
    searchFallback = listI18n("list.no_match");
  }
  return (
    <ListItem
      role="presentation"
      className="navi_list_item navi_list_search_fallback"
      navi-default={typeof searchFallback === "string" ? "" : undefined}
    >
      {searchFallback}
    </ListItem>
  );
};
// The "empty list" message. Whether it shows is decided by ListUI (see its
// emptyFallbackShown) — not during a search: an empty search result is a
// "no match" state (SearchFallback), not an empty-list state.
const Fallback = ({ fallback }) => {
  if (fallback === undefined) {
    fallback = listI18n("list.empty");
  }
  return (
    <ListItem
      role="presentation"
      className="navi_list_item navi_list_fallback"
      navi-default={typeof fallback === "string" ? "" : undefined}
    >
      {fallback}
    </ListItem>
  );
};
// Reads the item size itself: it is what the size is for, and a run holding
// every item it draws must not be redrawn — every item of it — because the size
// settled after the first commit.
// It holds lines: the items side by side on one take its room together, and a
// last line left short takes it all the same. An item whose room is known takes
// that room instead: the one it took when the list drew it before (see
// rememberItemRooms), or the one its run is given (see List.Items' itemSize).
const VirtualFiller = ({
  edge,
  itemFrom,
  itemCount,
  itemsPerLine,
  itemsKnown,
  roomKnown,
  findChunks,
  snapRooms,
}) => {
  const listItems = useContext(ListItemsContext);
  const lineSize = listItems.virtualItemSizeSignal.value;
  const sizeToFill =
    Math.ceil(itemCount / itemsPerLine) * lineSize -
    (itemsKnown * lineSize) / itemsPerLine +
    roomKnown;
  // Drawn before there is an item size, the lines are held at the one the list
  // writes when it first measures (see measureFirstSize), asked for by the
  // layout effect below: the first filler's to run comes ahead of the other
  // fillers' and of the list's own, so all of those read a list holding the
  // room of the items it leaves out from its first commit, not one standing at
  // the height of the few it draws.
  const linesUnsized = lineSize
    ? 0
    : Math.ceil(itemCount / itemsPerLine) - itemsKnown / itemsPerLine;
  // A filler resizing moves what stands below it — the items on screen, when it
  // holds the room of items above them — and it resizes in a commit of its own
  // when the item size changes after the list has rendered: the list takes its
  // geometry again from here (see fillerResized).
  useLayoutEffect(() => {
    if (!lineSize) {
      listItems.measureFirstSize();
    }
    listItems.fillerResized();
  }, [sizeToFill]);
  if (!sizeToFill && !(linesUnsized > 0)) {
    return null;
  }
  const lineShare = lineSize
    ? `${lineSize / itemsPerLine}px`
    : `calc(var(--x-item-line-size) / ${itemsPerLine})`;
  return (
    <li
      className="navi_list_virtual_filler"
      // eslint-disable-next-line react/no-unknown-property
      navi-virtual-filler={edge}
      // The items it holds the room of, where the window reads a list drawing
      // none (see readFillerEdgeItems).
      // eslint-disable-next-line react/no-unknown-property
      navi-virtual-filler-from={itemFrom}
      // eslint-disable-next-line react/no-unknown-property
      navi-virtual-filler-count={itemCount}
      aria-hidden
      style={{
        "--size-to-fill":
          linesUnsized > 0
            ? `calc(${linesUnsized} * var(--x-item-line-size) + ${roomKnown}px)`
            : `${sizeToFill}px`,
      }}
    >
      {findChunks &&
        findChunks.map((chunk) => (
          <div
            // The browser removes the attribute of the chunk it reveals, and
            // preact, handed the same prop again, would not put it back: a
            // chunk whose items change is another element, hidden again.
            key={`${chunk.from}_${chunk.to}`}
            className="navi_list_find_stand_in"
            hidden="until-found"
            style={{
              "--x-find-line-count": chunk.to - chunk.from,
              "--x-find-line-size":
                chunk.itemsKnown === 0
                  ? lineShare
                  : `calc((${chunk.to - chunk.from - chunk.itemsKnown} * ${lineShare} + ${chunk.roomKnown}px) / ${chunk.to - chunk.from})`,
            }}
          >
            {chunk.text}
          </div>
        ))}
      {snapRooms && (
        <div className="navi_list_snap_stand_ins">
          {snapRooms.map((room, index) => (
            <div
              key={index}
              className="navi_list_snap_stand_in"
              // eslint-disable-next-line react/no-unknown-property
              navi-list-first={
                edge === "before" && itemFrom === 0 && index === 0
                  ? ""
                  : undefined
              }
              style={{
                "--x-snap-room":
                  room === undefined
                    ? lineSize
                      ? `${lineSize}px`
                      : "var(--x-item-line-size)"
                    : `${room}px`,
              }}
            />
          ))}
        </div>
      )}
    </li>
  );
};

// List's own `itemColumns` prop (see ListItemColumnsContext) turns a list item
// into a subgrid row instead of a flex row: its own children become direct grid
// items of List's own <ul>, so column widths are computed from whichever
// items are actually in the DOM (the currently-windowed items plus the
// always-mounted header/footer) — real grid/table column sizing, not a
// hand-picked width. Shared by both ListItemReal (regular tracked items)
// and ListItemPresentation (header/footer/fallback items — these skip
// ListItemReal entirely via ListItemPresentationResolver below, so without
// this they'd silently stay flex rows and break column alignment against
// the rest of the grid). `flex` is force-cleared here because Box picks
// flex over grid when both are set (see box.jsx's own boxFlow resolution),
// so a caller-provided `flex` prop would otherwise silently win over this.
const useItemColumnsOverrideProps = (callerStyle) => {
  const itemColumns = useContext(ListItemColumnsContext);
  if (!itemColumns) {
    return undefined;
  }
  return {
    flex: undefined,
    grid: true,
    gridTemplateColumns: "subgrid",
    style: { gridColumn: "1 / -1", ...callerStyle },
  };
};
const ListItemFirstResolver = (props) => {
  const Next = useNextResolver();
  const defaultRef = useRef(null);
  props.ref = props.ref || defaultRef;
  // What a search made of the item — gone, kept but hidden, or muted — is
  // decided before anything else reads it: a selectable item not shown must
  // not register the control it would carry (see ListItemSelectableResolver),
  // or the list would hold a control with no element to act on.
  // There is no standalone match/matchScore/highlight prop — participation
  // in a matching system (search, filter…) only goes through `matchInfo`
  // (e.g. useSearchText's getItemMatchInfo(item): { match, matchScore,
  // matchRanges }), so there is exactly one way to wire it up.
  const searchNoMatchMode = useContext(SearchNoMatchModeContext);
  if (props.matchInfo?.match === false) {
    if (searchNoMatchMode === "remove") {
      props.filtered = true;
    } else if (searchNoMatchMode === "invisible_and_inert") {
      props.hidden = true;
    } else if (searchNoMatchMode === "muted") {
      props.muted = true;
    }
  }

  return <Next {...props} />;
};
// An item produced by <List.Items> is given its identity here rather than by the
// caller: the run knows which item of the collection this is. It has to happen
// before the rest of the chain, since what comes next derives from the id (a
// selectable item names its input after it, keyboard navigation addresses items
// by it).
const ListItemRunResolver = (props) => {
  const Next = useNextResolver();
  const runItem = useContext(ListRunItemContext);
  if (!runItem) {
    return <Next {...props} />;
  }
  const minHeight =
    props.minHeight === undefined ? runItem.itemMinHeight : props.minHeight;
  const minWidth =
    props.minWidth === undefined ? runItem.itemMinWidth : props.minWidth;
  if (runItem.skeleton && !props.skeleton) {
    return (
      <ListItemStandIn
        {...props}
        index={runItem.index}
        minHeight={minHeight}
        minWidth={minWidth}
      />
    );
  }
  return (
    <Next
      {...props}
      id={props.id || runItem.id}
      index={runItem.index}
      minHeight={minHeight}
      minWidth={minWidth}
    />
  );
};
const ListItemPresentation = (props) => {
  const itemColumnsOverrideProps = useItemColumnsOverrideProps(props.style);

  return <Box as="li" {...props} {...itemColumnsOverrideProps} />;
};
const ListItemPresentationResolver = {
  when: (props) => props.role === "presentation",
  resolver: ListItemPresentation,
};
// A <List.Item skeleton> — a non-interactive placeholder item shown while a list
// is loading. It is presentation-only (not tracked, not selectable, aria-hidden)
// and reuses <Text loading> for the shimmer. Box layout props (padding, spacing…)
// pass through so a renderSkeleton item can match the real items' metrics; and when
// children are provided they render as-is, so a template can reproduce a
// multi-part item (e.g. title + subtitle) out of several <Text loading> bars.
const ListItemSkeleton = (props) => {
  // Without vertical padding the bars of consecutive items touch and read as one
  // block; "s" is enough air for them to be seen as separate items.
  // eslint-disable-next-line no-unused-vars
  const { skeleton, children, paddingY = "s", index, ...rest } = props;
  const itemColumnsOverrideProps = useItemColumnsOverrideProps(rest.style);

  return (
    <Box
      as="li"
      role="presentation"
      aria-hidden="true"
      paddingY={paddingY}
      // The index of the item it stands for, when a run draws it: the window
      // is sized on skeletons like on the items they stand for.
      navi-list-item-index={index}
      {...rest}
      {...itemColumnsOverrideProps}
      baseClassName={`navi_list_item ${SKELETON_LIST_ITEM_CLASS}`}
    >
      {children ?? <Text loading />}
    </Box>
  );
};
const ListItemSkeletonResolver = {
  when: (props) => Boolean(props.skeleton),
  resolver: ListItemSkeleton,
};
// An item the run does not hold yet, drawn with a <List.Item> of the caller's
// (renderSkeleton) laid out like the item it announces. It stands where that
// item will be and is none: nothing names it — a position handed out, a
// selection, a count — and it takes the room it is given, never measured as
// an item's (see readItemRooms).
// Its box is an item's box, so the layout props it was given land where an
// item's do.
const ListItemStandIn = (props) => {
  // eslint-disable-next-line no-unused-vars
  const { index, id, children, ...rest } = props;
  const itemColumnsOverrideProps = useItemColumnsOverrideProps(rest.style);
  return (
    <Box
      as="li"
      role="presentation"
      aria-hidden="true"
      styleCSSVars={LIST_ITEM_STYLE_CSS_VARS}
      navi-list-item-index={index}
      {...rest}
      {...itemColumnsOverrideProps}
      baseClassName={`navi_list_item ${SKELETON_LIST_ITEM_CLASS}`}
    >
      {children}
    </Box>
  );
};
let listItemIdWarned = false;
let shortAnswerWarned = false;
const ListItemUI = (props) => {
  // A stable id only matters when the item's identity must survive reordering:
  // it carries a value or takes part in a search, which reorders items. A
  // purely presentational, static list needs none, so it is not nagged. (A
  // selectable item has one already: ListItemSelectable gives its own.) Said
  // once, in dev.
  if (import.meta.dev && !listItemIdWarned && props.id === undefined) {
    const identityMatters =
      Boolean(props.matchInfo) || props.value !== undefined;
    if (identityMatters) {
      listItemIdWarned = true;
      console.warn(
        "ListItem is missing an explicit id prop. Provide a stable id so pointed/selected state survives search reordering.",
      );
    }
  }
  const idDefault = useGeneratedId();
  props.id = props.id || idDefault;
  const listItems = useContext(ListItemsContext);
  const groupId = useContext(ListGroupContext);
  const searchNoMatchMode = useContext(SearchNoMatchModeContext);
  // The run this item belongs to, when it comes from one (see ListItems): it
  // gave the item its place and decided it is inside the render window.
  const runItem = useContext(ListRunItemContext);
  const slotId = useContext(ListSlotContext);
  // What the item is called in the list — the run's name for an item it draws,
  // whatever `id` the caller put on the element (a run item may need a DOM id of
  // its own, to keep clear of another element's). A position names an item by
  // this (see captureScrollAnchor), and an item asked for by name is found by
  // this (locateItem, findItemElement); the DOM id is the caller's.
  props.itemId = runItem ? runItem.id : props.id;
  const matchInfo = props.matchInfo;
  // Expose match on the item: the list counts non-matching items via
  // `item.match === false` (drives noMatchCount → allNoMatch → the searchFallback
  // / hide-when-empty behavior). Without this a matchInfo-based search would
  // filter items out but never register them as "no match".
  // (filtered/hidden/muted are derived from it in ListItemFirstResolver.)
  if (matchInfo) {
    props.match = matchInfo.match;
  }
  if (
    import.meta.dev &&
    runItem &&
    matchInfo?.match === false &&
    searchNoMatchMode === "remove"
  ) {
    listItems.warnRunItemRemoved();
  }
  // Where an item sits is where it was declared, full stop: a list is written in
  // the order it reads. Its slot is what says that — a search that reorders
  // items reorders the items it declares, and the slots follow. An item drawn by a
  // run already knows its place; the run gave it. The place is taken in the
  // name of this very component (idDefault, not the item's id): two components
  // may stand for the same item for a moment, one leaving as the other arrives,
  // and the one leaving must give back its own place, not the newcomer's.
  if (!runItem) {
    if (props.filtered) {
      listItems.drop(idDefault);
    } else {
      props.index = listItems.take(idDefault, 1, slotId);
    }
  }
  // Every item that renders says so, whether it was declared one by one or
  // drawn by a run: what it is (its value, whether it is selected) and whether
  // it mounts at all are written where it renders, in one place.
  listItems.draw(idDefault, {
    ownerId: runItem ? runItem.ownerId : idDefault,
    place: props.index,
    groupId,
    data: props,
  });
  useLeaveListAtUnmount(() => {
    listItems.erase(idDefault);
  });
  const separator = useContext(SeparatorContext);

  if (props.filtered) {
    return null;
  }
  // The separator an item wears is the one at the gap above it: none when
  // nothing of the list stands above it (see list_items.js), nor when the
  // separator says none for that gap.
  if (!separator || listItems.isFirst(idDefault)) {
    return <ListItemReal {...props} />;
  }
  // The gap index, only used as the function-form argument.
  const separatorVnode = resolveSeparatorVnode(separator, props.index - 1);
  if (isNoSeparator(separatorVnode)) {
    return <ListItemReal {...props} />;
  }
  // Said on the item: the element before it is its own separator, part of
  // its room (see readEndBefore) — a separator can be any element.
  const listItemVnode = <ListItemReal {...props} separated />;
  return (
    <>
      {props.hidden ? (
        // An item kept in the DOM but hidden keeps its separator, hidden with
        // it: the point of keeping an item that matches nothing is that
        // nothing moves, and a divider that leaves takes its own height away.
        // Wrapped rather than restyled: a separator is any children — a
        // string, a list of nodes — and its own style stays its own.
        <span data-list-separator-hidden="">{separatorVnode}</span>
      ) : (
        separatorVnode
      )}
      {listItemVnode}
    </>
  );
};
const ListItemReal = (props) => {
  const {
    ref,
    id,
    itemId,
    hidden,
    muted,
    loading,
    readOnly,
    error,
    onErrorDismiss,
    matchInfo,
    separated,
    children,
    ...rest
  } = props;
  // An item that failed says so in place of its content, and — when the caller
  // gave it somewhere to go — carries the way out with the message: the item
  // stands for something that never happened, so acknowledging the failure is
  // what makes it leave. Making it leave is the CALLER's move, not this one's:
  // the item it stands for is the caller's, and so is whatever animates its
  // departure (navi starts no view transition of its own — the browser has to
  // see the state change, which only the caller can arrange).
  const pendingScrollRef = useContext(PendingScrollRefContext);
  const pendingScroll = pendingScrollRef.current;
  // Asked for by name, or by index when the item had none to give yet (see
  // scrollToItem); a name is compared as the text it is in the DOM.
  const needScrollOnMount =
    pendingScroll &&
    (pendingScroll.id === undefined
      ? pendingScroll.index === rest.index
      : pendingScroll.id === String(itemId));
  useLayoutEffect(() => {
    if (!needScrollOnMount) {
      return;
    }
    const itemEl = ref.current;
    if (!itemEl) {
      return;
    }
    pendingScroll.resolve(itemEl);
  }, [needScrollOnMount]);

  // CSS Highlight API: mark matching text ranges from matchInfo.matchRanges,
  // if any (there is no standalone highlight prop — see ListItem's own doc).
  useSearchHighlight(ref, matchInfo?.matchRanges, [children, hidden]);

  // Where the item stands, said for assistive technology over the whole
  // collection: a window draws thirty items of two hundred, and a list
  // counted from the DOM would be thirty items long.
  const listItems = useContext(ListItemsContext);
  const setsize = listItems.totalSignal.value;
  const posinset = typeof rest.index === "number" ? rest.index + 1 : undefined;
  const position = useMemo(
    () => (posinset === undefined ? null : { posinset, setsize }),
    [posinset, setsize],
  );

  const itemColumnsOverrideProps = useItemColumnsOverrideProps(rest.style);
  // <List itemTransition>: the item carries the name it is to be paired by, and
  // the stylesheet turns it into a view-transition-name where a browser can
  // draw it inside the list (see the @supports block in the css above).
  const itemTransition = useContext(ItemTransitionContext);

  // Pressing an item that is busy or read-only must say why nothing happens,
  // where the press happened — a control does this through its own interaction
  // gate, and a list item has none (same situation as picker_spin's way-out
  // buttons). Caught in the capture phase so the buttons the item contains never
  // see the press either: it is the ITEM that is unavailable, not one of its
  // parts.
  const blocked = loading || readOnly;
  // …and handed to the controls the item holds, read-only in the item's words:
  // a press is one way in, the keyboard is another (Enter, Space on a focused
  // button or link), and each control refuses through its own gate whichever
  // way it is asked. Busy is handed as read-only too: busy from above only
  // concerns the control whose press a run is wearing, and an item whose fate is
  // in flight must not take another order from any of them.
  const readOnlyFromAbove = useContext(ReadOnlyContext);
  const readOnlyMessageFromAbove = useContext(ReadOnlyMessageContext);
  const readOnlyHandedDown = blocked ? true : readOnlyFromAbove;
  const blockedMessage = blocked
    ? listItemBlockedMessage(loading, props)
    : undefined;
  const readOnlyMessageHandedDown = blocked
    ? blockedMessage
    : readOnlyMessageFromAbove;
  // The primary button only: a right (or middle) click asks the browser for its
  // own menu — copying the item's text, opening a link it holds in a tab — and
  // none of that acts on the item, so a busy item has no reason to swallow it.
  // What is layered OVER the item is not part of it: the callout explaining why
  // the item is blocked is parented to the item (that is how it is anchored), so
  // a capture-phase block would swallow the press on its own close button — the
  // callout could then never be dismissed. Anything inside a popover is someone
  // else's business.
  const isOverlaidOnItem = (event) =>
    event.target.closest && event.target.closest("[popover]");
  const blockInteraction = (event) => {
    if (event.button !== 0 || isOverlaidOnItem(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };
  // Whether the click about to arrive belongs to a press that started on this
  // item. A click can be delivered here without one: dismissing the callout
  // presses its close button, the callout goes away, and the click that follows
  // is delivered to whatever is now under the pointer — this item.
  const pressStartedHereRef = useRef(false);

  const calloutRef = useRef(null);
  const explainBlockedInteraction = (event) => {
    if (event.button !== 0 || isOverlaidOnItem(event)) {
      return;
    }
    pressStartedHereRef.current = true;
    // An item that IS a control has one already able to answer this, in the same
    // words it uses for the keyboard, and it is the one the callout would be
    // anchored on either way — two answers would be two callouts on one anchor,
    // toggling each other off (see `reopen` in openCallout).
    //
    // Asked before the press is blocked, not after: a gate handed an event
    // already prevented reads it as "someone else took this one" and steps
    // back without a word (see onRequestInteraction).
    const controlHost = isControlRoot(event.currentTarget)
      ? findControlHost(event.currentTarget)
      : null;
    if (controlHost) {
      dispatchRequestInteraction(controlHost, {
        event,
        name: "press on a blocked item",
      });
      blockInteraction(event);
      return;
    }
    blockInteraction(event);
    // One at a time, and not the one that just dismissed it (see the refs).
    if (calloutRef.current && calloutRef.current.opened) {
      return;
    }
    calloutRef.current = openCallout(blockedMessage, {
      anchorElement: event.currentTarget,
      status: "info",
      openingEvent: event,
    });
  };
  useLayoutEffect(() => {
    if (blocked) {
      return;
    }
    // The wait is over, so the sentence explaining it has nothing left to say.
    const callout = calloutRef.current;
    if (callout && callout.opened) {
      callout.close();
    }
    calloutRef.current = null;
  }, [blocked]);

  return (
    <Box
      as="li"
      baseClassName="navi_list_item"
      styleCSSVars={LIST_ITEM_STYLE_CSS_VARS}
      id={id}
      navi-list-item-real={itemId}
      navi-list-item-index={rest.index}
      navi-list-item-separated={separated ? "" : undefined}
      aria-posinset={posinset}
      aria-setsize={position ? setsize : undefined}
      {...rest}
      {...itemColumnsOverrideProps}
      index={undefined}
      selected={undefined}
      // Read by listItemBlockedMessage, not by the element.
      readOnlyMessage={undefined}
      busyMessage={undefined}
      // We use aria-hidden and not hidden because hidden would be forced to
      // display: none while here we want to keep it in the DOM to avoid layout shift
      // but visually hidden
      aria-hidden={hidden}
      inert={hidden ? true : undefined}
      navi-muted={muted ? "" : undefined}
      // An item of a list is edited item by item — created, saved, deleted — so
      // waiting on a server and being untouchable are states of the ITEM, not
      // only of a control inside it. Loading implies read-only: an item whose
      // fate is in flight must not take another order in the meantime.
      navi-loading={loading ? (loading === true ? "" : loading) : undefined}
      navi-readonly={readOnly || loading ? "" : undefined}
      aria-busy={loading ? "true" : undefined}
      aria-readonly={readOnly ? "true" : undefined}
      navi-error={error ? "" : undefined}
      data-view-transition-name={
        itemTransition ? viewTransitionNameOfItem(id) : undefined
      }
      onPointerDownCapture={blocked ? explainBlockedInteraction : undefined}
      onClickCapture={
        blocked
          ? (event) => {
              // A click no press made (the keyboard, detail 0) is not the one
              // a press here left behind, whatever a press that never ended in
              // a click left in the ref: the control it reaches refuses it
              // itself (see the read-only handed down below).
              if (!pressStartedHereRef.current || event.detail === 0) {
                return;
              }
              pressStartedHereRef.current = false;
              blockInteraction(event);
            }
          : undefined
      }
      ref={ref}
    >
      {/* The error IS the item's content: what the item stood for did not
          happen, so showing it as if it had would be a lie — same choice as
          the list's own error, one item down. */}
      {error ? (
        <>
          <span className="navi_list_error_icon" aria-hidden="true">
            ⚠
          </span>
          <span className="navi_list_item_error_message">
            {error === true ? "Something went wrong." : error}
          </span>
          {onErrorDismiss && (
            <button
              type="button"
              className="navi_list_item_error_dismiss"
              onClick={onErrorDismiss}
            >
              {buttonI18n("button.close", props)}
            </button>
          )}
        </>
      ) : (
        <ListItemPositionContext.Provider value={position}>
          <ReadOnlyContext.Provider value={readOnlyHandedDown}>
            <ReadOnlyMessageContext.Provider value={readOnlyMessageHandedDown}>
              {children}
            </ReadOnlyMessageContext.Provider>
          </ReadOnlyContext.Provider>
        </ListItemPositionContext.Provider>
      )}
      {/* Drawn on top of the item, taking no space: the item keeps whatever
          layout it was given (a flex row, a grid of columns…) while it waits. */}
      {loading && (
        <LoadingOutline loading color="var(--navi-loader-color)" inset={-1} />
      )}
    </Box>
  );
};

const LIST_ITEM_STYLE_CSS_VARS = {
  "borderRadius": "--list-item-border-radius",
  "borderWidth": "--list-item-border-width",
  "borderStyle": "--list-item-border-style",
  "padding": "--list-item-padding",
  "paddingX": "--list-item-padding-x",
  "paddingY": "--list-item-padding-y",
  "paddingTop": "--list-item-padding-top",
  "paddingRight": "--list-item-padding-right",
  "paddingBottom": "--list-item-padding-bottom",
  "paddingLeft": "--list-item-padding-left",
  "color": "--list-item-color",
  "backgroundColor": "--list-item-background-color",
  "fontWeight": "--list-item-font-weight",
  "borderColor": "--list-item-border-color",
  ":-navi-pointed": {
    color: "--list-item-color-keyboard-pointed",
    backgroundColor: "--list-item-background-color-keyboard-pointed",
  },
  // The mouse over an item is the item pointed by the mouse: what the
  // selectable list's [data-hover] rule reads.
  ":hover": {
    color: "--list-item-color-mouse-pointed",
    backgroundColor: "--list-item-background-color-mouse-pointed",
  },
  ":-navi-selected": {
    color: "--list-item-color-selected",
    backgroundColor: "--list-item-background-color-selected",
    borderColor: "--list-item-border-color-selected",
  },
  ":-navi-selected:hover": {
    color: "--list-item-color-selected-hover",
    backgroundColor: "--list-item-background-color-selected-hover",
  },
  ":disabled": {
    color: "--list-item-color-disabled",
    backgroundColor: "--list-item-background-color-disabled",
  },
};

/**
 * ListItem — one item of a list.
 *
 * Must be used inside <List>. Declared one by one, its place is where it is
 * declared; drawn by a <List.Items>, the run gives it its place and its id.
 * Either way the item registers itself with the list, which is what makes what
 * it says about itself (its value, whether it is selected) the one description
 * of it. Props not listed here are forwarded to the rendered <li> (Box layout
 * props included).
 *
 * Its paint is navi's rule, fed by `--list-item-*` variables: `backgroundColor`,
 * `color`, `fontWeight`, `padding*`, `borderWidth`, `borderStyle`,
 * `borderColor` and `borderRadius` write them, and so can an app class
 * (`.card { --list-item-border-style: dotted }`). A class setting
 * `background-color` or `border` itself ties with navi's rule, and the order
 * the sheets were adopted in decides (see docs/css_architecture.md).
 *
 * @type {import("preact").FunctionComponent<{
 *   id?: string,
 *   selectable?: boolean,
 *   value?: any,
 *   selected?: boolean,
 *   defaultSelected?: boolean,
 *   pointed?: boolean,
 *   selectableArea?: "all" | "manual",
 *   skeleton?: boolean,
 *   error?: boolean | import("preact").ComponentChildren,
 *   onErrorDismiss?: (event: Event) => void,
 *   loading?: boolean | "adding" | "removing" | "updating",
 *   readOnly?: boolean,
 *   filtered?: boolean,
 *   hidden?: boolean,
 *   matchInfo?: {match: boolean, matchScore?: number, matchRanges?: Array<[number, number]>},
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 * @param {string} [props.id]
 *   The element's id, and the item's name in the list — unless a
 *   `<List.Items>` run draws it: a run names its items itself (their `id`,
 *   what its `itemId` answers, or the key its source names them by), whatever
 *   DOM id they wear. The name is what the list's own commands take as their
 *   value — `--navi-select` and `--navi-unselect` (an item drawn: the control
 *   it carries exists only while it is), `--navi-scroll` (any item, drawn or
 *   not) — and what the keyboard's current item is kept by. Compared as text:
 *   `42` and `"42"` name the same item. A command aimed at an element
 *   (`commandFor`) names its DOM id. Auto-generated if omitted.
 * @param {boolean} [props.selectable]
 *   The item participates in selection (radio or checkbox depending on whether
 *   the parent List has `multiple`). Requires `value` and typically a
 *   <SelectableInput /> child. Inherited from `<List selectable>` — pass
 *   `false` for an item that is only there to be read, and nothing otherwise.
 * @param {any} [props.value]
 *   The JS value emitted by the list's action/uiAction when this item is
 *   selected. Can be any type (string, number, object…), compared by `===`:
 *   an object value must be the same object at every render — a store item,
 *   not a copy rebuilt from the JSON.
 * @param {boolean} [props.selected]
 *   Controlled selected state. Pass `selected === value` (single) or
 *   `selected.includes(value)` (multiple) from parent state. `defaultSelected`
 *   is the uncontrolled form.
 * @param {boolean} [props.pointed]
 *   Controlled "pointed" state (the :-navi-pointed pseudo state): the item a
 *   connected control designates without selecting it.
 * @param {"all"|"manual"} [props.selectableArea="all"]
 *   Where a press selects the item. "all" is the whole item: its content is
 *   see-through to the pointer, so a press on a word, on the padding, or
 *   between two cells selects — everywhere except on what answers a press for
 *   itself (a link, a button, a control, a popup opened from the item), which
 *   keeps its own press. "manual" gives the press back to the content
 *   entirely: only the <SelectableInput /> the item draws selects.
 * @param {boolean} [props.skeleton]
 *   Render a non-interactive placeholder item (a shimmering bar) instead of a
 *   real item. This is what a `renderSkeleton` returns for an item on its way;
 *   Box layout props (padding…) pass through so the placeholder can match the
 *   real items' metrics.
 * @param {boolean|import("preact").ComponentChildren} [props.error]
 *   What this item stood for failed: the message replaces its content, styled
 *   like the list's own error. `true` shows a generic sentence. When
 *   `onErrorDismiss` is given, a dismiss button is drawn next to the message
 *   and calls it.
 * @param {boolean|"adding"|"removing"|"updating"} [props.loading]
 *   The item is waiting on something: it draws a loading outline and, like
 *   readOnly, takes no order. Works on any item, not only a selectable
 *   one — a list is edited item by item. Rather than true, say WHAT it is
 *   waiting for, which is what a press on it then answers: "adding" (joining
 *   the list), "removing" (leaving it), "updating" (being saved where it is).
 *
 *   All three are about the item as a thing the LIST holds, never about the
 *   selection: a selectable item taken while its list sends says so on its own
 *   ("le choix est en cours d'enregistrement", "la sélection…" in a `multiple`
 *   list), and needs no `loading` for that.
 * @param {boolean} [props.readOnly]
 *   The item cannot be acted on: dimmed, a press on it is swallowed and
 *   answered by the item, and the navi controls it holds (a Button, a Link, a
 *   field) are read-only too, so the keyboard reaching one — Enter, Space —
 *   is refused by that control, in the item's words (`readOnlyMessage`, or
 *   `busyMessage` while loading): its `action` and `command` do not run, and
 *   an `onClick` of the app's own runs as on any read-only control. Markup of
 *   your own (a plain `<a>`, a `<button>`) is held for the pointer only.
 * @param {boolean} [props.filtered]
 *   Excluded from the visible count and removed from the DOM entirely.
 * @param {boolean} [props.hidden]
 *   Excluded from the visible count but kept in the DOM, invisible and inert:
 *   it keeps its place and is measured like any item — layout is preserved.
 * @param {{match: boolean, matchScore?: number, matchRanges?: Array<[number, number]>}} [props.matchInfo]
 *   Participation in a matching system (search, filter…): the object
 *   useSearchText's getItemMatchInfo(item) returns, or any object shaped the
 *   same way. There is no standalone match/matchScore/highlight prop —
 *   matchInfo is the only way to wire this up. `match: false` is interpreted
 *   per the List's own searchNoMatchMode ("remove" -> filtered,
 *   "invisible_and_inert" -> hidden, "muted" -> muted). `matchScore` is the
 *   item's search relevance (higher = more relevant), only read for the
 *   search-driven scroll-to-top-match behavior. `matchRanges` are [start, end]
 *   ranges highlighted via the CSS Highlight API.
 */
export const ListItem = /*#__PURE__*/ createComponentResolver(
  [
    ListItemFirstResolver,
    ListItemRunResolver,
    ListItemSkeletonResolver,
    ListItemSelectableResolver,
    ListItemHeaderOrFooterResolver,
    ListItemPresentationResolver,
    ListItemUI,
  ],
  // Rendered by the hundred, and almost always with the same primitive props:
  // a selection change re-renders the list, and every item but two has nothing
  // to change.
  { pure: true },
);

// The walk that gives the list's children their places: a slot for each of
// them, declared to the list's items all at once before any child renders,
// and handed to the child through a provider of its own — which is what lets
// the item reach it however deep the caller buried it in components of theirs.
//
// A slot is named the way preact tells the child apart: by key when it has
// one, by position otherwise, and inside the array it was given in — a nested
// array is one child to preact, so what follows the array keeps its name
// however many items the array holds. A child preact would not render (null,
// a boolean) has no slot: it is not there.
const ListDeclaredChildren = ({ children }) => {
  const listItems = useContext(ListItemsContext);
  const parentSlotId = useContext(ListSlotContext);
  if (parentSlotId !== null && listItems.slotHasOwner(parentSlotId)) {
    return children;
  }
  const slotIds = [];
  const declared = [];
  declareChildren(
    children,
    parentSlotId === null ? "" : `${parentSlotId}/`,
    slotIds,
    declared,
  );
  listItems.declareSlots(parentSlotId, slotIds);
  return <>{declared}</>;
};
const declareChildren = (children, prefix, slotIds, declared) => {
  const childArray = Array.isArray(children) ? children : [children];
  let index = 0;
  for (const child of childArray) {
    if (Array.isArray(child)) {
      declareChildren(child, `${prefix}${index}/`, slotIds, declared);
    } else if (
      child !== null &&
      child !== undefined &&
      child !== false &&
      child !== true
    ) {
      const slotId =
        child.key === undefined || child.key === null
          ? `${prefix}i${index}`
          : `${prefix}k${child.key}`;
      slotIds.push(slotId);
      declared.push(
        <ListSlotContext.Provider key={slotId} value={slotId}>
          {child}
        </ListSlotContext.Provider>,
      );
    }
    index++;
  }
};

const VISIBILITY_HIDDEN_STYLE = { visibility: "hidden" };

/**
 * List.Items — a run of items given as data rather than as one component each.
 *
 * The list renders `renderItem` only for the items inside its render window; the
 * others cost nothing but their place. A run that stands for more items than it
 * holds draws the rest as skeletons the moment they enter the window, and asks
 * for them — which is what makes an infinitely scrolled list nothing more than
 * a list that says how many items it has.
 *
 * A collection held in memory is given whole: `items={users}`. The run holds all
 * of them from the first render and never asks for anything — it is still the
 * render window that decides how many are drawn.
 *
 * A collection read a slice at a time comes from `itemsAction(range)`: the run
 * asks for what it is about to draw and keeps what it gets. The range says the
 * same thing three ways, so a source can read it however it paginates —
 * `{ start, end }` (places in the collection, `end` included as in
 * `Range: items=0-99`; a negative `start` counting back from the end like
 * `Range: items=-25`, which is what a list opening on its last items asks for
 * before it knows how many there are), `limit` (how many items:
 * `end - start + 1` — an API whose end is excluded is called with
 * `start + limit`), and
 * `before`/`after`/`around` (the id of an item to count from, for a source
 * paginating by cursor). Answer with the items (an array — that is all of
 * them), or with a range the way a Content-Range does: `{ items, start, count }`
 * — these items, at this place, out of that many. May be async. The range also
 * carries a `signal`, aborted when the list stops wanting those items (the
 * window has moved on) — pass it to fetch to call the request off.
 *
 * A resource answers through its range reader:
 * `itemsAction={GAME.GET_RANGE.bindParams({ radar })}` — the items are upserted
 * into the store on their way in, so the list draws store items rather than
 * copies of the JSON. The list holds the slices, the store holds the objects
 * (see docs/resource.md).
 *
 * A collection that changes as a whole (a search reordering it) is a different
 * collection, and the run draws it from its first item: with `items`, another
 * array is another collection; with `itemsAction`, another reader is — a
 * reader bound to other params (`bindParams({ q })` with another `q`). A param
 * held in a signal changes what the reader reads without changing the reader:
 * give the run a `key` that follows it. So does a plain function given as
 * `itemsAction`: another function is not another collection.
 *
 * An item says what it is where it is drawn: `renderItem` returns a
 * `<List.Item>` carrying its own props (`selectable`, `value`, `selected`…),
 * and the item registers itself with the list from there — there is no second
 * place describing the same item.
 *
 * Several runs can live in one list, next to plain `<List.Item>` children and
 * inside `<List.Group>`s; each takes its place in declaration order.
 *
 * @type {import("preact").FunctionComponent<{
 *   renderItem: (item: any, index: number, state: {refreshing: boolean, refreshError: any}) => import("preact").ComponentChildren,
 *   findText?: (item: any, index: number) => string,
 *   items?: any[],
 *   itemId?: (item: any) => string | number,
 *   itemsAction?: (range: {start: number, end: number, limit: number, before?: string, after?: string, around?: string, count?: number, signal: AbortSignal}) => any,
 *   debounce?: number,
 *   count?: number,
 *   groupBy?: (item: any, index: number) => any,
 *   groupOfMissing?: (index: number) => any,
 *   renderGroupLabel?: (item: any, index: number, groupKey: any) => import("preact").ComponentChildren,
 *   groupLabelProps?: (item: any, index: number, groupKey: any) => object,
 *   groupLabelSticky?: boolean,
 *   groupProps?: (item: any, index: number, groupKey: any) => object,
 *   pageSize?: number,
 *   memoryBudget?: number,
 *   renderSkeleton?: false | ((index: number) => import("preact").ComponentChildren),
 *   itemSize?: (index: number) => number,
 *   renderError?: (failure: {error: any, retry: () => void, start: number, end: number}) => import("preact").ComponentChildren,
 *   onRequestStateChange?: (state: {busy: boolean, refreshing: boolean, refreshError: any, range: {start: number, end: number}|null}) => void,
 *   onCountChange?: (count: number|undefined) => void,
 * }>}
 * @param {(item: any, index: number, state: {refreshing: boolean, refreshError: any}) => any} props.renderItem
 *   What is drawn for one item, given its data and where it sits — its place in the list,
 *   which is its rank in the collection plus whatever items are declared before
 *   the run. `state.refreshing` says the items drawn are the ones from before
 *   while the run reads the collection again — the list carries
 *   `navi-refreshing` for the same reason. `state.refreshError` is what the
 *   last reading again failed with, `null` once one answers: the items stay
 *   as they were. What it returns is kept for each
 *   item drawn and handed back as long as the function, the item, its index
 *   and its state are the same: an inline `renderItem` in a component that
 *   re-renders redraws every item. What changes inside an item is read in
 *   the item's own component, or listed in `useCallback`'s deps. Kept while
 *   the item is drawn and not after: an item coming back into the render
 *   window is drawn anew.
 * @param {(item: any, index: number) => string} [props.findText]
 *   The text of an item as the browser's find in page (Cmd/Ctrl + F) sees it
 *   while the item is not drawn — without it, find reaches only the items in the
 *   render window. The items held off screen then carry that text where they
 *   stand, hidden until the browser finds it there: it scrolls to the place,
 *   and the list draws the item. One line per item. An item the run does not hold
 *   yet has nothing to be found by.
 * @param {any[]} [props.items]
 *   The collection, when it is held in memory: all of it, in order. Nothing is
 *   ever asked for — `itemsAction`, `count`, `pageSize` and `memoryBudget` have
 *   no part to play, and no item is ever a skeleton. Every item takes its
 *   room, whether the run draws it or holds it in a filler: a search that
 *   is to remove items (`searchNoMatchMode="remove"`) is applied to the array
 *   itself — `useSearchText(…, { noMatch: "remove" })` — not to the items it
 *   draws.
 *   Every item carries an `id`, or `itemId` says what stands for it.
 * @param {(item: any) => string | number} [props.itemId]
 *   The id of an item whose data does not hold it under `id`:
 *   `(route) => route.properties.route_id`, or `(name) => name` for a
 *   collection of distinct strings. Unique in the list: it is what the list
 *   calls the item by, drawn or not, and so what tells another item at the
 *   same place from the same one. Read from the item alone, never made from
 *   its place. Dev warns about an item with no id; the `id` given to the
 *   `<List.Item>` of `renderItem` names the element only. No part to play with
 *   a resource's range reader, whose `idKey` says it already.
 * @param {(range: object) => any} [props.itemsAction]
 *   Where the items come from when the collection is read a slice at a time:
 *   a resource's range reader (`RESOURCE.GET_RANGE.bindParams(...)`). Its
 *   items are called by the resource's `idKey`; those a plain function answers
 *   carry an `id`, or `itemId` says what stands for it, as in `items`.
 * @param {number} [props.count]
 *   How many items the collection holds, when the app knows it before the
 *   first answer: a total shown elsewhere, a profile saying how many there are.
 *   The list is then as long as the collection from its first frame: it opens
 *   where it is held, the scrollbar right, and asks for that window. Without
 *   it, the run stands for skeletons up to the item the list opens on and a
 *   page past it, until the first answer says how many there are. Not worth a
 *   request of its own, since the first answer gives it (see docs/scroll.md,
 *   "What a run knows when it opens").
 * @param {number} [props.debounce]
 *   Milliseconds the reader must hold still before the run draws the
 *   collection it reads: params following a field as the user types
 *   (`bindParams({ q })`) ask once typing stops, not once per key. Meanwhile
 *   the run keeps drawing the collection from before, `refreshing`. The
 *   first collection is drawn at once.
 * @param {(item: any, index: number) => any} [props.groupBy]
 *   What tells items that belong together apart from the others — the day of a
 *   message, the month of a game. Consecutive items sharing it are wrapped in a
 *   `<List.Group>` whose label (`renderGroupLabel`) stays on screen for as long
 *   as one of them is. The groups are found in the data as it arrives, which is
 *   the only way a list that discovers its items page by page can have any.
 *   In a list whose items run along y, a group the render window cuts is laid
 *   out by the list, its label over its first items, so that the label — held
 *   in the room of the item opening the group — takes no room twice; the
 *   group's own start (a margin, a border, a padding `groupProps` gives it)
 *   is held there too, and is not drawn while it lies above the window.
 *   Along x the label of a cut group takes its room, as in a group drawn
 *   whole.
 * @param {(index: number) => any} [props.groupOfMissing]
 *   The group of an item the run does not hold yet, when the app knows it
 *   before the item arrives (the spans of a thread: past, today, the days
 *   ahead). Its skeleton is then drawn in that group, label included, so
 *   nothing moves when the page lands. It must answer what `groupBy` will for
 *   that item — the group is otherwise replaced at landing, which dev warns
 *   about. `undefined`: navi's own rule, an item not held between two items of
 *   one group is in that group, one at a group's edge in none. A group opened
 *   by an item not held calls `renderGroupLabel`, `groupLabelProps` and
 *   `groupProps` with `item` undefined: they read the index or the group key.
 * @param {(item: any, index: number, groupKey: any) => any} [props.renderGroupLabel]
 *   The label of the group an item opens, given that item and the group's key.
 * @param {(item: any, index: number, groupKey: any) => object} [props.groupLabelProps]
 *   The props the label of the group an item opens carries — `class`,
 *   `data-*`, anything a `<span>` takes. For a label that says something about
 *   its group (a day behind us, today, one ahead) rather than just naming it:
 *   the state then sits on the element the CSS styles, instead of being read
 *   back from a child.
 * @param {(item: any, index: number, groupKey: any) => object} [props.groupProps]
 *   The props the group element carries — `className`, `data-*` — for what
 *   belongs to the whole group: a frame around today's games, a background
 *   behind a section. Asked of the item opening the group as drawn, which is
 *   its first item the window holds when the window cuts the group: say
 *   something every item of the group shares, the group key at best, or the
 *   props change as the window slides. A paint is fine, and so are a frame (a
 *   border) and air (a margin, a padding) in a list along y: a group begun
 *   above the window drops their start, off screen (see `groupBy`).
 * @param {boolean} [props.groupLabelSticky=true]
 *   `false`: the label stays in the flow, a boundary scrolled past with its
 *   group instead of riding the top of the screen — a thread of days whose
 *   cards must not slide under a band, a "past" line in a list the page
 *   scrolls. It paints nothing of its own then: its display and background
 *   are defaults a `groupLabelProps` class takes back.
 * @param {number} [props.pageSize=100]
 *   The least an ask covers. A turn of the wheel opens a hole three items wide;
 *   asking for exactly that would ask again at the next turn, so a hole
 *   narrower than a page grows to one, away from the items already held. A
 *   hole wider than a page is asked for whole.
 * @param {number} [props.memoryBudget=1000]
 *   How many items the run keeps in memory. Past that, the ones far from what is
 *   on screen are dropped (and asked for again if the user goes back) — the
 *   same trade the render window makes with the DOM, one order of magnitude
 *   further out. `Infinity` keeps every item the run ever received; `0` keeps
 *   only the ones around the window. Read through a resource's range reader,
 *   an item dropped leaves the resource's store as well, a second or two later,
 *   unless something else holds it: another list, the ranks the reader keeps
 *   for the list's next mount (trimmed by the same budget), a render reading
 *   it by id (`useById`), a row pointing at it through a relation. A row an
 *   action, a pushed message or the app wrote stays for as long as the store.
 * @param {false|(index: number) => any} [props.renderSkeleton]
 *   What to draw for an item the run does not hold, at the room that item will
 *   take: a screen of skeletons alone has no item for the list to hold still,
 *   and when the page lands, what is below a skeleton of the wrong size moves
 *   by the difference (see docs/scroll.md). Defaults to List's own
 *   `renderSkeleton`, then to a bare `<List.Item skeleton>`; `false` leaves the
 *   item empty (its room is still held, or the list would jump as it loads).
 * @param {(index: number) => number} [props.itemSize]
 *   The room the item at an index takes along the scroll axis, in px, known
 *   before the item arrives: from where the item before it ends to where it
 *   ends — what stands between the two is its own (the gap, a separator, the
 *   label of the group it opens; the first item of the list has no gap before
 *   it). The fillers then hold every item the list has not drawn at its own
 *   room instead of List's `virtualItemSize`, and an item drawn above the
 *   screen takes exactly the room held for it: nothing on screen moves. It is
 *   the only way the screen holds still during a fling on iOS, where writing
 *   the scroll to correct it would stop the fling. The same index
 *   `renderSkeleton` is given — the two draw on the same knowledge. A room
 *   measured on an item drawn wins over it, and in development one that
 *   differs from it is reported. Items side by side in a grid (`columns`)
 *   share a line, which keeps `virtualItemSize`. A lookup, never a layout or
 *   style read: the rooms of the whole run are summed once per function (what
 *   the fillers hold is then read from the sums at each window slide), and it
 *   is asked again for the items drawn or held. So a function defined once,
 *   not inline at each render: a new one sums the run again.
 * @param {(failure: {error: any, retry: () => void, start: number, end: number}) => any} [props.renderError]
 *   What to draw where items were asked for and never came: given the `error`,
 *   a `retry` to call, and the `start`/`end` of the range that failed — the
 *   collection's own ranks, as `itemsAction` was asked for them. Defaults to an
 *   inline message with a retry button, drawn on the item the user is looking
 *   at.
 * @param {(state: {busy: boolean, refreshing: boolean, refreshError: any, range: {start: number, end: number}|null}) => void} [props.onRequestStateChange]
 *   Called when the run starts or stops asking for items — for the screen around
 *   the list to say that it is looking (the items themselves have skeletons and
 *   `refreshing` already). `busy` covers every ask, first slice and holes
 *   opened by scrolling included; `refreshing` is the subset where items already
 *   held are being read again; `refreshError` is what the last such reading
 *   failed with — the items stay drawn as they were — and `null` once one
 *   answers; `range` is what is being asked for, in the
 *   collection's own ranks as `itemsAction` sees them, `null` once nothing is.
 *   A range called off and asked again right away stays one `busy`, and a list
 *   unmounted while asking says `busy: false` once, on its way out: a request
 *   of its landing after that says nothing.
 * @param {(count: number|undefined) => void} [props.onCountChange]
 *   Called with how many items the collection holds when that changes — for
 *   the screen around the list to say it ("5 of 83 books"): the `count` the
 *   source answers with each slice, or the one given to the run.
 *   `undefined` until it is known; a run drawing another collection says it
 *   again, so the number always belongs to the collection on screen.
 */
export const ListItems = ({ itemsAction, debounce, ...props }) => {
  // Read so that this component renders in the pass of the List moving its
  // window, and the run with it: the List frames its window on the items its
  // runs drew in that same commit (see settleWindow). Skipped as an unchanged
  // child, it would leave the run to a render of its own, after that commit.
  useContext(RenderWindowContext);
  const { reader, settling } = useSettledReader(itemsAction, debounce);
  return (
    <ListItemsRun
      // Another reader is another collection — bindParams gives back the
      // reader it made for equal params — and the run holds the ranks, the
      // count and the asks of the one it draws.
      key={reader && reader.isRangeReader ? readerKeyOf(reader) : undefined}
      itemsAction={reader}
      settling={settling}
      {...props}
    />
  );
};
const ListItemsRun = ({
  items,
  itemId,
  itemsAction,
  settling,
  count,
  memoryBudget,
  onRequestStateChange,
  onCountChange,
  ...runProps
}) => {
  const store = useItemStore({
    items,
    itemId,
    count,
    itemsAction,
    settling,
    pageSize: runProps.pageSize,
    memoryBudget,
    onRequestStateChange,
    onCountChange,
  });
  const nodes = useRunItems(store, runProps);
  nodes.push(<LeaveWatcher key="navi-list-run-leave" onLeave={store.letGo} />);
  return nodes;
};
const readerKeyByReader = new WeakMap();
let readerKeyPrevious = 0;
const readerKeyOf = (reader) => {
  let key = readerKeyByReader.get(reader);
  if (key === undefined) {
    readerKeyPrevious++;
    key = readerKeyPrevious;
    readerKeyByReader.set(reader, key);
  }
  return key;
};
// The reader the run draws: the one it is given, or under `debounce` the one
// it was drawing until the one given has held still that long. Only between
// two range readers — the first collection is drawn at once, and a collection
// held in memory costs no request to follow.
const useSettledReader = (itemsAction, debounce) => {
  const settledRef = useRef(itemsAction);
  const [, setSettleCount] = useState(0);
  const settled = settledRef.current;
  const waits =
    Boolean(debounce) &&
    itemsAction !== settled &&
    Boolean(itemsAction && itemsAction.isRangeReader) &&
    Boolean(settled && settled.isRangeReader);
  if (!waits) {
    settledRef.current = itemsAction;
  }
  useLayoutEffect(() => {
    if (!waits) {
      return undefined;
    }
    const timeout = setTimeout(() => {
      settledRef.current = itemsAction;
      setSettleCount((settleCount) => settleCount + 1);
    }, debounce);
    return () => {
      clearTimeout(timeout);
    };
  }, [waits, itemsAction, debounce]);
  return waits
    ? { reader: settled, settling: true }
    : { reader: itemsAction, settling: false };
};

// The items a `loading` list is told to expect (loadingSkeletonCount): a run
// holding none of them, and asking for none — they arrive through the app.
// Drawn as a run's missing items are, under the render window with fillers
// holding the room of the rest, since that is what they stand for.
const ListLoadingItems = ({ count }) => {
  return useRunItems(createStoreHoldingNothing(count), LOADING_ITEMS_PROPS);
};
const LOADING_ITEMS_PROPS = {};
const createStoreHoldingNothing = (itemCount) => {
  return {
    itemCount,
    idOfItem: () => undefined,
    failure: null,
    refreshing: false,
    refreshError: null,
    forget: () => {},
    retry: () => {},
    getItem: () => undefined,
    eachHeld: () => {},
    holds: () => false,
    owesNamedItem: () => false,
    useRequestMissing: () => {},
  };
};

let runItemIdWarned = false;
// Said once: every item of a run lacks it together, at every render. An object
// is not named by its reference: a run given copies, or pages read again, would
// call the same item by another name each time, and mount it anew.
const warnItemWithoutId = (item, index) => {
  if (runItemIdWarned) {
    return;
  }
  runItemIdWarned = true;
  const itemDescription =
    item !== null && typeof item === "object"
      ? `it has ${Object.keys(item).join(", ")}`
      : `it is ${JSON.stringify(item)}`;
  console.warn(
    `<List.Items>: the item at index ${index} has no id (${itemDescription}). Every item of a run needs one: an "id" on the item, or itemId={(item) => item.slug} to say what stands for it. Without it the list calls the item by its place, so it cannot tell another item standing there from the same one. The new item takes over the state and the measured size of the one before, and a search can change the best matches without the list going back to them. The id given to <List.Item> in renderItem names the element, not the item.`,
  );
};

// How many items share one element of the text a filler carries for find in
// page (see findText). One element per item would put back the DOM nodes the
// window saves; one per filler would be revealed whole — every item of it laid
// out — by the first match found in it.
const FIND_CHUNK_ITEM_COUNT = 64;

// What a run draws: the items its window frames, a skeleton for each one the
// store does not hold, and fillers holding the room of the items outside it.
// Which items are held, and fetching the others, is the store's (see
// useItemStore).
const useRunItems = (
  store,
  {
    renderItem,
    findText,
    pageSize,
    itemSize,
    groupBy,
    groupOfMissing,
    renderGroupLabel,
    groupLabelProps,
    groupLabelSticky = true,
    groupProps,
    renderSkeleton,
    renderError,
  },
) => {
  const ownerId = useGeneratedId();
  // Dev only: the group `groupOfMissing` put an item not held in, by rank,
  // checked against `groupBy` once the item lands.
  const missingGroupCheckRef = useRef(null);
  if (missingGroupCheckRef.current === null) {
    missingGroupCheckRef.current = { keyByRank: new Map(), warned: false };
  }
  const listItems = useContext(ListItemsContext);
  const slotId = useContext(ListSlotContext);
  const renderWindow = useContext(RenderWindowContext);
  const separator = useContext(SeparatorContext);
  // What is drawn for an item, kept by its data: a run rendering again (its
  // window moving, its first paint's budget giving way to the full one) hands
  // preact the same vnode for an item that has not changed, and preact leaves
  // that item's whole subtree alone. Only for a `renderItem` that is the same
  // function as last time — a new one may close over new state — and for an
  // item at the same index, in the same state (refreshing, refresh error):
  // everything the function is given.
  // What is kept is the item's wrapper (its context provider) with the item
  // inside, never the item's vnode alone in a fresh wrapper: preact clones a
  // vnode it has rendered before, so the item's vnode would be cloned at every
  // run render, and the one kept — the child of every wrapper drawn since —
  // would keep pointing at the wrapper it was first drawn in, and from there
  // at that render's whole output: every item drawn before it, back to the
  // first render, DOM and components included. The wrapper handed back whole
  // is skipped by preact as it is, and the item inside is the one in the tree.
  // Kept for the items the last render drew, and for them only: an item
  // leaving the window is unmounted, and one coming back is mounted anew
  // whatever it is handed, so an entry kept past the window would save
  // nothing and hold the item for as long as the run lives.
  const itemNodesRef = useRef(null);
  const itemNodesDrawnBefore =
    itemNodesRef.current && itemNodesRef.current.renderItem === renderItem
      ? itemNodesRef.current.byItem
      : null;
  const itemNodesByItem = new Map();
  const renderItemSkeleton =
    renderSkeleton === undefined ? listItems.renderSkeleton : renderSkeleton;
  // An item on its way takes the room the list reserves for it: anything else
  // and the items drawn stop short of where the scroll says they are. Read
  // where an item is actually missing, and not before: the size settles after
  // the first commit, and a run holding every item it draws would otherwise be
  // redrawn whole by a number it has no use for.
  let skeletonItem = null;
  const getSkeletonItem = () => {
    if (skeletonItem) {
      return skeletonItem;
    }
    skeletonItem = {};
    const virtualItemSize = listItems.virtualItemSizeSignal.value;
    if (virtualItemSize) {
      // The room is the item's and what stands before it (see
      // readSpaceBetweenItems): the box takes what is left of it.
      const minSize = `calc(${virtualItemSize}px - var(--x-list-item-between, 0px))`;
      if (listItems.horizontal) {
        skeletonItem.itemMinWidth = minSize;
      } else {
        skeletonItem.itemMinHeight = minSize;
      }
    }
    return skeletonItem;
  };

  const runStart = listItems.take(ownerId, store.itemCount, slotId);
  const runEnd = runStart + store.itemCount;
  // The two ways to count the same item. The list numbers its items from its own
  // first one, whatever draws it; the store numbers the collection's, straight
  // from the answer (a page lands at its own `start`). They are the same number
  // only when the run is the whole list — one item declared before it and they
  // are off by one for good. Everything below counts in items, which is what
  // frames the window and what the caller is shown; the store is spoken to in
  // ranks, and this is where the two meet.
  const rankOf = (itemIndex) => itemIndex - runStart;
  const indexOfRank = (rank) => rank + runStart;
  const getItemAt = (itemIndex) => store.getItem(rankOf(itemIndex));
  const { itemsPerLine } = renderWindow;
  // The part of the list's window this run stands in, never past its own
  // items: a window beyond the run (a collection emptied while the list was
  // scrolled — the List cannot tell "not counted yet" from "empty" — or
  // another run's items) frames none of them, at the run's edge facing it.
  // Its fillers then hold the run's own items and no more.
  let windowFrom =
    renderWindow.start > runStart ? renderWindow.start : runStart;
  if (windowFrom > runEnd) {
    windowFrom = runEnd;
  }
  let windowTo = renderWindow.end < runEnd ? renderWindow.end : runEnd;
  if (windowTo < windowFrom) {
    windowTo = windowFrom;
  }
  store.forget(rankOf(windowFrom), rankOf(windowTo));
  listItems.declareWindow(ownerId, windowFrom, windowTo);

  // What an item is called in the list: its own id, which it must have (see
  // warnItemWithoutId). The place an item without one is called by keeps names
  // unique and the list drawn, but names whatever stands there.
  const idOf = (item, index) => {
    const id = store.idOfItem(item);
    if (id !== undefined) {
      return id;
    }
    if (import.meta.dev) {
      warnItemWithoutId(item, index);
    }
    return `${ownerId}_${index}`;
  };
  // Where an item named from outside actually sits. Only the run can answer:
  // items it holds but does not draw are nowhere else — a list only knows the
  // items it has drawn (they register themselves, see ListItemUI).
  const idAt = (itemIndex) => {
    if (itemIndex < runStart || itemIndex >= runEnd) {
      return undefined;
    }
    const item = getItemAt(itemIndex);
    return item === undefined ? undefined : idOf(item, itemIndex);
  };
  // The room the caller says an item takes (`itemSize`), drawn or not.
  const givenRoomOf = (itemIndex) => {
    if (
      !itemSize ||
      itemsPerLine !== 1 ||
      itemIndex < runStart ||
      itemIndex >= runEnd
    ) {
      return undefined;
    }
    const room = itemSize(itemIndex);
    return room > 0 ? room : undefined;
  };
  // The room an item took when the list last drew it (see rememberItemRooms),
  // else the room the caller gives it, else undefined: a filler holds an item
  // it knows nothing about at the item size.
  const roomOf = (itemIndex) => {
    const id = idAt(itemIndex);
    const remembered =
      id === undefined ? undefined : listItems.roomById.get(id);
    return remembered === undefined ? givenRoomOf(itemIndex) : remembered;
  };
  listItems.setItemLocator(ownerId, {
    // Compared as text: a name read back from the DOM is one (see locateItem).
    indexOf: (id) => {
      const name = String(id);
      let found = null;
      store.eachHeld((item, rank) => {
        const itemIndex = indexOfRank(rank);
        if (String(idOf(item, itemIndex)) === name) {
          found = itemIndex;
          return true; // found: the rest is not visited
        }
        return false;
      });
      return found;
    },
    idAt,
    stands: (itemIndex) => itemIndex >= runStart && itemIndex < runEnd,
    awaits: (itemIndex) =>
      itemIndex >= runStart &&
      itemIndex < runEnd &&
      getItemAt(itemIndex) === undefined,
    owesNamedItem: store.owesNamedItem,
    roomAt: roomOf,
    givenRoomAt: givenRoomOf,
  });
  // The rooms a filler holds, read from what is known rather than by walking
  // every rank the window leaves out: the run renders at every window slide,
  // and that must not cost the size of the collection. Two sources, the same
  // ones roomOf reads one item at a time:
  // - the rooms the caller gives (itemSize), summed once per itemSize and run:
  //   a range is then two reads;
  // - the rooms the list remembers for items it drew (rememberItemRooms),
  //   which only a held item can carry (roomOf reads them through idAt): the
  //   items the run holds are walked, bounded by its memory budget, and each
  //   one's remembered room takes the place of the given one.
  const givenRoomSumsRef = useRef(null);
  const readGivenRoomSums = () => {
    if (!itemSize || itemsPerLine !== 1) {
      return null;
    }
    const cached = givenRoomSumsRef.current;
    if (
      cached &&
      cached.itemSize === itemSize &&
      cached.runStart === runStart &&
      cached.runEnd === runEnd
    ) {
      return cached;
    }
    const length = runEnd - runStart;
    const rooms = new Float64Array(length + 1);
    const counts = new Uint32Array(length + 1);
    for (let rank = 0; rank < length; rank++) {
      const room = givenRoomOf(indexOfRank(rank));
      rooms[rank + 1] = rooms[rank] + (room === undefined ? 0 : room);
      counts[rank + 1] = counts[rank] + (room === undefined ? 0 : 1);
    }
    const sums = { itemSize, runStart, runEnd, rooms, counts };
    givenRoomSumsRef.current = sums;
    return sums;
  };
  // What is known of the rooms of consecutive ranges, one bucket per range
  // (`edges` holds where each starts, then where the last ends): one pass over
  // the held items whatever the number of buckets — a filler is one bucket,
  // find chunks are one each. `bucketOf` tells which bucket an item falls in.
  const readKnownRoomsBy = (edges, bucketOf) => {
    const buckets = [];
    for (let bucket = 0; bucket < edges.length - 1; bucket++) {
      buckets.push({ room: 0, count: 0 });
    }
    if (buckets.length === 0) {
      return buckets;
    }
    const from = edges[0];
    const to = edges[edges.length - 1];
    const givenSums = readGivenRoomSums();
    if (givenSums) {
      for (let bucket = 0; bucket < buckets.length; bucket++) {
        const bucketFrom = rankOf(edges[bucket]);
        const bucketTo = rankOf(edges[bucket + 1]);
        buckets[bucket].room =
          givenSums.rooms[bucketTo] - givenSums.rooms[bucketFrom];
        buckets[bucket].count =
          givenSums.counts[bucketTo] - givenSums.counts[bucketFrom];
      }
    }
    if (listItems.roomById.size === 0) {
      return buckets;
    }
    store.eachHeld((item, rank) => {
      const itemIndex = indexOfRank(rank);
      if (itemIndex < from || itemIndex >= to) {
        return;
      }
      const remembered = listItems.roomById.get(idOf(item, itemIndex));
      if (remembered === undefined) {
        return;
      }
      const known = buckets[bucketOf(itemIndex)];
      const given = givenSums ? givenRoomOf(itemIndex) : undefined;
      if (given === undefined) {
        known.room += remembered;
        known.count++;
      } else {
        known.room += remembered - given;
      }
    });
    return buckets;
  };
  const readKnownRooms = (from, to) =>
    from < to
      ? readKnownRoomsBy([from, to], () => 0)[0]
      : { room: 0, count: 0 };
  useLeaveListAtUnmount(() => {
    listItems.dropItemLocator(ownerId);
    listItems.drop(ownerId);
  });

  // What the list is about to draw and the run does not have. Asked for as one
  // range: a caller answering with less than that (a page at a time) is asked
  // again for the rest, and one that answers with nothing is not asked twice.
  let missingStart = -1;
  let missingEnd = -1;
  let scanIndex = windowFrom;
  while (scanIndex < windowTo) {
    if (getItemAt(scanIndex) === undefined) {
      if (missingStart === -1) {
        missingStart = scanIndex;
      }
      missingEnd = scanIndex;
    }
    scanIndex++;
  }
  // Asked for a page at a time, not for the exact hole: a hole three items wide
  // is what one turn of the wheel opens, and a source answering three items at a
  // time is asked again at the next turn. The page is grown from the edge the
  // hole is on, which is the direction the user is going.
  let askStart = missingStart;
  let askEnd = missingEnd;
  if (missingStart !== -1) {
    const itemsPerPage = pageSize || listItems.pageSize;
    const holeSize = missingEnd - missingStart + 1;
    if (holeSize < itemsPerPage) {
      // Which way the page grows: away from the items already held, which is
      // the way the user is going — and never over them. Held items are
      // looked for within the page's reach, not only right against the hole:
      // a window that outran its pages (a fling, asked for once it stands
      // still) stops a few items short of what is held, and a page centred on
      // it asked again for a third of what was already there.
      const room = itemsPerPage - holeSize;
      const distanceToHeld = (fromIndex, step) => {
        let distance = 0;
        let index = fromIndex;
        while (distance < room && index >= runStart && index < runEnd) {
          if (store.holds(rankOf(index))) {
            return distance;
          }
          distance++;
          index += step;
        }
        return -1;
      };
      const gapBelow = distanceToHeld(missingEnd + 1, 1);
      const gapAbove = distanceToHeld(missingStart - 1, -1);
      if (gapBelow !== -1 && gapAbove !== -1) {
        // Between two parts already held: what lies between, nothing more.
        askStart = missingStart - gapAbove;
        askEnd = missingEnd + gapBelow;
      } else if (gapBelow !== -1) {
        askEnd = missingEnd + gapBelow;
        askStart = askEnd - itemsPerPage + 1;
      } else if (gapAbove !== -1) {
        askStart = missingStart - gapAbove;
        askEnd = askStart + itemsPerPage - 1;
      } else {
        // Nothing held within a page on either side (the scrollbar was thrown
        // into territory never visited): grow it both ways around what is on
        // screen.
        askStart = missingStart - Math.floor((itemsPerPage - holeSize) / 2);
        askEnd = askStart + itemsPerPage - 1;
        // Cut by an edge of the run (the first page, the last one), the page
        // takes the room on the other side.
        if (askStart < runStart) {
          askEnd += runStart - askStart;
          askStart = runStart;
        } else if (askEnd > runEnd - 1) {
          askStart -= askEnd - (runEnd - 1);
          askEnd = runEnd - 1;
        }
      }
    }
    if (askStart < runStart) {
      askStart = runStart;
    }
    if (askEnd > runEnd - 1) {
      askEnd = runEnd - 1;
    }
    // Only the item before the window's first one says whether that one opens
    // its group (see whereGroupContinues). Asked for with it, the first item
    // lands with its group known, not guessed: a wrong guess changes the room
    // above it, label and scroll inset, once the item before comes.
    if (
      groupBy &&
      askStart === windowFrom &&
      windowFrom > runStart &&
      !store.holds(rankOf(windowFrom - 1)) &&
      (!groupOfMissing || groupOfMissing(windowFrom - 1) === undefined)
    ) {
      askStart = windowFrom - 1;
    }
  }
  // The item the missing ones hang from, when there is one: a source paginating
  // by cursor ("the 50 before this one") needs an item to count from, and an
  // index is not that — items can be inserted while the list is being read.
  const itemBefore = getItemAt(askEnd + 1);
  const itemAfter = getItemAt(askStart - 1);
  // -1 is "nothing missing", not an item: it says there is nothing to ask for and
  // must reach the store as it is.
  const askRankOf = (itemIndex) => (itemIndex === -1 ? -1 : rankOf(itemIndex));
  store.useRequestMissing(
    askRankOf(askStart),
    askRankOf(askEnd),
    {
      before:
        itemBefore === undefined ? undefined : idOf(itemBefore, askEnd + 1),
      after:
        itemAfter === undefined ? undefined : idOf(itemAfter, askStart - 1),
    },
    rankOf(windowFrom),
    rankOf(windowTo),
    runStart,
  );

  // Where the sentence goes when items are missing: on the item the user is
  // looking at, clamped to the items that are actually missing. Putting it at
  // the top of the failed range would put it off screen as often as not — a
  // range asked for counting back from the end (the very first ask, before the
  // count is known) does not even have an item of its own to sit on.
  // Where items were asked for and never came: the whole run of them becomes one
  // band, which says it once instead of once per item — and holds exactly the
  // room those items had, so nothing above or below moves and the scrollbar does
  // not jump. What it says is stuck to the top of the band: as long as any part
  // of the hole is on screen, the sentence is too, without a callout floating
  // away from what it is about.
  // The range that failed is the one that was asked for, so it is in ranks; the
  // band is drawn among the items. A negative start is not a rank but a count
  // back from the end (the very first ask, before the count is known) — there
  // is no item to convert it to, and the band falls back to the window.
  let failureFrom =
    store.failure === null
      ? -1
      : store.failure.start < 0 || indexOfRank(store.failure.start) < windowFrom
        ? windowFrom
        : indexOfRank(store.failure.start);
  let failureTo =
    store.failure === null
      ? -1
      : store.failure.end < 0 || indexOfRank(store.failure.end) > windowTo - 1
        ? windowTo - 1
        : indexOfRank(store.failure.end);
  if (store.failure !== null && itemsPerLine > 1) {
    // In a grid the band takes whole lines, like the window: begun mid-line,
    // it would push every item after it into another column.
    failureFrom -= failureFrom % itemsPerLine;
    if (failureFrom < windowFrom) {
      failureFrom = windowFrom;
    }
    failureTo += itemsPerLine - 1 - (failureTo % itemsPerLine);
    if (failureTo > windowTo - 1) {
      failureTo = windowTo - 1;
    }
  }
  const nodes = [];
  // Items that belong together, as the data says (a day of messages, a month of
  // games): consecutive items sharing a group key are wrapped in one group, so
  // its label can stay on screen for as long as any of them is. The wrapper is
  // rebuilt as the window slides — a group holds the items of its day that are
  // currently drawn, which is exactly the span its label has to survive.
  let group = null;
  // Two groups can still share a key (a failure band standing mid-group, data
  // not sorted by group): the later ones are told apart by their rank among
  // them, so the first keeps its element. A group keyed by where it starts
  // would lose its element each time the window slides past its first item.
  const groupCountByKey = new Map();
  const closeGroup = () => {
    if (!group) {
      return;
    }
    const groupCount = (groupCountByKey.get(group.key) || 0) + 1;
    groupCountByKey.set(group.key, groupCount);
    nodes.push(
      <ListItemGroup
        {...group.props}
        key={
          groupCount === 1
            ? `${ownerId}_group_${group.key}`
            : `${ownerId}_group_${group.key}_${groupCount}`
        }
        label={group.label}
        labelProps={group.labelProps}
        labelSticky={groupLabelSticky}
        continued={group.continued}
      >
        {group.children}
      </ListItemGroup>,
    );
    group = null;
  };
  // An item not held has no group of its own, unless the app knows it
  // (`groupOfMissing`). Between two items of the open group it is a line of
  // that group whose content has not arrived: drawn outside, it would cut the
  // group in two and show its label twice. A hole at a group's edge stays
  // outside — nothing in the items says which side it belongs to.
  let holeTo = -1;
  let holeGroupKey;
  const groupKeyOfHole = (itemIndex) => {
    if (itemIndex < holeTo) {
      return holeGroupKey;
    }
    holeTo = itemIndex + 1;
    while (
      holeTo < windowTo &&
      holeTo !== failureFrom &&
      getItemAt(holeTo) === undefined
    ) {
      holeTo++;
    }
    holeGroupKey = undefined;
    if (group && holeTo < windowTo && holeTo !== failureFrom) {
      const keyAfterHole = groupBy(getItemAt(holeTo), holeTo);
      if (keyAfterHole === group.key) {
        holeGroupKey = keyAfterHole;
      }
    }
    return holeGroupKey;
  };
  // Which group an item belongs to, or undefined when it belongs to none.
  const groupKeyOf = (item, itemIndex) => {
    if (!groupBy) {
      return undefined;
    }
    const missingGroupCheck = missingGroupCheckRef.current;
    if (item === undefined) {
      if (groupOfMissing) {
        const missingKey = groupOfMissing(itemIndex);
        if (missingKey !== undefined) {
          if (import.meta.dev) {
            missingGroupCheck.keyByRank.set(rankOf(itemIndex), missingKey);
          }
          return missingKey;
        }
      }
      return groupKeyOfHole(itemIndex);
    }
    const groupKey = groupBy(item, itemIndex);
    if (import.meta.dev && missingGroupCheck.keyByRank.size > 0) {
      const rank = rankOf(itemIndex);
      if (missingGroupCheck.keyByRank.has(rank)) {
        const missingKey = missingGroupCheck.keyByRank.get(rank);
        missingGroupCheck.keyByRank.delete(rank);
        if (missingKey !== groupKey && !missingGroupCheck.warned) {
          missingGroupCheck.warned = true;
          console.warn(
            `<List.Items>: groupOfMissing(${itemIndex}) put the item not held yet in group "${missingKey}", but groupBy answers "${groupKey}" for the item that landed there: the group drawn around its skeleton is replaced, and what is under it moves. groupOfMissing must answer what groupBy will.`,
          );
        }
      }
    }
    return groupKey;
  };
  // Where a group opened at that item began, when not there (see
  // data-continued): "above" the window, or in the "hole" of items not held
  // drawn right before it. Items not held belong to the group they lead to as
  // often as not — a page lands every hundred items, a group starts a few
  // times in a thread — so a group the window starts in is taken to go on
  // above it unless the item before, held, says otherwise.
  // Along y only, never built along x: there a group stands its label over
  // its items, so the label takes no room on the axis (unless it is wider than
  // the items drawn) and only the gap would be taken back — `margin-left`,
  // without the overlay of the data-continued rule. Nothing measured it yet.
  let afterHole = false;
  const whereGroupContinues = (groupKey, itemIndex) => {
    if (listItems.horizontal) {
      return undefined;
    }
    if (afterHole) {
      return "hole";
    }
    if (itemIndex !== windowFrom || windowFrom <= runStart) {
      return undefined;
    }
    const itemBefore = getItemAt(windowFrom - 1);
    if (itemBefore === undefined) {
      const missingKeyBefore = groupOfMissing
        ? groupOfMissing(windowFrom - 1)
        : undefined;
      if (missingKeyBefore === undefined || missingKeyBefore === groupKey) {
        return "above";
      }
      return undefined;
    }
    if (groupBy(itemBefore, windowFrom - 1) === groupKey) {
      return "above";
    }
    return undefined;
  };
  const pushItem = (itemNode, item, itemIndex, groupKey) => {
    if (groupKey === undefined) {
      closeGroup();
      nodes.push(itemNode);
      afterHole = item === undefined;
      return;
    }
    if (!group || group.key !== groupKey) {
      closeGroup();
      // `item` is undefined for a group opened by an item not held, which
      // only groupOfMissing does.
      group = {
        key: groupKey,
        label: renderGroupLabel
          ? renderGroupLabel(item, itemIndex, groupKey)
          : groupKey,
        labelProps: groupLabelProps
          ? groupLabelProps(item, itemIndex, groupKey)
          : undefined,
        props: groupProps ? groupProps(item, itemIndex, groupKey) : undefined,
        continued: whereGroupContinues(groupKey, itemIndex),
        children: [],
      };
    }
    afterHole = false;
    group.children.push(itemNode);
  };
  // The text of the items a filler stands for, cut in chunks aligned on the
  // run's own ranks, and only there: the window sliding changes the chunk at
  // its edge and leaves the others as they are, and the number of chunks is
  // bounded by the collection over 64, whatever the rooms of the items. A
  // chunk is as tall as the rooms of its items together (see readKnownRooms
  // for what is known of them), its lines sharing that height: a match is
  // found within its chunk, and the item it names is drawn where it stands
  // once the window gets there.
  const getFindChunks = (from, to) => {
    if (!findText) {
      return null;
    }
    const chunks = [];
    const firstChunkIndex = Math.floor(rankOf(from) / FIND_CHUNK_ITEM_COUNT);
    const chunkOf = (itemIndex) =>
      Math.floor(rankOf(itemIndex) / FIND_CHUNK_ITEM_COUNT) - firstChunkIndex;
    const chunkEdges = [];
    for (let edge = from; edge < to;) {
      chunkEdges.push(edge);
      const alignedTo = indexOfRank(
        (Math.floor(rankOf(edge) / FIND_CHUNK_ITEM_COUNT) + 1) *
          FIND_CHUNK_ITEM_COUNT,
      );
      edge = alignedTo < to ? alignedTo : to;
    }
    chunkEdges.push(to);
    const knownByChunk = from < to ? readKnownRoomsBy(chunkEdges, chunkOf) : [];
    let chunkFrom = from;
    while (chunkFrom < to) {
      const chunkIndex = Math.floor(rankOf(chunkFrom) / FIND_CHUNK_ITEM_COUNT);
      const alignedTo = indexOfRank((chunkIndex + 1) * FIND_CHUNK_ITEM_COUNT);
      const chunkEnd = alignedTo < to ? alignedTo : to;
      const lines = [];
      let lineIndex = chunkFrom;
      while (lineIndex < chunkEnd) {
        const item = getItemAt(lineIndex);
        // An item not held has nothing to find, but keeps its line: the items
        // after it stay at their place.
        lines.push(
          item === undefined ? "" : toFindLine(findText(item, lineIndex)),
        );
        lineIndex++;
      }
      const known = knownByChunk[chunkOf(chunkFrom)];
      chunks.push({
        from: chunkFrom,
        to: chunkEnd,
        roomKnown: known.room,
        itemsKnown: known.count,
        text: lines.join("\n"),
      });
      chunkFrom = chunkEnd;
    }
    return chunks;
  };
  // The room of each item a filler holds, or of each line in a grid, for a
  // list that snaps (see VirtualFiller): undefined where nothing is known,
  // which the filler holds at the line size. One read per item left out, which
  // only a list that snaps pays.
  const getSnapRooms = (from, to) => {
    if (!listItems.snaps) {
      return null;
    }
    if (itemsPerLine !== 1) {
      return new Array(Math.ceil((to - from) / itemsPerLine)).fill(undefined);
    }
    const rooms = [];
    for (let index = from; index < to; index++) {
      rooms.push(roomOf(index));
    }
    return rooms;
  };
  // The room held for this run's own items that the window leaves out. It
  // belongs to the run and not to the list: a list is not necessarily made of
  // one run, and what sits before or after it (a header, items given one by
  // one) is not virtualized at all.
  if (windowFrom > runStart) {
    const known = readKnownRooms(runStart, windowFrom);
    nodes.push(
      <VirtualFiller
        key="navi-list-filler-before"
        edge="before"
        itemFrom={runStart}
        itemCount={windowFrom - runStart}
        itemsPerLine={itemsPerLine}
        itemsKnown={known.count}
        roomKnown={known.room}
        findChunks={getFindChunks(runStart, windowFrom)}
        snapRooms={getSnapRooms(runStart, windowFrom)}
      />,
    );
  }
  const renderItemState = {
    refreshing: store.refreshing,
    refreshError: store.refreshError,
  };
  let itemIndex = windowFrom;
  while (itemIndex < windowTo) {
    if (itemIndex >= failureFrom && itemIndex <= failureTo) {
      closeGroup();
      const failedItemCount = failureTo - itemIndex + 1;
      markErrorAsDisplayedBy(store.failure.error, "<List.Items>");
      nodes.push(
        <li
          key={`${ownerId}_failure_${failureFrom}`}
          className="navi_list_failed_items"
          // The items it stands in for, where the window reads it (see
          // readWindowGeometry).
          // eslint-disable-next-line react/no-unknown-property
          navi-list-failed-from={failureFrom}
          // eslint-disable-next-line react/no-unknown-property
          navi-list-failed-count={failedItemCount}
          style={{
            "--size-to-fill": `${Math.ceil(failedItemCount / itemsPerLine) * listItems.virtualItemSizeSignal.value}px`,
          }}
        >
          {renderError ? (
            renderError({
              error: store.failure.error,
              retry: store.retry,
              start: store.failure.start,
              end: store.failure.end,
            })
          ) : (
            <ListItemsFailure error={store.failure.error} retry={store.retry} />
          )}
        </li>,
      );
      afterHole = false;
      itemIndex = failureTo + 1;
      continue;
    }
    const item = getItemAt(itemIndex);
    const key =
      item === undefined
        ? `${ownerId}_skeleton_${itemIndex}`
        : idOf(item, itemIndex);
    const groupKey = groupKeyOf(item, itemIndex);
    if (item === undefined) {
      // An item on its way never reaches ListItemUI (see ListItemSkeletonResolver):
      // it is stood among the items that mount, and given its separator, here.
      let itemVnode;
      if (renderItemSkeleton === false) {
        // The item must still take its room: without it the items below would
        // climb up and slide back down as the answer arrives.
        itemVnode = <ListItem skeleton style={VISIBILITY_HIDDEN_STYLE} />;
      } else if (renderItemSkeleton) {
        itemVnode = renderItemSkeleton(itemIndex);
      } else {
        itemVnode = <ListItem skeleton />;
      }
      if (itemVnode) {
        pushItem(
          <ListRunSkeletonItem
            key={key}
            runItem={{
              id: key,
              index: itemIndex,
              ownerId,
              skeleton: true,
              ...getSkeletonItem(),
            }}
            separator={separator}
          >
            {itemVnode}
          </ListRunSkeletonItem>,
          item,
          itemIndex,
          groupKey,
        );
      }
      itemIndex++;
      continue;
    }
    let itemNode;
    const itemNodeKept = itemNodesDrawnBefore
      ? itemNodesDrawnBefore.get(item)
      : undefined;
    if (
      itemNodeKept &&
      itemNodeKept.itemIndex === itemIndex &&
      itemNodeKept.refreshing === renderItemState.refreshing &&
      itemNodeKept.refreshError === renderItemState.refreshError
    ) {
      itemNode = itemNodeKept.node;
      itemNodesByItem.set(item, itemNodeKept);
    } else {
      const itemVnode = renderItem(item, itemIndex, renderItemState);
      // The context value is kept with the item, inside its wrapper: a fresh
      // object on every render would force every consumer of it to render,
      // which is the item's own chain — the item handed back unchanged would
      // then buy nothing.
      itemNode = itemVnode ? (
        <ListRunItemContext.Provider
          key={key}
          value={{ id: key, index: itemIndex, item, ownerId }}
        >
          {itemVnode}
        </ListRunItemContext.Provider>
      ) : null;
      itemNodesByItem.set(item, {
        node: itemNode,
        itemIndex,
        refreshing: renderItemState.refreshing,
        refreshError: renderItemState.refreshError,
      });
    }
    if (itemNode) {
      pushItem(itemNode, item, itemIndex, groupKey);
    }
    itemIndex++;
  }
  itemNodesRef.current = { renderItem, byItem: itemNodesByItem };
  closeGroup();
  if (runEnd > windowTo) {
    const known = readKnownRooms(windowTo, runEnd);
    nodes.push(
      <VirtualFiller
        key="navi-list-filler-after"
        edge="after"
        itemFrom={windowTo}
        itemCount={runEnd - windowTo}
        itemsPerLine={itemsPerLine}
        itemsKnown={known.count}
        roomKnown={known.room}
        findChunks={getFindChunks(windowTo, runEnd)}
        snapRooms={getSnapRooms(windowTo, runEnd)}
      />,
    );
  }
  return nodes;
};
// One item, one line: a line break inside it would push every item below off
// its place.
const toFindLine = (text) => {
  if (text === undefined || text === null) {
    return "";
  }
  return String(text).replace(/[\r\n]+/g, " ");
};

// A run's item that has not arrived, standing where the real one will. It never
// reaches ListItemUI (see ListItemSkeletonResolver), so it is drawn among the
// items here, and wears the separator of the gap above it the way a real item
// does there.
const SKELETON_ITEM_DATA = { skeleton: true };
const ListRunSkeletonItem = ({ runItem, separator, children }) => {
  const listItems = useContext(ListItemsContext);
  const groupId = useContext(ListGroupContext);
  const entryId = useGeneratedId();
  listItems.draw(entryId, {
    ownerId: runItem.ownerId,
    place: runItem.index,
    groupId,
    data: SKELETON_ITEM_DATA,
  });
  useLeaveListAtUnmount(() => {
    listItems.erase(entryId);
  });
  const itemVnode = (
    <ListRunItemContext.Provider value={runItem}>
      {children}
    </ListRunItemContext.Provider>
  );
  if (!separator || listItems.isFirst(entryId)) {
    return itemVnode;
  }
  return (
    <>
      {resolveSeparatorVnode(separator, runItem.index - 1)}
      {itemVnode}
    </>
  );
};

// What is drawn where items were asked for and never came: the sentence and the
// way out, in the item itself — the rest of the list is fine, so replacing all
// of it (List's own `error`) would be a lie.
const ListItemsFailure = ({ error, retry }) => {
  return (
    <Box
      as="div"
      role="presentation"
      baseClassName="navi_list_item navi_list_error"
    >
      <span className="navi_list_error_icon" aria-hidden="true">
        ⚠
      </span>
      <span className="navi_list_item_error_message">
        {error && error.message ? error.message : listI18n("list.items_failed")}
      </span>
      <button
        type="button"
        className="navi_list_item_error_dismiss"
        onClick={retry}
      >
        {listI18n("list.items_retry")}
      </button>
    </Box>
  );
};

// How many items a run keeps in memory before it starts dropping the ones it is
// not about to draw, and how many it keeps on either side of the window when it
// does. Sized so that a normal back-and-forth around what is on screen never
// hits the network again.
const ITEM_STORE_MAX_DEFAULT = 1000;
const ITEM_STORE_KEEP_AROUND = 250;
// What a run asking for nothing says of its request.
const REQUEST_STATE_IDLE = {
  busy: false,
  refreshing: false,
  refreshError: null,
  range: null,
};
// A run asks for what its window misses at once, unless the window left the
// last page asked for within ASK_OUTRUN_MS of asking: a fling, the scrollbar
// dragged, a smooth scroll across the list. It then waits for the window to
// stand still ASK_SETTLE_MS — the delay a scroll stopping pays before its page
// is asked — and asks once (see the run's ask).
const ASK_OUTRUN_MS = 300;
const ASK_SETTLE_MS = 150;
const COUNT_NOT_SAID = {};

// The index of the item the list is held at, when the hold names one: a number,
// or a position remembered with its index (see placeWhereHeld).
const readHeldIndex = (scrolled) => {
  if (typeof scrolled === "number") {
    return scrolled;
  }
  if (
    scrolled &&
    typeof scrolled === "object" &&
    typeof scrolled.index === "number"
  ) {
    return scrolled.index;
  }
  return null;
};

const rangeIsSame = (a, b) => {
  if (!a || !b) {
    return a === b;
  }
  return a.start === b.start && a.end === b.end;
};

// The items a run has, and how it gets more. Two shapes behind one reader: the
// caller holds them (items/count/itemStart), or the run asked for them and
// keeps what came back — a page saying where it lands and how many items there
// are in all is enough to place it, so the pages need not be contiguous nor
// arrive in order.
const useItemStore = ({
  items,
  itemId,
  count,
  itemsAction,
  settling,
  pageSize,
  memoryBudget,
  onRequestStateChange,
  onCountChange,
}) => {
  // A collection given whole (`items`) is held from the first render: nothing
  // to ask for, nothing to keep across mounts, nothing to invalidate. The rest
  // of the store then never has a hole to fill, so it stays inert on its own —
  // the asking below finds nothing missing.
  const inMemory = items !== undefined;
  // The run's asking, on the same channel as the window it asks for — they are
  // one subject: what the list is about to draw is what it goes to fetch (see
  // `useRequestMissing`, and `updateRenderWindow` which logs the other half).
  //
  // A run that decides NOT to ask is the case this exists for. It sends
  // nothing and changes no state, so nothing outside can see it: the network
  // is silent, and `onRequestStateChange` — which reports what a request is
  // doing — has no request to report. A run that declined and a run that was
  // never mounted look identical from the application's side, which makes
  // "this list stopped refreshing" a question with no observable answer.
  // Here it has one, and every pass says which.
  const debugScroll = useDebugScroll();
  // What the source kept of the collection when the screen it was on went away
  // (a range reader keeps the composition: see resource_range_reader.js). The
  // items are drawn from it right away and the window is asked for again — the
  // revalidation below, entered from a fresh mount rather than from a write.
  // A reader is an interface, not just a function that answers a range: a list
  // handed something else keeps drawing items and quietly gives up everything
  // the reader holds for it (see resource_range_reader.js).
  const warnedRef = useRef(false);
  if (import.meta.dev && !warnedRef.current) {
    if (inMemory && itemsAction !== undefined) {
      warnedRef.current = true;
      console.warn(
        `<List.Items> received both items and itemsAction: the collection is read from items, itemsAction is never called. A collection held in memory goes through items={users}; one read a slice at a time goes through itemsAction={RESOURCE.GET_RANGE.bindParams(...)}.`,
      );
    } else if (
      !inMemory &&
      typeof itemsAction === "function" &&
      !itemsAction.isRangeReader
    ) {
      warnedRef.current = true;
      console.warn(
        `<List.Items itemsAction> received a plain function, not a range reader: this list starts from zero on every mount (no composition kept), hears nothing when a write moves the collection (no invalidation), and keeps everything it loads (no memory budget). Another function is not another collection either: the run keeps the items it holds, so give <List.Items> a key that follows what the function reads. Pass RESOURCE.GET_RANGE.bindParams(...) itself; a collection held in memory goes through items={users}. To be told what the run is doing, use onRequestStateChange rather than wrapping it.`,
      );
    } else if (!inMemory && itemId && itemsAction && itemsAction.idKey) {
      warnedRef.current = true;
      console.warn(
        `<List.Items> received itemId with a range reader: its items are called by the "${itemsAction.idKey}" of the resource, itemId is never called.`,
      );
    }
  }

  const pagesRef = useRef(null);
  const itemsRef = useRef(items);
  const itemsHeldRef = useRef(false);
  let restored = false;
  if (inMemory) {
    // The array as a whole is the collection: another array is another
    // collection, drawn from its first item (which is also why a run reading a
    // collection that changes as a whole takes a key).
    if (!pagesRef.current || itemsRef.current !== items) {
      const byIndex = new Map();
      let index = 0;
      while (index < items.length) {
        byIndex.set(index, items[index]);
        index++;
      }
      const pagesOfPreviousItems =
        itemsRef.current === undefined ? null : pagesRef.current;
      if (pagesOfPreviousItems) {
        // Refilled, not replaced: the effects below hold the pages of the render
        // that ran them, and would keep every item of that collection.
        pagesOfPreviousItems.byIndex = byIndex;
        pagesOfPreviousItems.count = items.length;
      } else {
        pagesRef.current = { byIndex, count: items.length };
      }
      itemsRef.current = items;
      itemsHeldRef.current = false;
    }
  } else if (!pagesRef.current) {
    const composition =
      typeof itemsAction === "function" && itemsAction.readComposition
        ? itemsAction.readComposition()
        : null;
    if (composition && composition.count !== undefined) {
      pagesRef.current = composition;
      restored = true;
    } else {
      if (composition) {
        // Not drawn: the items it holds for the run are let go of.
        composition.byIndex.clear();
      }
      // Read through a range reader, the items held by rank are held in the
      // resource's store too: they stay there while the run holds them, and
      // leave it once the run let go of them and nothing else holds them
      // (see createHeldItems in resource_range_reader.js, and letGo below).
      pagesRef.current = {
        byIndex:
          typeof itemsAction === "function" && itemsAction.createHeldItems
            ? itemsAction.createHeldItems()
            : new Map(),
        count: undefined,
      };
    }
  }
  const pages = pagesRef.current;
  const [, setPageVersion] = useState(0);
  // What tells two items apart: the key the source names its rows by (a
  // resource's `idKey`), which is also what it is asked around and says gone.
  // Any other collection is the caller's: what `itemId` answers, else `id`.
  const sourceIdKey =
    !inMemory && typeof itemsAction === "function"
      ? itemsAction.idKey
      : undefined;
  const idOfItem = (item) => {
    if (item === undefined || item === null) {
      return undefined;
    }
    if (sourceIdKey) {
      return item[sourceIdKey];
    }
    return itemId ? itemId(item) : item.id;
  };
  // A list on screen is part of what the page reads: the composition it reads
  // is kept with the page for the next document (see keepPageOnScreen).
  useLayoutEffect(() => {
    if (inMemory || typeof itemsAction !== "function") {
      return undefined;
    }
    if (!itemsAction.isRangeReader) {
      return undefined;
    }
    return showRangeReader(itemsAction);
  }, [inMemory, itemsAction]);
  // The ranks whose item is from before: the run came back to the screen, or
  // the source said the collection moved. They stay drawn until a page confirms
  // or replaces them, rank by rank. A page covers what the window framed when it
  // was asked for, and the window keeps growing meanwhile: dropping what the
  // page did not cover empties items on screen.
  const staleRanksRef = useRef(null);
  // A run standing for no item has no rank to mark: its count is what is from
  // before, and no window frames anything that would ask for it again.
  const countStaleRef = useRef(false);
  const markHeldStale = () => {
    staleRanksRef.current = new Set(pages.byIndex.keys());
    countStaleRef.current = pages.count === 0;
  };
  if (staleRanksRef.current === null) {
    if (restored) {
      markHeldStale();
    } else {
      staleRanksRef.current = new Set();
    }
  }
  // The hold (see holdSignal) whose item this run last answered for,
  // asked for by name. Recorded as its page is taken in, when the locator can
  // first find the item in it.
  const namedAnsweredRef = useRef(-1);
  // A collection given whole holds every item it will ever have: there is
  // nothing to ask for by name.
  const owesNamedItemFor = (hold) =>
    !inMemory && namedAnsweredRef.current !== hold;
  const takeInPage = ({
    pageItems,
    pageStart,
    pageCount,
    answersHold,
    invalidation: pageInvalidation,
    params,
  }) => {
    if (answersHold !== undefined) {
      namedAnsweredRef.current = answersHold;
    }
    const staleRanks = staleRanksRef.current;
    const pageEnd = pageStart + pageItems.length;
    // An answer is held against what it claims to confirm. One read before
    // the source last said the collection moved (it landed after) is of the
    // collection as it was: it fills what the run does not hold, as items
    // from before, and confirms nothing.
    if (
      pageInvalidation !== undefined &&
      pageInvalidation !== invalidationRef.current
    ) {
      let i = 0;
      while (i < pageItems.length) {
        const rank = pageStart + i;
        if (!pages.byIndex.has(rank)) {
          pages.byIndex.set(rank, pageItems[i]);
          staleRanks.add(rank);
        }
        i++;
      }
      if (pages.count === undefined) {
        pages.count = pageCount;
        countStaleRef.current = pageCount === 0;
      }
      return;
    }
    // Every page is evidence about the order. An item it holds that the run
    // holds at another rank would be drawn twice: that rank goes. Held at a
    // rank from before, the item moved, which is what being from before
    // means. Held at a rank the run took for current, the collection moved
    // between the two reads without anything saying so — where, nothing
    // tells — so whatever else is held outside the page is from before, and
    // asked again as the window reaches it. A rank from before past the end
    // of the collection is gone too.
    const pageIds = new Set();
    for (const pageItem of pageItems) {
      const id = idOfItem(pageItem);
      if (id !== undefined) {
        pageIds.add(id);
      }
    }
    let dropped = false;
    let moved = false;
    for (const [rank, heldItem] of pages.byIndex) {
      if (rank >= pageStart && rank < pageEnd) {
        continue;
      }
      const stale = staleRanks.has(rank);
      const heldId = idOfItem(heldItem);
      if (heldId !== undefined && pageIds.has(heldId)) {
        pages.byIndex.delete(rank);
        staleRanks.delete(rank);
        dropped = true;
        if (!stale) {
          moved = true;
        }
        continue;
      }
      if (stale && rank >= pageCount) {
        pages.byIndex.delete(rank);
        staleRanks.delete(rank);
        dropped = true;
      }
    }
    if (moved) {
      for (const rank of pages.byIndex.keys()) {
        if (rank < pageStart || rank >= pageEnd) {
          staleRanks.add(rank);
        }
      }
    }
    let i = 0;
    while (i < pageItems.length) {
      pages.byIndex.set(pageStart + i, pageItems[i]);
      staleRanks.delete(pageStart + i);
      i++;
    }
    pages.count = pageCount;
    countStaleRef.current = false;
    // Which rank holds which id, kept by the source so a list drawing
    // this collection again finds it drawn (see readComposition above) —
    // under the params the page answered for.
    if (itemsAction.writeComposition) {
      itemsAction.writeComposition({
        byIndex: pages.byIndex,
        count: pageCount,
        replace: dropped,
        params,
      });
    }
  };
  // A row that leaves the source's store leaves the collection (see
  // observeRemovals in resource_range_reader.js): its rank is no longer
  // held, and asked for again as the window reaches it. Every rank after it
  // moved up one place, so what the run holds there is from before. Applied
  // in the render, like the pages (see below).
  const removedIdsRef = useRef(null);
  const applyRemovals = () => {
    const removedIds = removedIdsRef.current;
    removedIdsRef.current = null;
    const staleRanks = staleRanksRef.current;
    let firstGone = Infinity;
    for (const [rank, heldItem] of pages.byIndex) {
      const heldId = idOfItem(heldItem);
      if (heldId !== undefined && removedIds.has(heldId)) {
        pages.byIndex.delete(rank);
        staleRanks.delete(rank);
        if (rank < firstGone) {
          firstGone = rank;
        }
      }
    }
    if (firstGone === Infinity) {
      return false;
    }
    for (const rank of pages.byIndex.keys()) {
      if (rank > firstGone) {
        staleRanks.add(rank);
      }
    }
    return true;
  };
  useLayoutEffect(() => {
    if (
      inMemory ||
      typeof itemsAction !== "function" ||
      !itemsAction.observeRemovals
    ) {
      return undefined;
    }
    return itemsAction.observeRemovals((removedItems) => {
      let removedIds = removedIdsRef.current;
      for (const removedItem of removedItems) {
        const removedId = idOfItem(removedItem);
        if (removedId === undefined) {
          continue;
        }
        if (!removedIds) {
          removedIds = new Set();
          removedIdsRef.current = removedIds;
        }
        removedIds.add(removedId);
      }
      if (removedIds) {
        setPageVersion((version) => version + 1);
      }
    });
  }, [inMemory, itemsAction]);
  // A source that says when what it reads has moved (a resource range reader
  // does: see rerunOn.GET_RANGE) is heard here — a write deciding who belongs
  // to the collection is exactly what a run cannot deduce from the items it
  // holds. A source that says nothing is read once and stays as it is. Heard
  // before the pages below are taken in: each is held against the
  // invalidation it answers for (see takeInPage).
  const invalidationSignal =
    typeof itemsAction === "function" ? itemsAction.invalidationSignal : null;
  const invalidation = invalidationSignal ? invalidationSignal.value : 0;
  const invalidationRef = useRef(invalidation);
  if (invalidationRef.current !== invalidation) {
    invalidationRef.current = invalidation;
    markHeldStale();
  }
  const removalsApplied = removedIdsRef.current !== null && applyRemovals();
  // The pages answered since the last render, taken in by the render and not
  // as they land: what the list reads of the run — how many items it stands for
  // (see listItems.take), where an item sits (its locator) — then moves in one
  // step. Taken in on landing, an item could be located past the count the list
  // still holds, and a list held on it would aim its window there at every
  // render, framed back each time.
  const pagesLandedRef = useRef([]);
  const pagesLanded = pagesLandedRef.current;
  const pagesTakenIn = pagesLanded.length > 0 || removalsApplied;
  if (pagesLanded.length > 0) {
    pagesLandedRef.current = [];
    for (const page of pagesLanded) {
      takeInPage(page);
    }
  }
  // Said by the request itself (see publishRequestState): one owner for what
  // the run is doing, and the render draws its copy.
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(null);
  // The one request in flight, with the means to call it off: a page asked for
  // a window the list has left is work the server and the browser are doing for
  // nothing.
  const requestRef = useRef({
    busy: false,
    start: -1,
    end: -1,
    held: -1,
    controller: null,
    generation: 0,
    revalidating: false,
    // The invalidation it was sent under: an answer is about the collection
    // as it stood then (see ask).
    invalidation: undefined,
    // What the last revalidation failed with, until one answers.
    refreshError: null,
    around: undefined,
    answersHold: undefined,
    // When it was sent, and the window it was sent for (see ASK_OUTRUN_MS).
    sentAt: -Infinity,
    windowFrom: -1,
    windowTo: -1,
  });
  // The wait for a window moving faster than pages come to stand still (see
  // ASK_SETTLE_MS): `due` once it stood still, `ask` the latest render's.
  const settleRef = useRef({
    timer: null,
    due: false,
    windowFrom: -1,
    windowTo: -1,
    ask: null,
  });
  // The items asked for that never came. Kept as a range so the list can say
  // where the hole is, and cleared by a retry — which is what makes the same
  // range askable again (see the request memory just above).
  const [failure, setFailure] = useState(null);

  const listItems = useContext(ListItemsContext);
  // Read to render again when the hold changes. Held somewhere anew: a hold on
  // an item this run does not have is an ask by name (see useRequestMissing),
  // and a press that moves no window renders nothing else here. Let go of: the
  // window this run draws was held back while the list was on its way (see
  // holdPending), and a hand stopping it where it is moves no window either.
  const hold = listItems.holdSignal.value;
  // The items are there, which is what the list waits for to place itself on the
  // item it is held at (see placeWhereHeld). Said from an effect, once the run
  // has drawn them: a signal read during this very render must not be written
  // during it.
  useLayoutEffect(() => {
    if (inMemory) {
      if (itemsHeldRef.current) {
        return;
      }
      itemsHeldRef.current = true;
    } else if (!pagesTakenIn) {
      return;
    }
    listItems.pagesSignal.value = listItems.pagesSignal.peek() + 1;
  });
  // Before the first answer a run does not know how many items it stands for.
  // It stands for a page of them: a list that is about to be filled looks
  // like items on their way, not like an empty list. A list held on an item
  // (see placeWhereHeld) is about to be filled there: the run stands for the
  // items up to that one and a page past it, so the window frames the item
  // before any answer, and what the run asks for first is that window.
  const itemsPerPage = pageSize || listItems.pageSize;
  const countKnown = pages.count ?? count;
  let itemCount = countKnown;
  if (itemCount === undefined) {
    const heldIndex = readHeldIndex(listItems.scrolled);
    itemCount = heldIndex === null ? itemsPerPage : heldIndex + itemsPerPage;
  }
  // The items drawn are from before while they are read again, and while the
  // collection that replaces them waits for its params to hold still (see
  // useSettledReader).
  const refreshingShown = refreshing || Boolean(settling);
  useLayoutEffect(() => {
    if (!refreshingShown) {
      return null;
    }
    listItems.refreshingSignal.value = listItems.refreshingSignal.peek() + 1;
    return () => {
      listItems.refreshingSignal.value = listItems.refreshingSignal.peek() - 1;
    };
  }, [refreshingShown]);

  // How many items the collection holds, for the screen around the list to
  // say: the count the source answered or the caller gave, never the page the
  // run stands for before it knows. Said by each run on its first commit, so a
  // run drawing another collection takes back what the one before said.
  const onCountChangeRef = useRef(onCountChange);
  onCountChangeRef.current = onCountChange;
  const countSaidRef = useRef(COUNT_NOT_SAID);
  useLayoutEffect(() => {
    if (countSaidRef.current === countKnown) {
      return;
    }
    countSaidRef.current = countKnown;
    if (onCountChangeRef.current) {
      onCountChangeRef.current(countKnown);
    }
  });

  // What the run is doing, for the screen around the list to draw: the list has
  // its own skeletons, what is around it has to be told. Read from the request
  // itself rather than pushed from each place that touches it, so a range
  // called off and asked again right away stays one uninterrupted ask.
  const requestStateRef = useRef(REQUEST_STATE_IDLE);
  const onRequestStateChangeRef = useRef(onRequestStateChange);
  onRequestStateChangeRef.current = onRequestStateChange;
  const publishRequestState = () => {
    if (!mountedRef.current) {
      // The run said it stopped on its way out (see below): a request landing
      // after it is gone speaks for nobody, and the next run may be asking.
      return;
    }
    sayReading();
    const request = requestRef.current;
    const busy = request.busy;
    const state = {
      busy,
      refreshing: busy && request.revalidating,
      refreshError: request.refreshError,
      range: busy ? { start: request.start, end: request.end } : null,
    };
    setRefreshing(state.refreshing);
    setRefreshError(state.refreshError);
    const previous = requestStateRef.current;
    if (
      previous.busy === state.busy &&
      previous.refreshing === state.refreshing &&
      previous.refreshError === state.refreshError &&
      rangeIsSame(previous.range, state.range)
    ) {
      return;
    }
    requestStateRef.current = state;
    if (onRequestStateChangeRef.current) {
      onRequestStateChangeRef.current(state);
    }
  };
  // A list taken off the screen while it was asking leaves nothing ringing
  // behind it: whoever is drawing "looking for items" has to stop. Its request
  // is not called off: what it went to fetch is paid for, and still kept for
  // the next list drawing the collection (see done).
  const mountedRef = useRef(false);
  // Which render's ask is the one to send (see useRequestMissing).
  const askTurnRef = useRef(0);
  // Whether the run reads its collection, for the page at rest (see
  // list_reads.js): an ask a commit owes and has not decided yet, a request
  // out, one waiting for the window to stand still, or a collection waiting
  // for its params to hold still (`debounce`). A request that failed is over.
  const askOwedRef = useRef(true);
  const settlingRef = useRef(false);
  settlingRef.current = Boolean(settling);
  const readingSignalRef = useRef(null);
  if (readingSignalRef.current === null) {
    readingSignalRef.current = signal(!inMemory);
  }
  const sayReading = () => {
    readingSignalRef.current.value =
      askOwedRef.current ||
      requestRef.current.busy ||
      settleRef.current.timer !== null ||
      settlingRef.current;
  };
  const routePage = useContext(RoutePageContext);
  useLayoutEffect(() => {
    if (inMemory) {
      return undefined;
    }
    return addListRead({
      readingSignal: readingSignalRef.current,
      isOnScreen: () => {
        if (
          routePage &&
          (routePage.leavingSignal.value || !routePage.isShown())
        ) {
          return false;
        }
        const element = listItems.getElement();
        if (!element || !element.isConnected) {
          return false;
        }
        // A slide its container is not on, built ahead or kept there.
        if (element.closest("[data-slide-displaced]")) {
          return false;
        }
        // A closed popup keeping what it holds mounted, for one.
        return element.checkVisibility();
      },
    });
  }, [inMemory, routePage]);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(settleRef.current.timer);
      settleRef.current.timer = null;
      if (requestStateRef.current.busy) {
        requestStateRef.current = REQUEST_STATE_IDLE;
        if (onRequestStateChangeRef.current) {
          onRequestStateChangeRef.current(REQUEST_STATE_IDLE);
        }
      }
    };
  }, []);

  const store = {
    itemCount,
    idOfItem,
    failure,
    refreshing: refreshingShown,
    refreshError,
    // JS memory is cheap next to the DOM, but a long enough scroll accumulates
    // everything it ever went through. Items far from what is on screen are
    // dropped and simply asked for again if the user goes back — the same
    // trade the render window makes, one order of magnitude further out.
    forget: (windowFrom, windowTo) => {
      if (inMemory) {
        // Dropping an item here would drop it for good: there is no source to
        // ask it back from.
        return;
      }
      const budget =
        memoryBudget === undefined ? ITEM_STORE_MAX_DEFAULT : memoryBudget;
      const keepFrom = windowFrom - ITEM_STORE_KEEP_AROUND;
      const keepTo = windowTo + ITEM_STORE_KEEP_AROUND;
      if (pages.byIndex.size > budget) {
        const staleRanks = staleRanksRef.current;
        for (const index of pages.byIndex.keys()) {
          if (index < keepFrom || index > keepTo) {
            pages.byIndex.delete(index);
            staleRanks.delete(index);
          }
        }
      }
      if (typeof itemsAction === "function" && itemsAction.trimComposition) {
        itemsAction.frameComposition(windowFrom, windowTo);
        itemsAction.trimComposition(keepFrom, keepTo, budget);
      }
    },
    retry: () => {
      const request = requestRef.current;
      request.start = -1;
      request.end = -1;
      request.held = -1;
      setFailure(null);
    },
    // The run leaving for good — its unmount, never a park, which keeps it
    // (see LeaveWatcher): the items it holds are let go of in the source's
    // store. What the composition names stays there for the next list.
    letGo: () => {
      if (!inMemory) {
        pages.byIndex.clear();
      }
    },
    getItem: (index) => pages.byIndex.get(index),
    // Stops at the first visit answering true.
    eachHeld: (visit) => {
      for (const [index, item] of pages.byIndex) {
        if (visit(item, index) === true) {
          return;
        }
      }
    },
    holds: (index) => pages.byIndex.has(index),
    owesNamedItem: () => owesNamedItemFor(listItems.holdSignal.peek()),
    useRequestMissing: (
      missingStart,
      missingEnd,
      cursor,
      windowFrom,
      windowTo,
      runStart,
    ) => {
      // Everything here counts the collection's own ranks: the run converts
      // what it hands over (see rankOf). The one thing read from the list
      // itself is where it is being held, which is a list item.
      const rankOfIndex = (itemIndex) => itemIndex - runStart;
      const budget = itemsPerPage;
      let start = missingStart;
      let end = missingEnd;
      let around;
      // The hold this ask answers for when it asks for the held item by name
      // (see namedAnsweredRef).
      let answersHold;
      // The window draws items from before: they are asked for again, and stay
      // drawn meanwhile.
      const staleRanks = staleRanksRef.current;
      let staleFrom = -1;
      let staleTo = -1;
      if (staleRanks.size > 0) {
        let rank = windowFrom;
        while (rank < windowTo) {
          if (staleRanks.has(rank)) {
            if (staleFrom === -1) {
              staleFrom = rank;
            }
            staleTo = rank;
          }
          rank++;
        }
      }
      const countStale = countStaleRef.current;
      const revalidating = staleFrom !== -1 || countStale;
      // The list is held on an item the run does not hold: no window it could
      // draw is sure to bring it — where it stood may have changed hands, and
      // without an index nothing says where it stands. Asking for it by name
      // does, once per hold: an answer without it says it is not there, and
      // the run goes back to asking for what the window misses. The very first
      // ask names it already (see below).
      const wanted = listItems.scrolled;
      const askingAroundWantedItem =
        // Only while the hold stands: once the user has taken the list over,
        // the reading position is where they are, not where it opened.
        listItems.heldSomewhere &&
        pages.count !== undefined &&
        owesNamedItemFor(hold) &&
        wanted &&
        typeof wanted === "object" &&
        wanted.id !== undefined &&
        listItems.locateItem(wanted.id) === null;
      if (askingAroundWantedItem) {
        around = wanted.id;
        answersHold = hold;
        // Where it stood when it was written down is enough to frame the ask;
        // the answer says where it really landed.
        const from =
          typeof wanted.index === "number"
            ? rankOfIndex(wanted.index) - Math.floor(budget / 2)
            : 0;
        start = from < 0 ? 0 : from;
        end = start + budget - 1;
      } else if (countStale) {
        // Nothing drawn to anchor on: the first page, like the very first ask.
        start = 0;
        end = budget - 1;
      } else if (revalidating) {
        // The items from before that the window draws, and the missing ones
        // with them: one ask.
        if (start === -1 || staleFrom < start) {
          start = staleFrom;
        }
        if (staleTo > end) {
          end = staleTo;
        }
        // Grown over the items from before on either side, up to a page: the
        // window grows past its first picture right after it is painted, and
        // what it grows onto would otherwise be asked for once more.
        while (end - start + 1 < budget) {
          const staleBefore = staleRanks.has(start - 1);
          const staleAfter = staleRanks.has(end + 1);
          if (!staleBefore && !staleAfter) {
            break;
          }
          if (staleBefore) {
            start--;
          }
          if (staleAfter && end - start + 1 < budget) {
            end++;
          }
        }
        // Anchored on the first item from before on screen: a source
        // paginating by cursor gets an item to count from, and the reading
        // position is what must survive.
        const firstStaleId = idOfItem(pages.byIndex.get(staleFrom));
        if (firstStaleId !== undefined) {
          around = firstStaleId;
        }
      } else if (pages.count === undefined) {
        // The very first ask is what the window misses, like any other: the
        // run stands for the items up to where the list opens (see
        // itemCount), so the window frames that place already.
        const scrolled = listItems.scrolled;
        if (scrolled === "end" && countKnown === undefined) {
          // Except the end, which no window can frame before the count is
          // known: counted back from, the way an HTTP range does.
          start = -budget;
          end = -1;
        } else if (start === -1) {
          // The window does not reach the run yet: its first page is asked
          // for all the same, which says how many items it stands for.
          start = 0;
          end = budget - 1;
        }
        if (scrolled && scrolled.id !== undefined) {
          // Asked for by name too, since a place can have changed hands since
          // it was written down: the answer says where it really landed (see
          // the page's own `start`).
          around = scrolled.id;
          answersHold = hold;
        }
      }
      const ask = () => {
        // One line per pass, whatever the outcome — an absence in the trace
        // then means the run did not render, which is a different fact from
        // the run choosing not to ask. The state that decides is on the line
        // rather than left to be inferred: `revalidating` says the run knows
        // what it holds is from before, `holdPending` that the list is on its
        // way somewhere the window does not frame yet, `count` that it knows
        // how many items it stands for.
        const debugAsk = (outcome) => {
          if (isDebugNoop(debugScroll)) {
            return;
          }
          debugScroll(
            `ask ${start}-${end}: ${outcome}`,
            `(revalidating=${revalidating} holdPending=${listItems.holdPending} count=${pages.count})`,
          );
        };
        if (listItems.windowOnItsWay()) {
          // The list moved its window after this render drew the one it had:
          // the run draws the new one in the list's next pass, and asks then.
          debugAsk("the list is moving its window");
          return;
        }
        askOwedRef.current = false;
        if (start === -1) {
          // Nothing missing and nothing to revalidate: the run has what it
          // draws.
          debugAsk("nothing missing");
          return;
        }
        if (
          listItems.holdPending &&
          pages.count !== undefined &&
          !askingAroundWantedItem
        ) {
          // The one ask a hold lets through: the item the list is held on is
          // what would lift the hold, and nothing else is going to bring it.
          debugAsk("held on an item not reached yet");
          return;
        }
        const request = requestRef.current;
        if (request.busy && request.invalidation !== invalidation) {
          // Sent before the source last said the collection moved: it answers
          // for the collection as it was. Called off and asked again, which is
          // what a write does to a read still out (see the actions' rerun) —
          // under writes faster than the read, the ask waits for them to pause.
          request.controller?.abort();
          request.busy = false;
          request.revalidating = false;
          request.start = -1;
          request.end = -1;
        }
        if (revalidating && request.busy) {
          if (request.revalidating) {
            debugAsk("already revalidating");
            return;
          }
          // The items from before that the window draws come first: one
          // request at a time, and a page for missing items gives way.
          request.controller?.abort();
          request.busy = false;
        }
        if (request.busy) {
          // Still worth waiting for as long as what it went to fetch is still
          // what the list would draw. Once it is not, it is called off — and
          // whatever comes back anyway is kept all the same (see done): paid
          // for, and maybe useful when the user comes back this way.
          // Nothing to compare a request to while the run does not know how
          // many items it stands for: what the window frames then is a
          // placeholder, not a place. The first answer is what the list is
          // waiting for to exist at all. An ask by name is not for the window
          // but for the hold, and a request for the window is no answer to it.
          const stillWanted =
            pages.count === undefined ||
            (answersHold === undefined
              ? request.start <= windowTo && request.end >= windowFrom
              : request.answersHold === answersHold);
          if (stillWanted) {
            debugAsk("a request still covers this window");
            return;
          }
          request.controller?.abort();
          request.busy = false;
          // Answered nothing: its range is askable again, the window may come
          // back to it before anything else is sent.
          request.start = -1;
          request.end = -1;
        }
        // Asking again for a range that was already asked for, having received
        // nothing since, can only produce the same answer — unless the
        // collection moved since, which is what an invalidation says, or the
        // ask names an item for another hold: the item may have come since.
        const held = `${pages.byIndex.size}/${staleRanks.size}/${invalidation}`;
        if (
          request.start === start &&
          request.end === end &&
          request.held === held &&
          request.around === around &&
          request.answersHold === answersHold
        ) {
          debugAsk("this range was asked for already");
          return;
        }
        // A scroll faster than its pages is asked for once it stands still
        // (see ASK_OUTRUN_MS). Not the first ask, which the list waits for to
        // exist, nor where the list holds itself, which is no one scrolling.
        const settle = settleRef.current;
        const now = performance.now();
        const settles =
          !settle.due &&
          pages.count !== undefined &&
          answersHold === undefined &&
          !listItems.heldSomewhere &&
          (settle.timer !== null ||
            ((request.windowFrom !== windowFrom ||
              request.windowTo !== windowTo) &&
              now - request.sentAt < ASK_OUTRUN_MS));
        if (settles) {
          if (
            settle.timer === null ||
            settle.windowFrom !== windowFrom ||
            settle.windowTo !== windowTo
          ) {
            clearTimeout(settle.timer);
            settle.windowFrom = windowFrom;
            settle.windowTo = windowTo;
            settle.timer = setTimeout(() => {
              settle.timer = null;
              if (!mountedRef.current) {
                return;
              }
              settle.due = true;
              settle.ask();
              publishRequestState();
            }, ASK_SETTLE_MS);
          }
          debugAsk("the window outruns the pages: asked once it stands still");
          return;
        }
        clearTimeout(settle.timer);
        settle.timer = null;
        settle.due = false;
        request.sentAt = now;
        request.windowFrom = windowFrom;
        request.windowTo = windowTo;
        request.start = start;
        request.end = end;
        request.held = held;
        request.around = around;
        request.answersHold = answersHold;
        request.invalidation = invalidation;
        request.generation++;
        const generation = request.generation;
        const controller = new AbortController();
        request.controller = controller;
        const range = {
          start,
          end,
          around,
          limit: end - start + 1,
          // A cursor names an item of the collection as it was; a revalidation
          // is asked precisely because that is what changed. An ask by name
          // counts from the item it names.
          before:
            revalidating || answersHold !== undefined
              ? undefined
              : cursor.before,
          after:
            revalidating || answersHold !== undefined
              ? undefined
              : cursor.after,
          count: pages.count,
          signal: controller.signal,
        };
        request.busy = true;
        request.revalidating = revalidating;
        debugAsk("sent");
        const done = (page) => {
          // A slice that does not say where it lands lands where it was asked
          // for, as the resource's reader reads it (see readRange); one asked
          // for from the end cannot say so by itself: a failure of the source.
          if (
            page &&
            !Array.isArray(page) &&
            page.start === undefined &&
            start < 0
          ) {
            failed(
              new TypeError(
                `itemsAction must say where the range lands (start), it was asked for start=${start}.`,
              ),
            );
            return;
          }
          const current = generation === request.generation;
          if (current) {
            request.busy = false;
            request.revalidating = false;
            if (revalidating) {
              request.refreshError = null;
            }
            setFailure(null);
            publishRequestState();
          }
          if (revalidating && !current) {
            // Items of a composition already superseded by a newer ask: keeping
            // them would mix two states of the collection.
            return;
          }
          if (!page) {
            return;
          }
          const pageItems = Array.isArray(page) ? page : page.items;
          const pageStart = Array.isArray(page) ? 0 : (page.start ?? start);
          const pageCount = Array.isArray(page)
            ? pageItems.length
            : (page.count ?? pageStart + pageItems.length);
          if (
            import.meta.dev &&
            !shortAnswerWarned &&
            around === undefined &&
            answersHold === undefined &&
            start >= 0 &&
            pageItems.length === 0 &&
            start < pageCount
          ) {
            // Ranks the count promises, asked for, and none given. A short
            // answer is asked again for the rest; an empty one changes nothing
            // the list knows, so it is not asked again until the collection
            // moves, and the skeletons would shimmer for good with nothing on
            // its way.
            shortAnswerWarned = true;
            console.warn(
              `itemsAction was asked for ranks ${start} to ${end} of ${pageCount} and gave none: the ranks it says exist (count) stay skeletons, never asked again until the collection moves. Answer the ranks asked for below count, or a count that says how many there are.`,
            );
          }
          const pageLanded = {
            pageItems,
            pageStart,
            pageCount,
            answersHold,
            // What it answers for: the invalidation and the params it was
            // read under (see readRange).
            invalidation: Array.isArray(page) ? undefined : page.invalidation,
            params: Array.isArray(page) ? undefined : page.params,
          };
          if (!mountedRef.current) {
            // No render is coming to take it in, and the source still keeps
            // what came back for the next list drawing this collection.
            takeInPage(pageLanded);
            return;
          }
          // Before the items land: what is on screen has to stay where it is,
          // and the DOM still shows the state to hold onto.
          listItems.captureAnchor();
          pagesLandedRef.current.push(pageLanded);
          setPageVersion((version) => version + 1);
          // The render taking the page in asks for what it still misses.
          askOwedRef.current = true;
          sayReading();
        };
        const failed = (error) => {
          if (generation !== request.generation || controller.signal.aborted) {
            // Called off on purpose: not a failure, and nothing to say about it.
            return;
          }
          request.busy = false;
          request.revalidating = false;
          if (revalidating) {
            // The items from before stay, and are not asked for again until the
            // source says the collection moved: a revalidation that failed has
            // nothing better to put in their place. The failure is said beside
            // them — `refreshError`, to the screen around the list and to each
            // item — until a revalidation answers; handed to the screen, it is
            // claimed as displayed, a claim the app's own listener still hears.
            markErrorAsDisplayedBy(error, "<List.Items>");
            let rank = start;
            while (rank <= end) {
              staleRanksRef.current.delete(rank);
              rank++;
            }
            countStaleRef.current = false;
            request.refreshError = error;
            publishRequestState();
            return;
          }
          publishRequestState();
          setFailure({ start, end, error });
        };
        let result;
        try {
          if (typeof itemsAction !== "function") {
            throw new TypeError(
              `itemsAction must be a function, received ${itemsAction}. A resource feeds a list through its range reader: itemsAction={RESOURCE.GET_RANGE.bindParams(...)} — its other actions keep one response and cannot answer a range.`,
            );
          }
          result = itemsAction(range);
        } catch (e) {
          failed(e);
          return;
        }
        // In one batch: the request over and the ask the page owes are one
        // change for whoever waits on the run's reading.
        const doneInBatch = (page) => {
          batch(() => {
            done(page);
          });
        };
        if (result && typeof result.then === "function") {
          result.then(doneInBatch, failed);
        } else {
          doneInBatch(result);
        }
      };
      // Asked once the commit is over rather than from the effect: the list
      // frames its window after its runs, in that same commit — sized on the
      // screen, aimed at the item it is held on — and what the run asks for is
      // the window the list settles on. A render coming meanwhile asks instead.
      useLayoutEffect(() => {
        settleRef.current.ask = ask;
        askTurnRef.current++;
        const turn = askTurnRef.current;
        askOwedRef.current = true;
        sayReading();
        queueMicrotask(() => {
          if (turn !== askTurnRef.current || !mountedRef.current) {
            return;
          }
          ask();
          publishRequestState();
        });
      });
    },
  };
  return store;
};

/**
 * List.Group — a labeled group of list items.
 *
 * Renders a <li role="presentation"> wrapper containing a label span
 * (accessible via aria-labelledby) and a <ul role="group"> for the items.
 *
 * Props:
 *   label            — group label content
 *   labelProps       — props forwarded to the label <span>
 *   hiddenWhileEmpty — the group leaves the flow (`display: none`) while it
 *                      holds no real item — a search that emptied it, items not
 *                      arrived yet
 *   labelSticky      — `false` keeps the label in the flow: it leaves with
 *                      what stands above the group (default `true`, it sticks
 *                      while its group is on screen)
 *   continued        — set by a run of items, not by callers: the group began
 *                      before the first item drawn ("above" the render window,
 *                      or in a "hole" of items not held), and what stands
 *                      before that item takes no room (see data-continued)
 *   ...rest          — forwarded to the outer <li role="presentation">
 */
export const ListItemGroup = ({
  label,
  labelProps,
  labelSticky = true,
  hiddenWhileEmpty,
  continued,
  children,
  ...rest
}) => {
  const groupId = useGeneratedId();
  const listItems = useContext(ListItemsContext);
  const group = listItems.group(groupId);
  // Said before its items render: the first one drawn of a group the window
  // cuts is not the group's first, and draws its separator (see isFirst).
  group.continuedSignal.value = Boolean(continued);
  useLeaveListAtUnmount(() => {
    listItems.dropGroup(groupId);
  });
  const searchNoMatchMode = useContext(SearchNoMatchModeContext);
  const groupItemCount = group.countSignal.value;
  const groupNoMatchCount = group.noMatchCountSignal.value;
  // Every item of this group failed the search: the label has nothing left to
  // title. "remove" empties the group on its own (and hiddenWhileEmpty takes it
  // out of the flow), "muted" keeps the items readable so the label stays useful
  // — only "invisible_and_inert" would leave a title floating over blank space.
  const labelHidden =
    searchNoMatchMode === "invisible_and_inert" &&
    groupNoMatchCount > 0 &&
    groupNoMatchCount === groupItemCount;
  const groupRef = useRef(null);
  const labelRef = useRef(null);
  useDisplayedLayoutEffect(
    labelRef,
    (labelEl) => {
      const groupEl = groupRef.current;
      if (!groupEl) {
        return;
      }
      const { height } = labelEl.getBoundingClientRect();
      groupEl.style.setProperty("--list-group-label-height", `${height}px`);
    },
    [],
  );

  const {
    className: labelClassName,
    class: labelClass,
    ...labelRest
  } = labelProps || {};

  return (
    <ListItem
      {...rest}
      ref={groupRef}
      baseClassName="navi_list_item_group"
      role="presentation"
      data-hidden-while-empty={hiddenWhileEmpty ? "" : undefined}
      data-continued={continued}
      data-label-in-flow={labelSticky ? undefined : ""}
    >
      <span
        {...labelRest}
        ref={labelRef}
        id={groupId}
        className={withPropsClassName(
          "navi_list_item_group_label",
          labelClassName || labelClass,
        )}
        role="presentation"
        aria-hidden={labelHidden ? "true" : undefined}
        inert={labelHidden ? true : undefined}
        // eslint-disable-next-line react/no-unknown-property
        navi-default={typeof label === "string" ? "" : undefined}
      >
        {label}
      </span>
      <ul
        className="navi_list_item_group_list"
        role="group"
        aria-labelledby={groupId}
      >
        <ListGroupContext.Provider value={groupId}>
          <ListDeclaredChildren>{children}</ListDeclaredChildren>
        </ListGroupContext.Provider>
      </ul>
    </ListItem>
  );
};

// The `separator` prop accepts `true` (the default divider), a vnode, or a
// function receiving the gap index — this turns any of them into the vnode to
// render at that gap.
// Nothing at a gap: what the function returns for a gap that has none.
const isNoSeparator = (separatorVnode) =>
  separatorVnode === null ||
  separatorVnode === undefined ||
  separatorVnode === false ||
  separatorVnode === "";
const resolveSeparatorVnode = (separator, gapIndex) => {
  if (separator === true) {
    return <Separator margin="0" />;
  }
  if (typeof separator === "function") {
    return separator(gapIndex);
  }
  return separator;
};

const ListResolved = /*#__PURE__*/ createComponentResolver([
  ListFirstResolver,
  ListSelectableResolver,
  ListUI,
]);

// Declared last because Item and Items are consts defined above, and they are
// folded into the declaration rather than written onto List afterwards
// (`List.Item = ListItem`): List is what createComponentResolver returns, an
// object a bundler cannot see through, so a property assigned to it later is a
// side effect it has to keep — and with it List, its items and everything they
// import, in a bundle that never renders a list. See Picker for the same shape.
/**
 * List — generic virtualized scroll container.
 * Items must use <List.Item> to participate in tracking.
 *
 * @type {import("preact").FunctionComponent<{
 *   selectable?: boolean,
 *   multiple?: boolean,
 *   deselectable?: boolean,
 *   placeholder?: any[],
 *   maxLength?: number,
 *   maxLengthGuard?: number,
 *   parallelGuard?: number,
 *   standalone?: boolean,
 *   action?: (value: any) => void,
 *   uiAction?: (value: any) => void,
 *   popover?: boolean,
 *   role?: string,
 *   renderBudget?: number | string | {initial?: number | string, after?: number | string},
 *   virtualItemSize?: number,
 *   onListVisibleItemsChange?: (visibleItems: any[]) => void,
 *   scrolled?: "start" | "end" | "scroller-start" | number | {id: string, offset?: number, align?: "start" | "center" | "end"} | {index: number, offset?: number, align?: "start" | "center" | "end"},
 *   defaultScrolled?: "start" | "end" | "scroller-start" | number | {id: string, offset?: number, align?: "start" | "center" | "end"} | {index: number, offset?: number, align?: "start" | "center" | "end"},
 *   onScrolledChange?: (scrolled: {id: string, index: number, offset: number}) => void,
 *   scroller?: "self" | "parent" | "document" | Element | {current: Element},
 *   hoverWhileScrolling?: boolean,
 *   scrollResetOnNavigation?: boolean,
 *   scrollResetKey?: any,
 *   fallback?: import("preact").ComponentChildren,
 *   searchFallback?: import("preact").ComponentChildren,
 *   searchText?: string,
 *   searchNoMatchMode?: "remove" | "invisible_and_inert" | "muted",
 *   loading?: boolean,
 *   loadingFallback?: "skeleton" | "loader" | import("preact").ComponentChildren,
 *   loadingSkeletonCount?: number,
 *   renderSkeleton?: false | ((index: number) => import("preact").ComponentChildren),
 *   error?: boolean | import("preact").ComponentChildren,
 *   separator?: boolean | import("preact").ComponentChildren | ((gapIndex: number) => import("preact").ComponentChildren),
 *   itemTransition?: boolean,
 *   viewTransition?: boolean | string | ((viewTransition: ViewTransition) => void),
 *   lockSize?: boolean,
 *   horizontal?: boolean,
 *   snap?: "start" | "center" | "end",
 *   spacing?: string,
 *   columns?: string,
 *   itemColumns?: string,
 *   alignX?: string,
 *   alignY?: string,
 *   flexWrap?: boolean,
 *   overflow?: string,
 *   expandX?: boolean,
 *   expandY?: boolean,
 *   expand?: boolean,
 *   children?: import("preact").ComponentChildren,
 *   [key: string]: any,
 * }>}
 * @param {string} [props.columns]
 *   The list's own columns: a `grid-template-columns` value the ITEMS are laid
 *   into — a sheet of icons (`repeat(auto-fill, minmax(2.5rem, 1fr))`), a row of
 *   choices (`repeat(3, minmax(0, 1fr))`), a feed of covers
 *   (`repeat(auto-fill, minmax(150px, 1fr))` over a `<List.Items>`). Each item
 *   takes one cell, and an item meant to take a whole line says so for itself
 *   (`style={{ gridColumn: "1 / -1" }}`). A `<List.Items>` run is drawn in whole
 *   lines — as many items to a line as the template resolves to, read again
 *   when the list's width changes: its window starts and ends on a line, so an
 *   item is always in the column its place says, and the fillers hold the room
 *   of the lines it does not draw (`virtualItemSize` is then a line's size).
 *   That count holds only while every item of the run takes one cell: an item
 *   spanning a line, or a `groupBy`, puts the ones after it in other columns,
 *   and so do items declared before the run that do not fill whole lines —
 *   a filler spans a whole line, so the run's items move to other columns as
 *   one is drawn before them or not.
 * @param {string} [props.itemColumns]
 *   The columns inside an ITEM: a `grid-template-columns` value each item fills
 *   with its own children, a table whose cells line up down the list. Every item
 *   becomes a subgrid row spanning all the columns, so a column is as wide as
 *   the widest cell in it among the items actually in the DOM — real column
 *   sizing that stays right as the window moves. Rows of a table, then, where
 *   `columns` above is a grid of items; the two cannot both be set.
 * @param {string} [props.alignX]
 *   Where the items sit across the track — `alignX="center"` centres a
 *   horizontal list's row of items inside a list wider than they are. Together
 *   with `alignY`, `align` and `flexWrap`, this reaches the `<ul>` holding the
 *   items rather than the frame drawn around it: the frame's only child is the
 *   scroll box, which fills it and has nothing to arrange.
 * @param {boolean} [props.flexWrap]
 *   Lets a horizontal list's items fall to the next line instead of running
 *   past the edge — a row of choices under a `maxWidth`, say. A wrapped line
 *   holding several items is not virtualizable: a long collection laid several
 *   to a line goes in `columns`.
 * @param {"start"|"center"|"end"} [props.snap]
 *   Where an item lands in the list's scroll box once the hand lets go: a row of
 *   cards whose card at the edge is never left cut in half (`<List horizontal
 *   snap="start">`). Lands past the list's padding and its sticky header or
 *   footer, where the list puts an item it scrolls to itself (`scrolled`,
 *   `--navi-scroll`, the keyboard), so a place asked for with the same
 *   alignment is one the snap keeps. Asked for while a finger that lifted
 *   still has the list snapping, it ends that snap first, and the list moves
 *   three frames later. Along the axis the list scrolls, on its
 *   own scroll box only (`scroller="self"`). A run's fillers stand for each item
 *   they hold the room of, so a fling crossing items not drawn lands on one:
 *   a cost per item left out, made for rows of tens or hundreds of items rather
 *   than for a long feed.
 * @param {string} [props.overflow]
 *   `"visible"` lets the items paint outside the list — a check in an item's
 *   corner, a badge crossing the edge. A list's scroll box clips by default,
 *   square (the frame's rounded corners clip nothing), and scrolling needs
 *   that clip: asking for visible gives it up.
 *
 *   A horizontal list whose items stand on one line scrolls along x only: an
 *   item taller than the list is cut. `"auto"` lets it scroll along both axes.
 * @param {boolean|import("preact").ComponentChildren|((gapIndex: number) => any)} [props.separator]
 *   What is drawn between two items: `true` for the default line, a node, or a
 *   function given the gap's index (0 for the first one).
 * @param {boolean} [props.itemTransition]
 *   Names each item, so a change the application wraps in a view transition
 *   (started with `ensureDocumentStartViewTransition()`, which also swallows the
 *   rejection of a skipped one) is seen item by item — items moving to their new
 *   place, an arriving item appearing where it lands — instead of the list
 *   cross-fading as a block. The items are drawn inside the list's own picture,
 *   so one coming from outside the visible part of the list is cut at the list's
 *   edge like any other overflow. What hides part of the list in the page (the
 *   box it scrolls in, a `FixedBar`) hides it there too: that takes the function
 *   above, a bare `document.startViewTransition()` draws the list whole. An
 *   element of the application's standing over the list (a floating button) is
 *   covered by the items, unless it has a `view-transition-name` of its own.
 *   Requires nested view transition groups
 *   (Chrome/Edge 140+): elsewhere the items are left unnamed and the change
 *   simply happens — but the browser still names the document root, so the page
 *   cross-fades as a whole unless the application says otherwise, which is its
 *   call and not the list's:
 *   ```css
 *   @supports not (view-transition-group: contain) {
 *     :root { view-transition-name: none; }
 *   }
 *   ```
 * @param {false|((index: number) => any)} [props.renderSkeleton]
 *   What an item on its way looks like — an item of the shape the real ones will
 *   have, so nothing moves when they arrive. Used for the items a `<List.Items>`
 *   stands for and does not hold yet, and for the placeholder items drawn while
 *   the whole list is `loading`. Defaults to a bare `<List.Item skeleton>`.
 * @param {"skeleton"|"loader"|import("preact").ComponentChildren} [props.loadingFallback="skeleton"]
 *   What to display in place of the items while `loading` — that is, while
 *   there is nothing to show at all: `"skeleton"` renders
 *   `loadingSkeletonCount` placeholder items (look:
 *   `renderSkeleton`), `"loader"` a single centered spinner, and
 *   anything else is rendered as-is in an item of its own. A falsy value draws
 *   no placeholder: the list is taken as empty while it loads, and shows its
 *   empty `fallback`, as `loadingSkeletonCount={0}` does. A list read a slice at a time has no use for this — see
 *   `<List.Items count>`, whose not-yet-loaded items are drawn as skeletons in
 *   place, one per item, virtualized like the rest.
 * @param {number} [props.loadingSkeletonCount=3]
 *   How many items `loadingFallback="skeleton"` stands for — the number the
 *   answer will hold, so nothing moves when it arrives. Drawn under
 *   `renderBudget` like the items they stand for: the ones the window frames
 *   are skeletons, the others hold their room. `0` says the list is already
 *   known to be empty: the empty `fallback` shows right away rather than an
 *   empty frame.
 * @param {"start"|"end"|"scroller-start"|number|{id: string, index?: number, offset?: number, align?: "start"|"center"|"end", visibleCount?: number, visibleCountBefore?: number, atStart?: boolean}|{index: number, offset?: number, align?: "start"|"center"|"end"}} [props.defaultScrolled="start"]
 *   Where the list opens, after which the user owns the scroll — unless it is
 *   being come back to (see `scrollResetOnNavigation`). `"end"` is a
 *   thread read backwards — the last items are the ones to show, and the ones
 *   asked for first. `"scroller-start"` is the start of the box that scrolls
 *   the list, with what stands before the list in it: the head of a page whose
 *   document scrolls the list. A number opens on that item of the collection. `{id,
 *   offset}` — what `onScrolledChange` hands out — opens on a NAMED item,
 *   `offset` pixels below where the item would land on its own: the item is asked
 *   for by name (see the range's own `around`), then put back by MEASURING it,
 *   so it lands where it was even if items were inserted before it, and whatever
 *   the screen it was saved on. `offset: 0` is where a `scrollIntoView()` puts
 *   it — in front of the fixed bar the scroller gives room for, below the
 *   sticky header and the group label the item lives under — so nothing of that
 *   room has to be restated as a number by whoever asks. The `index`,
 *   `visibleCount` and `visibleCountBefore` it also hands out say where to aim
 *   before the item is found, and how many items to draw before the first paint
 *   (see `renderBudget`). With `atStart`, handed out while the box that scrolls
 *   the list is at its start, it is the place `"scroller-start"` is, whatever
 *   items stand there by then.
 *   Without an `id`, `{index, offset, align}` is the number form placed the
 *   same way: whatever item stands at that index, never asked for by name.
 *   `align: "center"` puts the item in the middle of the view instead (`"end"`:
 *   at its far edge) — the chosen level of a horizontal scale opening on it —
 *   and keeps it there while the box around it grows, until the user scrolls.
 *   A value that changes before anyone has moved the list is followed (a place
 *   read from a count that answered again): it is compared by value, so it can
 *   be computed at every render.
 * @param {"start"|"end"|"scroller-start"|number|{id: string, index?: number, offset?: number, align?: "start"|"center"|"end", visibleCount?: number, visibleCountBefore?: number, atStart?: boolean}|{index: number, offset?: number, align?: "start"|"center"|"end"}} [props.scrolled]
 *   The same, but held: the list goes back there every time this changes, even
 *   after the user has scrolled — the caller owns where the list is (see
 *   `defaultScrolled` for the uncontrolled form, and `open`/`defaultOpen`
 *   elsewhere in navi for the same pair). Compared by value, as
 *   `defaultScrolled` is: a place written inline stays the same place at every
 *   render, and asking again for the place the list already holds, once the
 *   user moved it away, is a press's (`--navi-scroll`, below). When the named
 *   item turns out not to exist — a message deleted since — the list is held
 *   at `defaultScrolled` instead, placed there like any place; for the default
 *   `"start"`, back at its start when its `index` had placed it elsewhere.
 *
 *   In every form the list holds itself there while it is still finding out
 *   how many items there are and how tall one is, and lets go the moment
 *   anything else scrolls it: the user — reaching for it without moving it, a
 *   press or a key, ends nothing, except a glide on its way — a script, find in
 *   page, the status bar tap on iOS. The list moving on its own account ends it
 *   too: the best matches of a search changing, the keyboard moving to an
 *   item.
 *
 *   A press sends the list to a place the same way, held the same way:
 *   `<Button command="--navi-scroll" commandFor="feed" value={{ id }}>` (or
 *   `triggerNaviCommand(el, "--navi-scroll", event, { value })`), the value
 *   being anything `scrolled` takes, or an item's id. The same place can be
 *   asked for again after the user moved away from it. `--navi-scroll:smooth`
 *   glides there — instantly for someone who asked for less motion — and
 *   every other placement follows the scroller's `scroll-behavior`.
 * @param {(scrolled: {id: string, index: number, offset: number, visibleCount: number, visibleCountBefore: number, atStart: boolean}) => void} [props.onScrolledChange]
 *   Where the list is, as the user scrolls: the item at the top of the view and
 *   how far below the place an item lands on its own (see `defaultScrolled`) it
 *   starts, how many items are on screen from that one on (`visibleCount`) and
 *   how many show before it (`visibleCountBefore`). Said again for
 *   the same scroll when the screen reads differently once the items it
 *   brought are drawn, or once items landing change what it shows: the last
 *   one said is the one to keep. Keep it whole to come back to it later
 *   through `scrolled`/`defaultScrolled` — an index alone would not do, since
 *   items get inserted while a list is being read.
 * @param {number|string|{initial?: number|string, after?: number|string}} [props.renderBudget={ initial: "100%", after: "150%" }]
 *   How much of a `<List.Items>` run is in the DOM at once: the render window,
 *   which slides as the user scrolls while fillers hold the room of the items
 *   outside it. By default the screen at the first paint, then half a screen
 *   more: a run is a window whatever its count, and a run shorter than that is
 *   drawn whole. A count (`"100item"`, or `100`) draws that many items of a run
 *   before the first paint, every one of a run that fits it. A size: `"300px"`,
 *   or `"150%"` of the viewport of the box that scrolls the list (see
 *   `scroller`). A size holds whatever number of items it takes — a few cards,
 *   a few dozen one-line items — which is what a list mixing items of very
 *   different sizes wants: a count right for the small ones draws screens of
 *   the big ones nobody scrolls to, and a count right for the big ones leaves
 *   blank screens when a fling crosses the small ones. Items declared one by
 *   one as `<List.Item>` children are all drawn, whatever this says — a list
 *   with more than a few dozen items gives them to a run (see docs/scroll.md,
 *   "Many items"). The window keeps three quarters of what the screen leaves of
 *   it ahead of the scroll, and moves once what is left ahead has dropped by a
 *   screen, or by half of that lookahead when that is less — at "150%", once a
 *   fifth of a screen is left ahead. A move draws that much: about a screen of
 *   items at most, whatever the budget, so one commit never mounts the whole
 *   lookahead. It has to hold more than the screen shows, with room for that
 *   lookahead — the list warns when it holds no more than the screen. How much
 *   more is measured: fling the list on the slowest device it runs on.
 *
 *   `{ initial, after }` for a list whose first picture is taken as it is
 *   built — drawn in the click that opens a popup, or in the update callback
 *   of a route transition bringing its page back: `initial` for the picture
 *   the browser paints first, counted from the item the list opens on, and
 *   `after` from the paint on, around it. `initial: "100%"` is the screen and
 *   nothing more, whatever the items weigh: a few are drawn to be measured and
 *   the window is sized on them before the browser paints. A count
 *   (`initial: 6`) is drawn as it is, blind. A budget given as one value has
 *   no `initial`: the whole window is built before the first paint. Opening
 *   on a position that says how many items were on screen (`visibleCount`, see
 *   `onScrolledChange`) draws those first, whatever `initial` says. A first window narrower than a
 *   page asks its source for a page (see `<List.Items pageSize>`), so the
 *   first picture costs no second request; a wider one is asked for whole.
 * @param {number} [props.virtualItemSize]
 *   The room an item never drawn is held at, in px along the scroll axis: what
 *   the fillers hold for it outside the render window, what a scroll position
 *   inside them is read with, and the least room an item on its way takes
 *   (see `renderSkeleton`) — a room counts what stands before the item, a
 *   gap or a separator, so the item's own box takes the rest of it. An item the list has drawn is held at the room it took
 *   then, and an item whose run says its room (`<List.Items itemSize>`) at
 *   that room. Left out, it is the average of the rooms the items of the runs
 *   took, each item counted once, at the room it last took — measured when
 *   the list mounts, again when a popup around it opens, and at each render
 *   of the list while items are held off screen. An item declared one by one,
 *   a skeleton and the failure band are never measured: no filler stands for
 *   the first, and the others are held at this very size. Given, it is the
 *   worst case: the size
 *   every item has, or, in a list whose items differ, the smallest an item can
 *   be (a thread of one-line items and cards: the one-line size) — an item
 *   guessed too small builds one more, an item guessed too big leaves a blank
 *   (see docs/scroll.md, "What the list knows, and what it guesses"). The items
 *   drawn are measured either way: the render window is sized on them. In a
 *   grid (`columns`), the size is a line's: a card's, which the items side by
 *   side on it share, and the lines drawn are held at it too.
 * @param {"self"|"parent"|"document"|Element|{current: Element}} [props.scroller="self"]
 *   Which box scrolls — and with it, which box the render window follows and
 *   which box a scroll position is read from (`onScrolledChange`). `"self"`
 *   gives the list a scroll box of its own; `"parent"` makes it virtualize
 *   against the scrollable ancestor it lives in (the page, a panel) — no scroll
 *   box nested inside another one, no height to compute.
 *
 *   `"self"` asks for a height to scroll in: a `maxHeight`, an `expandY` in a
 *   bounded parent. Given none, the list is exactly as tall as its items and its
 *   box scrolls nothing — what shows the list is then the box around it, and
 *   that is what the window follows (the measured walk below), rather than a
 *   window standing still over a list ending on blank space. In dev the list
 *   warns when nothing scrolls it at all.
 *
 *   `"parent"` finds that ancestor by measuring: the nearest one whose content
 *   actually overflows it. Declaring `overflow` is not enough to be picked over
 *   it (a box with `overflow-x: auto` that grows with its content computes
 *   `overflow-y: auto` without ever scrolling); while no ancestor overflows
 *   yet, the nearest one declaring an overflow stands in — the box that will
 *   scroll once it fills up — and the page when there is none. The answer is
 *   taken again as the geometry moves, so an ancestor that starts to scroll
 *   once it fills up is picked up then. A row of pages (`RouteTravel`,
 *   `SlideContainer`) is never that ancestor: it scrolls between pages, not
 *   inside one. When that is still not the box
 *   you mean, say so: `"document"`, or the element itself (a ref works) —
 *   nothing is guessed then.
 * @param {boolean} [props.hoverWhileScrolling=false]
 *   Whether the items still answer the pointer while the scroller they live in
 *   is moving. They do not by default: a scroll slides the items under a
 *   motionless pointer, so the browser reports a hover on each of them, and
 *   the user asked to scroll, not to hover. The cost of taking them at face
 *   value is paid by whatever hover triggers — a highlight elsewhere in the
 *   tree, a prefetch, a map — at the worst moment, mid-scroll.
 *
 *   Pass `true` for a list whose items must stay live under the pointer while
 *   it scrolls. The trade of the default is the mirror one: right after a
 *   scroll, the item under the pointer lights up only once the pointer moves.
 * @param {boolean} [props.scrollResetOnNavigation=false]
 *   A list that opens the same way every time. Without it the list comes back
 *   where it was when its screen is left and come back to — the way the page
 *   does, and for a list that scrolls itself the page's own restoration cannot
 *   see. The position is kept under the list's `id` and the page's url, for
 *   the session (a reload comes back too); a list without an `id` of its own
 *   has nothing to be remembered by, and two lists mounted at once under one
 *   `id` — a popup over the page, the page a route transition is leaving —
 *   overwrite each other (see docs/scroll.md). A fresh arrival at the page
 *   opens at `defaultScrolled` either way, and so does a list the caller holds
 *   through `scrolled`.
 * @param {any} [props.scrollResetKey]
 *   What the list shows, said as a value: another order, another filter. When
 *   it changes after mount (compared by value: `[order, filter]` can be written
 *   at every render) the list goes back to its start before the paint, in
 *   whichever box `scroller` names, and is held there until the user reaches
 *   for it. A list whose start is in view in a box that also shows what stands
 *   above it does not move, unless it opens at the start of that box
 *   (`defaultScrolled="scroller-start"`): it goes back there, what stands above
 *   it with it. A `scrolled` changing in the same render wins. The
 *   position remembered under the `id` for the address shown is dropped; see
 *   docs/scroll.md.
 * @param {boolean} [props.selectable]
 *   The items are choices: a group of radios, or of checkboxes with
 *   `multiple`, each carried by a visually hidden input in its item (a
 *   `<SelectableInput />` draws a visible mark of it). Tab enters the list on
 *   that input and the arrows walk the items; a field naming the list
 *   (`<Input navi-list={id}>`) drives it while the focus stays in the field.
 *   The keys walk the whole collection, the items a window does not draw
 *   included, and an item scrolled out of the window while it holds the focus
 *   hands it to the list until it is drawn again. Items are addressed by their
 *   name (see `List.Item`'s `id`). The list opens on its selected item when
 *   that item is among the first drawn: it knows an item's value only once it
 *   is drawn, so a run whose selected item may stand further down says where
 *   to open — `defaultScrolled={{ id, align: "center" }}`. The items are set
 *   in the control font and line (`--navi-control-font-size`, as an `Input` or
 *   a `Picker` is), to stand in a row with them: not the page's text size. A
 *   `size` on the item, and on its skeleton, sets another (see
 *   docs/typography.md).
 * @param {boolean} [props.deselectable]
 *   A single-select list allowed to hold nothing: the selected item, pressed
 *   again, lets go. Without it the list is a radio group — a choice, once
 *   made, moves to another item but never goes away. A `multiple` list toggles
 *   its items already.
 * @param {boolean|string|((viewTransition: ViewTransition) => void)} [props.viewTransition]
 *   For a `selectable` list: a choice made in it plays as a view transition of
 *   the document. The items drawn selected, what reads the list's `signal`,
 *   what its `uiAction` wrote, are seen going from where they were to where
 *   the new value puts them. navi starts the transition and names nothing:
 *   name what moves in CSS under `:root[data-navi-control-transition]`, worn
 *   until the movement is over and valued with the string given here. A
 *   function is called with the transition as it starts, the state being left
 *   still on screen. Nothing plays under reduced motion
 *   (docs/view_transitions.md).
 * @param {any[]} [props.placeholder]
 *   The values a `selectable` list that holds nothing means — an alert with no
 *   level chosen means the person's own level, nobody chosen as organizer means
 *   me. While the list holds nothing, the items whose value is in it are drawn
 *   marked (`[data-placeholder]`, `:-navi-placeholder` in `style`,
 *   `--list-item-background-color-placeholder` and its `-color` / `-border-color`
 *   siblings; `useListItemState().placeholder` inside the item) and the
 *   keyboard starts on the first of them. Nothing is selected: holding nothing
 *   still sends nothing, assistive tech hears no selection, and a press on one
 *   of them is a real choice. An emptiness that means several items lists them
 *   all. Unlike `defaultValue`, it never becomes the answer.
 * @param {number} [props.maxLength]
 *   How many items a `selectable multiple` list accepts — the same word, and
 *   the same behaviour, as `maxLength` on a text field: a rule the list is
 *   judged against, not a wall. A longer selection is allowed to exist and is
 *   reported as invalid, which is what lets a value coming from elsewhere (an
 *   API, a URL) be shown and then corrected.
 * @param {number} [props.maxLengthGuard]
 *   The same limit, enforced as the selection is made: while the list holds as
 *   many items as it accepts, the ones not selected go read-only — still
 *   pointable, focusable and pressable, answering `"[max] max."` instead of
 *   taking — and `uiAction` is not called. The selected ones stay takeable
 *   back, so a selection that arrived too long can always be brought back
 *   under the limit. Implies `maxLength` for validity.
 * @param {number} [props.parallelGuard=4]
 *   How many runs the items may have in flight at once, for a list whose items
 *   carry their own `action` (a button per item). While that many are out, every
 *   control that would start another run goes read-only and says how many it is
 *   waiting on; the next press is possible again as soon as one comes back.
 *   `Infinity` lifts it. Counts runs, not values — `maxLengthGuard` above is
 *   the one that says how many things the selection may hold.
 * @param {boolean} [props.standalone]
 *   This list answers for itself: it does not register with the control group
 *   or picker around it, so its selection stays out of that value and nothing
 *   coming down — a distributed value, a reset — reaches it. What a popup whose
 *   one answer is spread over several lists says, so that none of them is taken
 *   for the answer itself.
 */
export const List = /*#__PURE__*/ Object.assign(ListResolved, {
  Item: ListItem,
  Items: ListItems,
  Group: ListItemGroup,
});

// The name an item is paired by under <List itemTransition>, read by the css
// as a <custom-ident>: an id holding a colon, a space or a dot would be no name
// at all, and that item alone would cut while the others slide. Every
// character but [A-Za-z0-9-] is written as `_<hex code point>_`, so two ids
// never share a name — a name worn twice skips the whole transition.
const IDENT_SAFE_CHAR_REGEX = /[A-Za-z0-9-]/;
const viewTransitionNameOfItem = (id) => {
  let name = "navi_list_item_";
  for (const char of String(id)) {
    if (IDENT_SAFE_CHAR_REGEX.test(char)) {
      name += char;
    } else {
      name += `_${char.codePointAt(0).toString(16)}_`;
    }
  }
  return name;
};
