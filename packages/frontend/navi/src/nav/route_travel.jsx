/**
 * Pushing from one route to the next, when the tabs of a page are URLs.
 *
 * A hand is the browser's: the box holds a row it scrolls, with one snap point per
 * page, so a touch, a trackpad and a wheel are followed on the compositor and read
 * by what knows what a page cannot be told. What is left to do here is read where
 * the row stands and when it has come to rest, and keep the address in step.
 *
 * The router mounts the branch that matches the URL and nothing else, which is
 * what makes a page shareable and reloadable. A row shows two pages at once, so
 * something has to give, and what it is depends on what the row is made of:
 *
 *   <Route> children   one pane per route. A page is built when its route first
 *                      matches, since a route's actions only ask while it does, and
 *                      stays once built (RouteRowContainer in route.jsx): a hand
 *                      brings back the page itself. Before that its pane holds only
 *                      what `renderNeighbour` says, if anything, so the address
 *                      moves as soon as the hand has really pulled towards it, and
 *                      the page fills in under the finger. A pane already built
 *                      waits for the hand to let go, or for the landing of a hand
 *                      no browser says has let go (a trackpad).
 *   `routes` prop      a window over something longer, where several pages are often
 *                      one route with other params: the same component, so there
 *                      can only be one. It stands in the pane of the address, and
 *                      what the hand leaves behind is a PICTURE of it, a clone in
 *                      the pane it was in. The address moves as soon as the hand
 *                      has really pulled, as above. Until then the pane of a
 *                      neighbour holds what `renderNeighbour` says, if anything.
 *
 * Either way a page the hand brings is built under the finger. What it reads can be
 * asked for before (`prefetch`); the page itself cannot be built before: its state
 * reads the address, and a second one built ahead would read the page on screen.
 *
 * What reads the URL may therefore read where the hand is heading. Where the reader
 * still is, is routeTravelSettledPageSignal (route_travel_hold.js), which a link
 * reads by itself.
 *
 * The document goes on scrolling when that is what the page does. A horizontal
 * scroller cannot let the other axis through (overflow-x: auto makes overflow-y
 * something else than visible), so the row is a scroll container that never moves
 * vertically and grows with the page on screen. A page brought in stands where it
 * lands once the row rests (see pinPanes). The price: `position: sticky` inside the
 * row sticks to the row, which never scrolls, so it never sticks. A row with fewer
 * than two pages is not a scroller at all, for that reason.
 *
 * A travel nobody's hand is on (a tab pressed, the back button) is one box long
 * however far the page is (travelRowTo), in `duration` on SlideContainer's curve,
 * the scroll position written at every frame (playTravel), after ending a snap a
 * hand has left running (takeRowFromHand). Whatever else follows, the trait under a
 * tab bar first, follows the row through route_row_follow.js. That travel is the
 * movement of the page change: the row tells the default route transition to stand
 * down (registerRowOfPages), and a navigation asking for no movement
 * (`routeTransition: "none"`) lands the row at once (see page_change.js).
 *
 * One stroke moves one page at most, so the row is the page of the address and its
 * neighbours. The others are stacked under it at rest (writeRowAtRest), and a fling
 * stops at the row's end whatever its speed: Chrome lets a fast one through
 * `scroll-snap-stop: always` (see SlideContainer). A second stroke landing while the
 * first still snaps moves one page from where the first goes (reachOnFromHeading). A
 * stroke that turns back ends on the page it set off from (bringRowBack).
 *
 * Net: tests/route_travel (presses inside a glide, the row at rest: the live
 * page's column, nothing of the movement left). Nothing exercises a hand on
 * the row (a touch landing between two pages, the pin of a touch), an
 * `onTravel` refusing, a row of pages declared as children, or a row whose
 * `routes` empties.
 */

import { useLayoutEffect, useMemo, useReducer, useRef } from "preact/hooks";

import { getScrollContainer } from "@jsenv/dom";
import { observeBeforeRouting } from "./browser_integration/before_routing.js";
import { documentUrlSignal } from "./browser_integration/document_url_signal.js";
import {
  arriveAtScrollPosition,
  landingOffsetOf,
  registerRow,
  suspendScrollRecording,
} from "./browser_integration/scroll_restoration.js";
import {
  collectRoutePages,
  RouteRowContext,
  RouteRowNeighbour,
} from "./route.jsx";
import {
  mayAnimateMovement,
  navigationAskedToCut,
  notePageChange,
  registerRowOfPages,
} from "./page_change.js";
import { whenPageRendered } from "./rendering_hold.js";
import { whenPageAtRest } from "./route_action.js";
import { pageIsAt, pageIsCurrent } from "./route_page.js";
import { publishRouteRowMove } from "./route_row_follow.js";
import {
  followPageOnScreen,
  holdPage,
  releaseHeldPage,
} from "./route_travel_hold.js";
import { holdPageForRowTravel } from "./row_travel_playing.js";
import {
  landRowOnUrlTarget,
  readUrlTargetLanding,
} from "./url_target/url_target.js";
import {
  durationOfWayBack,
  isOnItsWayBackTo,
  pageAtRest,
  readRowStretch,
  restsOn,
  watchRowScroll,
} from "../layout/native_row_scroll.js";
import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import {
  CSS_EASE,
  CSS_EASE_OUT,
  durationToMs,
  easedProgress,
} from "../utils/css_timing.js";
import {
  afterGivenBack,
  afterSnapEnded,
  giveScrollerBack,
  isTakenFromSnap,
  takeScrollerFromSnap,
} from "../utils/snap_left_running.js";

const css = /* css */ `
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

  /* A column: the height given to the box reaches the row. */
  .navi_route_travel {
    position: relative;
    display: flex;
    flex-direction: column;
  }

  /* A scroller of its own, inside the box: a box may be told what it is by the
     application around it, which must not decide which way the panes run. */
  [data-route-travel-row] {
    position: relative;
    display: grid;
    min-width: 0;
    min-height: 0;
    flex: 1 1 auto;
    grid-auto-columns: 100%;
    grid-auto-flow: column;
    grid-template-rows: minmax(0, 1fr);
    overflow-x: auto;
    overflow-y: hidden;
    overflow-anchor: none;
    overscroll-behavior-x: contain;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
    /* Nobody's hand: it still scrolls when told to, by a tab pressed. */
    &[data-route-travel-row="code"] {
      overflow-x: hidden;
    }
    /* One page: nothing to scroll between, and no reason to catch what sticks. */
    &[data-route-travel-row="still"] {
      overflow: visible;
    }
    /* A travel asked for plays (playTravel): a scroll position written at every frame
       is snapped by the browser, and the places on the way are no places to stop.
       Also when every column moves under a finger taking the row (reachOnFromHeading). */
    &[data-route-row-travelling] {
      scroll-snap-type: none;
    }
    /* A tab pressed over a row a hand has left moving (see takeRowFromHand), or a
       row the hand sent back to the page it set off from (see bringRowBack): no
       scroller until its snap is over (snap_left_running.js), and the picture held
       where the scroll position had it. Offsets, for the same reason as the pin
       below: a transform would capture what a page holds in position: fixed. */
    &[navi-taken-from-snap] {
      > [data-route-row-pane],
      > [data-route-row-live],
      > [data-route-row-pictures] > * {
        position: relative;
        left: var(--navi-route-row-stand);
      }
    }

    > [data-route-row-pane],
    > [data-route-row-live],
    > [data-route-row-pictures] > * {
      grid-column: var(
        --navi-route-row-travel-column,
        var(--navi-route-row-column, auto)
      );
    }
    > [data-route-row-pane] {
      display: flex;
      min-width: 0;
      /* A pane without height counts for nothing in what the row can scroll: a row
         squeezed flat by its surroundings would be sent back to its first page,
         and the address with it. */
      min-height: 1px;
      flex-direction: column;
      grid-row: 1;
      scroll-snap-align: start;
      /* One stroke does not skip a page it can stop on. Not enough on a fling,
         which Chrome lets past a page before it looks for one to stop on: the row
         ends at the neighbours of the page at rest for that (data-off-row). */
      scroll-snap-stop: always;
    }
    /* Out of one stroke's reach: past the neighbours of the page at rest. Stacked
       under it, so the row ends there and a fling stops at that end whatever its
       speed. Not visibility, which is inherited: toggled, it restyles the whole
       page the pane holds, and what sets its own visibility (a Text skeleton)
       shows through. The pointer is kept off it by inert (route.jsx puts every
       pane but the one on screen out of reach as the address moves), or by the
       live page standing over it in a window, whose far panes are empty. */
    > [data-route-row-pane][data-off-row] {
      opacity: 0;
    }
    /* A pane brought in stands where its page lands once the row rests, when the
       document is what scrolls (pinPanes), and is cut a screen past that offset:
       enough to fill the screen, and the document does not grow to the whole page.
       Nothing changes for a row that fits a box of its own.
       It paints at rest, as the placeholder below does: the compositor moves the
       row before any scroll event reaches us, and a page waiting for one to show
       comes in a few frames late, behind an empty strip. contain: what it holds in
       position: fixed is held in its pane, and rides in with it, rather than
       standing over the page shown.
       The page on screen is the address's at rest. A movement keeps the one the row
       rested on as it began (data-route-row-held) until the row rests again, wherever
       the address goes meanwhile: a hand's or a travel asked for, the page arriving
       rides in with what it holds, and the layout changes once, at rest.
       The row says it holds one (data-route-row-holding): a :has() over its panes
       would restyle every element of the row each time the held pane changes. */
    > [data-route-row-pane][inert]:not([data-route-row-held]),
    &[data-route-row-holding]
      > [data-route-row-pane]:not([data-route-row-held]) {
      position: relative;
      top: var(--navi-route-row-pin, 0);
      contain: paint;
      max-height: calc(100dvh + var(--navi-route-row-landing, 0px));
      overflow: clip;
    }
    /* What stands in the pane of a neighbour until its page does. Out of flow: the
       height of the row stays the page's. */
    > [data-route-row-pane] > [data-route-row-neighbour] {
      position: absolute;
      inset: 0;
      display: flex;
      contain: layout paint;
      flex-direction: column;
    }

    /* The page of a window over something longer, in the pane of the address: a
       pane only gives the row a place to stop. */
    > [data-route-row-live] {
      position: relative;
      display: flex;
      min-width: 0;
      min-height: 0;
      flex-direction: column;
      grid-row: 1;
    }
    > [data-route-row-pictures] {
      display: contents;
    }
    /* What it left behind. contain: what it holds in position: fixed is its own,
       and does not stand over the page. Positioned: a page brought in earlier in
       the movement is left where it was pinned (leavePictureOfLive). */
    > [data-route-row-pictures] > * {
      position: relative;
      contain: layout paint;
      min-width: 0;
      grid-row: 1;
      pointer-events: none;
    }
  }
`;

