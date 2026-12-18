import { dispatchCustomEvent } from "../dom_events.js";
import { getScrollContainer } from "../interaction/scroll/scroll_container.js";
import { createPubSub } from "../pub_sub.js";
import { getBorderSizes } from "../size/get_border_sizes.js";
import { getPaddingSizes } from "../size/get_padding_sizes.js";
import { snapToPixel } from "../size/snap_to_pixel.js";
import { getStyle } from "../style/dom_styles.js";
import {
  closestOpenableAncestor,
  isAncestorOpen,
  isDisplayedDespiteClosedAncestor,
  observeAncestorOpenState,
  selfOrClosestOpenableAncestor,
} from "./ancestor_open.js";
import { getPositioningScrollOffset } from "./dom_coords.js";
import { getPositionedParent } from "./offset_parent.js";
import { getVirtualKeyboardOverlayHeight } from "./virtual_keyboard.js";
import {
  subscribeFocusSettled,
  subscribeVisualViewportResizeSettled,
  subscribeWindowResizeSettled,
} from "./window_size.js";

/**
 * The part of the viewport something can actually be placed in.
 *
 * visualViewport, not the layout viewport: only the visual one shrinks when
 * the on-screen keyboard opens (where the browser is the one shrinking it —
 * see below). Its offsetLeft/Top matter too, for pinch-zoom/pan.
 *
 * document.documentElement.clientWidth/Height is the fallback without
 * visualViewport support — the layout viewport net of any classic scrollbar,
 * which is what visualViewport itself reports, unlike window.innerWidth/Height
 * which counts the scrollbar in. Both readings existed here, one per call
 * site, for no reason anyone stated; they only ever differed by that scrollbar
 * and only on browsers with no visualViewport at all.
 *
 * The keyboard is then subtracted rather than assumed to have already shrunk
 * the viewport: with `overlaysContent` (virtual_keyboard.js, an app turns it on)
 * the viewport stays full height and the keyboard is painted over its bottom.
 * Zero everywhere else, the browser having done the subtraction itself.
 */
const getVisibleViewportRect = () => {
  const visualViewport = window.visualViewport;
  const documentElement = document.documentElement;
  // Read FIRST, before the visual viewport just below — and used again in the
  // branch further down, so it is a read this function needs either way.
  //
  // The visual viewport's own numbers are refreshed with the frame's geometry,
  // and reading the layout viewport is what brings that geometry up to date.
  // Read them the other way round and the answer is the state as it was before
  // the caller's own measuring — every caller here measures an element moments
  // later, with getBoundingClientRect/offsetHeight, which forces exactly that
  // update. The box would then be measured in one layout state and placed in
  // another; on a phone opening its keyboard the two are a screen apart, the
  // popup lands where the pre-keyboard viewport put it, and nothing after
  // corrects it. Costs no extra layout: it moves the one the caller triggers
  // anyway rather than adding a second.
  const layoutViewportHeight = window.innerHeight;
  if (!visualViewport) {
    return {
      left: 0,
      top: 0,
      width: documentElement.clientWidth,
      height: Math.max(
        0,
        documentElement.clientHeight - getVirtualKeyboardOverlayHeight(),
      ),
    };
  }
  let { offsetLeft, offsetTop, width, height } = visualViewport;
  // The visual viewport only drifts from the layout viewport while the page is
  // pinch-zoomed or an on-screen keyboard is up (Safari/Firefox shrink and
  // pan it to keep the field in view). Neither can be the case at scale 1
  // with nothing editable focused — an on-screen keyboard is dismissed by
  // blurring the field — so an offset reported then is a stale one. iOS 26.0
  // keeps the last keyboard offset and height after the keyboard went away
  // (https://developer.apple.com/forums/thread/800125): trusted as-is, that
  // offset sends a bottom-docked sheet past the bottom edge, out of sight.
  if (
    visualViewport.scale === 1 &&
    !isEditableElement(document.activeElement)
  ) {
    offsetLeft = 0;
    offsetTop = 0;
    if (layoutViewportHeight > height) {
      height = layoutViewportHeight;
    }
  }
  return {
    left: offsetLeft,
    top: offsetTop,
    width,
    height: Math.max(0, height - getVirtualKeyboardOverlayHeight()),
  };
};

// The window is not always all the app's: an app simulating a narrower
// screen (say a 600px column centered in a wide window) wants everything
// pickPositionRelativeTo places against the viewport — dialogs, popovers,
// side panels — kept to its own rectangle rather than the window's. The
// embedder declares that rectangle here, as insets from the window's edges
// ({ left, top, right, bottom } in px — see @jsenv/navi's
// --navi-app-inset-*, the CSS twin of this). A callback rather than a
// value so it stays live without a subscription; read on each placement.
// Placement only: visibleRectEffect keeps reading the real viewport —
// whether something is on screen is a fact about the window, not about
// the rectangle an app confines itself to.
let getPlacementViewportInsets = null;
export const setPlacementViewportInsets = (getInsets) => {
  getPlacementViewportInsets = getInsets;
};

const isEditableElement = (element) => {
  if (!element) {
    return false;
  }
  if (element.tagName === "TEXTAREA" || element.isContentEditable) {
    return true;
  }
  if (element.tagName === "INPUT") {
    return !NON_TYPING_INPUT_TYPES.has(element.type);
  }
  return false;
};
const NON_TYPING_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const DEBUG = false;

// Minimum fraction of element width/height that must be visible on the preferred side
// before flipping to the opposite side. Prevents flickering near the flip threshold.
const MIN_CONTENT_VISIBILITY_RATIO = 0.6;

/**
 * Tracks how much of an element is visible within its scrollable parent and within the
 * document viewport. Calls update() on initialization and whenever visibility changes
 * (scroll, resize, intersection changes, ancestor open/close).
 *
 * @param {HTMLElement} element - The element to observe.
 * @param {function(visibleRect: VisibleRect, info: VisibleRectInfo): void} update - Called on every visibility change.
 *
 * @typedef {Object} VisibleRect
 * @property {number} left   - Left edge of the visible area, document-relative (px).
 * @property {number} top    - Top edge of the visible area, document-relative (px).
 * @property {number} right  - Right edge of the visible area, document-relative (px).
 * @property {number} bottom - Bottom edge of the visible area, document-relative (px).
 * @property {number} width  - Width of the visible area (px).
 * @property {number} height - Height of the visible area (px).
 * @property {number} visibilityRatio - Fraction of the element's area truly visible on screen (0–1).
 *   For document scroll containers: viewport-clipped fraction.
 *   For custom containers: fraction clipped by both the container and the viewport.
 *   Is 0 when ancestorClosed is true.
 *
 * @typedef {Object} VisibleRectInfo
 * @property {Event}   event                 - The DOM event (or CustomEvent) that triggered the check.
 * @property {number}  width                 - Raw getBoundingClientRect() width of the element.
 * @property {number}  height                - Raw getBoundingClientRect() height of the element.
 * @property {boolean} ancestorClosed        - True when a popover, dialog, or details ancestor is
 *   currently closed so the element is not rendered. All visibleRect values are 0 in that case.
 *   update() is called immediately on ancestor close and again (with false) on reopen.
 *
 * update() is called:
 *   - Once synchronously on initialization (event.type = "initialization")
 *   - On document/container scroll, window resize, element resize, intersection changes, touch move
 *   - Immediately when an ancestor popover/dialog/details opens or closes
 *   - Immediately when an ancestor popover/dialog starts or stops repositioning itself
 *
 * A bit like https://tetherjs.dev/ but different
 */
// The event type observeSize() reports with — recognized by check() as "the
// change is in another element, not in the tracked rect".
// Exported: a caller that resized the element itself (a callout whose message
// just changed, say) has to re-check with this rather than with nothing — its
// own rect may not have moved at all, and the dedup would drop the check.
export const ELEMENT_SIZE_CHANGE = "observed_element_size_change";

