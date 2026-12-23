/**
 * A sheet at the bottom of its positioned ancestor that stays in the page: the
 * list under a map. Collapsed, it shows its head, a strip; pulled up, it
 * follows the finger and rests where it is let go; its head pressed, it opens
 * to `openHeight`. What is above it stays live at any height.
 *
 * Not a `Dialog`: a dialog closed is gone, and everything it does (the top
 * layer, the focus it takes, Escape, the press outside, its entrance) follows
 * from that. This sheet closed is a strip one goes on using: Android's
 * persistent bottom sheet next to its modal one. A sheet laid over the app and
 * pushed away to close it is `<Dialog dockedOnSmallTouchScreen="bottom">`.
 *
 * Opening and collapsing is the decision a popup or an `Expandable` takes,
 * with the same props behind it (`open`/`defaultOpen`/`signal`/`navState`) and
 * the same commands in front of it, so it is taken in the same place: an open
 * controller (open_controller.js). Open means resting above its head, at any
 * height; the back button collapses it through a `navState` or a `signal` that
 * pushes.
 *
 * The finger moves one property, `height`, the sheet anchored at the bottom.
 * Not a transform over a container-tall box: the content would then run below
 * the container, its end out of reach of its own scroll, and bringing it
 * back means changing the layout at the grab and at the rest anyway, with
 * the content scrolled to its end jumping at the grab.
 *
 * Who a press belongs to: the head is a grip, it pulls the sheet both ways.
 * Anywhere else it depends on the way. The content pulled down scrolls first,
 * and shrinks the sheet once at its top. Pushed up, it grows a sheet below its
 * full height, wherever it is scrolled to, and scrolls a sheet at full
 * height; a box scrolling inside the content scrolls first either way, unless
 * it is the one that scrolls all of it (bottom_sheet_body.js). Decided
 * once for the whole stroke: a stroke growing the sheet leans on the top once
 * there, it does not start scrolling the content, which would hand the gesture
 * over halfway (see the gestures skill). The head scrolls away with the
 * content unless it is a `header`: without that, the content is the only hold
 * on a sheet scrolled past its head, and a sheet it could only shrink would
 * never grow again until scrolled back to its top. Where the sheet comes to
 * rest when let go is @jsenv/dom's answer (`rest`, see startDragToTravel),
 * not this file's.
 *
 * The height a finger leaves the sheet at is kept where a list keeps its
 * position (named_scrollers.js), under the sheet's id and the address, by
 * the same rules: a return to the page finds the sheet there again, an arrival
 * opens it at `openHeight`. The two come back together, the list scrolled in
 * a sheet at the height it was scrolled in.
 *
 * Collapsed, the sheet holds its scroll at its start (overflow hidden). Open or
 * not, it is the box that scrolls a `List scroller="parent"` inside it, which
 * reads both from its aria-expanded and its overflow (see isClosedScroller in
 * list.jsx): collapsed, the list draws what the strip shows of it and starts
 * again from its top.
 *
 * Where a body scrolls in its place, all of this is said of that body: the
 * content that grows the sheet first, the scroll held at its start and sent
 * back there, the list. Several can be there, one per slide: the one under the
 * finger answers the press, and collapsing sends them all back. While a finger
 * moves the sheet, the bodies of the slides off screen stay at the height it
 * found them at, and take the sheet's once it lifts: its stroke runs along y
 * alone, so nothing can bring them in before. Stretched at every frame, each
 * would have its list mount the items the growth uncovers, in the frames of
 * the gesture, for nobody.
 *
 * So can several heads, one per slide. The strip is as tall as the tallest, as
 * a SlideContainer is as big as its largest slide: it does not resize as one
 * goes from one to the next. Whatever is one head's alone, the focus it is given
 * back and the corners it flattens, is the head's on screen: a row of slides
 * keeps the others inert.
 */

import {
  getPositionedParent,
  keepTouchRefusable,
  resolveCSSSize,
  scrollRoomTowards,
  startDragToTravel,
  stringifyStyle,
} from "@jsenv/dom";
import { createContext } from "preact";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";

import { Box } from "../box/box.jsx";
import { onNaviCommand } from "../control/commands.js";
import { isPressOnControl } from "../control/control_dom.js";
import { isGeneratedId } from "../nav/browser_integration/document_state_signal.js";
import {
  forgetScrollerPosition,
  forgetScrollerUnlessPageLeft,
  recallScrollerPosition,
  rememberScrollerPosition,
} from "../nav/browser_integration/named_scrollers.js";
import { chainHandlers } from "../utils/chain_handlers.js";
import { flushSyncRendering } from "../utils/flush_sync_rendering.js";
import { moveFocusTo } from "../utils/focus/focus_transfer.js";
import { LeaveWatcher } from "../utils/leave_watcher.jsx";
import {
  closestBottomSheetBody,
  getBottomSheetBodies,
} from "./bottom_sheet_body.js";
import { useOpenControllerByProps } from "./open_controller.js";