// How far a hand must have pulled before the address moves for a page that is not
// there yet: past what a hand that only shook covers, so that a shake costs
// neither a navigation nor the requests of a page.
const SET_OFF_PULL = 16;
// A row of routes is one line, whatever `offsetTop` its pinned panes read (see the pin
// above): they are on it all the same.
const ROW_READING = { sideways: true };
// How far a scroll position written can read back from what was written: rounded to
// the device's pixels.
const WRITE_ROUNDING = 1;
// The most one frame of a travel plays: a frame of a 30fps screen, which is what a
// browser saving power gives (an iPhone in Low Power Mode, Chrome's Energy Saver).
// A frame later than that is a main thread busy elsewhere (the page arriving builds,
// a list fills its budget), and the travel takes longer rather than jump by it. Not a
// frame of a 60Hz screen: that would play every travel in slow motion at 30fps.
const TRAVEL_FRAME_MAX_MS = 1000 / 30;
const playedSince = (lastFrame, now) => {
  const gap = now - lastFrame;
  if (gap > TRAVEL_FRAME_MAX_MS) {
    return TRAVEL_FRAME_MAX_MS;
  }
  return gap > 0 ? gap : 0;
};

/**
 * @type {import("preact").FunctionComponent<{
 *   routes?: Array<object|{route: object, params?: object}>,
 *   travelByDrag?: boolean,
 *   onTravel?: (detail: {route: object, params: object|undefined, cause: string}) => void|Promise<void>,
 *   renderNeighbour?: (page: {route: object, params: object|undefined}) => import("preact").ComponentChildren,
 *   prefetch?: boolean,
 *   duration?: string | number,
 * }>}
 * @param {Array<object|{route: object, params?: object}>} [props.routes] - a window
 *   over something longer, in order: a few pages on each side of the one on screen,
 *   given again as the reader moves. A hand reaches no further than the pages beside
 *   it, while a render of the box and a travel asked for go over every entry. Read
 *   from the <Route> children by default, in the order they are written. Given
 *   here, the children are one page rendered
 *   once, whatever the address, and may be anything: use it when the pages are one
 *   route with other params, or not children of this box. An entry is a route, or
 *   `{ route, params }`.
 * @param {boolean} [props.travelByDrag=true] - whether a hand travels. Off where the
 *   gesture belongs to the content; a tab pressed still does.
 * @param {(detail: {route: object, params: object|undefined, cause: "drag"}) => void|Promise<void>} [props.onTravel]
 *   - how to go to a page a hand has brought in. The default REPLACES the current
 *   history entry rather than pushing one: a swipe is how one browses a page, not a
 *   place one aimed at, and three swipes back and forth must not bury the way out
 *   of the page under six entries. It asks for no movement (`routeTransition:
 *   "none"`): the hand was the movement, and a row around the page it changed
 *   lands without travelling a box for it. A tab pressed goes the way its <Link>
 *   says — `<Link replace>` for a row of tabs, so a press and a swipe towards the
 *   same neighbour write the same history. Pushed or replaced, a press from one
 *   page of the row to another plays the row's travel alone: the default route
 *   transition stands down for it.
 * @param {(page: {route: object, params: object|undefined}) => import("preact").ComponentChildren} [props.renderNeighbour]
 *   - what stands in the pane of a page next to the one on screen, until the hand
 *   has pulled far enough to bring that page: its background, its skeleton, what the
 *   list already knows. A `<Route>` page already built shows itself. Receives
 *   `{ route, params }`, or the entry of `routes` as it was given, and is a column
 *   the height of the row, as the page is. Its route does not match while it stands
 *   there: what it reads is not asked for.
 * @param {boolean} [props.prefetch=false] - whether the pages on each side of the one
 *   on screen have their reads asked for ahead of the hand: at rest, once the page on
 *   screen has its answers and has painted them, the next page first, each with
 *   `route.preload(params)`. A swipe then builds a page whose answers are already
 *   there, with no wait to show. Off by default: every page one stops on costs the
 *   reads of two more.
 * @param {string|number} [props.duration="300ms"] - how long a travel asked for
 *   takes ("300ms", "0.3s", or a number of milliseconds): a tab pressed, the back
 *   button. One box, on the curve a SlideContainer plays, so two rows of tabs in
 *   one app move alike. A hand goes at its own pace.
 *
 * Every other prop lands on the box itself (`id`, `data-testid`, `className`, …).
 * The box has to outlive every page of its row: around those <Route>s, or around
 * one <Route> whose params are the tabs, never inside one of the pages.
 */