export const visibleRectEffect = (
  element,
  update,
  {
    event: initialEvent = new CustomEvent("initialization"),
    skipElementResize,
  } = {},
) => {
  const [teardown, addTeardown] = createPubSub();
  // getScrollContainer(document.documentElement) returns null specifically
  // when the document itself has no overflow to scroll (e.g. a small
  // dialog/popover on an otherwise short page) — document.documentElement
  // is still a perfectly valid fallback in that case (scrollLeft/scrollTop
  // are just 0), so this never needs to crash the way a bare
  // `getScrollContainer(element)` result would below.
  const scrollContainer =
    getScrollContainer(element) ?? document.documentElement;
  const scrollContainerIsDocument =
    scrollContainer === document.documentElement;
  let lastMeasuredWidth;
  let lastMeasuredHeight;
  let ancestorClosedCount = 0;
  // Every ResizeObserver this effect owns (its own element-resize watcher
  // below, plus one per observeSize() call) unobserves itself the moment an
  // ancestor closes, reobserving once it reopens (see on_ancestor_events) —
  // closing a dialog/popover containing several watched elements can make
  // them all collapse to zero size in the same reflow, which is what trips
  // the browser's "ResizeObserver loop completed with undelivered
  // notifications" warning. Proactively unobserving avoids generating those
  // notifications instead of just reacting differently to them.
  // Set while an ancestor is itself mid-repositioning — on_ancestor_events'
  // own onNaviPositionTransition already drives this element's position
  // every frame for that duration, more accurately than the direct
  // window/visualViewport resize reaction below (on_resize) could. Gates
  // that reaction so it doesn't also fire mid-transition and animate its
  // own competing move toward a target computed from the anchor's still
  // mid-flight rect, racing the frame-by-frame follow loop.
  let ancestorRepositioningCount = 0;
  // check() runs on every scroll/resize/frame of an ancestor's own
  // transition, but plenty of those land on an identical result — skip
  // calling update() again when neither snapshot changed. Two snapshots,
  // not one, because pickPositionRelativeTo depends on both separately:
  //   - lastVisibleRect: left/top/width/height, plus visibilityRatio (which
  //     can change on its own — see its own ratio formula further down —
  //     without any of the other four moving).
  //   - lastViewportRect: not part of visibleRect at all, but an on-screen
  //     keyboard opening/closing can shrink the viewport without moving
  //     this element's own visibleRect by a single pixel, and
  //     pickPositionRelativeTo's available space depends on it too.
  let lastVisibleRect = null;
  let lastViewportRect = null;
  let resizeWatchingPaused = false;
  const [publishResizeWatchingPausedChange, onResizeWatchingPausedChange] =
    createPubSub();
  const pauseResizeWatching = () => {
    if (resizeWatchingPaused) {
      return;
    }
    resizeWatchingPaused = true;
    publishResizeWatchingPausedChange(true);
  };
  const resumeResizeWatching = () => {
    if (!resizeWatchingPaused) {
      return;
    }
    resizeWatchingPaused = false;
    publishResizeWatchingPausedChange(false);
  };
  // Only so the reads below have something to read: a caller that describes
  // nothing gets no special treatment, it goes through the same dedup as any
  // other check. A caller that needs the dedup bypassed says so by passing the
  // event that means it (ELEMENT_SIZE_CHANGE).
  const UNSET_EVENT = { type: "unset" };
  const check = (event = UNSET_EVENT) => {
    if (DEBUG) {
      console.group(`visibleRect.check("${event.type}")`);
    }

    // Computed here regardless of scroll container (not just where the
    // non-document branch below needs it) because a keyboard opening can
    // change pickPositionRelativeTo's available space without moving this
    // element's own visibleRect at all — see viewportRectChanged further
    // down.
    const {
      left: viewportOffsetLeft,
      top: viewportOffsetTop,
      width: viewportWidth,
      height: viewportHeight,
    } = getVisibleViewportRect();

    // 1. Calculate element position relative to scrollable parent
    const { scrollLeft, scrollTop } = scrollContainer;
    const visibleAreaLeft = scrollLeft;
    const visibleAreaTop = scrollTop;

    // Get element position relative to its scrollable parent
    let elementAbsoluteLeft;
    let elementAbsoluteTop;
    if (scrollContainerIsDocument) {
      // For document scrolling, use offsetLeft/offsetTop relative to document
      const rect = element.getBoundingClientRect();
      elementAbsoluteLeft = rect.left + scrollLeft;
      elementAbsoluteTop = rect.top + scrollTop;
    } else {
      // For custom container, get position relative to the container
      const elementRect = element.getBoundingClientRect();
      const scrollContainerRect = scrollContainer.getBoundingClientRect();
      elementAbsoluteLeft =
        elementRect.left - scrollContainerRect.left + scrollLeft;
      elementAbsoluteTop =
        elementRect.top - scrollContainerRect.top + scrollTop;
    }

    const leftVisible =
      visibleAreaLeft < elementAbsoluteLeft
        ? elementAbsoluteLeft - visibleAreaLeft
        : 0;
    const topVisible =
      visibleAreaTop < elementAbsoluteTop
        ? elementAbsoluteTop - visibleAreaTop
        : 0;
    // Convert to overlay coordinates (adjust for custom scrollable container)
    let overlayLeft = leftVisible;
    let overlayTop = topVisible;
    if (!scrollContainerIsDocument) {
      const { left: scrollableLeft, top: scrollableTop } =
        scrollContainer.getBoundingClientRect();
      overlayLeft += scrollableLeft;
      overlayTop += scrollableTop;
    }

    // 2. Calculate element visible width/height
    const { width, height } = element.getBoundingClientRect();
    lastMeasuredWidth = width;
    lastMeasuredHeight = height;
    const visibleAreaWidth = scrollContainer.clientWidth;
    const visibleAreaHeight = scrollContainer.clientHeight;
    const visibleAreaRight = visibleAreaLeft + visibleAreaWidth;
    const visibleAreaBottom = visibleAreaTop + visibleAreaHeight;
    // 2.1 Calculate visible width
    let widthVisible;
    {
      const maxVisibleWidth = visibleAreaWidth - leftVisible;
      const elementAbsoluteRight = elementAbsoluteLeft + width;
      const elementLeftIsVisible = elementAbsoluteLeft >= visibleAreaLeft;
      const elementRightIsVisible = elementAbsoluteRight <= visibleAreaRight;
      if (elementLeftIsVisible && elementRightIsVisible) {
        // Element fully visible horizontally
        widthVisible = width;
      } else if (elementLeftIsVisible && !elementRightIsVisible) {
        // Element left is visible, right is cut off
        widthVisible = visibleAreaRight - elementAbsoluteLeft;
      } else if (!elementLeftIsVisible && elementRightIsVisible) {
        // Element left is cut off, right is visible
        widthVisible = elementAbsoluteRight - visibleAreaLeft;
      } else {
        // Element spans beyond both sides, show only visible area portion
        widthVisible = maxVisibleWidth;
      }
    }
    // 2.2 Calculate visible height
    let heightVisible;
    {
      const maxVisibleHeight = visibleAreaHeight - topVisible;
      const elementAbsoluteBottom = elementAbsoluteTop + height;
      const elementTopIsVisible = elementAbsoluteTop >= visibleAreaTop;
      const elementBottomIsVisible = elementAbsoluteBottom <= visibleAreaBottom;
      if (elementTopIsVisible && elementBottomIsVisible) {
        // Element fully visible vertically
        heightVisible = height;
      } else if (elementTopIsVisible && !elementBottomIsVisible) {
        // Element top is visible, bottom is cut off
        heightVisible = visibleAreaBottom - elementAbsoluteTop;
      } else if (!elementTopIsVisible && elementBottomIsVisible) {
        // Element top is cut off, bottom is visible
        heightVisible = elementAbsoluteBottom - visibleAreaTop;
      } else {
        // Element spans beyond both sides, show only visible area portion
        heightVisible = maxVisibleHeight;
      }
    }

    // Calculate visibilityRatio: fraction of element area truly visible on screen.
    // For custom containers we intersect the container-clipped visible size (widthVisible x
    // heightVisible) with the viewport bounds, so an element scrolled out of its container
    // correctly reports 0 rather than the raw viewport intersection of its bounding rect.
    let visibilityRatio;
    if (scrollContainerIsDocument) {
      visibilityRatio = (widthVisible * heightVisible) / (width * height);
    } else {
      // widthVisible/heightVisible are already clipped to the scroll
      // container. Now clip their viewport-relative counterparts against
      // the viewport (viewportWidth/Height/OffsetLeft/OffsetTop computed
      // once, at the top of check() — see their own comment there).
      // Container-clipped visible rect in viewport coordinates
      const visibleLeft = overlayLeft;
      const visibleTop = overlayTop;
      const visibleRight = overlayLeft + widthVisible;
      const visibleBottom = overlayTop + heightVisible;
      // Intersect with viewport
      const clippedLeft =
        visibleLeft < viewportOffsetLeft ? viewportOffsetLeft : visibleLeft;
      const clippedTop =
        visibleTop < viewportOffsetTop ? viewportOffsetTop : visibleTop;
      const viewportRight = viewportOffsetLeft + viewportWidth;
      const viewportBottom = viewportOffsetTop + viewportHeight;
      const clippedRight =
        visibleRight > viewportRight ? viewportRight : visibleRight;
      const clippedBottom =
        visibleBottom > viewportBottom ? viewportBottom : visibleBottom;
      const clippedWidth =
        clippedRight > clippedLeft ? clippedRight - clippedLeft : 0;
      const clippedHeight =
        clippedBottom > clippedTop ? clippedBottom - clippedTop : 0;
      visibilityRatio = (clippedWidth * clippedHeight) / (width * height);
    }

    const visibleRect = {
      left: overlayLeft,
      top: overlayTop,
      right: overlayLeft + widthVisible,
      bottom: overlayTop + heightVisible,
      width: widthVisible,
      height: heightVisible,
      visibilityRatio,
    };
    // Not part of visibleRect itself, tracked only so viewportRectChanged
    // below can catch a keyboard opening/closing even when it doesn't move
    // this element's own visibleRect.
    const viewportRect = {
      viewportWidth,
      viewportHeight,
      viewportOffsetLeft,
      viewportOffsetTop,
    };
    const notify = (reason) => {
      if (DEBUG) {
        console.log(`${reason}`);
        console.groupEnd();
      }
      update(visibleRect, {
        event,
        width,
        height,
        ancestorClosed: ancestorClosedCount > 0,
      });
    };

    // An observeSize() delivery reports a size change in some *other*
    // element — this one's own rect and the viewport are both typically
    // untouched by it, so the dedup below would skip every single one,
    // defeating the whole point of observeSize (a popover reconsidering its
    // placement once its own content shrinks/grows, a callout re-measuring
    // against its message body).
    if (event.type === ELEMENT_SIZE_CHANGE) {
      lastVisibleRect = visibleRect;
      lastViewportRect = viewportRect;
      notify("observed element size changed");
      return;
    }
    const visibleRectChanged =
      !lastVisibleRect ||
      lastVisibleRect.left !== visibleRect.left ||
      lastVisibleRect.top !== visibleRect.top ||
      lastVisibleRect.width !== visibleRect.width ||
      lastVisibleRect.height !== visibleRect.height ||
      lastVisibleRect.visibilityRatio !== visibleRect.visibilityRatio;
    if (visibleRectChanged) {
      lastVisibleRect = visibleRect;
      lastViewportRect = viewportRect;
      notify("visibleRect changed");
      return;
    }
    const viewportRectChanged =
      !lastViewportRect ||
      lastViewportRect.viewportWidth !== viewportRect.viewportWidth ||
      lastViewportRect.viewportHeight !== viewportRect.viewportHeight ||
      lastViewportRect.viewportOffsetLeft !== viewportRect.viewportOffsetLeft ||
      lastViewportRect.viewportOffsetTop !== viewportRect.viewportOffsetTop;
    if (viewportRectChanged) {
      lastVisibleRect = visibleRect;
      lastViewportRect = viewportRect;
      notify(`viewportRect changed`);
      return;
    }
    if (DEBUG) {
      console.log("update() skipped, visibleRect and viewportRect unchanged");
      console.groupEnd();
    }
  };

  check(initialEvent);

  const [publishBeforeAutoCheck, onBeforeAutoCheck] = createPubSub();
  const autoCheck = (event) => {
    const beforeCheckResults = publishBeforeAutoCheck(event);
    check(event);
    for (const beforeCheckResult of beforeCheckResults) {
      if (typeof beforeCheckResult === "function") {
        beforeCheckResult();
      }
    }
  };
  auto_check: {
    // let rafId = null;
    // const scheduleCheck = (reason) => {
    //   cancelAnimationFrame(rafId);
    //   rafId = requestAnimationFrame(() => {
    //     autoCheck(reason);
    //   });
    // };
    // addTeardown(() => {
    //   cancelAnimationFrame(rafId);
    // });

    on_scroll: {
      // If scrollable parent is not document, also listen to document scroll
      // to update UI position when the scrollable parent moves in viewport
      const onDocumentScroll = (e) => {
        autoCheck(e);
      };
      document.addEventListener("scroll", onDocumentScroll, {
        passive: true,
      });
      addTeardown(() => {
        document.removeEventListener("scroll", onDocumentScroll, {
          passive: true,
        });
      });
      if (!scrollContainerIsDocument) {
        const onScroll = (e) => {
          autoCheck(e);
        };
        scrollContainer.addEventListener("scroll", onScroll, {
          passive: true,
        });
        addTeardown(() => {
          scrollContainer.removeEventListener("scroll", onScroll, {
            passive: true,
          });
        });
      }
    }
    on_visual_viewport_scroll: {
      // visualViewport scroll fires when the visual viewport pans independently
      // of the layout viewport (e.g. during pinch-zoom). This is distinct from
      // document scroll and must be observed separately.
      if (window.visualViewport) {
        const onVisualViewportScroll = (e) => {
          autoCheck(e);
        };
        window.visualViewport.addEventListener(
          "scroll",
          onVisualViewportScroll,
        );
        addTeardown(() => {
          window.visualViewport.removeEventListener(
            "scroll",
            onVisualViewportScroll,
          );
        });
      }
    }
    on_resize: {
      // See window_size.js's own module comment for why both of these go
      // through their shared debounce instead of each keeping its own timer.
      const onWindowOrViewportResize = (event) => {
        // An ancestor's own navi_position_transition follow loop (see
        // on_ancestor_events below) is already re-checking this element's
        // position every frame, tracking the ancestor's live in-flight
        // position — more accurately than this debounced, ~100ms-after-the-
        // fact check could. Reacting here too would race it: a real
        // "resize" event makes shouldTransition true, so this would animate
        // its own competing move toward a target computed from the
        // anchor's current (still mid-flight) rect.
        if (ancestorRepositioningCount > 0) {
          return;
        }
        autoCheck(event);
      };
      addTeardown(
        subscribeVisualViewportResizeSettled(onWindowOrViewportResize),
      );
      addTeardown(subscribeWindowResizeSettled(onWindowOrViewportResize));
    }
    on_focus_settled: {
      // The room left on screen can change with nothing announcing it — see
      // subscribeFocusSettled in window_size.js for what does that and why a
      // focus change is the only hint available. Same guard as the resize
      // reaction just above, for the same reason.
      //
      // Not routed through onWindowOrViewportResize despite doing the same
      // thing: the event reaching autoCheck is what decides whether the move
      // is animated (pickPositionRelativeTo's own shouldTransition reads
      // event.type === "resize"), and a focus change must not animate. It is
      // a correction of a measurement that went stale unannounced, not a
      // viewport the user watched change — and it fires on every focus, where
      // an animated slide of a popup nobody touched would be the bug.
      const onFocusSettled = (event) => {
        if (ancestorRepositioningCount > 0) {
          return;
        }
        autoCheck(event);
      };
      addTeardown(subscribeFocusSettled(onFocusSettled));
    }
    on_element_resize: {
      if (skipElementResize) {
        break on_element_resize;
      }

      let isFirst = true;
      let handlingResize = false;
      const resizeObserver = new ResizeObserver(() => {
        if (isFirst) {
          isFirst = false;
          return;
        }
        if (handlingResize) {
          return;
        }
        // we use directly the result of getBoundingClientRect() instead of the resizeEntry.contentRect or resizeEntry.borderBoxSize
        // so that:
        // - We can compare the dimensions measure in the last check and the current one
        // - We don't have to check element boz-sizing to know what to compare
        // - resizeEntry.borderBoxSize browser support is not that great
        const { width, height } = element.getBoundingClientRect();
        const widthDiff = Math.abs(width - lastMeasuredWidth);
        const heightDiff = Math.abs(height - lastMeasuredHeight);
        if (widthDiff === 0 && heightDiff === 0) {
          return;
        }
        handlingResize = true;
        autoCheck(
          new CustomEvent("element_size_change", { detail: { width, height } }),
        );
        handlingResize = false;
      });
      resizeObserver.observe(element);
      const unsubscribeResizeWatchingPausedChange =
        onResizeWatchingPausedChange((paused) => {
          if (paused) {
            resizeObserver.unobserve(element);
          } else {
            resizeObserver.observe(element);
          }
        });
      // Temporarily disconnect ResizeObserver to prevent feedback loops eventually caused by update function
      const watchAfterCheck = createWatchAfterCheck(resizeObserver, element, {
        isPaused: () => resizeWatchingPaused,
      });
      onBeforeAutoCheck(watchAfterCheck);
      addTeardown(() => {
        watchAfterCheck.cancel();
        unsubscribeResizeWatchingPausedChange();
        resizeObserver.disconnect();
      });
    }
    on_intersection_change: {
      const documentIntersectionObserver = new IntersectionObserver(
        () => {
          autoCheck(
            new CustomEvent("element_intersection_with_document_change"),
          );
        },
        {
          root: null,
          rootMargin: "0px",
          threshold: [0, 0.1, 0.9, 1],
        },
      );
      documentIntersectionObserver.observe(element);
      addTeardown(() => {
        documentIntersectionObserver.disconnect();
      });
      if (!scrollContainerIsDocument) {
        const scrollIntersectionObserver = new IntersectionObserver(
          () => {
            autoCheck(
              new CustomEvent("element_intersection_with_scroll_change"),
            );
          },
          {
            root: scrollContainer,
            rootMargin: "0px",
            threshold: [0, 0, 1, 0.9, 1],
          },
        );
        scrollIntersectionObserver.observe(element);
        addTeardown(() => {
          scrollIntersectionObserver.disconnect();
        });
      }
    }
    on_window_touchmove: {
      // One check per frame, in the frame's animation callbacks: a touchmove
      // arrives after the pointermove handlers wrote to the DOM, so checking
      // synchronously forces a layout inside every move of every drag on the
      // page (a wheel spun in an open sheet), for a position the frame's own
      // layout gives for free a moment later, before anything is painted.
      let touchMoveRafId = null;
      const onWindowTouchMove = (e) => {
        if (touchMoveRafId !== null) {
          return;
        }
        touchMoveRafId = requestAnimationFrame(() => {
          touchMoveRafId = null;
          autoCheck(e);
        });
      };
      window.addEventListener("touchmove", onWindowTouchMove, {
        passive: true,
      });
      addTeardown(() => {
        cancelAnimationFrame(touchMoveRafId);
        window.removeEventListener("touchmove", onWindowTouchMove, {
          passive: true,
        });
      });
    }
    on_ancestor_events: {
      // Self-inclusive on the first step only: `element` can itself be the
      // dialog/popover that closes (a callout anchored to a dialog rather than
      // to a field inside it), and its own close hides it just as much as an
      // ancestor's would. The walk up below starts from parentElement, so the
      // chain still advances.
      let currentOpenableAncestor = selfOrClosestOpenableAncestor(element);
      while (currentOpenableAncestor) {
        const openableAncestor = currentOpenableAncestor;
        const openableAncestorIsOpen = isAncestorOpen(openableAncestor);
        // A closed openable that keeps `element` on screen is the *trigger* of
        // what is closed rather than the thing itself — a picker's root, an
        // expandable's header, a <summary> all carry aria-expanded/open for a
        // surface they are not part of, and `element` here belongs to the
        // façade they keep showing the whole time. Its closed state hides
        // nothing of this element, so it must not count as a state that does.
        //
        // Read once, here, and kept for the effect's lifetime: the layout only
        // answers this question honestly about an ancestor that is already
        // closed and settled. Asked at the instant a surface closes, it still
        // says "on screen" for as long as a close animation keeps a box for it,
        // which is the opposite answer — so a surface closing later goes on
        // counting, unasked.
        const elementIsInAncestorFacade =
          !openableAncestorIsOpen &&
          isDisplayedDespiteClosedAncestor(element, openableAncestor);
        if (!openableAncestorIsOpen && !elementIsInAncestorFacade) {
          ancestorClosedCount++;
          pauseResizeWatching();
        }
        const removeOpenStateObserver = observeAncestorOpenState(
          openableAncestor,
          // eslint-disable-next-line no-loop-func
          ({ isOpen, toggleEvent }) => {
            if (!isOpen) {
              if (elementIsInAncestorFacade) {
                return;
              }
              ancestorClosedCount++;
              pauseResizeWatching();
              // Invalidates check()'s own "did anything actually change"
              // caches — without this, reopening onto the exact same
              // geometry/viewport as before closing would look unchanged to
              // check() and it would skip calling update() again, leaving a
              // consumer stuck showing this closed/zeroed state.
              lastVisibleRect = null;
              lastViewportRect = null;
              update(
                {
                  left: 0,
                  top: 0,
                  right: 0,
                  bottom: 0,
                  width: 0,
                  height: 0,
                  visibilityRatio: 0,
                },
                {
                  event: toggleEvent ?? new CustomEvent("ancestor_close"),
                  width: 0,
                  height: 0,
                  ancestorClosed: true,
                },
              );
              return;
            }
            if (!elementIsInAncestorFacade && ancestorClosedCount > 0) {
              ancestorClosedCount--;
            }
            if (ancestorClosedCount === 0) {
              resumeResizeWatching();
              check(toggleEvent ?? new CustomEvent("ancestor_open"));
            }
          },
        );

        const onNaviPositionChange = (e) => {
          autoCheck(e);
        };
        openableAncestor.addEventListener(
          "navi_position_change",
          onNaviPositionChange,
        );
        // Dispatched by applyNewPosition's own notifyPositionTransition
        // around this ancestor's own placement animation (distinct from
        // navi_position_change, fired once with the final target, not per
        // frame). The anchor this element is positioned against may live
        // inside that ancestor and be moving right now — rather than hiding
        // for the duration (an opacity flicker once it settles reads worse
        // than a slightly-behind position), autoCheck() every frame for as
        // long as the animation runs, so this element stays in lockstep.
        // autoCheck, not check directly, so this element's own
        // ResizeObserver(s) stay unobserved for the loop's duration too —
        // repositioning every frame can itself cause reflows. e.detail.onEnd
        // stops the loop and settles on one final check once it ends.
        let positionTransitionRafId = null;
        let isTrackingPositionTransition = false;
        // ancestorRepositioningCount is intentionally shared across every
        // ancestor level (declared once, outside this loop) — it's a
        // single "is this element's position currently being driven by
        // some ancestor's transition" flag for the element itself, not
        // per-ancestor state.
        // eslint-disable-next-line no-loop-func
        const onNaviPositionTransition = (e) => {
          cancelAnimationFrame(positionTransitionRafId);
          if (!isTrackingPositionTransition) {
            isTrackingPositionTransition = true;
            ancestorRepositioningCount++;
          }
          const loop = () => {
            autoCheck(e);
            positionTransitionRafId = requestAnimationFrame(loop);
          };
          loop();
          e.detail.onEnd(() => {
            cancelAnimationFrame(positionTransitionRafId);
            if (isTrackingPositionTransition) {
              isTrackingPositionTransition = false;
              ancestorRepositioningCount--;
            }
            autoCheck(e);
          });
        };
        openableAncestor.addEventListener(
          "navi_position_transition",
          onNaviPositionTransition,
        );
        addTeardown(() => {
          removeOpenStateObserver();
          cancelAnimationFrame(positionTransitionRafId);
          openableAncestor.removeEventListener(
            "navi_position_change",
            onNaviPositionChange,
          );
          openableAncestor.removeEventListener(
            "navi_position_transition",
            onNaviPositionTransition,
          );
        });
        currentOpenableAncestor = closestOpenableAncestor(
          currentOpenableAncestor,
        );
      }
    }
  }

  // Re-checks whenever `elementToObserve` (some other element than the one
  // this effect tracks — e.g. a popover/callout's own content) changes size,
  // not just when `element` itself is scrolled/resized/re-anchored. Useful
  // when the tracked element's *position* depends on a size that lives
  // elsewhere (a callout re-measuring itself against its message body, a
  // popover reconsidering "top" vs "bottom" once its own content grows).
  // Can be called more than once, once per element worth watching.
  const observeSize = (elementToObserve) => {
    let lastWidth;
    let lastHeight;
    // Set right before a deferred check() runs, read right after — see
    // below for why a pending frame needs to be cancelable.
    let pendingFrame = null;
    const resizeObserver = new ResizeObserver((entries) => {
      const [entry] = entries;
      const { width, height } = entry.contentRect;
      // Debounce tiny changes that are likely sub-pixel rounding.
      if (lastWidth !== undefined) {
        const widthDiff = Math.abs(width - lastWidth);
        const heightDiff = Math.abs(height - lastHeight);
        const threshold = 1;
        if (widthDiff < threshold && heightDiff < threshold) {
          return;
        }
      }
      lastWidth = width;
      lastHeight = height;
      // Deferred to the next frame rather than calling check() here
      // directly: check() (via update()) commonly mutates
      // elementToObserve's own size again as a side effect of repositioning
      // it (e.g. a popover clearing then re-setting its own max-height
      // while reconsidering "top" vs "bottom" once it no longer fits where
      // it was) — when elementToObserve is the very element this observer
      // watches (a popover watching its own content, not some other
      // element), doing that synchronously from inside this callback is a
      // same-frame observer-triggers-itself loop, which the browser detects
      // and reports as "ResizeObserver loop completed with undelivered
      // notifications." The debounce above only guards against oscillation
      // across separate ResizeObserver deliveries — it does nothing for
      // this single legitimate resize-causes-a-reposition-causes-another-
      // resize step, since each individual size change here is real, not
      // sub-pixel noise. Deferring one frame breaks the synchronous chain:
      // by the time the reposition runs, this callback has already
      // returned, so any size change it causes is observed as a fresh,
      // later delivery instead of a nested one. Cancels/replaces any
      // still-pending frame from an earlier, superseded delivery, so only
      // the latest size ever actually gets checked.
      if (pendingFrame !== null) {
        cancelAnimationFrame(pendingFrame);
      }
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = null;
        check(
          new CustomEvent(ELEMENT_SIZE_CHANGE, {
            detail: { width, height },
          }),
        );
      });
    });
    resizeObserver.observe(elementToObserve);
    // An ancestor may already be closed by the time a consumer calls
    // observeSize (e.g. Callout's own observeSize(calloutMessageElement)
    // call happens after visibleRectEffect itself returns) — keep this new
    // observer consistent with that already-paused state instead of
    // observing it only to immediately generate a closed-container
    // notification.
    if (resizeWatchingPaused) {
      resizeObserver.unobserve(elementToObserve);
    }
    const unsubscribeResizeWatchingPausedChange = onResizeWatchingPausedChange(
      (paused) => {
        if (paused) {
          resizeObserver.unobserve(elementToObserve);
        } else {
          resizeObserver.observe(elementToObserve);
        }
      },
    );
    const watchAfterCheck = createWatchAfterCheck(
      resizeObserver,
      elementToObserve,
      { isPaused: () => resizeWatchingPaused },
    );
    const cleanupAutoCheck = onBeforeAutoCheck(watchAfterCheck);
    addTeardown(() => {
      watchAfterCheck.cancel();
      if (pendingFrame !== null) {
        cancelAnimationFrame(pendingFrame);
      }
      unsubscribeResizeWatchingPausedChange();
      resizeObserver.disconnect();
    });
    return () => {
      cleanupAutoCheck();
      watchAfterCheck.cancel();
      unsubscribeResizeWatchingPausedChange();
      if (pendingFrame !== null) {
        cancelAnimationFrame(pendingFrame);
      }
      resizeObserver.disconnect();
    };
  };

  return {
    check,
    onBeforeAutoCheck,
    observeSize,
    disconnect: () => {
      teardown();
    },
  };
};