const css = /* css */ `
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

  .navi_bottom_sheet {
    --bottom-sheet-border-radius: 16px;
    --bottom-sheet-box-shadow: 0 -2px 12px rgb(0 0 0 / 14%);

    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    box-sizing: border-box;
    /* Its head at least, its maxHeight at most, never above its container:
       the collapsed height is the head's, measured (see BottomSheet), and what
       it rests at is a share of the container, so a container that changes
       size keeps the proportion. The finger reads the same top (fullHeight). */
    height: clamp(
      var(--x-bottom-sheet-collapsed-height, 0px),
      var(--x-bottom-sheet-height),
      min(var(--x-bottom-sheet-max-height), 100%)
    );
    color: var(--navi-popup-color);
    background-color: var(--navi-popup-background-color);
    border-radius: var(--bottom-sheet-border-radius)
      var(--bottom-sheet-border-radius) 0 0;
    box-shadow: var(--bottom-sheet-box-shadow);

    /* A body scrolls in its place: the sheet only caps the height, and hands
       it down to what lies between the two (a SlideContainer, which shrinks
       into a column). */
    &:has(.navi_bottom_sheet_body) {
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    /* Collapsed, the strip shows the head and nothing scrolls inside it: a
       wheel over it would otherwise scroll the content through the strip.
       What lies below the head is out of reach until the sheet opens, keyboard
       and screen reader included — except while a finger brings it up. */
    &[data-collapsed],
    &[data-collapsed] .navi_bottom_sheet_body[data-body],
    &[data-collapsed][data-scrollable] > [data-body] {
      overflow: hidden;
    }
    /* For a frame, once at rest there (see letGoOfScroll). !important: a box
       told one axis alone has it inline (overflowX="hidden" on a body), and is
       a scroller as long as one of the two is not clip. */
    &[data-collapsed][data-letting-go-of-scroll],
    &[data-collapsed][data-letting-go-of-scroll]
      .navi_bottom_sheet_body[data-body],
    &[data-collapsed][data-letting-go-of-scroll][data-scrollable]
      > [data-body] {
      overflow: clip !important;
    }
    /* What the head stands in stays visible, not only the head: a hidden box
       scrolls under no finger, and a head in a slide is swiped with it.
       Matched by nothing but what they are not, these can be any element:
       each write of an attribute named here restyles all the sheet holds. So
       it is one of their own, written only when the content appears or goes
       (see showContent), and no attribute that changes at another moment
       belongs in this selector. */
    &[data-content-hidden] {
      > :not(.navi_bottom_sheet_head, :has(.navi_bottom_sheet_head)),
      .navi_bottom_sheet_body
        > :not(.navi_bottom_sheet_head, :has(.navi_bottom_sheet_head)),
      &[data-scrollable]
        > [data-body]
        > :not(.navi_bottom_sheet_head, :has(.navi_bottom_sheet_head)) {
        visibility: hidden;
      }
    }
  }

  /* As tall as what it holds, and as the room its sheet leaves it at most,
     where it scrolls. */
  .navi_bottom_sheet_body {
    min-height: 0;
    max-height: 100%;
    flex: 0 1 auto;
  }
  /* Off screen while a finger moves the sheet (see holdBodiesOffScreen). The
     [inert] is matched here rather than read once: a slide brought on screen
     meanwhile follows the sheet at once. */
  .navi_bottom_sheet [inert] .navi_bottom_sheet_body[data-grab-height] {
    max-height: min(100%, var(--x-bottom-sheet-body-grab-height));
  }

  /* The rounded top is the head's: once a head that scrolls has gone, the
     content reaches the sheet's edge, and corners kept there clip it and show
     what lies under the sheet. Flattened as the head leaves what scrolls it,
     the sheet or a body, over its own height, the sheet's shadow squaring off
     with it. A header head stays, and so do its corners: it names no timeline,
     and an animation waiting for one does nothing. In @supports: run on time
     rather than on the scroll, the same animation would fill its end at once
     and the corners would be gone from the start. */
  @supports (timeline-scope: none) {
    .navi_bottom_sheet {
      timeline-scope: --navi-bottom-sheet-head;
      animation-timing-function: linear;
      animation-fill-mode: both;
      /* Not the animation shorthand: the css minifier (lightningcss) would fold
         the timeline into it, where browsers refuse it, and the built rule
         would animate nothing. */
      animation-name: navi_bottom_sheet_flatten;
      animation-timeline: --navi-bottom-sheet-head;
      animation-range: exit-crossing 0% exit-crossing 100%;
    }
    .navi_bottom_sheet_head:not([data-header]) {
      view-timeline-name: --navi-bottom-sheet-head;
      view-timeline-axis: block;
      /* From the very edge: left to itself, it counts the scroll-padding. */
      view-timeline-inset: 0px;
    }
    /* Named by two heads, the timeline would stand still. */
    .navi_bottom_sheet [inert] .navi_bottom_sheet_head {
      view-timeline-name: none;
    }
  }
  @keyframes navi_bottom_sheet_flatten {
    to {
      border-top-left-radius: 0;
      border-top-right-radius: 0;
    }
  }

  /* Along y alone. Sideways is for a row a finger pushes, whether the head is
     swiped with its slide or the sheet with its page. */
  :is([data-slide-container], [data-route-travel-row])[data-travel-by-drag*="x"]
    .navi_bottom_sheet_head {
    touch-action: pan-x;
  }
  .navi_bottom_sheet_head {
    flex-shrink: 0;
    border-top-left-radius: inherit;
    border-top-right-radius: inherit;
    cursor: pointer;
    /* A grip: nothing of the press is the browser's to pan, so the sheet
       takes it from the first pixel (see keepTouchRefusable). */
    touch-action: none;
    user-select: none;

    &:not([data-header]) {
      position: relative;
    }
    &:focus-visible {
      outline: 2px solid AccentColor;
      outline-offset: -2px;
    }
    /* The grip bar, in a room of its own above what the head holds. Painted
       rather than rendered so the head's own layout is the caller's alone, and
       the room is a transparent border rather than padding: a padding prop
       (inline) would take it back. */
    &:not([data-grip="none"]) {
      border-top: 20px solid transparent;
    }
    &:not([data-grip="none"])::before {
      position: absolute;
      /* Measured from the padding box, which starts below that border. */
      top: -12px;
      left: 50%;
      width: 36px;
      height: 4px;
      background-color: currentColor;
      border-radius: 999px;
      opacity: 0.25;
      translate: -50% 0;
      content: "";
    }
  }
`;