export const RouteTravel = ({
  routes: routesProp,
  travelByDrag = true,
  onTravel = ({ route, params }) =>
    route.navTo(params, { replace: true, routeTransition: "none" }),
  renderNeighbour,
  prefetch = false,
  duration = "300ms",
  className,
  children,
  ...rest
}) => {
  import.meta.css = css;
  const rowRef = useRef();
  const liveRef = useRef();
  const picturesRef = useRef();
  const windowed = Boolean(routesProp);
  // Counts the movements ended: endMovement renders through it.
  const [restCount, render] = useReducer((count) => count + 1, 0);

  const pagesFromChildren = usePagesFromChildren(children, windowed);
  const pagesFromProp = useMemo(
    () => routesProp && routesProp.map(normalizePage),
    [routesProp],
  );
  // Held while the row moves: a window recentred under a hand would move the very
  // panes it is pushing. It is taken as soon as the row has stopped.
  const pagesAsked = pagesFromProp || pagesFromChildren;
  const movementRef = useRef(null);
  const pagesRef = useRef(pagesAsked);
  if (!movementRef.current) {
    pagesRef.current = pagesAsked;
  }
  const pages = pagesRef.current;
  const currentIndex = currentPageIndex(pages);
  // Where the page of a window stands: the address, or where it last was for an
  // address the row has no place for, while the row still has that column.
  const liveIndexRef = useRef(0);
  if (currentIndex !== -1) {
    liveIndexRef.current = currentIndex;
  } else if (liveIndexRef.current >= pages.length) {
    // That column is gone: the last one there is, the only one of a still row.
    liveIndexRef.current = pages.length === 0 ? 0 : pages.length - 1;
  }
  const liveIndex = liveIndexRef.current;
  const latestRef = useRef(null);
  latestRef.current = {
    pages,
    currentIndex,
    liveIndex,
    // The page the row stands on at rest. A window's page stays on screen at an
    // address the row has no page for; a row of <Route> children then shows none
    // of its pages (-1).
    restIndex: windowed ? liveIndex : currentIndex,
    onTravel,
    travelByDrag,
    durationMs: durationToMs(duration),
  };

  // The page this box asked for: routing lands later, and read back as somebody
  // changing the address it would send the row where the hand already is.
  const askedPageRef = useRef(null);

  const panesOf = (row) =>
    Array.from(row.children).filter((child) =>
      child.hasAttribute("data-route-row-pane"),
    );

  // Held while a travel asked for plays: the page is not at rest meanwhile (see
  // row_travel_playing.js).
  const travelHoldRef = useRef(null);
  const releaseTravelHold = () => {
    if (travelHoldRef.current) {
      travelHoldRef.current();
      travelHoldRef.current = null;
    }
  };

  // The pane laid out as the page on screen for the length of a movement, let go of
  // when the row rests. Not what readers are told the page held is
  // (route_travel_hold.js): that follows the hand, and goes at its lift.
  const heldPaneRef = useRef(null);
  const releasePaneAtRest = (row) => {
    const heldPane = heldPaneRef.current;
    if (heldPane) {
      heldPaneRef.current = null;
      heldPane.removeAttribute("data-route-row-held");
      row.removeAttribute("data-route-row-holding");
    }
  };

  // Every pane the CSS pins at the offset its page lands on: shifted by where the
  // reader is less that offset, a page brought in stands on screen where it will
  // at rest, whatever the document holds above the row. Each pane is its own page:
  // one come back to lands where it was left, one never read at its top. Only
  // those the CSS pins (see isPinnedByCss): in a window, the few neighbours that
  // hold something, whatever the length of the window — the pane of a far page is
  // an empty column. Returns the offset pinned at, read once: a read after the
  // first write would lay the row out again. `onlyNew`: the panes not pinned yet,
  // at the offset the movement pinned the others at (see the render's catch-up).
  const pinPanes = (row, { offset = window.scrollY, onlyNew = false } = {}) => {
    const { pages } = latestRef.current;
    panesOf(row).forEach((pane, index) => {
      if (!isPinnedByCss(row, pane)) {
        return;
      }
      if (onlyNew && pane.style.getPropertyValue("--navi-route-row-pin")) {
        return;
      }
      pinPane(pane, pages[index], offset);
    });
    return offset;
  };
  const pinPane = (pane, page, offset) => {
    const landing = landingOf(page, pane);
    pane.style.setProperty("--navi-route-row-pin", `${offset - landing}px`);
    pane.style.setProperty("--navi-route-row-landing", `${landing}px`);
  };
  // The page of the address, rendered: in a commit of its own after the one
  // that moves the address, and within reach only after it (see route.jsx). So
  // it is read again for where it lands, under its address and on the element
  // its fragment names (see landingOf), before the frame paints it.
  const pinPageArrived = (movement) => {
    const row = rowRef.current;
    const { pages, currentIndex } = latestRef.current;
    if (movementRef.current !== movement || currentIndex === -1) {
      return;
    }
    if (windowed) {
      pinLive(movement, currentIndex);
      return;
    }
    const pane = panesOf(row)[currentIndex];
    if (pane && isPinnedByCss(row, pane)) {
      pinPane(pane, pages[currentIndex], movement.pinOffset);
    }
  };
  const unpinPanes = (row) => {
    for (const pane of panesOf(row)) {
      if (!pane.style.getPropertyValue("--navi-route-row-pin")) {
        continue;
      }
      pane.style.removeProperty("--navi-route-row-pin");
      pane.style.removeProperty("--navi-route-row-landing");
    }
  };

  // One movement, whoever set it off, from the first thing that moves to the row
  // at rest. Null when nothing moves. `paneAtRest` is the pane the row rests on as it
  // begins: laid out as the page on screen until the row rests again, wherever the
  // address goes meanwhile (see the CSS).
  const beginMovement = (fields, paneAtRest) => {
    const row = rowRef.current;
    if (movementRef.current) {
      Object.assign(movementRef.current, fields);
      return movementRef.current;
    }
    const movement = {
      travelling: false,
      playing: null,
      pictures: new Map(),
      resumeScrollRecording: null,
      scrollsDocument: rowFollowsDocument(row),
      // Where a window's page stood as the row set off: the panes beside it stay
      // within reach of the hand for the whole movement (see isNeighbourPane).
      startIndex: latestRef.current.liveIndex,
      ...fields,
    };
    movementRef.current = movement;
    if (import.meta.dev) {
      warnRowOffDevicePixel(row);
    }
    // In a window the page is a picture, contained with what it holds.
    if (!windowed && paneAtRest) {
      heldPaneRef.current = paneAtRest;
      paneAtRest.setAttribute("data-route-row-held", "");
      row.setAttribute("data-route-row-holding", "");
    }
    if (movement.scrollsDocument) {
      // Whatever the browser does with the offset meanwhile (clamping it to a page
      // shorter than the trip) is not the reader scrolling, and the address it
      // would be written against may already be another page's.
      movement.resumeScrollRecording = suspendScrollRecording();
      movement.pinOffset = pinPanes(row);
    }
    return movement;
  };

  // A clone of the page in the pane it stands in, before anything changes it. In
  // that pane, the same height and the same top: the row keeps its size, so the
  // document its offset, and the page one looked at is where it was, pinned when
  // the hand brought it in earlier in this movement. The live page then stands
  // for the page at `towards`, the one it is about to show.
  const leavePictureOfLive = (movement, towards) => {
    const live = liveRef.current;
    const index = latestRef.current.liveIndex;
    const picture = live.cloneNode(true);
    // A checked radio of the picture, connected, would uncheck the live page's
    // radio of the same name (a radio group with no form spans the document).
    // Nameless, it shows its state and belongs to no group.
    for (const radio of picture.querySelectorAll('input[type="radio"][name]')) {
      radio.removeAttribute("name");
    }
    picture.removeAttribute("data-route-row-live");
    picture.setAttribute("inert", "");
    picture.setAttribute("aria-hidden", "true");
    const pane = panesOf(rowRef.current)[index];
    writeColumn(picture, pane ? pane.style.getPropertyValue(REST_COLUMN) : "");
    standWithPane(picture, pane, movement);
    movement.pictures.get(index)?.remove();
    movement.pictures.set(index, picture);
    // After the live page in the document: an id it holds still finds the page.
    picturesRef.current.append(picture);
    copyScrollPositions(live, picture);
    pinLive(movement, towards);
  };

  // Where the live page stands for the rest of a movement, showing the page at
  // `index`: where the picture of that page stands when the hand left one there,
  // where the page lands otherwise (see pinPanes).
  const pinLive = (movement, index) => {
    if (!movement.scrollsDocument) {
      return;
    }
    const picture = movement.pictures.get(index);
    const live = liveRef.current;
    live.style.top = picture
      ? picture.style.top
      : `${window.scrollY - landingOf(latestRef.current.pages[index], live)}px`;
  };

  // The page asked for, until the address comes, and what follows when it does not:
  // `onTravel` refused, sent the address elsewhere, or failed. Not for an ask taken
  // over since by another. Settled from what the navigation did, not from the address
  // alone: otherwise the ask stands for good, every landing waits for it, and the
  // movement never ends.
  const askFor = (page, movement, onRefused) => {
    const { onTravel } = latestRef.current;
    askedPageRef.current = page;
    notePageChange();
    const settle = () => {
      if (askedPageRef.current !== page || pageIsCurrent(page)) {
        return;
      }
      askedPageRef.current = null;
      if (movementRef.current === movement) {
        onRefused();
      }
    };
    let answer;
    try {
      answer = onTravel({
        route: page.route,
        params: page.params,
        cause: "drag",
      });
    } catch (e) {
      settle();
      throw e;
    }
    Promise.resolve(answer).then(settle, (e) => {
      settle();
      throw e;
    });
  };
  // The row on the page of the address, by a travel: where else the hand put it is
  // somewhere the address did not go.
  const sendRowToAddress = (movement) => {
    const { currentIndex } = latestRef.current;
    if (!panesOf(rowRef.current)[currentIndex]) {
      // The address left the row: there is nothing left to travel to.
      endMovement();
      return;
    }
    movement.travelling = true;
    giveUpWayBack(movement);
    if (isRowTaken(rowRef.current)) {
      // Given back, it travels to the address (takeRowFromHand, bringRowBack).
      return;
    }
    travelRowTo(currentIndex, movement);
  };

  // The page the row goes to, once nothing is left to the hand.
  const askForPageOfRow = (index, movement) => {
    const page = latestRef.current.pages[index];
    // The page being left keeps its column for the snap, back to a page the hand
    // left as well: the live page goes under that page's picture.
    if (windowed) {
      leavePictureOfLive(movement, index);
    }
    // Refused, or sent elsewhere: the row says where the address is.
    askFor(page, movement, () => sendRowToAddress(movement));
  };

  const sayRowMoves = () => {
    const row = rowRef.current;
    const panes = panesOf(row);
    if (panes.length < 2) {
      return;
    }
    const { pages } = latestRef.current;
    const { base, toward, fraction } = readRowFrame(row, panes);
    publishRouteRowMove(row, {
      basePage: pages[panes.indexOf(base)],
      towardPage: toward ? pages[panes.indexOf(toward)] : null,
      progress: -fraction,
    });
  };

  // A pane brought on the row for the rest of a movement, in the column next to
  // `beside` (panes on the row, side by side), on the side it stands in the order
  // of the pages; endMovement takes those columns away (putRowBack). Set before
  // `beside`, it moves them by a column, and the scroll position follows in the
  // same go: nothing moves on screen. Columns rather than offsets: every page on
  // the row stays a place to snap to. Written on a property of the travel's own
  // (see the CSS): the address may move a window's page meanwhile.
  const bringOnRow = (pane, beside, movement) => {
    const row = rowRef.current;
    const panes = panesOf(row);
    // In a window, what the window put in a column moves with its pane.
    const standingIn = (paneIndex) => {
      const standing = [panes[paneIndex]];
      if (windowed) {
        const picture = movement.pictures.get(paneIndex);
        if (picture) {
          standing.push(picture);
        }
        if (paneIndex === latestRef.current.liveIndex) {
          standing.push(liveRef.current);
        }
      }
      return standing;
    };
    const columns = panes
      .filter(
        (eachPane) =>
          eachPane !== pane && !eachPane.hasAttribute("data-off-row"),
      )
      .sort((a, b) => a.offsetLeft - b.offsetLeft);
    const first = columns.indexOf(beside[0]);
    const last = columns.indexOf(beside[beside.length - 1]);
    // Read off the order of the pages: a page off the row stands under the one at
    // rest, on no side.
    const before = panes.indexOf(pane) < panes.indexOf(beside[0]);
    columns.splice(before ? first : last + 1, 0, pane);
    const besideLeft = beside[0].offsetLeft;
    pane.removeAttribute("data-off-row");
    movement.placed ||= new Set();
    columns.forEach((eachPane, column) => {
      for (const element of standingIn(panes.indexOf(eachPane))) {
        movement.placed.add(element);
        element.style.setProperty(TRAVEL_COLUMN, String(column + 1));
      }
    });
    const besideMoved = beside[0].offsetLeft - besideLeft;
    if (besideMoved) {
      row.scrollLeft += besideMoved;
    }
  };

  // A travel no hand set off is one box long however far the page is, as in a
  // SlideContainer: a scroll to where the page stands would fly past every page in
  // between. So the page asked for comes on the row (off it, past the neighbours of
  // the page at rest) next to what is in the frame.
  const travelRowTo = (index, movement) => {
    const row = rowRef.current;
    const panes = panesOf(row);
    const pane = panes[index];
    if (!pane) {
      return;
    }
    const { base, toward, fraction } = readRowFrame(row, panes);
    const inFrame = toward && fraction > 0 ? [base, toward] : [base];
    if (!inFrame.includes(pane)) {
      // Before anything moves: snapped, the row would be sent to a page by the read
      // that follows.
      row.setAttribute("data-route-row-travelling", "");
      bringOnRow(pane, inFrame, movement);
    }
    playTravel(pane, movement);
  };

  // A finger taking a row a hand has left moving starts a stroke of its own, one
  // page from where the last one goes: the page asked for, or the address. The row
  // is still set out around the page it rested on (writeRowAtRest waits for the
  // movement to end), so a neighbour of that page off the row comes beside it. When
  // the finger takes the row, not at the touch: a column coming before the others
  // moves them all, and the scroll position written for it is overwritten by a snap
  // still playing, which only a pan stops (see onFingerTakes). Nor at the lift: the
  // snap would run on into a column appearing under it.
  const reachOnFromHeading = (movement) => {
    const { pages, currentIndex } = latestRef.current;
    const heading = askedPageRef.current || pages[currentIndex];
    const headingIndex = pages.findIndex((page) => samePage(page, heading));
    if (headingIndex === -1) {
      return;
    }
    const row = rowRef.current;
    const panes = panesOf(row);
    const headingPane = panes[headingIndex];
    for (const index of [headingIndex - 1, headingIndex + 1]) {
      const pane = panes[index];
      if (!pane || !pane.hasAttribute("data-off-row")) {
        continue;
      }
      if (index > headingIndex) {
        bringOnRow(pane, [headingPane], movement);
        continue;
      }
      // Every column moves, and Chrome snaps the row again to the page it was
      // snapping to, where that page stands now, over the scroll position bringOnRow
      // writes: the stroke would start from there. It leaves a row the finger has
      // scrolled alone: snapping is off until then, or until the finger lifts.
      movement.giveSnappingBack?.();
      row.setAttribute("data-route-row-travelling", "");
      bringOnRow(pane, [headingPane], movement);
      const written = row.scrollLeft;
      const onScroll = () => {
        if (Math.abs(row.scrollLeft - written) > WRITE_ROUNDING) {
          giveSnappingBack();
        }
      };
      const giveSnappingBack = () => {
        movement.giveSnappingBack = null;
        row.removeEventListener("scroll", onScroll);
        row.removeEventListener("touchend", giveSnappingBack);
        row.removeEventListener("touchcancel", giveSnappingBack);
        if (movementRef.current === movement && !movement.playing) {
          row.removeAttribute("data-route-row-travelling");
        }
      };
      movement.giveSnappingBack = giveSnappingBack;
      row.addEventListener("scroll", onScroll, { passive: true });
      row.addEventListener("touchend", giveSnappingBack, { passive: true });
      row.addEventListener("touchcancel", giveSnappingBack, { passive: true });
    }
  };

  // A travel asked for, in `duration`, on SlideContainer's curve. Not the browser's
  // smooth scroll, which has no duration to ask for and a curve of its own (Chrome's
  // hesitates, then peaks at 1.65 times this one's speed): two rows of tabs in one
  // app would not move alike. The scroll position is written at every frame, so the
  // row stays a scroller all the way: what follows it (a Nav's bar) reads it as it
  // reads a hand, and a finger landing finds it where it is. That is played on the
  // main thread: a transform on the panes would play on the compositor, but it would
  // capture what the page on screen holds in position: fixed. Hence a clock of its
  // own, which a busy main thread slows down rather than makes jump.
  const playTravel = (pane, movement) => {
    const row = rowRef.current;
    // Already moving, so there is no ease-in to play: it would stall the row for an
    // instant right where the eye is following it.
    const replaced = movement.playing;
    const inFlight = Boolean(replaced) || Boolean(movement.rowTaken);
    // Before the row is read: let go of for an instant, it would be snapped to the
    // nearest page by that read, and the travel would start from there.
    row.setAttribute("data-route-row-travelling", "");
    if (replaced) {
      replaced.cancel();
      movement.playing = null;
    }
    const from = row.scrollLeft;
    // Played only when navi may (see mayAnimateMovement), and when the navigation
    // that moved the address did not ask for no movement (`routeTransition: "none"`,
    // see navigationAskedToCut): otherwise the row is where it goes at once, as for
    // a travel of no duration.
    const durationMs =
      mayAnimateMovement() && !movement.cut ? latestRef.current.durationMs : 0;
    // One box in `duration` is the pace: what is left of a travel picked up on the
    // way takes what is left of the time. Never slower: two boxes are not made to drag.
    const boxes = Math.abs(pane.offsetLeft - from) / row.clientWidth;
    const travelMs = boxes < 1 ? durationMs * boxes : durationMs;
    if (!travelMs) {
      row.scrollLeft = pane.offsetLeft;
      letRowGo(movement);
      // A write that changes nothing is followed by no scroll event to say the row
      // stopped. After the commit that asked, which goes on to say the row moves.
      Promise.resolve().then(landRow);
      return;
    }
    const curve = inFlight ? CSS_EASE_OUT : CSS_EASE;
    let frame = null;
    // How much of the travel has played, frame by frame. A travel setting off plays
    // nothing at its first frame, which may have begun while the press was still being
    // handled: that is no travel. One taking over goes on from the last frame of the
    // one it replaces, or the row would stand still for a frame where the eye follows it.
    let played = 0;
    const playing = {
      // Where this travel put the row, for a scroll event to tell it from a hand.
      written: from,
      lastFrame: replaced ? replaced.lastFrame : null,
      cancel: () => {
        cancelAnimationFrame(frame);
      },
    };
    const step = (now) => {
      if (playing.lastFrame !== null) {
        played += playedSince(playing.lastFrame, now);
      }
      playing.lastFrame = now;
      const elapsed = played / travelMs;
      // Read at every frame: the layout may move under the travel (a scrollbar
      // coming in narrows the row), and it goes where the page stands.
      const to = pane.offsetLeft;
      const arrived = elapsed >= 1;
      playing.written = arrived
        ? to
        : from + (to - from) * easedProgress(elapsed, curve);
      row.scrollLeft = playing.written;
      // In the frame it is written: the scroll event saying so comes a frame later,
      // and what follows the row would be drawn a frame behind it.
      sayRowMoves();
      if (!arrived) {
        frame = requestAnimationFrame(step);
        return;
      }
      letRowGo(movement);
      // Said here rather than waited for: the last frames of a curve can move the row
      // by less than a pixel, and nothing then says it has stopped.
      landRow();
    };
    movement.playing = playing;
    // The page is not at rest while it plays (see row_travel_playing.js). A travel
    // replacing another goes on with its hold.
    travelHoldRef.current ||= holdPageForRowTravel();
    frame = requestAnimationFrame(step);
  };

  // The row given back to the browser: no travel writes it any more, and it snaps
  // again. A travel replacing another keeps it (playTravel).
  const letRowGo = (movement) => {
    if (movement.playing) {
      movement.playing.cancel();
      movement.playing = null;
    }
    releaseTravelHold();
    rowRef.current.removeAttribute("data-route-row-travelling");
  };

  // Every pane in a column of its own, in order, except what one stroke must not
  // reach from the page of the address: past its neighbours, stacked under it, so
  // the row ends there. The row starts at the first neighbour, since a scroll range
  // starts at 0 and what lies before could not be scrolled to. Never while the row
  // moves: what the hand pushes would move under it. With no page to rest on, every
  // pane is on the row.
  const writeRowAtRest = (row) => {
    const { restIndex } = latestRef.current;
    const first = restIndex > 0 ? restIndex - 1 : 0;
    const isOffRow = (index) =>
      restIndex !== -1 && (index < first || index > restIndex + 1);
    const columnAtRest = (index) =>
      isOffRow(index) ? restIndex - first + 1 : index - first + 1;
    panesOf(row).forEach((pane, index) => {
      pane.toggleAttribute("data-off-row", isOffRow(index));
      writeColumn(pane, columnAtRest(index));
    });
    if (windowed) {
      writeColumn(liveRef.current, columnAtRest(restIndex));
    }
  };
  // The row set out at rest, and standing on the page it rests on, in one go: that
  // page stands at the same place on screen either way. Left standing elsewhere, the
  // row is snapped by the browser, which reads as a hand moving it, and the landing
  // sends the address to the page snapped to.
  const setRowAtRest = (row) => {
    writeRowAtRest(row);
    const pane = panesOf(row)[latestRef.current.restIndex];
    if (pane && !restsOn(row, pane, ROW_READING)) {
      row.scrollTo({ left: pane.offsetLeft, behavior: "instant" });
    }
  };

  // Every page back in the column the row at rest gives it.
  const putRowBack = (movement) => {
    const row = rowRef.current;
    if (movement.placed) {
      for (const element of movement.placed) {
        element.style.removeProperty(TRAVEL_COLUMN);
      }
      movement.placed = null;
    }
    setRowAtRest(row);
  };

  // A tab pressed over a row a hand has left moving, which the browser plays on and
  // overwrites a travel with once that travel is over: the snap is ended first (see
  // snap_left_running.js). Given back, the row stands where it stood, and the travel
  // plays once a position written to it is kept.
  const takeRowFromHand = (movement) => {
    const row = rowRef.current;
    const position = row.scrollLeft;
    movement.rowTaken = true;
    // A travel no hand set off holds nothing: it goes where it goes.
    releaseHeldPage(row);
    holdRowAt(row, position);
    afterSnapEnded(() => {
      if (movementRef.current !== movement) {
        return;
      }
      // A scroller again, standing where no page does: not snapped meanwhile.
      row.setAttribute("data-route-row-travelling", "");
      releaseTakenRow(row);
      afterGivenBack(() => {
        if (movementRef.current === movement) {
          travelRowTo(latestRef.current.currentIndex, movement);
        }
      });
    });
  };

  // A row the finger sent back to the page its stroke set off from: it goes there
  // and no further, which its momentum is not left to decide (see
  // native_row_scroll.js). Taken as a tab pressed takes it, but moving fast: it plays
  // while it is held, the offsets holding the panes written at every frame, rather
  // than stand still until it is given back.
  const bringRowBack = (index, movement, { speed, frameMs }) => {
    const row = rowRef.current;
    const from = row.scrollLeft;
    const to = panesOf(row)[index].offsetLeft;
    const wayBackMs = mayAnimateMovement()
      ? durationOfWayBack(Math.abs(to - from) / row.clientWidth, speed)
      : 0;
    movement.travelling = true;
    movement.rowTaken = true;
    movement.broughtBack = true;
    holdRowAt(row, from);
    let snapOver = false;
    afterSnapEnded(() => {
      snapOver = true;
    });
    let played = 0;
    // A frame ahead: what is written in one is drawn in the next, and a row moving this
    // fast would be seen standing still for it.
    let lastFrame = document.timeline.currentTime - frameMs;
    const step = (now) => {
      if (movementRef.current !== movement) {
        return;
      }
      played += playedSince(lastFrame, now);
      lastFrame = now;
      const arrived = played >= wayBackMs;
      const position = arrived
        ? to
        : from + (to - from) * easedProgress(played / wayBackMs, CSS_EASE_OUT);
      moveTakenRow(row, position);
      sayRowMoves();
      // The address has gone elsewhere meanwhile: the row sets off from here.
      const { broughtBack } = movement;
      if (!snapOver || (broughtBack && !arrived)) {
        requestAnimationFrame(step);
        return;
      }
      // Come back, it has landed as a hand lands it, with the address perhaps still to
      // follow: a finger touching it meanwhile does not send it to the address.
      movement.travelling = !broughtBack;
      // A scroller again, standing here before anything snaps it.
      row.setAttribute("data-route-row-travelling", "");
      releaseTakenRow(row);
      row.scrollLeft = position;
      afterGivenBack(() => {
        if (movementRef.current !== movement) {
          return;
        }
        if (!movement.broughtBack) {
          travelRowTo(latestRef.current.currentIndex, movement);
          return;
        }
        letRowGo(movement);
        landRow();
      });
    };
    requestAnimationFrame(step);
  };

  // A row on its way back, asked to go where the address is: readers are told so from
  // here, not that the reader is still on the page it was coming back to.
  const giveUpWayBack = (movement) => {
    if (movement.broughtBack) {
      movement.broughtBack = false;
      releaseHeldPage(rowRef.current);
    }
  };

  // The row has stopped, on the page of the address: everything held for the
  // movement is let go of in one go, before anything paints.
  const endMovement = () => {
    const row = rowRef.current;
    const movement = movementRef.current;
    if (!movement) {
      return;
    }
    movementRef.current = null;
    movement.giveSnappingBack?.();
    letRowGo(movement);
    putRowBack(movement);
    releaseTakenRow(row);
    publishRouteRowMove(row, null);
    releaseHeldPage(row);
    releasePaneAtRest(row);
    if (liveRef.current) {
      liveRef.current.style.top = "";
    }
    for (const picture of movement.pictures.values()) {
      picture.remove();
    }
    if (movement.scrollsDocument) {
      unpinPanes(row);
      if (latestRef.current.currentIndex !== -1) {
        // The address, not the page: what its offset is kept under, and the
        // element its fragment lands an arrival on (see landingOf).
        const address = documentUrlSignal.peek();
        arriveAtScrollPosition(address);
        landRowOnUrlTarget(address);
      }
      movement.resumeScrollRecording();
    }
    // A window recentred meanwhile is taken now.
    render();
  };

  // Whether a hand bringing the row to this page brings nothing: it is the page of
  // the address, or, at an address the row has no page for, where a window's page
  // stands. The hand has then come back to what is on screen.
  const isPageOnScreen = (index) => {
    const { pages, currentIndex, restIndex } = latestRef.current;
    return (
      pageIsCurrent(pages[index]) ||
      (currentIndex === -1 && index === restIndex)
    );
  };

  // The row may have stopped: on the page on screen, the movement is over; on
  // another, a hand put it there and the address follows.
  const landRow = (event, { handLetGo = false } = {}) => {
    const row = rowRef.current;
    const movement = movementRef.current;
    // A travel playing says itself when it is over.
    if (!movement || movement.playing || isRowTaken(row)) {
      return;
    }
    const panes = panesOf(row);
    const pane = pageAtRest(row, panesNear(row, panes), ROW_READING);
    if (!pane) {
      // A travel a hand took over (a trackpad, a wheel) and left between two pages:
      // sent again, the row then rests.
      const { currentIndex } = latestRef.current;
      if (movement.travelling && panes[currentIndex]) {
        travelRowTo(currentIndex, movement);
        return;
      }
      // A hand done with the row between two pages — a snap stopping a few pixels
      // short of its page (seen on iOS) — leaves nothing that will land it: the row
      // goes to the nearest page, which then lands as any other. A hand only pausing
      // (a trackpad's fingers resting) is left where it is, as the browser leaves it.
      if (handLetGo && !movement.travelling) {
        const { base, toward, fraction } = readRowFrame(row, panes);
        const nearest = fraction >= 0.5 && toward ? toward : base;
        movement.travelling = true;
        travelRowTo(panes.indexOf(nearest), movement);
      }
      return;
    }
    movement.landed = true;
    const index = panes.indexOf(pane);
    const page = latestRef.current.pages[index];
    if (!page || isPageOnScreen(index)) {
      if (!askedPageRef.current || samePage(askedPageRef.current, page)) {
        endMovement();
      }
      return;
    }
    if (samePage(askedPageRef.current, page)) {
      return;
    }
    askForPageOfRow(index, movement);
  };

  // The address and the row, in step. The opening and a row given again around the
  // page on screen have nothing to show for it; somebody else moving the address
  // (a tab pressed, the back button) is a travel.
  const answeredPageRef = useRef(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    // A window's page stands with its pane: the address moves it from one pane to
    // the next, and a travel may have given the panes other columns meanwhile.
    const movementNow = movementRef.current;
    if (windowed) {
      const livePane = panesOf(row)[liveIndex];
      if (livePane) {
        writeColumn(
          liveRef.current,
          livePane.style.getPropertyValue(REST_COLUMN),
        );
      }
      if (movementNow?.placed) {
        standWithPane(liveRef.current, livePane, movementNow);
      }
    }
    const page = currentIndex === -1 ? null : pages[currentIndex];
    const pane = panesOf(row)[currentIndex];
    const answered = answeredPageRef.current;
    if (windowed && !page && !movementNow) {
      // The page of a window stays on screen where the row has none for it, whatever
      // pages the row is given there: none, or fewer than the column it stood in.
      answeredPageRef.current = null;
      setRowAtRest(row);
      return;
    }
    if (samePage(answered, page)) {
      // At rest: a window given again around the page on screen sets its panes out
      // anew.
      if (pane && !movementNow) {
        setRowAtRest(row);
      }
      return;
    }
    answeredPageRef.current = page;
    if (!page || !pane) {
      // The address left the row while a travel nobody's hand is on was playing (a
      // link to a page off the row): there is nothing left to travel to.
      const movement = movementRef.current;
      if (!page && movement?.travelling && !movement.byHand) {
        Promise.resolve().then(endMovement);
      }
      return;
    }
    const asked = askedPageRef.current;
    if (asked && samePage(asked, page)) {
      askedPageRef.current = null;
      // The hand landed before the address did.
      if (movementRef.current?.landed && restsOn(row, pane, ROW_READING)) {
        Promise.resolve().then(endMovement);
      }
      return;
    }
    // Nothing to travel from: the row opens, or is given with the address, around
    // other pages than the one it rested on.
    const answeredIndex = pages.findIndex((each) => samePage(each, answered));
    if (answeredIndex === -1 || restsOn(row, pane, ROW_READING)) {
      if (!movementNow) {
        setRowAtRest(row);
      } else if (!restsOn(row, pane, ROW_READING)) {
        row.scrollTo({ left: pane.offsetLeft, behavior: "instant" });
      }
      return;
    }
    // The row still rests on the page answered before, and stays set out around it
    // for the movement. Held in the commit that moves the address, before its pane
    // goes out of reach (see RouteRowContainer), so no frame paints it contained.
    // What the navigation asked is kept with the movement: a travel waiting for a
    // snap to end plays once that render is long over (takeRowFromHand).
    const movement = beginMovement(
      { travelling: true, cut: navigationAskedToCut() },
      panesOf(row)[answeredIndex],
    );
    if (movement.scrollsDocument) {
      whenPageRendered(() => pinPageArrived(movement));
    }
    if (movementNow?.byHand && !movementNow.rowTaken) {
      sayRowMoves();
      takeRowFromHand(movement);
      return;
    }
    giveUpWayBack(movement);
    if (!isRowTaken(row)) {
      travelRowTo(currentIndex, movement);
    }
    // In this very commit: the tab pressed already wears its bar, and the first
    // scroll event is a frame away.
    sayRowMoves();
  });

  // A navigation from the page the row rests on to another of its pages is this
  // row's to show, pushed or not: the default route transition stands down for it
  // (see isPageChangeAlongRow). Asked before the row has rendered the address, so
  // the page it rests on is the one it last rendered, and the row reads the page
  // arriving the way it is about to (currentPageIndex).
  useLayoutEffect(
    () =>
      registerRowOfPages(() => {
        const { pages, currentIndex } = latestRef.current;
        if (currentIndex === -1) {
          return false;
        }
        const arrivedIndex = currentPageIndex(pages);
        return arrivedIndex !== -1 && arrivedIndex !== currentIndex;
      }),
    [],
  );

  // The same navigation, for the scroll: a page of the row arrived at or
  // returned to is brought in by the row (see registerRow), and landed by it
  // once it rests (endMovement) when the document is what it scrolls. By the
  // movement under way, or by the one the render of an address moved along the
  // row sets off.
  useLayoutEffect(
    () =>
      registerRow((url) => {
        const { pages, currentIndex } = latestRef.current;
        const index = pages.findIndex((page) => pageIsAt(page, url));
        if (index === -1) {
          return null;
        }
        const movement = movementRef.current;
        if (movement) {
          return { landsDocument: movement.scrollsDocument };
        }
        if (currentIndex === -1 || index === currentIndex) {
          return null;
        }
        return { landsDocument: rowFollowsDocument(rowRef.current) };
      }),
    [],
  );

  // Somebody else is about to move the address to another page of the row. A
  // window's picture is taken now, while it still shows the page being left. A
  // row of <Route> children is set out by the commit that renders the address,
  // at the offset the reader left: the routing leaves the landing to the row
  // (see registerRow). The recording is deaf until that render, or the
  // routing writes the offset of the page left for the page arriving
  // (stayInPlace).
  useLayoutEffect(() => {
    return observeBeforeRouting(({ url }) => {
      const { pages, currentIndex } = latestRef.current;
      const asked = askedPageRef.current;
      if (asked || currentIndex === -1) {
        return;
      }
      if (pageIsAt(pages[currentIndex], url)) {
        return;
      }
      const index = pages.findIndex((page) => pageIsAt(page, url));
      if (index === -1) {
        return;
      }
      if (windowed) {
        const movement = beginMovement({ travelling: true });
        leavePictureOfLive(movement, index);
        return;
      }
      if (rowFollowsDocument(rowRef.current)) {
        const resumeScrollRecording = suspendScrollRecording();
        whenPageRendered(resumeScrollRecording);
      }
    });
  }, [windowed]);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const onScroll = ({ finger, lifted }) => {
      const { pages, currentIndex, restIndex, travelByDrag } =
        latestRef.current;
      const panes = panesOf(row);
      if (panes.length < 2 || isRowTaken(row)) {
        return;
      }
      const moving = movementRef.current;
      // Not where the travel put it: a hand has taken the row (a trackpad, a wheel),
      // and the travel lets it go, snapping included, as the browser's own scroll does.
      if (
        moving?.playing &&
        Math.abs(row.scrollLeft - moving.playing.written) > WRITE_ROUNDING
      ) {
        letRowGo(moving);
      }
      const restPane = panes[restIndex];
      if (!moving && restPane && restsOn(row, restPane, ROW_READING)) {
        // Written by this box, at rest: nobody is moving anything.
        return;
      }
      const pane = panes[currentIndex];
      const movement =
        moving ||
        beginMovement({ byHand: true, setOffPage: pages[restIndex] }, pane);
      sayRowMoves();
      if (movement.travelling || !travelByDrag || !pane) {
        return;
      }
      const { base, toward, fraction } = readRowFrame(row, panes);
      // Nothing will say when a trackpad's fingers leave, and a long stroke would keep
      // the first tab lit for the whole trip: the nearest page answers. A finger has a
      // lift to wait for (onLeftToSnap), and until then the page held stands.
      if (!finger) {
        followPageOnScreen(
          row,
          pages[panes.indexOf(fraction >= 0.5 && toward ? toward : base)],
          askedPageRef.current || pages[currentIndex],
        );
      }
      // Once the finger has lifted, the address is where the snap goes
      // (onLeftToSnap), and what still lies between is the snap playing out, not a
      // hand pulling towards the neighbour.
      if (lifted) {
        return;
      }
      // The page the hand brings: of the two in the frame, one that is not there yet
      // and shows more than a shake would bring into view. Read off the frame, not
      // from the pane of the address: the address may have run ahead to the page on
      // one side, and the hand turned back past the page it held, towards the other.
      const span = toward ? toward.offsetLeft - base.offsetLeft : 0;
      const inView = toward
        ? [
            [base, (1 - fraction) * span],
            [toward, fraction * span],
          ]
        : [[base, row.clientWidth]];
      let reached = null;
      for (const [paneInView, shown] of inView) {
        const index = panes.indexOf(paneInView);
        if (index === currentIndex || shown < SET_OFF_PULL) {
          continue;
        }
        if (samePage(askedPageRef.current, pages[index])) {
          continue;
        }
        const alreadyThere = windowed
          ? movement.pictures.has(index)
          : paneInView.hasAttribute("data-built");
        if (alreadyThere) {
          continue;
        }
        if (!reached || shown > reached.shown) {
          reached = { index, shown };
        }
      }
      if (!reached) {
        return;
      }
      const { index } = reached;
      const page = pages[index];
      if (windowed) {
        leavePictureOfLive(movement, index);
      }
      holdPage(row, pages[currentIndex], page);
      askFor(page, movement, () => {
        // Refused, or sent elsewhere, with the hand perhaps still on the row: its
        // landing decides. Come to rest meanwhile, the row goes back to the address.
        const panesNow = panesOf(row);
        const paneAtRest = pageAtRest(
          row,
          panesNear(row, panesNow),
          ROW_READING,
        );
        if (!paneAtRest || movement.playing) {
          return;
        }
        if (panesNow.indexOf(paneAtRest) === latestRef.current.currentIndex) {
          landRow();
          return;
        }
        sendRowToAddress(movement);
      });
    };
    // The address, the tabs and what reads the held page all move here, the way they
    // do for a tab pressed. If the row ends up elsewhere after all, onLand corrects
    // the address when it rests.
    const onLeftToSnap = (lift) => {
      const movement = movementRef.current;
      const { pages, travelByDrag } = latestRef.current;
      if (!movement || movement.travelling || !travelByDrag) {
        return;
      }
      const panes = panesOf(row);
      const setOffIndex = pages.findIndex((each) =>
        samePage(each, movement.setOffPage),
      );
      if (setOffIndex !== -1 && isOnItsWayBackTo(panes[setOffIndex], lift)) {
        // The address may have run ahead of the hand: it comes back once the row has
        // landed (landRow). Asked for here, the page it renders would keep the browser
        // from hearing that the row is taken, and the fling would run on for as long.
        // Readers are told nothing: the page held is the one the row goes back to.
        bringRowBack(setOffIndex, movement, lift);
        return;
      }
      const { base, toward } = readRowFrame(row, panes);
      const index = panes.indexOf(lift.forward && toward ? toward : base);
      const page = pages[index];
      if (!page) {
        return;
      }
      if (!isPageOnScreen(index) && !samePage(askedPageRef.current, page)) {
        askForPageOfRow(index, movement);
      }
      // After the address: a pull coming back to its page must not light the tab the
      // address ran ahead to, even for a render. Only what readers are told: the
      // panes keep their layout until the row rests.
      releaseHeldPage(row);
    };
    const stopWatching = watchRowScroll(row, {
      onScroll,
      onLand: landRow,
      onLeftToSnap,
      onFingerTakes: () => onFingerTakes(),
    });
    // A finger on a travel still playing: the row is the finger's from here, and it
    // stands where the travel was going, as in a SlideContainer. Not a wheel: a page
    // scrolled vertically over the row is no hand on it, and one scrolling it sideways
    // is told apart by the travel itself (onScroll).
    const onTouchOnTravel = () => {
      const movement = movementRef.current;
      if (!movement || isRowTaken(row) || !movement.travelling) {
        return;
      }
      endMovement();
    };
    // On a snap a hand left running, a finger scrolling the row is the next stroke.
    const onFingerTakes = () => {
      const movement = movementRef.current;
      if (!movement || movement.travelling || isRowTaken(row)) {
        return;
      }
      const { pages, currentIndex } = latestRef.current;
      movement.setOffPage = askedPageRef.current || pages[currentIndex];
      reachOnFromHeading(movement);
    };
    // A press for the page the address is already on changes nothing the router can
    // tell, and a stroke no lift ends leaves the address where it was: it is heard here,
    // the way a tab says which page it is through its address.
    const onPress = (clickEvent) => {
      const movement = movementRef.current;
      if (!movement?.byHand) {
        return;
      }
      const link = clickEvent.target.closest?.("a[href]");
      const { pages, currentIndex } = latestRef.current;
      const page = pages[currentIndex];
      if (!link || !page || !pageIsAt(page, link.href)) {
        return;
      }
      if (movement.rowTaken) {
        // On its way back to another page: given back, it travels to this one.
        giveUpWayBack(movement);
        return;
      }
      movement.travelling = true;
      takeRowFromHand(movement);
    };
    row.addEventListener("touchstart", onTouchOnTravel, { passive: true });
    document.addEventListener("click", onPress, { capture: true });
    return () => {
      stopWatching();
      row.removeEventListener("touchstart", onTouchOnTravel);
      document.removeEventListener("click", onPress, { capture: true });
      const movement = movementRef.current;
      if (movement) {
        movement.playing?.cancel();
        movement.resumeScrollRecording?.();
      }
      releaseTravelHold();
      row.removeAttribute("data-route-row-travelling");
      movementRef.current = null;
      publishRouteRowMove(row, null);
      releaseHeldPage(row);
      releasePaneAtRest(row);
    };
  }, [windowed]);

  // A window's page lands on a pane as soon as the address does. The row has come
  // to rest on it or will: when it already has, nothing else will say so.
  useLayoutEffect(() => {
    const movement = movementRef.current;
    if (!movement?.landed || currentIndex === -1) {
      return;
    }
    const pane = panesOf(rowRef.current)[currentIndex];
    if (pane && restsOn(rowRef.current, pane, ROW_READING)) {
      Promise.resolve().then(endMovement);
    }
  }, [currentIndex]);

  // What a hand can bring is asked for at rest, the next page first: never before
  // the page on screen has its answers and has painted them. A row in movement is
  // not at rest; the render that ends the movement asks again. Read as pages, not as
  // entries: the pages of <Route> children are collected again at every render.
  const neighboursRef = useRef([null, null]);
  const nextPage = currentIndex === -1 ? null : pages[currentIndex + 1] || null;
  const previousPage =
    currentIndex === -1 ? null : pages[currentIndex - 1] || null;
  if (
    !samePage(neighboursRef.current[0], nextPage) ||
    !samePage(neighboursRef.current[1], previousPage)
  ) {
    neighboursRef.current = [nextPage, previousPage];
  }
  const neighbours = neighboursRef.current;
  useLayoutEffect(() => {
    if (!prefetch || movementRef.current) {
      return undefined;
    }
    if (!neighbours[0] && !neighbours[1]) {
      return undefined;
    }
    return whenPageAtRest(() => {
      if (movementRef.current) {
        return;
      }
      for (const page of neighbours) {
        if (page) {
          page.route.preload(page.params || {});
        }
      }
    });
  }, [prefetch, neighbours, restCount]);

  // A pane a window gives a neighbour to during a movement — the address moved,
  // and the page beside it with it — is pinned in the commit that fills it, at
  // the offset the movement pinned the others at.
  useLayoutEffect(() => {
    const movement = movementRef.current;
    if (windowed && movement?.scrollsDocument) {
      pinPanes(rowRef.current, { offset: movement.pinOffset, onlyNew: true });
    }
  });

  // A neighbour shows from the first frame the compositor moves the row, before
  // any scroll event, so it has to stand where it lands by then: a finger landing
  // is the last word before that. A trackpad says nothing first, and the pin comes
  // with its first scroll event (beginMovement).
  //
  // The pin is the touch's until a movement takes it over (which unpins at its end):
  // a touch that moves nothing (a tap, a vertical scroll setting off on a page)
  // takes it off as it ends. Left at rest, the landing of a page left scrolled would
  // size its pane, and the row with it (see the CSS).
  useLayoutEffect(() => {
    const row = rowRef.current;
    const onTouchStart = (touchEvent) => {
      if (movementRef.current || !rowFollowsDocument(row)) {
        return;
      }
      pinPanes(row);
      // Heard on what the finger landed on, as in watchRowScroll: a page changing
      // under it may have taken it out of the document.
      const { target } = touchEvent;
      const onEnd = (endEvent) => {
        target.removeEventListener("touchend", onEnd);
        target.removeEventListener("touchcancel", onEnd);
        // Another finger still down is a touch of its own, ending on its own.
        if (endEvent.touches.length === 0 && !movementRef.current) {
          unpinPanes(row);
        }
      };
      target.addEventListener("touchend", onEnd, { passive: true });
      target.addEventListener("touchcancel", onEnd, { passive: true });
    };
    row.addEventListener("touchstart", onTouchStart, { passive: true });
    return () => {
      row.removeEventListener("touchstart", onTouchStart);
    };
  }, []);
  const rowContext = useRowContext(renderNeighbour);
  // With fewer than two pages there is nothing to scroll between, whatever the row
  // is made of: no scroller, so what sticks inside a page sticks to the document.
  const rowKind = pages.length < 2 ? "still" : travelByDrag ? "" : "code";
  return (
    <div
      {...rest}
      className={
        className ? `navi_route_travel ${className}` : "navi_route_travel"
      }
    >
      <div
        ref={rowRef}
        data-route-travel-row={rowKind}
        // What a box around this one and a control acting on the press read: this
        // axis is taken here (see drag_to_travel.js).
        data-travel-by-drag={
          travelByDrag && rowKind !== "still" ? "x" : undefined
        }
      >
        {windowed ? (
          <>
            {renderWindowPanes({
              pages,
              liveIndex,
              movement: movementRef.current,
              renderNeighbour,
            })}
            <div ref={liveRef} data-route-row-live="">
              {children}
            </div>
            <div ref={picturesRef} data-route-row-pictures="" />
          </>
        ) : (
          <RouteRowContext.Provider value={rowContext}>
            {children}
          </RouteRowContext.Provider>
        )}
      </div>
    </div>
  );
};