/**
 * The `positionArea` grammar `pickPositionRelativeTo` accepts (also reused
 * as-is by `@jsenv/navi`'s Popover/Dialog/Callout): a single compass token
 * (loosely inspired by CSS `position-area`'s own naming), optionally wrapped
 * in `inset(...)` when the element should overlap the anchor instead of
 * sitting fully to one side of it. Resolves internally to a { y, x } pair —
 * y: top/inset-top/center/inset-bottom/bottom, x: left/inset-left/center/
 * inset-right/right — the same vocabulary the rest of this file's
 * positioning math (spaceFor, oppositeX/Y, etc.) actually operates on: a
 * bare `top`/`bottom`/`left`/`right` means outside the anchor (no overlap on
 * that axis), `inset-*` means flush against/overlapping it.
 *
 * Outside the anchor (bare token — element placed fully to one side, no
 * overlap on that side's axis):
 *
 *   top-left     top-start   top   top-end     top-right
 *   right-start                    right                  right-end
 *   bottom-right bottom-end  bottom bottom-start bottom-left
 *   left-end                       left                   left-start
 *
 * A corner token fixes one axis outside (top/bottom/left/right) and the
 * other the same way (a true corner, no cross-axis overlap at all).
 * "-start"/"-end" keep one axis outside but align the cross axis flush with
 * the anchor's near/far edge instead (`top-start` is above the anchor,
 * left-edges flush). The bare direction word centers the cross axis on the
 * anchor.
 *
 * Overlapping the anchor (wrapped in `inset(...)`, the classic 3×3 grid):
 *
 *   inset(top-left)     inset(top)    inset(top-right)
 *   inset(left)          center       inset(right)
 *   inset(bottom-left)  inset(bottom) inset(bottom-right)
 *
 * `center` and `inset(center)` are equivalent aliases for dead-center.
 */