// What the sheet travels from its full container height down to nothing: a
// shorter way takes proportionally less, so the sheet keeps the same speed
// wherever it starts.
const GLIDE_DURATION = 400;
// Where a press always pulls the sheet, whatever scrolls under it.
const GRIP_SELECTOR = "[data-swipe-grip]";

const BottomSheetContext = createContext(null);

/**
 * A sheet resting at the bottom of its positioned ancestor, part of the page:
 * collapsed it shows its `BottomSheet.Head`, pulled up it follows the finger
 * and stays where it is let go, its head pressed it opens to `openHeight`.
 * Its content scrolls inside it, the head included unless it is a `header`
 * (sticky); a `header` + `body` pair scrolls only the body, as in any
 * scrolling `Box`. Pushed up by a finger, the content first grows the sheet to
 * its full height, its container's or its `maxHeight`, and scrolls from there.
 * Content that scrolls in a box of its own deeper in the sheet, one per slide,
 * does it in a `BottomSheet.Body`.
 *
 * @example
 * <BottomSheet id="slots_sheet" signal={listOpenSignal} openHeight="50%">
 *   <BottomSheet.Head alignX="center">7 slots</BottomSheet.Head>
 *   <List id="slots_list" scroller="parent">…</List>
 * </BottomSheet>
 *
 * @type {import("preact").FunctionComponent<{
 *   open?: boolean,
 *   defaultOpen?: boolean,
 *   signal?: import("@preact/signals").Signal,
 *   value?: any,
 *   navState?: boolean | string | { id?: string, type?: "push" | "replace" },
 *   onClose?: (event: Event) => void,
 *   openHeight?: string | number,
 *   maxHeight?: string | number,
 *   id?: string,
 *   children?: import("preact").ComponentChildren,
 * }>}
 * @param open - Open (resting above its head) or collapsed, for a caller
 *   holding that state; `defaultOpen` for the first render only.
 * @param signal - Two-way binding of the open state. A signal bound to the url
 *   with `history: "push"` makes opening a history entry, and the back button
 *   collapses the sheet; collapsing never adds one.
 * @param navState - Keeps the open state in the history entry instead
 *   (`{ type: "push" }` for the back button to collapse it). Exclusive with
 *   `open`/`signal`.
 * @param openHeight - Where an opening that is not a finger's takes the sheet:
 *   its head pressed, `--navi-open`, the signal. A share of the container
 *   (`"50%"`) or a length; a number is px. Defaults to `"50%"`. Let go by a
 *   finger, the sheet rests where it was put instead, until it collapses.
 * @param maxHeight - As high as the sheet goes, for a sheet that leaves part of
 *   its container in view: `"90%"` keeps a tenth of a map above it at any
 *   height. The finger stops there, a throw lands there at most, and content
 *   pushed up scrolls from there. A share of the container or px (a number,
 *   `"320px"`): the finger reads it in px. Never above the container, the
 *   default (`"100%"`). An `openHeight` above it opens the sheet there.
 *   `openHeight` and the height kept for a return stay shares of the
 *   container, not of this.
 * @param id - Also names the sheet in the memory of the page: given one, a
 *   return to the page (back) finds the sheet open at the height a finger left
 *   it at, as a `List` with an `id` comes back where it was scrolled.
 */