// What reads the children or `renderNeighbour` in a closure is created in the
// functions below, never in RouteTravel: its listeners last as long as the row, and
// every closure created in a function holds the same context (see useRenderScope in
// control/ui_state_controller.js) — the pages of the first render would stay.

// Children that are one page of a window may be anything, a <Route> tree
// included: only a row of <Route> children is read for its pages.
const usePagesFromChildren = (children, windowed) => {
  return useMemo(
    () => (windowed ? null : collectRoutePages(children)),
    [windowed, children],
  );
};
const useRowContext = (renderNeighbour) => {
  return useMemo(() => ({ renderNeighbour }), [renderNeighbour]);
};
const renderWindowPanes = ({ pages, liveIndex, movement, renderNeighbour }) => {
  return pages.map((page, index) => {
    const holdsNeighbour =
      Boolean(renderNeighbour) && isNeighbourPane(index, liveIndex, movement);
    return (
      <div key={index} data-route-row-pane="" inert={holdsNeighbour}>
        {holdsNeighbour && (
          <RouteRowNeighbour renderNeighbour={renderNeighbour} page={page} />
        )}
      </div>
    );
  });
};

// The panes on each side of the live page, and, while the row moves, on each side
// of the page it set off from: the address runs ahead of the hand, which can turn
// back past the page it held. Not one holding a picture of the page left there: a
// page with no background of its own would show it through.
const isNeighbourPane = (index, liveIndex, movement) => {
  if (index === liveIndex) {
    return false;
  }
  const besides = (pageIndex) =>
    index === pageIndex - 1 || index === pageIndex + 1;
  if (!besides(liveIndex) && !(movement && besides(movement.startIndex))) {
    return false;
  }
  return !movement || !movement.pictures.has(index);
};