const OUTSIDE_POSITION_AREA_TOKENS = {
  "top-left": { y: "top", x: "left" },
  "top-start": { y: "top", x: "inset-left" },
  "top": { y: "top", x: "center" },
  "top-end": { y: "top", x: "inset-right" },
  "top-right": { y: "top", x: "right" },

  "right-start": { y: "inset-top", x: "right" },
  "right": { y: "center", x: "right" },
  "right-end": { y: "inset-bottom", x: "right" },

  "bottom-right": { y: "bottom", x: "right" },
  "bottom-end": { y: "bottom", x: "inset-right" },
  "bottom": { y: "bottom", x: "center" },
  "bottom-start": { y: "bottom", x: "inset-left" },
  "bottom-left": { y: "bottom", x: "left" },

  "left-end": { y: "inset-bottom", x: "left" },
  "left": { y: "center", x: "left" },
  "left-start": { y: "inset-top", x: "left" },

  "center": { y: "center", x: "center" },
};
const INSET_POSITION_AREA_TOKENS = {
  "top-left": { y: "inset-top", x: "inset-left" },
  "top": { y: "inset-top", x: "center" },
  "top-right": { y: "inset-top", x: "inset-right" },

  "right": { y: "center", x: "inset-right" },

  "bottom-right": { y: "inset-bottom", x: "inset-right" },
  "bottom": { y: "inset-bottom", x: "center" },
  "bottom-left": { y: "inset-bottom", x: "inset-left" },

  "left": { y: "center", x: "inset-left" },

  "center": { y: "center", x: "center" },
};
const INSET_TOKEN_RE = /^inset\(\s*([a-z-]+)\s*\)$/;

/**
 * Parses a positionArea string into a { y, x } pair, or null if it's not a
 * recognized token.
 */
export const parsePositionArea = (value) => {
  const insetMatch = INSET_TOKEN_RE.exec(value);
  if (insetMatch) {
    const parsed = INSET_POSITION_AREA_TOKENS[insetMatch[1]];
    return parsed ? { ...parsed } : null;
  }
  const parsed = OUTSIDE_POSITION_AREA_TOKENS[value];
  return parsed ? { ...parsed } : null;
};

/**
 * Collapses a bare position value ("top"/"bottom"/"left"/"right") to its
 * "inset-*" equivalent — "inset-*"/"center" values pass through unchanged.
 * Only used by pickPositionRelativeTo's own no-anchor (container-docked)
 * mode — see its own doc for why.
 */
const toContainerAlignedPosition = (value) => {
  if (value === "top") {
    return "inset-top";
  }
  if (value === "bottom") {
    return "inset-bottom";
  }
  if (value === "left") {
    return "inset-left";
  }
  if (value === "right") {
    return "inset-right";
  }
  return value;
};