export const BottomSheet = (props) => {
  import.meta.css = css;
  /* The open props are read from `props` by the open controller below; they
     are named here only to keep them out of `rest`, and so out of the DOM. */
  /* eslint-disable no-unused-vars */
  const {
    ref,
    open,
    defaultOpen,
    signal,
    value,
    navState,
    ownSignals,
    onClose,
    openHeight = "50%",
    maxHeight = "100%",
    children,
    ...rest
  } = props;
  /* eslint-enable no-unused-vars */

  const defaultRef = useRef();
  const sheetRef = ref || defaultRef;
  // Every head there, one per slide (see the top of the file).
  const headElSet = useRef(new Set()).current;
  const unmountedRef = useRef(false);
  // The glide under way, if any: what a new movement starts from, and cancels.
  const glideRef = useRef(null);
  // Where a finger let go of the sheet it opens, for the opening to rest it
  // there rather than at `openHeight`.
  const droppedOpeningRef = useRef(null);
  // Whether the opening or the collapse under way carries on from a finger:
  // the glide then continues a movement rather than setting off.
  const afterHandRef = useRef(false);

  // Out of the tree from the cleanup on, and in it again from the effect: a
  // <Loading> above parks the subtree by running every cleanup, and puts it back
  // by running the effects again (see useOpenController).
  useLayoutEffect(() => {
    unmountedRef.current = false;
    // Before the open controller's own effect, which shows the content of a
    // sheet that appears open.
    if (sheetRef.current.hasAttribute("data-collapsed")) {
      hideContent();
    }
    return () => {
      unmountedRef.current = true;
      glideRef.current?.cancel();
    };
  }, []);
  const openController = useOpenControllerByProps(props, "bottom_sheet");
  // What the controller decided, mirrored for the render. Written from
  // `openEffect` and the cleanup it returns, synchronously, so the DOM holds
  // the new height before the glide measures it.
  const [opened, setOpened] = useState(false);
  // Where a finger left the open sheet, as a share of its container; null
  // rests it at `openHeight`. Forgotten when it collapses: pressed open again,
  // it opens where it says it does.
  const [dropped, setDropped] = useState(null);
  // The name the dropped height is kept under: a caller's id alone names the
  // same sheet in a later mount (see isGeneratedId).
  const keptName = rest.id && !isGeneratedId(rest.id) ? rest.id : null;
  const keptNameRef = useRef(keptName);
  keptNameRef.current = keptName;
  // Every height the open sheet rests at is said, `null` for `openHeight`:
  // what is said last is what an address shown next carries (see
  // carryScrollersOnceRendered), over anything an older visit left there.
  const sayDropped = (share) => {
    if (keptName) {
      rememberScrollerPosition(keptName, share);
    }
  };
  // Renamed while mounted, the sheet stays at the height it shows, said under
  // the name it goes by. The name left keeps its height only for the way back
  // to the address it was said under (see forgetScrollerUnlessPageLeft).
  const keptNameSaidRef = useRef(keptName);
  useLayoutEffect(() => {
    const nameLeft = keptNameSaidRef.current;
    keptNameSaidRef.current = keptName;
    if (nameLeft === keptName) {
      return;
    }
    if (nameLeft) {
      forgetScrollerUnlessPageLeft(nameLeft);
    }
    if (opened) {
      sayDropped(dropped);
    }
  }, [keptName]);

  const heightOnScreen = () => sheetRef.current.getBoundingClientRect().height;
  const collapsedHeight = () => {
    let tallest = 0;
    for (const headEl of headElSet) {
      const headHeight = headEl.offsetHeight;
      if (headHeight > tallest) {
        tallest = headHeight;
      }
    }
    return tallest;
  };
  // The collapsed height is the head's, so the strip shows exactly the head and
  // no number has to be kept in step with it. Written on the sheet rather than
  // rendered: it follows the head's own layout, which no render knows about.
  const addHead = (headEl) => {
    const sheetEl = sheetRef.current;
    const write = () => {
      if (headElSet.size === 0) {
        sheetEl.style.removeProperty("--x-bottom-sheet-collapsed-height");
        return;
      }
      sheetEl.style.setProperty(
        "--x-bottom-sheet-collapsed-height",
        `${collapsedHeight()}px`,
      );
    };
    headElSet.add(headEl);
    write();
    const resizeObserver = new ResizeObserver(write);
    // Its border box, the one the height is read from: padding is in it.
    resizeObserver.observe(headEl, { box: "border-box" });
    return () => {
      resizeObserver.disconnect();
      headElSet.delete(headEl);
      write();
    };
  };
  const getHeadOnScreen = () => {
    const sheetEl = sheetRef.current;
    for (const headEl of headElSet) {
      const inertEl = headEl.closest("[inert]");
      if (!inertEl || !sheetEl.contains(inertEl)) {
        return headEl;
      }
    }
    return null;
  };
  // The unit of every share the sheet rests at, and of the glide's speed.
  const containerHeight = () =>
    getPositionedParent(sheetRef.current).clientHeight;

  // The bodies off screen, held at their height for as long as a finger moves
  // the sheet (see the top of the file). Read before any is written, so the
  // layout is read once.
  const bodiesHeldRef = useRef([]);
  const holdBodiesOffScreen = () => {
    letBodiesFollow();
    const sheetEl = sheetRef.current;
    const heldHeights = [];
    for (const bodyEl of getBottomSheetBodies(sheetEl)) {
      const inertEl = bodyEl.closest("[inert]");
      if (inertEl && sheetEl.contains(inertEl)) {
        heldHeights.push([bodyEl, getComputedStyle(bodyEl).height]);
      }
    }
    for (const [bodyEl, height] of heldHeights) {
      bodyEl.style.setProperty("--x-bottom-sheet-body-grab-height", height);
      bodyEl.setAttribute("data-grab-height", "");
    }
    bodiesHeldRef.current = heldHeights.map(([bodyEl]) => bodyEl);
  };
  const letBodiesFollow = () => {
    for (const bodyEl of bodiesHeldRef.current) {
      bodyEl.removeAttribute("data-grab-height");
      bodyEl.style.removeProperty("--x-bottom-sheet-body-grab-height");
    }
    bodiesHeldRef.current = [];
  };
  // The top of the css clamp, in px: what a finger and its throw stop at, and
  // what decides whether a push up grows the sheet or scrolls its content.
  const fullHeight = () => {
    const span = containerHeight();
    const max = resolveCSSSize(maxHeight, { availableSize: span });
    if (max > span) {
      return span;
    }
    return max;
  };

  // Chromium can keep a rounding remainder of a scroll a finger made: the box
  // sent back to its start says 0, and is held at -0.00002 by what moves it on
  // screen. The next finger landing on it is then given to it, for that
  // remainder, and a strip swiped sideways goes nowhere: the row of slides
  // around it is not asked. A box painted once as no scroller drops it.
  // Asked at rest, when a list in there has nothing left to do with its scroll,
  // and a list does not look for its box meanwhile (see resolveScroller in
  // list.jsx).
  const letGoOfScroll = () => {
    const sheetEl = sheetRef.current;
    sheetEl.setAttribute("data-letting-go-of-scroll", "");
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        sheetEl.removeAttribute("data-letting-go-of-scroll");
      });
    });
  };
  // What lies below the head, out of reach while the sheet rests collapsed
  // and in no other moment: shown from the instant something may bring it up
  // until the sheet is folded over it again.
  const hideContent = () => {
    sheetRef.current.setAttribute("data-content-hidden", "");
  };
  const showContent = () => {
    sheetRef.current.removeAttribute("data-content-hidden");
  };
  const comeToRest = () => {
    const sheetEl = sheetRef.current;
    sheetEl.removeAttribute("data-moving");
    if (sheetEl.hasAttribute("data-collapsed")) {
      hideContent();
      letGoOfScroll();
    }
  };

  // From the height on screen to the one the render rests the sheet at. The
  // rest is written first and the animation only covers the way to it: both
  // end on the same number, so nothing changes when it hands the sheet back.
  const glideFrom = (fromHeight, { afterHand = false } = {}) => {
    const sheetEl = sheetRef.current;
    glideRef.current?.cancel();
    glideRef.current = null;
    sheetEl.style.height = "";
    const toHeight = heightOnScreen();
    const covered =
      toHeight > fromHeight ? toHeight - fromHeight : fromHeight - toHeight;
    const span = containerHeight();
    if (covered < 1 || !span) {
      comeToRest();
      return;
    }
    // Where the glide takes it, said from its first frame: what it uncovers on
    // the way is built by then (see readGrowthToCome in list.jsx).
    sheetEl.setAttribute("data-moving", toHeight);
    const glide = sheetEl.animate(
      [{ height: `${fromHeight}px` }, { height: `${toHeight}px` }],
      {
        duration: (covered / span) * GLIDE_DURATION,
        // A sheet already moving under a finger carries on; one set off from
        // rest starts gently.
        easing: afterHand ? "ease-out" : "ease",
      },
    );
    glideRef.current = glide;
    glide.finished.then(
      () => {
        if (glideRef.current !== glide) {
          return;
        }
        glideRef.current = null;
        if (sheetRef.current) {
          comeToRest();
        }
      },
      () => {},
    );
  };

  openController.getElement = () => sheetRef.current;
  openController.openEffect = (openEvent) => {
    // `silent`: open as the page appeared (`open`/`defaultOpen` at mount, the
    // url saying so): nothing was ever shown collapsed to move away from.
    const silent = Boolean(openEvent.detail.silent);
    const fromHeight = silent ? null : heightOnScreen();
    let droppedOpening = droppedOpeningRef.current;
    droppedOpeningRef.current = null;
    if (silent && droppedOpening === null && keptName) {
      // Open as the page appears: on a return to it, where it was left.
      const kept = recallScrollerPosition(keptName);
      if (typeof kept === "string") {
        droppedOpening = kept;
      }
    }
    showContent();
    flushSyncRendering(() => {
      setOpened(true);
      setDropped(droppedOpening);
    });
    sayDropped(droppedOpening);
    if (silent) {
      sheetRef.current.style.height = "";
    } else {
      glideFrom(fromHeight, { afterHand: afterHandRef.current });
    }

    return (closeEvent) => {
      if (unmountedRef.current) {
        return;
      }
      const sheetEl = sheetRef.current;
      const headEl = getHeadOnScreen();
      const silentClose = Boolean(closeEvent.detail.silent);
      const fromHeight = heightOnScreen();
      // What lies below the head is about to be out of reach: a focus in there
      // comes back to the head rather than being dropped on the page.
      const activeElement = document.activeElement;
      if (
        activeElement &&
        sheetEl.contains(activeElement) &&
        !(headEl && headEl.contains(activeElement))
      ) {
        if (headEl) {
          moveFocusTo(headEl);
        } else {
          activeElement.blur();
        }
      }
      // Over the height an opening glide under way said it was going to.
      sheetEl.setAttribute("data-moving", "");
      flushSyncRendering(() => {
        setOpened(false);
        setDropped(null);
      });
      // Collapsed, it opens at `openHeight` again, a return to this address
      // included.
      if (keptName) {
        forgetScrollerPosition(keptName);
      }
      // The strip shows the head, wherever the content was scrolled to: the
      // head scrolls with the content unless it is a sticky header.
      sheetEl.scrollTop = 0;
      for (const bodyEl of getBottomSheetBodies(sheetEl)) {
        bodyEl.scrollTop = 0;
      }
      if (silentClose) {
        glideRef.current?.cancel();
        glideRef.current = null;
        sheetEl.style.height = "";
        comeToRest();
        return;
      }
      glideFrom(fromHeight, { afterHand: afterHandRef.current });
    };
  };
  // The open controller runs the effects above synchronously: what a hand
  // asked of it is known for exactly that call.
  const askAfterHand = (ask) => {
    afterHandRef.current = true;
    try {
      return ask();
    } finally {
      afterHandRef.current = false;
    }
  };

  const toggle = (event) => {
    if (openController.opened) {
      openController.requestClose(event);
    } else {
      openController.open(event);
    }
  };

  // Where the hand let the sheet go: its head alone is collapsed, anything
  // above it is open there.
  const restAt = (height, fromHeight, event) => {
    if (height <= collapsedHeight() + 0.5) {
      if (!openController.opened) {
        glideFrom(fromHeight, { afterHand: true });
        return;
      }
      const closing = askAfterHand(() => openController.requestClose(event));
      if (!closing) {
        // Refused: back to where it rested.
        glideFrom(fromHeight, { afterHand: true });
      }
      return;
    }
    const share = `${(height / containerHeight()) * 100}%`;
    if (!openController.opened) {
      droppedOpeningRef.current = share;
      askAfterHand(() => openController.open(event));
      if (!openController.opened) {
        droppedOpeningRef.current = null;
        glideFrom(fromHeight, { afterHand: true });
      }
      return;
    }
    flushSyncRendering(() => {
      setDropped(share);
    });
    sayDropped(share);
    glideFrom(fromHeight, { afterHand: true });
  };

  const onPointerDown = (pointerDownEvent) => {
    const sheetEl = sheetRef.current;
    const gripEl = pointerDownEvent.target.closest?.(GRIP_SELECTOR);
    const onGrip = Boolean(gripEl) && sheetEl.contains(gripEl);
    // Where the gesture started from, in px: the sheet's height on screen when
    // the finger took it, a glide included.
    let startHeight;
    let room;
    // A wall leaned on gives way past the ends of the course: down to nothing
    // under a collapsed strip, never above its full height.
    const heightAt = (pulled) => {
      const height = startHeight - pulled;
      if (height < 0) {
        return 0;
      }
      if (height > room) {
        return room;
      }
      return height;
    };
    startDragToTravel(pointerDownEvent, {
      element: sheetEl,
      axes: "y",
      onStart: ({ sign, target }) => {
        // A finger going up on a sheet below its full height grows it before
        // the sheet's own scroll moves, its body's when a body scrolls in its
        // place: the walk then stops there (it stops below the element it is
        // given), and only a box scrolling inside the content is asked.
        // Otherwise that scroll is asked too.
        const growing = sign < 0 && heightOnScreen() < fullHeight() - 0.5;
        const stopEl = growing
          ? closestBottomSheetBody(target, sheetEl) || sheetEl
          : sheetEl.parentElement;
        if (!onGrip && scrollRoomTowards(target, stopEl, "y", sign)) {
          return false;
        }
        startHeight = heightOnScreen();
        holdBodiesOffScreen();
        glideRef.current?.cancel();
        glideRef.current = null;
        sheetEl.style.height = `${startHeight}px`;
        showContent();
        sheetEl.setAttribute("data-moving", "");
        room = fullHeight();
        return {
          size: room,
          // A finger going down shrinks it to its head, going up grows it to
          // its full height.
          travelBack: startHeight - collapsedHeight(),
          travelOn: room - startHeight,
        };
      },
      onPull: ({ pulled }) => {
        sheetEl.style.height = `${heightAt(pulled)}px`;
      },
      onEnd: ({ pulled, rest: restPulled, event }) => {
        // At the lift, not once at rest: a stroke that can bring a slide in
        // may start while the sheet still glides.
        letBodiesFollow();
        restAt(startHeight - restPulled, heightAt(pulled), event);
      },
    });
  };

  // The protocol every command target answers (see commands.js): a
  // `--navi-toggle`/`--navi-open`/`--navi-close` lands as a navi_command whose
  // implementation dispatches the requests below. Answered by the head too: a
  // command from a control inside it resolves to the closest [aria-expanded],
  // which is the head.
  const onRequestOpen = (e) => {
    openController.open(e, { value: e.detail?.value });
  };
  const onRequestClose = (e) => {
    const closing = openController.requestClose(e, {
      isCancel: e.detail?.isCancel,
      requester: e.detail?.source,
    });
    if (!closing) {
      // Said back to whoever asked: --navi-close:all stops climbing here.
      e.preventDefault();
    }
  };

  const sheetContextValue = {
    opened,
    addHead,
    toggle,
    onRequestOpen,
    onRequestClose,
  };

  return (
    <Box
      ref={sheetRef}
      baseClassName="navi_bottom_sheet"
      // Asking Box for the overflow is what gives the content its
      // header/body/footer roles (see docs/scroll.md).
      overflow="auto"
      aria-expanded={opened ? "true" : "false"}
      // Read by commands.js: open or not, this is no popup — a clear or a send
      // pressed inside does not close it (see resolveClosestPopup).
      data-in-flow=""
      data-collapsed={opened ? undefined : ""}
      // The axis it travels, said to the shared gesture layer: it keeps the
      // sheet's scroll from spilling onto the page, and it is what a box
      // travelling inside the sheet reads to know this axis is taken (see
      // @jsenv/dom's drag_to_travel).
      data-drag-travel="y"
      data-travel-by-drag="y"
      // A touch the sheet may take has to be refusable before the finger
      // lands, or the browser cancels the pull by scrolling the content (see
      // keepTouchRefusable).
      onTouchMove={keepTouchRefusable}
      {...rest}
      // Its `id` keeps its height (see keptName), not how far its content is
      // scrolled: that is the `id` of the list in it.
      scrollResetOnNavigation
      onPointerDown={chainHandlers(rest.onPointerDown, onPointerDown)}
      onnavi_command={chainHandlers(rest.onnavi_command, (e) => {
        onNaviCommand(e);
      })}
      onnavi_request_open={chainHandlers(
        rest.onnavi_request_open,
        onRequestOpen,
      )}
      onnavi_request_close={chainHandlers(
        rest.onnavi_request_close,
        onRequestClose,
      )}
      style={{
        "--x-bottom-sheet-height": opened
          ? (dropped ?? stringifyStyle(openHeight, "height"))
          : "0px",
        "--x-bottom-sheet-max-height": stringifyStyle(maxHeight, "height"),
        ...rest.style,
      }}
    >
      <BottomSheetContext.Provider value={sheetContextValue}>
        {children}
      </BottomSheetContext.Provider>
      <LeaveWatcher
        onLeave={() => {
          const name = keptNameRef.current;
          if (name) {
            // It leaves with its page, the height kept for the way back, or
            // alone, and nothing is to come back to (see
            // forgetScrollerUnlessPageLeft).
            forgetScrollerUnlessPageLeft(name);
          }
        }}
      />
    </Box>
  );
};