const rowFollowsDocument = (row) =>
  getScrollContainer(row.parentElement, { includeHidden: true }) ===
  document.documentElement;

// The document offset a page of the row is given once the row rests on it (see
// endMovement). The page of the address is given the address's own: the offset
// it was left at under it (its fragment, a param the page does not name), or,
// arrived at, the element its fragment names, once `box` holds it: the pane the
// page is in, or the live page of a window.
const landingOf = (page, box) => {
  if (!pageIsCurrent(page)) {
    return landingOffsetOf(page.route.buildUrl(page.params));
  }
  const address = documentUrlSignal.peek();
  const onTarget = box ? readUrlTargetLanding(address, box) : null;
  if (onTarget === null) {
    return landingOffsetOf(address);
  }
  const end = readRestEnd(box);
  return onTarget > end ? end : onTarget;
};
// The furthest the document scrolls once the row rests on the page `box`
// holds: what stands above the row, the page as long as what it holds (uncut
// at rest, see the CSS), what stands below the row.
const readRestEnd = (box) => {
  const scroller = document.scrollingElement;
  const boxRect = box.getBoundingClientRect();
  let contentBottom = boxRect.top;
  for (const child of box.children) {
    const { bottom } = child.getBoundingClientRect();
    if (bottom > contentBottom) {
      contentBottom = bottom;
    }
  }
  const boxStyle = window.getComputedStyle(box);
  const boxOffset =
    boxStyle.position === "relative" ? parseFloat(boxStyle.top) || 0 : 0;
  const boxTop = boxRect.top + window.scrollY - boxOffset;
  const rowBottom =
    box.parentElement.getBoundingClientRect().bottom + window.scrollY;
  const below = scroller.scrollHeight - rowBottom;
  const end =
    boxTop + (contentBottom - boxRect.top) + below - scroller.clientHeight;
  return end < 0 ? 0 : end;
};