/**
 * Places element relative to anchor with independent control of horizontal and vertical axes.
 *
 * `positionArea` (see its own doc above `parsePositionArea`) is a single
 * compass token that resolves to a { y, x } pair internally:
 *
 * Horizontal (x) axis:
 *   "left"        element.right  = anchor.left   (sits entirely to the left of anchor)
 *   "inset-left"  element.left   = anchor.left   (left edges aligned, overlapping)
 *   "center"      element centered horizontally over anchor
 *   "inset-right" element.right  = anchor.right  (right edges aligned, overlapping)
 *   "right"       element.left   = anchor.right  (sits entirely to the right of anchor)
 *
 * Vertical (y) axis:
 *   "top"          element.bottom = anchor.top    (sits above, no overlap)
 *   "inset-top"    element.top    = anchor.top    (top edges aligned, overlapping)
 *   "center"       element centered vertically over anchor
 *   "inset-bottom" element.bottom = anchor.bottom (bottom edges aligned, overlapping)
 *   "bottom"       element.top    = anchor.bottom (sits below, no overlap)
 *
 * The resolved x/y attempt the requested placement and automatically flip to the
 * logical opposite when the element does not fit in the viewport:
 *   top ↔ bottom,   inset-top ↔ inset-bottom,   left ↔ right,   inset-left ↔ inset-right
 *
 * `positionAreaFixed` skips the fit check entirely on both axes.
 *
 * The resolved X and Y are persisted as data-position-x-current / data-position-y-current
 * on the element so subsequent calls start from the last resolved position (avoids
 * flickering when the element is near the flip threshold) and so other CSS/JS can read
 * "which side is this on right now" — including for a fixed axis, even though a fixed
 * axis never reads the attribute back itself (`positionAreaFixed` always wins).
 *
 * @param {HTMLElement} element - The element to position (position: absolute or
 *   fixed — detected from its own computed style, see the scroll offset comment below),
 *   laid out at its containing block's own origin: the returned `left`/`top` are meant
 *   to be applied as a translate from there, see `applyNewPosition` for the whole
 *   contract and for why the placement may not go through `left`/`top` themselves
 * @param {HTMLElement} [anchor] - The anchor element to position against. Omit (or pass
 *   `null`/`undefined`) when there's no real anchor to dock `element` against a *container*
 *   instead — see `container` below; in that mode, "top"/"bottom"/"left"/"right" are
 *   collapsed to their "inset-*" equivalent internally (docking has no "float away with
 *   a gap" concept the way a real anchor does) and x/y always behave as if
 *   `positionAreaFixed` were set (a docked edge/corner never flips to the other side —
 *   there's no "other side" of a container the way there is of a real anchor).
 * @param {object} [options]
 * @param {string} [options.positionArea="bottom"] - Preferred placement, with viewport
 *   fallback — see `parsePositionArea`'s own doc for the full token grammar (a single
 *   compass token, optionally `inset(...)`-wrapped).
 * @param {string} [options.positionAreaFixed] - Forces this placement, skipping the
 *   fit-check on both axes. Same grammar as `positionArea`.
 * @param {string} [options.positionAreaWhenAnchorIsInvalid="center"] - `positionArea`
 *   used instead, as a plain no-anchor dock, whenever the anchor is too big to leave
 *   room on the axis `positionArea` places it outside of. `hasValidAnchor` in the return
 *   value reports which way it went.
 * @param {Event|CustomEvent} [options.event] - The event that triggered this particular
 *   reposition (a scroll/resize/etc. handler simply forwarding whatever it was itself
 *   called with) — purely informational, never changes the computed `left`/`top`
 *   themselves, only `shouldTransition` in the return value (see `applyNewPosition`'s
 *   own doc for how that's meant to be used).
 * @param {number} [options.alignToContainerEdgeWhenAnchorNearEdge=0] - When centering
 *   (positionArea's x is "center") an element wider than its anchor, snap to the available area's own
 *   left edge (the page viewport normally, or the container's edge — see `container` below —
 *   whenever there's no real `anchor`) instead of centering, once the anchor is within this
 *   many px of that same edge — avoids the (wider) element overflowing past it. 0 disables
 *   the snap entirely.
 * @param {number} [options.minLeft=0] - Minimum left coordinate (document-relative).
 * @param {boolean} [options.fill=false] - `element` is known to take the whole available
 *   area net of `marginWithContainer`, on both axes (a dialog stretched to its container
 *   by CSS). Its box is then derived from the container rather than measured: reading
 *   offsetWidth/offsetHeight forces a layout of everything the element holds, for a number
 *   the caller already knows. Only meaningful without an `anchor`.
 * @param {{ left: number, top: number, right: number, bottom: number }} [options.viewportInsets]
 *   - Insets from the window's edges (px) of the rectangle this one call places
 *   against, in place of the embedder's (`setPlacementViewportInsets`). For an
 *   element that keeps to a smaller rectangle than everything else the embedder
 *   places — one kept clear of the app's own fixed bars, say.
 * @param {HTMLElement|null} [options.container] - The container `element` is genuinely
 *   `position: absolute` relative to (its own containing block) — decoupled from whether
 *   there's a real `anchor`, since `element` can be container-relative either way (e.g. the
 *   custom renderer in popover.jsx, always relative to its own positioned ancestor whether
 *   or not it also has a real anchor). Whenever not explicitly given, this is always
 *   resolved automatically via `getPositionedParent(element)` instead — regardless of
 *   `hasValidAnchor` — so a caller that never thinks about `container` at all still gets the
 *   right behavior on its own: `document.documentElement` from `getPositionedParent` (an
 *   `element` promoted to the top layer — a `[popover]` while shown, or a `<dialog>` while
 *   actually modal — or one with no positioned ancestor at all, e.g. Callout's own element)
 *   falls back to the traditional document-relative path below, exactly as if `container`
 *   genuinely didn't apply; anything else `getPositionedParent` finds (a real positioned
 *   ancestor) is used the same way an explicit `container` would be. A container that
 *   resolves to `document.documentElement` (the viewport) produces identical output to the
 *   plain document-relative path either way, since the document's own scroll and the
 *   viewport's own origin already coincide with what this generically computes for any other
 *   container element. When there's a real container (explicit or resolved) either way: the final
 *   `left`/`top` (and the returned `anchorLeft/Top/Right/Bottom`) are expressed relative to
 *   its own padding-box origin plus its own scroll, instead of the document's — `element`'s
 *   own computed `position` is *not* consulted in that case, unlike the traditional path.
 *   When `anchor` is also omitted (no real anchor at all), the container additionally
 *   becomes what's positioned against, and the boundary clamp uses its own (padding-box)
 *   edges instead of the page viewport's, on both axes (the Y axis otherwise has no such
 *   clamp at all — see the clamp's own comment) — that part *is* gated on `hasValidAnchor`,
 *   unlike the coordinate-space conversion itself.
 * @returns {{ hasValidAnchor, shouldTransition, positionX, positionY, left, top, width, height, anchorLeft, anchorTop, anchorRight, anchorBottom, spaceLeft, spaceRight, spaceAbove, spaceBelow, containerWidthAvailable, containerHeightAvailable, roomLeft, roomTop, roomRight, roomBottom }}
 */