/**
 * The strip a collapsed sheet shows, and the grip that pulls it whatever
 * scrolls below: pressed, it opens the sheet to its `openHeight` or collapses
 * it (role button, Space/Enter). Scrolls away with the content, unless given
 * `header` (then it stays at the top). A grip bar is drawn at its top;
 * `grip={false}` leaves it out. A Box, so it takes every Box prop. Controls
 * inside it keep their own press. A sheet can hold several, one per slide in
 * the slide's `BottomSheet.Body`: collapsed, it is as tall as the tallest, and
 * a finger going sideways on one swipes the slides.
 *
 * @type {import("preact").FunctionComponent<{
 *   grip?: boolean,
 *   children?: import("preact").ComponentChildren,
 * }>}
 */
const BottomSheetHead = ({ grip = true, ...rest }) => {
  const { opened, addHead, toggle, onRequestOpen, onRequestClose } =
    useContext(BottomSheetContext);
  const headRef = useRef();

  useLayoutEffect(() => {
    return addHead(headRef.current);
  }, []);

  return (
    <Box
      ref={headRef}
      baseClassName="navi_bottom_sheet_head"
      role="button"
      tabIndex={0}
      aria-expanded={opened ? "true" : "false"}
      // No popup either (see the sheet's own data-in-flow).
      data-in-flow=""
      data-swipe-grip=""
      data-grip={grip ? undefined : "none"}
      // Spread as an object: eslint's known-DOM-property check does not apply
      // to navi's own custom events.
      {...{
        onnavi_command: onNaviCommand,
        onnavi_request_open: onRequestOpen,
        onnavi_request_close: onRequestClose,
      }}
      {...rest}
      onClick={chainHandlers(rest.onClick, (clickEvent) => {
        // A navi control inside the head cancels the click it consumed.
        if (clickEvent.defaultPrevented) {
          return;
        }
        if (isPressOnControl(clickEvent, headRef.current)) {
          return;
        }
        toggle(clickEvent);
      })}
      onKeyDown={chainHandlers(rest.onKeyDown, (keyboardEvent) => {
        if (keyboardEvent.defaultPrevented) {
          return;
        }
        // A key pressed on a control inside the head is that control's.
        if (keyboardEvent.target !== headRef.current) {
          return;
        }
        const { key } = keyboardEvent;
        if (key === " " || key === "Enter") {
          keyboardEvent.preventDefault();
          toggle(keyboardEvent);
        }
      })}
    />
  );
};
BottomSheet.Head = BottomSheetHead;