// What a clone does not take: where what scrolls inside was left.
const copyScrollPositions = (from, to) => {
  const fromElements = from.querySelectorAll("*");
  const toElements = to.querySelectorAll("*");
  for (let i = 0; i < fromElements.length; i++) {
    const { scrollTop, scrollLeft } = fromElements[i];
    if (scrollTop || scrollLeft) {
      toElements[i].scrollTop = scrollTop;
      toElements[i].scrollLeft = scrollLeft;
    }
  }
};

// Where a page stands at rest (see writeRowAtRest), and where a travel stands it
// for the length of a movement (see travelRowTo).
const REST_COLUMN = "--navi-route-row-column";
const TRAVEL_COLUMN = "--navi-route-row-travel-column";
const writeColumn = (element, column) => {
  const value = String(column);
  if (element.style.getPropertyValue(REST_COLUMN) !== value) {
    element.style.setProperty(REST_COLUMN, value);
  }
};
// What the window puts in the column of a pane — its page, a picture of it — stands
// where a travel stood that pane, if it did.
const standWithPane = (element, pane, movement) => {
  const column = pane ? pane.style.getPropertyValue(TRAVEL_COLUMN) : "";
  if (!column) {
    element.style.removeProperty(TRAVEL_COLUMN);
    return;
  }
  movement.placed ||= new Set();
  movement.placed.add(element);
  element.style.setProperty(TRAVEL_COLUMN, column);
};