export const pickPositionRelativeTo = (
  element,
  anchor,
  {
    positionArea = "bottom",
    positionAreaFixed,
    positionAreaWhenAnchorIsInvalid = "center",
    event,
    alignToContainerEdgeWhenAnchorNearEdge = 0,
    minLeft = 0,
    marginWithAnchor = 0,
    alignToAnchorBox = "border-box",
    marginWithContainer = 0,
    fill = false,
    viewportInsets,
    container,
  } = {},
) => {
  // Needed before hasValidAnchor below.
  let {
    left: viewportLeft,
    top: viewportTop,
    width: viewportWidth,
    height: viewportHeight,
  } = getVisibleViewportRect();
  // Narrowed to the embedder's own rectangle (see setPlacementViewportInsets),
  // or to the one this call was given, before anything reads it: the
  // available area, the flip decisions, the clamps and the viewport-as-anchor
  // rect below all follow, so an element docked to an edge lands flush against
  // the app's edge rather than the window's.
  const placementInsets =
    viewportInsets ||
    (getPlacementViewportInsets ? getPlacementViewportInsets() : null);
  if (placementInsets) {
    viewportLeft += placementInsets.left;
    viewportTop += placementInsets.top;
    viewportWidth -= placementInsets.left + placementInsets.right;
    viewportHeight -= placementInsets.top + placementInsets.bottom;
  }

  // Resolved early: everything below that would otherwise reach for
  // viewportLeft/Top/Width/Height instead uses these, so a "local" popover
  // never gets offered more room (anchor-too-big check, flip decisions,
  // clamp) than its own container — resolvedContainer's own padding-box
  // edges when there is one — actually has.
  // Always a real element now (never null/undefined) — getPositionedParent
  // itself never returns anything falsy, document.documentElement (the
  // viewport) included.
  const resolvedContainer = container ?? getPositionedParent(element);
  const hasRealContainer = resolvedContainer !== document.documentElement;
  const containerRect = hasRealContainer
    ? resolvedContainer.getBoundingClientRect()
    : null;
  const containerBorders = hasRealContainer
    ? getBorderSizes(resolvedContainer)
    : { left: 0, top: 0, right: 0, bottom: 0 };
  const availableLeft = hasRealContainer
    ? snapToPixel(containerRect.left) + containerBorders.left
    : viewportLeft;
  const availableTop = hasRealContainer
    ? snapToPixel(containerRect.top) + containerBorders.top
    : viewportTop;
  const availableRight = hasRealContainer
    ? snapToPixel(containerRect.right) - containerBorders.right
    : viewportLeft + viewportWidth;
  const availableBottom = hasRealContainer
    ? snapToPixel(containerRect.bottom) - containerBorders.bottom
    : viewportTop + viewportHeight;
  const availableWidth = availableRight - availableLeft;
  const availableHeight = availableBottom - availableTop;

  // Rejected only on the axis positionArea actually places `element`
  // outside of ("left"/"right" or "top"/"bottom") — that's the only axis
  // where the anchor's own size eats into the room available. Docks via
  // positionAreaWhenAnchorIsInvalid instead of `positionArea` once rejected.
  const requestedPositionArea = parsePositionArea(positionArea);
  const anchorRejected =
    Boolean(anchor) &&
    (() => {
      const rect = anchor.getBoundingClientRect();
      const { x, y } = requestedPositionArea ?? {};
      if (
        (y === "top" || y === "bottom") &&
        rect.height > availableHeight - 50
      ) {
        return true;
      }
      if ((x === "left" || x === "right") && rect.width > availableWidth - 50) {
        return true;
      }
      return false;
    })();
  const hasValidAnchor = Boolean(anchor) && !anchorRejected;
  const effectivePositionArea = anchorRejected
    ? positionAreaWhenAnchorIsInvalid
    : positionArea;

  const parsedPositionArea = parsePositionArea(effectivePositionArea);
  if (!parsedPositionArea) {
    console.warn(
      `pickPositionRelativeTo: invalid positionArea="${effectivePositionArea}"`,
    );
  }
  let positionX = parsedPositionArea ? parsedPositionArea.x : "center";
  let positionY = parsedPositionArea ? parsedPositionArea.y : "bottom";
  let positionXFixed;
  let positionYFixed;
  if (positionAreaFixed) {
    const parsedPositionAreaFixed = parsePositionArea(positionAreaFixed);
    if (!parsedPositionAreaFixed) {
      console.warn(
        `pickPositionRelativeTo: invalid positionAreaFixed="${positionAreaFixed}"`,
      );
    } else {
      positionXFixed = parsedPositionAreaFixed.x;
      positionYFixed = parsedPositionAreaFixed.y;
    }
  }
  // No real anchor (or a rejected one): dock against a container instead.
  if (!hasValidAnchor) {
    positionX = toContainerAlignedPosition(positionX);
    positionY = toContainerAlignedPosition(positionY);
    positionXFixed = positionX;
    positionYFixed = positionY;
  }
  // resolvedContainer was already resolved above. document.documentElement
  // from getPositionedParent (a popover/dialog element, e.g. Callout's own,
  // or one with no positioned ancestor at all) falls through to the
  // traditional document-relative path below all the same, so an existing
  // caller that never thinks about `container` at all keeps behaving
  // exactly as before.
  const effectiveAnchor = hasValidAnchor ? anchor : resolvedContainer;
  // document.documentElement is used as a sentinel "the viewport" value: an
  // anchorless popup should center/place itself against the visual
  // viewport, not against <html>'s own box — which, unlike the viewport,
  // grows with document content and can be far taller than what's on
  // screen (its top is also negative once the page is scrolled). Using the
  // viewport rect here fixes that; the scroll offset is still applied
  // below like any other case (see getPositioningScrollOffset).
  const anchorIsViewport = effectiveAnchor === document.documentElement;
  // Get viewport-relative positions
  const anchorRect = anchorIsViewport
    ? {
        left: viewportLeft,
        top: viewportTop,
        right: viewportLeft + viewportWidth,
        bottom: viewportTop + viewportHeight,
      }
    : effectiveAnchor.getBoundingClientRect();
  const anchorLeft = snapToPixel(anchorRect.left);
  const anchorTop = snapToPixel(anchorRect.top);
  const anchorRight = snapToPixel(anchorRect.right);
  const anchorBottom = snapToPixel(anchorRect.bottom);
  // Horizontal clamp bounds — see availableLeft/availableRight above.
  const clampLeftBound = availableLeft;
  const clampRightBound = availableRight;
  // offsetWidth/offsetHeight (layout box), not getBoundingClientRect() (the
  // painted/transformed box): the element being positioned is moved by
  // transforms — its own placement translate (see applyNewPosition), plus
  // whatever `scale` an entrance animation happens to be playing at that
  // instant (a popover using animation="scaling"/"expand-*") — so
  // getBoundingClientRect() answers where it is painted, at its *shrunk*
  // mid-animation size, instead of the box being measured here.
  const elementWidth = fill
    ? availableWidth - 2 * marginWithContainer
    : element.offsetWidth;
  const elementHeight = fill
    ? availableHeight - 2 * marginWithContainer
    : element.offsetHeight;
  const anchorWidth = anchorRight - anchorLeft;
  const anchorHeight = anchorBottom - anchorTop;

  // alignToAnchorBox controls whether the element aligns to the anchor's border-box (outer edge)
  // or content-box (inner content area, ignoring padding and border).
  // content-box lets the arrow point into the content area instead of the outer edge.
  // Insets are directional: top/bottom for Y-axis, left/right for X-axis.
  // When positioning above, only the top inset applies (content-box top edge).
  // When positioning below, only the bottom inset applies (content-box bottom edge).
  let insetTop = 0;
  let insetBottom = 0;
  let insetLeft = 0;
  let insetRight = 0;
  if (alignToAnchorBox === "content-box") {
    const anchorBorderSizes = getBorderSizes(effectiveAnchor);
    const anchorPaddingSizes = getPaddingSizes(effectiveAnchor);
    insetTop = anchorBorderSizes.top + anchorPaddingSizes.top;
    insetBottom = anchorBorderSizes.bottom + anchorPaddingSizes.bottom;
    insetLeft = anchorBorderSizes.left + anchorPaddingSizes.left;
    insetRight = anchorBorderSizes.right + anchorPaddingSizes.right;
  }
  const spaceAbove = anchorTop + insetTop - availableTop;
  const spaceBelow = availableBottom - anchorBottom + insetBottom;
  const effectiveAnchorLeft = anchorLeft + insetLeft;
  const effectiveAnchorRight = anchorRight - insetRight;
  const spaceLeft = anchorLeft + insetLeft - availableLeft;
  const spaceRight = availableRight - anchorRight + insetRight;

  // Resolve active X and Y, and whether each is fixed (no flip fallback)
  let activeX;
  let activeY;
  const xIsFixed = Boolean(positionXFixed);
  const yIsFixed = Boolean(positionYFixed);
  const hasStoredY = Boolean(element.getAttribute("data-position-y-current"));
  const hasStoredX = Boolean(element.getAttribute("data-position-x-current"));
  if (xIsFixed) {
    activeX = positionXFixed;
  } else {
    const storedX = element.getAttribute("data-position-x-current");
    activeX = storedX ?? positionX;
  }
  if (yIsFixed) {
    activeY = positionYFixed;
  } else {
    const storedY = element.getAttribute("data-position-y-current");
    activeY = storedY ?? positionY;
  }

  // Resolve final Y
  let finalY;
  {
    const oppositeY = {
      "top": "bottom",
      "bottom": "top",
      "inset-top": "inset-bottom",
      "inset-bottom": "inset-top",
    };
    // Compute effective space for a given Y value
    const spaceFor = (y) => {
      if (y === "top") {
        return spaceAbove - marginWithAnchor - marginWithContainer;
      }
      if (y === "inset-bottom") {
        return spaceAbove + anchorHeight - marginWithContainer;
      }
      if (y === "bottom") {
        return spaceBelow - marginWithAnchor - marginWithContainer;
      }
      if (y === "inset-top") {
        return spaceBelow + anchorHeight - marginWithContainer;
      }
      return Infinity; // center
    };
    if (yIsFixed || activeY === "center") {
      finalY = activeY;
    } else if (!hasStoredY) {
      // Never positioned before — pick the best side from scratch.
      const preferred = positionY;
      const opposite = oppositeY[preferred];
      const preferredFits = spaceFor(preferred) >= elementHeight;
      const oppositeFits = spaceFor(opposite) >= elementHeight;
      if (preferredFits) {
        // Preferred fits completely — use it (even if opposite also fits)
        finalY = preferred;
      } else if (oppositeFits) {
        // Only opposite fits completely — flip
        finalY = opposite;
      } else {
        // Neither fits completely — use whichever meets the minimum ratio
        const preferredMeetsRatio =
          spaceFor(preferred) / elementHeight >= MIN_CONTENT_VISIBILITY_RATIO;
        finalY = preferredMeetsRatio ? preferred : opposite;
      }
    } else {
      // Previously positioned — stay as long as current side meets minimum ratio
      const currentFitsEnough =
        spaceFor(activeY) / elementHeight >= MIN_CONTENT_VISIBILITY_RATIO;
      if (currentFitsEnough) {
        finalY = activeY;
      } else {
        // Only flip if the opposite side has more space — avoids oscillation
        // when neither side has enough room (both fail the ratio).
        const opposite = oppositeY[activeY];
        const oppositeHasMoreSpace = spaceFor(opposite) > spaceFor(activeY);
        finalY = oppositeHasMoreSpace ? opposite : activeY;
      }
    }
  }

  // Resolve final X
  let finalX;
  {
    const oppositeX = {
      "left": "right",
      "right": "left",
      "inset-left": "inset-right",
      "inset-right": "inset-left",
    };
    // Compute effective space for a given X value
    const spaceFor = (x) => {
      if (x === "left") {
        return spaceLeft - marginWithAnchor - marginWithContainer;
      }
      if (x === "inset-left") {
        return availableRight - anchorLeft - marginWithContainer;
      }
      if (x === "inset-right") {
        return anchorRight - availableLeft - marginWithContainer;
      }
      if (x === "right") {
        return spaceRight - marginWithAnchor - marginWithContainer;
      }
      return Infinity; // center
    };
    if (xIsFixed || activeX === "center") {
      finalX = activeX;
    } else if (!hasStoredX) {
      // Never positioned before — pick the best side from scratch.
      const preferred = positionX;
      const opposite = oppositeX[preferred];
      const preferredFits = spaceFor(preferred) >= elementWidth;
      const oppositeFits = spaceFor(opposite) >= elementWidth;
      if (preferredFits) {
        finalX = preferred;
      } else if (oppositeFits) {
        finalX = opposite;
      } else {
        const preferredMeetsRatio =
          spaceFor(preferred) / elementWidth >= MIN_CONTENT_VISIBILITY_RATIO;
        finalX = preferredMeetsRatio ? preferred : opposite;
      }
    } else {
      // Previously positioned — stay as long as current side meets minimum ratio
      const currentFitsEnough =
        spaceFor(activeX) / elementWidth >= MIN_CONTENT_VISIBILITY_RATIO;
      if (currentFitsEnough) {
        finalX = activeX;
      } else {
        // Only flip if the opposite side has more space — avoids oscillation
        // when neither side has enough room (both fail the ratio). Mirrors
        // the Y-axis branch above; missing here was the actual cause of a
        // real left/right flicker on a narrow viewport (neither side ever
        // "fits enough", so this branch ran on every reposition).
        const opposite = oppositeX[activeX];
        const oppositeHasMoreSpace = spaceFor(opposite) > spaceFor(activeX);
        finalX = oppositeHasMoreSpace ? opposite : activeX;
      }
    }
  }

  // Calculate horizontal position (viewport-relative)
  let elementPositionLeft;
  {
    if (finalX === "left") {
      elementPositionLeft =
        effectiveAnchorLeft - elementWidth - marginWithAnchor;
    } else if (finalX === "inset-left") {
      elementPositionLeft = effectiveAnchorLeft;
    } else if (finalX === "center") {
      // Complex logic handles wide anchors and container-edge snapping
      const anchorIsWiderThanAvailable = anchorWidth > availableWidth;
      if (anchorIsWiderThanAvailable) {
        const anchorLeftIsVisible = effectiveAnchorLeft >= availableLeft;
        const anchorRightIsVisible = effectiveAnchorRight <= availableRight;
        if (!anchorLeftIsVisible && anchorRightIsVisible) {
          const availableCenter = availableLeft + availableWidth / 2;
          const distanceFromRightEdge = availableRight - effectiveAnchorRight;
          elementPositionLeft =
            availableCenter - distanceFromRightEdge / 2 - elementWidth / 2;
        } else if (anchorLeftIsVisible && !anchorRightIsVisible) {
          const availableCenter = availableLeft + availableWidth / 2;
          const distanceFromLeftEdge = availableLeft - effectiveAnchorLeft;
          elementPositionLeft =
            availableCenter - distanceFromLeftEdge / 2 - elementWidth / 2;
        } else {
          elementPositionLeft =
            availableLeft + availableWidth / 2 - elementWidth / 2;
        }
      } else {
        elementPositionLeft =
          effectiveAnchorLeft +
          (effectiveAnchorRight - effectiveAnchorLeft) / 2 -
          elementWidth / 2;
        if (alignToContainerEdgeWhenAnchorNearEdge) {
          const effectiveAnchorWidth =
            effectiveAnchorRight - effectiveAnchorLeft;
          const elementIsWiderThanAnchor = elementWidth > effectiveAnchorWidth;
          const anchorIsNearContainerEdge =
            effectiveAnchorLeft - clampLeftBound <
            alignToContainerEdgeWhenAnchorNearEdge;
          if (elementIsWiderThanAnchor && anchorIsNearContainerEdge) {
            elementPositionLeft = clampLeftBound + minLeft;
          }
        }
      }
    } else if (finalX === "inset-right") {
      elementPositionLeft = effectiveAnchorRight - elementWidth;
    } else {
      // "right"
      elementPositionLeft = effectiveAnchorRight + marginWithAnchor;
    }
    // Constrain horizontal position to the available area's boundaries
    // (with marginWithContainer margin).
    if (elementPositionLeft < clampLeftBound + marginWithContainer) {
      elementPositionLeft = clampLeftBound + marginWithContainer;
    } else if (
      elementPositionLeft + elementWidth >
      clampRightBound - marginWithContainer
    ) {
      elementPositionLeft =
        clampRightBound - marginWithContainer - elementWidth;
    }
  }

  // Calculate vertical position (viewport-relative)
  let elementPositionTop;
  {
    if (finalY === "top") {
      // top is always anchorTop + insetTop - elementHeight - marginWithAnchor — max-height truncates if needed.
      const idealTop = anchorTop + insetTop - elementHeight - marginWithAnchor;
      elementPositionTop =
        idealTop < marginWithContainer ? marginWithContainer : idealTop;
    } else if (finalY === "inset-bottom") {
      const idealTop = anchorBottom - elementHeight;
      elementPositionTop =
        idealTop < marginWithContainer ? marginWithContainer : idealTop;
    } else if (finalY === "center") {
      elementPositionTop = anchorTop + anchorHeight / 2 - elementHeight / 2;
    } else if (finalY === "inset-top") {
      const idealTop = anchorTop;
      elementPositionTop =
        idealTop % 1 === 0 ? idealTop : Math.floor(idealTop) + 1;
    } else {
      // "bottom"
      // top is always anchorBottom - insetBottom + marginWithAnchor — max-height (via --container-position-remaining-height) truncates
      // the element height so it doesn't overflow the viewport bottom.
      const idealTop = anchorBottom - insetBottom + marginWithAnchor;
      elementPositionTop =
        idealTop % 1 === 0 ? idealTop : Math.floor(idealTop) + 1;
    }
    // Unlike the horizontal clamp above, there's normally no universal
    // vertical boundary clamp at all — "top"/"bottom" already clamp their
    // own idealTop inline, "inset-*"/"center" don't, and changing that
    // for every existing consumer (real-anchor "bottom" near the viewport
    // bottom relies on --container-position-remaining-height/max-height truncation instead of
    // repositioning) is out of scope here. Scoped strictly to the no-anchor
    // (container-docked) case, where it's new and safe: a container is
    // always meant to be respected on both axes.
    if (!hasValidAnchor) {
      if (elementPositionTop < availableTop + marginWithContainer) {
        elementPositionTop = availableTop + marginWithContainer;
      } else if (
        elementPositionTop + elementHeight >
        availableBottom - marginWithContainer
      ) {
        elementPositionTop =
          availableBottom - marginWithContainer - elementHeight;
      }
    }
  }

  // Persist resolved X/Y so subsequent calls start from here (avoids
  // flickering) — and so CSS consumers (e.g. Popover's "clip" animation,
  // which reads data-position-y-current to pick which edge to reveal from)
  // can rely on it always reflecting the current side, fixed or not. A fixed
  // axis is never read back from this attribute (xIsFixed/yIsFixed always
  // wins over the stored value above), so persisting it here is purely for
  // those outside readers, not for this function's own flip logic.
  element.setAttribute("data-position-x-current", finalX);
  element.setAttribute("data-position-y-current", finalY);

  // Convert the viewport-relative math above into whatever coordinate space
  // `element.style.top/left` actually needs. This is decided independently
  // of whether there's a real anchor: `element` might be `position:
  // absolute` relative to some container regardless (e.g. the custom
  // renderer in popover.jsx, which is always relative to its own
  // positioned ancestor whether or not it also has a real anchor) — that's
  // what `resolvedContainer` (explicit or auto-resolved above) communicates
  // even when `anchor` is also given. The container to convert into is
  // `resolvedContainer` when there's a real anchor, or (in the no-anchor
  // case) `effectiveAnchor` itself, since there the container *is* what's
  // being positioned against.
  const coordinateContainer = hasValidAnchor
    ? resolvedContainer
    : effectiveAnchor;
  let scrollLeft;
  let scrollTop;
  if (coordinateContainer && coordinateContainer !== document.documentElement) {
    // Reuse anchorRect/containerBorders when the coordinate container is
    // the same element already measured above (the no-anchor case);
    // otherwise (a real anchor positioned within a *different*, explicitly
    // given container) measure the container separately — the anchor's own
    // rect only matters for the positioning math above, not for this.
    const isSameAsEffectiveAnchor = coordinateContainer === effectiveAnchor;
    const coordinateRect = isSameAsEffectiveAnchor
      ? anchorRect
      : coordinateContainer.getBoundingClientRect();
    const coordinateBorders = isSameAsEffectiveAnchor
      ? containerBorders
      : getBorderSizes(coordinateContainer);
    scrollLeft =
      -coordinateRect.left -
      coordinateBorders.left +
      coordinateContainer.scrollLeft;
    scrollTop =
      -coordinateRect.top -
      coordinateBorders.top +
      coordinateContainer.scrollTop;
  } else {
    // No container to convert into (a plain real anchor, the common case
    // for Callout/Picker/Popover's own via-attribute renderer), or the
    // container is the viewport itself (Popover's via-attribute renderer
    // when docked, no real anchor) — either way, `element`'s own computed
    // `position` (fixed vs absolute, detected dynamically) decides whether
    // any scroll offset applies at all: none for position: fixed (already
    // viewport-relative — adding scroll would double-count it), the
    // document's own scroll for position: absolute (relative to the
    // initial containing block, i.e. document-relative) — including when
    // docked to the viewport, so the result lands at the visual center of
    // the viewport at its current scroll position.
    ({ scrollLeft, scrollTop } = getPositioningScrollOffset(element));
  }
  // visibleRectEffect recomputes this on every scroll tick, which is what
  // keeps it looking anchored as the page (or the container) scrolls
  // either way.
  const elementDocumentLeft = snapToPixel(elementPositionLeft + scrollLeft);
  const elementDocumentTop = snapToPixel(elementPositionTop + scrollTop);
  const anchorDocumentLeft = anchorLeft + scrollLeft;
  const anchorDocumentTop = anchorTop + scrollTop;
  const anchorDocumentRight = anchorRight + scrollLeft;
  const anchorDocumentBottom = anchorBottom + scrollTop;

  // For an overlap variant on y the element starts at the anchor edge (not
  // past it), so the usable space includes the anchor dimension (on x, see
  // effectiveSpaceLeft below).
  // marginWithAnchor (gap between anchor and element) and marginWithContainer are subtracted
  // so callers get the net usable space directly.
  const containerWidthAvailable = availableWidth - 2 * marginWithContainer;
  const containerHeightAvailable = availableHeight - 2 * marginWithContainer;
  // How far past each of its own edges `element` may still paint before
  // reaching the edge of the area it was placed in. What it puts outside that
  // area — an entry animation travelling in from beyond it, a shadow — can be
  // cut with these and nothing else: each floors at 0, so the cut lands on the
  // element's own edge at the closest and never inside its box, which is what
  // makes a value read one reposition late harmless rather than a bite taken
  // out of it. Measured here, before the coordinate conversion below:
  // elementPositionLeft/Top and availableLeft/Top share one space.
  const roomLeft = floorAtZero(elementPositionLeft - availableLeft);
  const roomTop = floorAtZero(elementPositionTop - availableTop);
  const roomRight = floorAtZero(
    availableRight - (elementPositionLeft + elementWidth),
  );
  const roomBottom = floorAtZero(
    availableBottom - (elementPositionTop + elementHeight),
  );
  // Docked to a container (no real anchor): the element is kept inside the
  // container's margin on BOTH sides — that is what the !hasValidAnchor clamp
  // above enforces — so what it has to work with is the container net of both.
  // The anchor-relative formulas below count the margin once, which is right
  // when the space really is bounded by the anchor on the other side, and
  // wrong here: it would let the far edge grow flush against the container.
  const effectiveSpaceAbove = !hasValidAnchor
    ? containerHeightAvailable
    : (finalY === "inset-bottom" ? spaceAbove + anchorHeight : spaceAbove) -
      (finalY === "top" ? marginWithAnchor : 0) -
      marginWithContainer;
  const effectiveSpaceBelow = !hasValidAnchor
    ? containerHeightAvailable
    : (finalY === "inset-top" ? spaceBelow + anchorHeight : spaceBelow) -
      (finalY === "bottom" ? marginWithAnchor : 0) -
      marginWithContainer;
  // Aligned with one of the anchor's own edges (inset-left/inset-right), the
  // element is only there by preference: wider than the room on that side, the
  // horizontal clamp above slides it along the container, and the anchor stays
  // in view all the same. Its width is capped by the container then, never by
  // that room, which would squeeze a form under a trigger at the end of a line
  // while the container holds it. Beside the anchor (left/right) the room is
  // the limit: sliding would cover the anchor.
  const effectiveSpaceLeft =
    !hasValidAnchor || finalX === "inset-right"
      ? containerWidthAvailable
      : spaceLeft -
        (finalX === "left" ? marginWithAnchor : 0) -
        marginWithContainer;
  const effectiveSpaceRight =
    !hasValidAnchor || finalX === "inset-left"
      ? containerWidthAvailable
      : spaceRight -
        (finalX === "right" ? marginWithAnchor : 0) -
        marginWithContainer;

  return {
    // Whether a real anchor actually ended up used — false when there's no
    // `anchor`, or it was rejected as too big.
    hasValidAnchor,
    // True only when `event` is a "resize" — see applyNewPosition's own
    // doc for why only resize-triggered repositions are meant to animate.
    shouldTransition: event?.type === "resize",
    positionX: finalX,
    positionY: finalY,
    left: elementDocumentLeft,
    top: elementDocumentTop,
    width: elementWidth,
    height: elementHeight,
    anchorLeft: anchorDocumentLeft,
    anchorTop: anchorDocumentTop,
    anchorRight: anchorDocumentRight,
    anchorBottom: anchorDocumentBottom,
    spaceLeft: effectiveSpaceLeft,
    spaceRight: effectiveSpaceRight,
    spaceAbove: effectiveSpaceAbove,
    spaceBelow: effectiveSpaceBelow,
    // What a centered axis has to work with: the whole container, net of the
    // margin kept on both sides. spaceLeft/spaceRight can't answer that — they
    // are measured from the anchor, which for a container-docked element is
    // the container itself, so they collapse to -marginWithContainer.
    containerWidthAvailable,
    containerHeightAvailable,
    roomLeft,
    roomTop,
    roomRight,
    roomBottom,
  };
};