/**
 * The box that scrolls in the sheet's place, for content that does not scroll
 * in the sheet itself: one per slide of a `SlideContainer`, each day of a list
 * keeping its own scroll. Everything the sheet does with its scroll is then
 * done with this one: pushed up, its content grows the sheet first; collapsing
 * sends it back to its start; a `List scroller="parent"` in it follows the
 * sheet's opening; and a `BottomSheet.Head` in it scrolls away with the
 * content, the sheet's corners flattening as it goes. Several can be in the
 * sheet at once, and the sheet itself then scrolls nothing. Any other box
 * scrolling in the sheet is a part of the content, and scrolls before the
 * sheet moves. A Box, so it takes every Box prop.
 *
 * @example
 * <BottomSheet>
 *   <BottomSheet.Head>7 slots</BottomSheet.Head>
 *   <SlideContainer expandY signal={daySignal}>
 *     {days.map((day) => (
 *       <Slide key={day} area={day}>
 *         <BottomSheet.Body>
 *           <List scroller="parent">…</List>
 *         </BottomSheet.Body>
 *       </Slide>
 *     ))}
 *   </SlideContainer>
 * </BottomSheet>
 *
 * @type {import("preact").FunctionComponent<{
 *   children?: import("preact").ComponentChildren,
 * }>}
 */
const BottomSheetBody = (props) => {
  return (
    <Box
      baseClassName="navi_bottom_sheet_body"
      body
      overflow="auto"
      // Along y alone: a finger going sideways is for what holds it, a row of
      // slides.
      overflowX="hidden"
      // As on the sheet: where its content is scrolled is the `id` of the list
      // in it.
      scrollResetOnNavigation
      {...props}
    />
  );
};
BottomSheet.Body = BottomSheetBody;