// A row taken from the hand (takeRowFromHand, bringRowBack): what it says meanwhile is
// not a hand moving it.
const isRowTaken = (row) => isTakenFromSnap(row);

// What the CSS offsets while the row is taken. A picture left meanwhile is a clone
// of the live page, and takes its offset along.
const STANDING_IN_ROW =
  ":scope > [data-route-row-pane], :scope > [data-route-row-live], :scope > [data-route-row-pictures] > *";
const holdRowAt = (row, position) => {
  for (const element of row.querySelectorAll(STANDING_IN_ROW)) {
    element.style.setProperty("--navi-route-row-stand", `${-position}px`);
  }
  takeScrollerFromSnap(row);
};
const moveTakenRow = (row, position) => {
  for (const element of row.querySelectorAll(STANDING_IN_ROW)) {
    // Stacked under the page at rest and hidden: a long window has many.
    if (!element.hasAttribute("data-off-row")) {
      element.style.setProperty("--navi-route-row-stand", `${-position}px`);
    }
  }
};
// Where the row stands, whatever holds it there.
const positionOf = (row, paneOnRow) =>
  isRowTaken(row)
    ? -parseFloat(paneOnRow.style.getPropertyValue("--navi-route-row-stand"))
    : row.scrollLeft;
const releaseTakenRow = (row) => {
  giveScrollerBack(row);
  for (const element of row.querySelectorAll(STANDING_IN_ROW)) {
    element.style.removeProperty("--navi-route-row-stand");
  }
};