const floorAtZero = (value) => (value < 0 ? 0 : value);

// Per-element bookkeeping for the currently in-flight, self-driven position
// transition, if any — see notifyPositionTransition's own doc for why this
// is animation-driven rather than listening for the browser's own
// transitionrun/transitionend: element -> { animation, endCallbacks }.
const pendingPositionTransitions = new WeakMap();

// Reads `cssVarName` off `element` (getComputedStyle, so it's whatever the
// cascade resolves to — a consumer can set it inline, in its own CSS rule,
// or not at all) and converts it to milliseconds: "0.25s" -> 250, "250ms" ->
// 250. Falls back to `fallbackMs` when unset/empty/unparsable, so a caller
// never has to declare the CSS var itself just to get a sane default
// duration — it only needs to when it actually wants to override it.
const parseTransitionDurationMs = (element, cssVarName, fallbackMs) => {
  const trimmed = getStyle(element, cssVarName).trim();
  if (!trimmed) {
    return fallbackMs;
  }
  if (trimmed.endsWith("ms")) {
    return parseFloat(trimmed);
  }
  if (trimmed.endsWith("s")) {
    return parseFloat(trimmed) * 1000;
  }
  const parsed = parseFloat(trimmed);
  return Number.isNaN(parsed) ? fallbackMs : parsed;
};