// What the CSS pins (see the pin above): a pane not on screen, and while a
// movement holds one, every other.
const isPinnedByCss = (row, pane) =>
  pane.inert ||
  (row.hasAttribute("data-route-row-holding") &&
    !pane.hasAttribute("data-route-row-held"));

// The two pages the row stands between.
const readRowFrame = (row, panes) => {
  const near = panesNear(row, panes);
  return readRowStretch(row, near, near[0], ROW_READING);
};
// The panes standing around where the row is scrolled to. A row of routes is one
// line of columns as wide as the row (`grid-auto-columns: 100%`), so what stands
// there is in the column the scroll position falls in or the next one: read among
// those, and one more on each side for what a rounding puts there, rather than
// among every page of a window over a long list at each scroll event. A column is
// read where it is written — the row's at rest, a travel's — which lays nothing
// out; a row whose panes say none yet is read whole. Never one off the row: it
// stands under the page at rest, and a reading starting from it would start
// nowhere on the row.
const panesNear = (row, panes) => {
  const onRow = panes.filter((pane) => !pane.hasAttribute("data-off-row"));
  const width = row.clientWidth;
  if (!width || onRow.length === 0) {
    return onRow;
  }
  const column = Math.floor(positionOf(row, onRow[0]) / width) + 1;
  const near = [];
  for (const pane of onRow) {
    const paneColumn = columnOf(pane);
    if (paneColumn === null) {
      return onRow;
    }
    if (paneColumn >= column - 1 && paneColumn <= column + 2) {
      near.push(pane);
    }
  }
  return near.length === 0 ? onRow : near;
};
const columnOf = (pane) => {
  const column =
    pane.style.getPropertyValue(TRAVEL_COLUMN) ||
    pane.style.getPropertyValue(REST_COLUMN);
  return column ? Number(column) : null;
};

// A page of the row: a route, and the params that say which of its tabs when
// several of them share it. Written as a bare route by a caller whose tabs are
// routes of their own — which is the same page with nothing to tell apart.
const normalizePage = (page) =>
  page.isRoute ? { route: page, params: undefined } : page;

// Two pages are the same page when they select the same thing, not when they
// were written by the same hand: the params of a tab are a literal in JSX, so
// every render builds another object for what is plainly the same tab.
const samePage = (a, b) => {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return a.route === b.route && compareTwoJsValues(a.params, b.params);
};
// The FIRST page that answers, as with the branches of a <Route>: several
// routes match at once — a literal one and the parameterized one it is a case of
// ("/games/new" is also a "/games/:gameId"), a section and the page inside it —
// and the row has to be on the page the router is showing, which is the first
// one written that matches.
//
// Every page is read all the same, never only up to the one that answers yes: a
// page that is not the current one today is the one that must wake the reader
// tomorrow.
const currentPageIndex = (pages) => {
  let currentIndex = -1;
  for (let i = 0; i < pages.length; i++) {
    const isCurrent = pageIsCurrent(pages[i]);
    if (isCurrent && currentIndex === -1) {
      currentIndex = i;
    }
  }
  return currentIndex;
};

// A page brought in is painted apart while it travels and rounds against where
// the row starts: a row standing between two device pixels (a tab band 49.16px
// tall above it) shows the arriving page a device pixel off, which drops into
// place when the row lands. Nothing here can round what lies above the row, so
// it is said once, in dev, at the first movement that would show it.
const rowsWarnedOffDevicePixel = new WeakSet();
const warnRowOffDevicePixel = (row) => {
  if (rowsWarnedOffDevicePixel.has(row)) {
    return;
  }
  const { left, top } = row.getBoundingClientRect();
  const ratio = window.devicePixelRatio;
  const offDevicePixel = (value) => {
    const devicePixels = value * ratio;
    return Math.abs(devicePixels - Math.round(devicePixels)) > 0.01;
  };
  if (!offDevicePixel(left) && !offDevicePixel(top)) {
    return;
  }
  rowsWarnedOffDevicePixel.add(row);
  console.warn(
    `[navi] <RouteTravel> row starts at ${left}px, ${top}px, between two device pixels: the page it brings in moves by a device pixel when the row lands. Keep what lies above and before the row whole pixels tall and wide (see docs/drag_to_travel.md).`,
  );
};