/**
 * Dispatches a single "navi_position_transition" event on `element`,
 * self-driven rather than confirmed by the browser's own `transitionrun` —
 * `applyNewPosition` calls this exactly when it knows it just started a
 * left/top `animation`, so there's nothing to wait for. transitionrun was
 * tried first and dropped: it reacts to *any* transition sharing the
 * element (a scale/opacity entrance would wrongly hide a descendant too),
 * and filtering by `propertyName` is unreliable (observed firing for "top"
 * instead of "left" in practice, despite the transition-property order).
 * A dedicated `Animation` sidesteps both.
 *
 * A descendant anchored inside `element` (see on_ancestor_events)
 * re-checks its own position every frame for as long as this animation
 * runs, instead of showing a stale position. `event.detail.onEnd(callback)`
 * is how it learns when the animation actually ends.
 *
 * A second reposition landing mid-animation cancels the pending one and
 * flushes its own registered callbacks immediately (same spirit as a real
 * `transitioncancel`), so nothing is left waiting on a superseded `onEnd`.
 * Every second reposition, animated or not — see
 * cancelPendingPositionTransition, which applyNewPosition calls on the path
 * that does not come through here.
 *
 * `commitStyles()` below is what the specified `translate` reads once the
 * active duration elapses, so it must only ever run while this animation is
 * still the current placement: it writes THIS animation's target, which a
 * placement landing after it has already superseded.
 */
const notifyPositionTransition = (element, animation) => {
  cancelPendingPositionTransition(element);
  const endCallbacks = [];
  dispatchCustomEvent(element, "navi_position_transition", {
    onEnd: (callback) => {
      endCallbacks.push(callback);
    },
  });
  const current = { animation, endCallbacks };
  pendingPositionTransitions.set(element, current);
  animation.finished
    .then(() => {
      if (pendingPositionTransitions.get(element) === current) {
        pendingPositionTransitions.delete(element);
      }
      try {
        animation.commitStyles();
      } catch {
        // Element no longer rendered (removed/hidden mid-animation) —
        // nothing to commit to, and left/top were already final anyway.
      }
      animation.cancel();
      for (const callback of endCallbacks) {
        callback();
      }
    })
    .catch(() => {
      // Cancelled by a subsequent reposition — already flushed above.
    });
};

/**
 * Ends the placement animation in flight on `element`, if any, and flushes what
 * was waiting on it — what a new placement owes the old one, whether or not it
 * animates itself.
 *
 * The non-animated case is the one worth naming: a placement that just writes
 * `translate` leaves an animation started a moment earlier running, and that
 * animation commits ITS target when it ends, on top of the value written since.
 * The box then lands where a viewport that no longer exists put it, and nothing
 * comes after to correct it — a phone opening its keyboard fires exactly this
 * sequence, an animated "resize" followed by focus/size deliveries that do not
 * animate.
 */
const cancelPendingPositionTransition = (element) => {
  const pending = pendingPositionTransitions.get(element);
  if (!pending) {
    return;
  }
  pendingPositionTransitions.delete(element);
  pending.animation.cancel();
  for (const callback of pending.endCallbacks) {
    callback();
  }
};

/**
 * Applies a `pickPositionRelativeTo` result to `element`, as a `translate`.
 *
 * The two halves of that contract, which a caller must honor:
 *
 * 1. `element` stays laid out at its containing block's own origin — its CSS
 *    must say `left: 0; top: 0` (and leave right/bottom `auto`). The computed
 *    `left`/`top` are then applied as a translate from there, which lands the
 *    box in exactly the same place `left: Npx` would have. The reason to go
 *    through a transform at all is the *measuring*: an out-of-flow box with a
 *    shrink-to-fit width can never be wider than "containing block width -
 *    left", so a box placed with `left` reports a width that depends on where
 *    it currently stands — and `pickPositionRelativeTo` decides which side to
 *    place it on from that very width. Feeding a placement back into the
 *    decision that produced it makes the element alternate sides forever, one
 *    flip per reposition. Laid out at the origin, the measured width only ever
 *    depends on the content and on the size caps below.
 * 2. The `translate` property belongs to this function alone. An animation on
 *    the same element uses `scale` (which composes: individual transform
 *    properties apply translate, then rotate, then scale, then `transform`, so
 *    a scale never rescales the placement) or `transform` — see popup_css.js,
 *    whose slide entrances translate through `transform` for that reason.
 *
 * The translate is set instantly (a scroll-triggered reposition should never
 * lag its target); when `shouldTransition` is set (a resize-triggered
 * reposition), the visual move is played out via `element.animate()` instead —
 * kept independent of Popover/Dialog/Callout's own opacity/scale/display CSS
 * transition on the same element, so neither can clobber the other (see
 * notifyPositionTransition's own doc for why a dedicated Animation over a
 * CSS one). Duration comes from `--popup-position-transition-duration`
 * (parseTransitionDurationMs), falling back to 180ms unset.
 * Dispatches navi_position_transition when it starts such an animation, and
 * navi_position_change unconditionally — every caller (Dialog, Popover,
 * Callout) wants both, so a descendant anchored inside `element` can always
 * recheck its own position whenever `element` moves.
 */
export const applyNewPosition = (
  element,
  {
    left,
    top,
    shouldTransition,
    positionX,
    positionY,
    spaceLeft,
    spaceRight,
    spaceAbove,
    spaceBelow,
    containerWidthAvailable,
    containerHeightAvailable,
    roomLeft,
    roomTop,
    roomRight,
    roomBottom,
  },
) => {
  // Published for whoever has to cut what the element paints outside the area
  // it was placed in — see pickPositionRelativeTo for what the four numbers
  // are, and popup_css.js (@jsenv/navi) for the entry animation that reads
  // them.
  element.style.setProperty("--container-position-room-top", `${roomTop}px`);
  element.style.setProperty(
    "--container-position-room-right",
    `${roomRight}px`,
  );
  element.style.setProperty(
    "--container-position-room-bottom",
    `${roomBottom}px`,
  );
  element.style.setProperty("--container-position-room-left", `${roomLeft}px`);
  // A centered axis is published too, from the container's own extent: leaving
  // the property unset lets the consumer's size cap fall back to its viewport
  // default, which overflows any container smaller than the viewport (a
  // dialog/popover confined to a positioned ancestor). It stays a "remaining
  // space" either way — docked: what is left on that side, centered (or, on x,
  // aligned with an anchor edge, see pickPositionRelativeTo): the whole
  // container minus its margins.
  if (positionY === "top" || positionY === "inset-bottom") {
    element.style.setProperty(
      "--container-position-remaining-height",
      `${spaceAbove}px`,
    );
  } else if (positionY === "bottom" || positionY === "inset-top") {
    element.style.setProperty(
      "--container-position-remaining-height",
      `${spaceBelow}px`,
    );
  } else if (containerHeightAvailable === undefined) {
    element.style.removeProperty("--container-position-remaining-height");
  } else {
    element.style.setProperty(
      "--container-position-remaining-height",
      `${containerHeightAvailable}px`,
    );
  }
  if (positionX === "left" || positionX === "inset-right") {
    element.style.setProperty(
      "--container-position-remaining-width",
      `${spaceLeft}px`,
    );
  } else if (positionX === "right" || positionX === "inset-left") {
    element.style.setProperty(
      "--container-position-remaining-width",
      `${spaceRight}px`,
    );
  } else if (containerWidthAvailable === undefined) {
    element.style.removeProperty("--container-position-remaining-width");
  } else {
    element.style.setProperty(
      "--container-position-remaining-width",
      `${containerWidthAvailable}px`,
    );
  }

  // A single implicit keyframe turned out not to work here: the WAAPI
  // "neutral" start keyframe isn't frozen at `animate()` call time, it's
  // resolved from the underlying value when the animation is first
  // *sampled* (the next frame) — by then `element.style.translate` below
  // has already been overwritten with the new target, so start === end and
  // nothing visibly moves (observed as the dialog just jumping). Reading
  // the previous value ourselves, before overwriting it, and passing both
  // keyframes explicitly sidesteps that entirely.
  const previousTranslate = parseTranslate(element.style.translate);
  const previousLeft = previousTranslate ? previousTranslate.x : left;
  const previousTop = previousTranslate ? previousTranslate.y : top;
  if (shouldTransition) {
    const animation = element.animate(
      [
        { translate: `${previousLeft}px ${previousTop}px` },
        { translate: `${left}px ${top}px` },
      ],
      {
        duration: parseTransitionDurationMs(
          element,
          "--popup-position-transition-duration",
          250,
        ),
        easing: "ease",
      },
    );
    notifyPositionTransition(element, animation);
  } else {
    cancelPendingPositionTransition(element);
  }
  // The specified translate is set to its final target right away,
  // regardless of `shouldTransition` — the animation above only plays the
  // visual move from the old position, it never becomes the actual
  // specified style (see notifyPositionTransition's own commitStyles for
  // why that matters once it ends).
  element.style.translate = `${left}px ${top}px`;
  dispatchCustomEvent(element, "navi_position_change");
};

// "42px 100px" as { x, y }. Anything else — unset, "none", a single-value
// shorthand — reads as "never placed yet" (null), so a first placement has no
// stale point to be animated from.
const parseTranslate = (translate) => {
  if (!translate) {
    return null;
  }
  const [x, y] = translate.split(" ");
  const xNumber = parseFloat(x);
  const yNumber = parseFloat(y);
  if (Number.isNaN(xNumber) || Number.isNaN(yNumber)) {
    return null;
  }
  return { x: xNumber, y: yNumber };
};

// An observed element is left out of its ResizeObserver while a check runs
// (what the check moves would otherwise call it again), and observed again
// once the check is over — on the next frame, never in this one: a check runs
// from inside the frame's ResizeObserver deliveries, and an element observed
// anew there is delivered after the browser gathered them, which it reports
// as "ResizeObserver loop completed with undelivered notifications". The first
// notification of the new observation is compared with the last measure, so a
// size change during that frame is still caught.
// Not observed again at all while an ancestor is closed (see
// pauseResizeWatching/resumeResizeWatching): resuming is what observes it then.
const createWatchAfterCheck = (resizeObserver, element, { isPaused }) => {
  let frame = null;
  const cancel = () => {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };
  const watchAfterCheck = () => {
    cancel();
    resizeObserver.unobserve(element);
    return () => {
      frame = requestAnimationFrame(() => {
        frame = null;
        if (!isPaused()) {
          resizeObserver.observe(element);
        }
      });
    };
  };
  watchAfterCheck.cancel = cancel;
  return watchAfterCheck;
};
