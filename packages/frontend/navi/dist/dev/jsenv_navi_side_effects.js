import { getVirtualKeyboardOverlayHeight, subscribeWindowResizeSettled, subscribeVisualViewportResizeSettled, setPlacementViewportInsets } from "@jsenv/dom";
import { signal, computed, effect } from "@preact/signals";

const installImportMetaCssBuild = (importMeta) => {
  const IMPORT_META_CSS_BUILD = "jsenv_import_meta_css_build";

  if (importMeta.css === IMPORT_META_CSS_BUILD) {
    return;
  }

  const stylesheetMap = new Map();
  const adopt = (url, value) => {
    const stylesheet = new CSSStyleSheet({ baseUrl: importMeta.url });
    stylesheet.replaceSync(value);
    stylesheetMap.set(url, stylesheet);
    document.adoptedStyleSheets.push(stylesheet);
  };
  const update = (url, value) => {
    stylesheetMap.get(url).replaceSync(value);
  };
  const remove = (url) => {
    const stylesheet = stylesheetMap.get(url);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (s) => s !== stylesheet,
    );
    stylesheetMap.delete(url);
  };

  const currentCssSourceMap = new Map();
  Object.defineProperty(importMeta, "css", {
    configurable: true,
    get() {
      return IMPORT_META_CSS_BUILD;
    },
    set([value, url]) {
      if (value === undefined) {
        if (stylesheetMap.has(url)) {
          remove(url);
          currentCssSourceMap.delete(url);
        }
        return;
      }
      if (!stylesheetMap.has(url)) {
        adopt(url, value);
        currentCssSourceMap.set(url, value);
      } else if (currentCssSourceMap.get(url) !== value) {
        update(url, value);
        currentCssSourceMap.set(url, value);
      }
    },
  });
};

const windowWidthSignal = signal(window.innerWidth);
const windowHeightSignal = signal(window.innerHeight);

// Debounced (not a raw "resize" listener) — see window_size.js's own
// module comment: mobile fires a transient "resize" when the browser's own
// UI chrome (address bar, etc.) briefly shows/hides, and this needs to settle
// on the same tick as Popover/Dialog's own repositioning, or one flickers a
// moment out of sync with the others.
subscribeWindowResizeSettled(() => {
  windowWidthSignal.value = window.innerWidth;
  windowHeightSignal.value = window.innerHeight;
});

// Visual viewport dimensions — update when the virtual keyboard opens/closes or
// when the browser UI (address bar) shows/hides.
// When visualViewport is not available, derived from window signals so they
// stay live without any extra listeners.
const vv = window.visualViewport;
const visualViewportWidthSignal = vv
  ? signal(vv.width)
  : computed(() => windowWidthSignal.value);
const visualViewportHeightSignal = vv
  ? signal(vv.height)
  : computed(() => windowHeightSignal.value);

if (vv) {
  const update = () => {
    visualViewportWidthSignal.value = vv.width;
    visualViewportHeightSignal.value = vv.height;
  };
  // The two directions are not equally trustworthy, and treating them alike is
  // what makes one of the two bugs unavoidable.
  //
  // SMALLER is believed at once. Something now covers the screen, and what is
  // sized against these numbers — the dialog/popover ceilings, through
  // --navi-vvh (navi_css_vars.js) — has to answer the smaller screen in the
  // same frame the placement does. The placement reads the viewport live (see
  // getVisibleViewportRect in @jsenv/dom), so a ceiling arriving a debounce
  // later means a box sized for a screen that is gone, placed in the one that
  // replaced it.
  //
  // BIGGER waits for the resize to settle, because growing back is the reading
  // a mobile browser lies about: going straight from one field to the next
  // fires a blur/focus pair that briefly reports the full height again, with
  // the keyboard never having left. Believed, it flicks every popup back to
  // full height and down again between two taps — the "two inputs" case in
  // Dialog's own demo. Nothing is lost by waiting: a keyboard that really left
  // stays gone, and the settled event lands 100ms later.
  vv.addEventListener("resize", () => {
    if (
      vv.width < visualViewportWidthSignal.peek() ||
      vv.height < visualViewportHeightSignal.peek()
    ) {
      update();
    }
  });
  subscribeVisualViewportResizeSettled(update);
  vv.addEventListener("scroll", update);
}

// The app's own screen: the visual viewport minus the bands --navi-app-inset-*
// describes (see safe_area.js, and navi_css_vars.js, which derives
// --navi-app-width/--navi-app-height from the same bands in CSS). Anything
// escaping normal flow is sized and placed against this rather than the
// viewport: an app that simulates a handheld screen keeps that width even for
// what paints on top of it.
//
// The bands are read back from CSS rather than worked out again here: a JS
// copy of the formula is the one that goes stale, and it only knows the
// centered bands --navi-app-max-width/height produce, not the uneven ones an
// app writes directly. They are registered as lengths (safe_area.js), so they
// compute to pixels whatever unit they were declared in. Read on the spot
// rather than cached in a signal: the callers are a popup resolving its margin
// and placing itself, which already read far more of the DOM than this, and
// nothing then has to be invalidated when the value changes.
const readAppInsets = () => readInsets("--navi-app-inset");
const readInsets = (prefix, element = document.documentElement) => {
  const computedStyle = getComputedStyle(element);
  return {
    top: readInset(computedStyle, prefix, "top"),
    right: readInset(computedStyle, prefix, "right"),
    bottom: readInset(computedStyle, prefix, "bottom"),
    left: readInset(computedStyle, prefix, "left"),
  };
};
const readInset = (computedStyle, prefix, side) => {
  const value = parseFloat(computedStyle.getPropertyValue(`${prefix}-${side}`));
  // A browser that cannot register a custom property hands back the calc()
  // it was written as: JS then answers for the whole viewport.
  return Number.isFinite(value) ? value : 0;
};
const getAppWidth = () => {
  const { left, right } = readAppInsets();
  return visualViewportWidthSignal.value - left - right;
};
// Handed to @jsenv/dom (setPlacementViewportInsets, wired in navi_css_vars.js)
// so placement keeps to the same rectangle the CSS size caps describe. The
// keyboard is taken back off the bottom band: --navi-app-inset-bottom counts
// it, and the placement viewport already subtracts it (see
// getVisibleViewportRect in @jsenv/dom's visible_rect.js), so it would count
// twice.
const getAppInsets = () => {
  const insets = readAppInsets();
  insets.bottom -= getVirtualKeyboardOverlayHeight();
  return insets;
};
// The same for the safe area (--navi-safe-area-inset-*: the app's screen less
// its fixed bars and the device's own bands), for a popup that keeps clear of
// the bars rather than covering them. The keyboard comes off for the same
// reason: the safe area's bottom band counts it through the app's. Read on the
// element placed: inside a modal dialog the band leaves the bars out (see
// safe_area.js).
const getSafeAreaInsets = (element) => {
  const insets = readInsets("--navi-safe-area-inset", element);
  insets.bottom -= getVirtualKeyboardOverlayHeight();
  return insets;
};
// The keyboard stays in: this is --navi-app-height, which the ceilings are
// sized against, read in JS.
const getAppHeight = () => {
  const { top, bottom } = readAppInsets();
  const height = visualViewportHeightSignal.value - top - bottom;
  if (height < 0) {
    return 0;
  }
  return height;
};

// Whether the screen behaves as a touch screen: a finger rather than a mouse,
// and a platform for which focusing an element may raise a keyboard or draw
// chrome over it. A touch screen is not a size: a narrow desktop window is
// still a mouse, and a large tablet is still a finger — so anything sized for
// the on-screen keyboard must key off this, never off windowWidthSignal. Thumb
// reach needs both, which is what smallTouchScreenSignal below answers.
//
// `pointer: coarse` answers unless the app said otherwise (setTouchScreen):
// an iPhone app running on an Apple-silicon Mac has a mouse, yet iOS still
// draws what it focuses as on the phone. Once the app has answered, the media
// query's changes are not followed — the app knows what the query cannot see.
const coarsePointerQuery = window.matchMedia
  ? window.matchMedia("(pointer: coarse)")
  : null;
const coarsePointerSignal = signal(
  coarsePointerQuery ? coarsePointerQuery.matches : false,
);
if (coarsePointerQuery) {
  coarsePointerQuery.addEventListener("change", () => {
    coarsePointerSignal.value = coarsePointerQuery.matches;
  });
}
const touchScreenDeclaredSignal = signal(undefined);
const touchScreenSignal = computed(() => {
  const declared = touchScreenDeclaredSignal.value;
  const coarsePointer = coarsePointerSignal.value;
  if (declared !== undefined) {
    return declared;
  }
  return coarsePointer;
});
/**
 * Says whether the screen behaves as a touch screen, in place of
 * `pointer: coarse`. For an app that knows better than the media query: an
 * iPhone app on an Apple-silicon Mac (iOS runs it with a mouse, and still draws
 * a focused element as on the phone).
 *
 * It decides what an arrival focuses (docs/autofocus.md) and, with the
 * screen's shape, whether a dialog docks as a sheet (`smallTouchScreenSignal`).
 * CSS `@media (pointer: coarse)` rules keep following the real pointer: they
 * size targets for its precision.
 *
 * Call it once, before the first render, so nothing renders for the other
 * answer first.
 *
 * @param {boolean} value
 */
const setTouchScreen = (value) => {
  touchScreenDeclaredSignal.value = value;
};

// Whether the screen is one a bottom sheet actually suits: a finger *and* a
// screen whose bottom edge stays where the thumb already is. Touch alone is not
// enough — a tall touch screen (a tablet, a kiosk panel) docks a sheet a whole
// screen away from where the finger just tapped, which is worse than the
// centered box it replaced.
//
// A phone is recognized by its SHAPE, not by a box of maximum dimensions: what
// makes the bottom edge reachable is holding a narrow slab, and phones keep
// growing along their long side (20:9, 21:9) while staying just as narrow. So
// each orientation is answered on the short side plus the elongation:
// - upright: narrow enough to be held in one hand, and taller than it is wide.
//   Its height is deliberately unbounded — a very tall narrow screen is the
//   case a bottom sheet is most for, not the case to exclude.
// - on its side: short enough that the bottom edge is a thumb away whatever the
//   width, and wider than it is tall.
// A tablet fails both: it is too wide upright, and too tall on its side — the
// smallest one already starts around 740 CSS px on its short side, and the
// bound below leaves that gap deliberately wide rather than cutting close to
// the largest phone.
//
// Read off window, not visualViewport: the virtual keyboard shrinks the visual
// viewport while the user types, and a dialog must not undock mid-interaction
// because a keyboard opened under it.
const HANDHELD_MAX_SHORT_SIDE = 600;
// Enough elongation to tell a slab from a square-ish panel; a phone is well
// past it (1.7 and up) in either orientation.
const HANDHELD_MIN_RATIO = 1.2;
const smallTouchScreenSignal = computed(() => {
  if (!touchScreenSignal.value) {
    return false;
  }
  const width = windowWidthSignal.value;
  const height = windowHeightSignal.value;
  if (width <= HANDHELD_MAX_SHORT_SIDE) {
    return height >= width * HANDHELD_MIN_RATIO;
  }
  if (height <= HANDHELD_MAX_SHORT_SIDE) {
    return width >= height * HANDHELD_MIN_RATIO;
  }
  return false;
});

installImportMetaCssBuild(import.meta);

/**
 * The part of the window an app actually has, in two levels.
 *
 * Two, and not one, for a reason worth stating up front: a fixed bar is one of
 * the things that reduce the free region, so it cannot ALSO be placed against
 * that region — it would push itself off the edge it is pinned to. What is
 * anchored and what is anchored-inside are two different rectangles.
 *
 * 1. `--navi-app-inset-{top,right,bottom,left}` — from the window's edges to
 *    the app's own rectangle. Whatever is pinned to an edge (a fixed bar, a
 *    side panel, a popup aimed at a corner) is pinned to THAT, so an app
 *    pretending to be a 600px handheld inside a 1500px window stays one
 *    rectangle instead of a column with its furniture spread across the glass.
 *
 * 2. `--navi-safe-area-inset-{top,right,bottom,left}` — from the window's edges
 *    to the band left free INSIDE that rectangle. Whatever flows, scrolls, or
 *    gets painted keeps to it.
 *
 * Level 2 gathers what takes an edge: the device's own notch
 * (`env(safe-area-inset-*)`, which is the browser's version of this very idea)
 * and the fixed bars (fixed_bar_space.js, the one slot per edge — something
 * else covering an edge is published by being drawn as a FixedBar). That is
 * the point of naming it at all — a component that must stay clear of what
 * covers the screen reads ONE set of numbers, and never has to learn what is
 * covering it.
 *
 * `max()` between the notch and the bars rather than a sum: a bar pinned to an
 * edge already reaches under the notch and counts it in its own size (see
 * fixed_bar.jsx), so adding both would reserve it twice.
 *
 * JS placement answers to the level-1 rectangle too: getAppInsets
 * (layout/responsive.js) reads these same bands back off the computed style,
 * and hands them to pickPositionRelativeTo via setPlacementViewportInsets (see
 * navi_css_vars.js). A Popover with container="safe-area" is placed in level 2
 * instead (getSafeAreaInsets, passed per placement), read on the popover
 * itself: a modal dialog redeclares level 2 for what it holds.
 */

const SAFE_AREA_CSS = /* css */ `@property --navi-app-inset-top {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-app-inset-right {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-app-inset-bottom {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-app-inset-left {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-safe-area-inset-top {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-safe-area-inset-right {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-safe-area-inset-bottom {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-safe-area-inset-left {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@property --navi-free-band-height {
  syntax: "<length>";
  inherits: true;
  initial-value: 0;
}

@layer navi {
  :root {
    --navi-fixed-bar-space-top: 0px;
    --navi-fixed-bar-space-right: 0px;
    --navi-fixed-bar-space-bottom: 0px;
    --navi-fixed-bar-space-left: 0px;
    --navi-keyboard-inset-bottom: env(keyboard-inset-height, 0px);
    --navi-keyboard-strip-allowance: min(var(--navi-keyboard-inset-bottom),
        64px);
    --navi-app-inset-top: max(0px,
        (var(--navi-vvh) - var(--navi-app-max-height, var(--navi-vvh))) / 2);
    --navi-app-inset-bottom: calc(var(--navi-app-inset-top) + var(--navi-keyboard-inset-bottom));
    --navi-app-inset-left: max(0px,
        (var(--navi-vvw) - var(--navi-app-max-width, var(--navi-vvw))) / 2);
    --navi-app-inset-right: var(--navi-app-inset-left);
    --navi-safe-area-inset-top: calc(var(--navi-app-inset-top) +
          max(env(safe-area-inset-top), var(--navi-fixed-bar-space-top)));
    --navi-safe-area-inset-right: calc(var(--navi-app-inset-right) +
          max(env(safe-area-inset-right), var(--navi-fixed-bar-space-right)));
    --navi-safe-area-inset-bottom: calc(var(--navi-app-inset-bottom) +
          max(env(safe-area-inset-bottom), var(--navi-fixed-bar-space-bottom)));
    --navi-safe-area-inset-left: calc(var(--navi-app-inset-left) +
          max(env(safe-area-inset-left), var(--navi-fixed-bar-space-left)));
    --navi-free-band-height: calc(100dvh - var(--navi-safe-area-inset-top) - max(var(--navi-safe-area-inset-bottom),
            100dvh - var(--navi-vvh)) - var(--navi-transition-cover-top, 0px) - var(--navi-transition-cover-bottom, 0px));
    scroll-padding-top: var(--navi-safe-area-inset-top);
    scroll-padding-right: var(--navi-safe-area-inset-right);
    scroll-padding-bottom: calc(var(--navi-safe-area-inset-bottom) +
          var(--navi-keyboard-strip-allowance));
    scroll-padding-left: var(--navi-safe-area-inset-left);
  }

  [data-navi-safe-area] {
    padding-top: var(--navi-safe-area-inset-top);
    padding-right: var(--navi-safe-area-inset-right);
    padding-bottom: calc(var(--navi-safe-area-inset-bottom) +
          var(--navi-keyboard-strip-allowance));
    padding-left: var(--navi-safe-area-inset-left);
    scroll-padding-top: var(--navi-safe-area-inset-top);
    scroll-padding-right: var(--navi-safe-area-inset-right);
    scroll-padding-bottom: calc(var(--navi-safe-area-inset-bottom) +
          var(--navi-keyboard-strip-allowance));
    scroll-padding-left: var(--navi-safe-area-inset-left);
  }

  .navi_dialog:modal {
    --navi-safe-area-inset-top: calc(var(--navi-app-inset-top) + env(safe-area-inset-top, 0px));
    --navi-safe-area-inset-right: calc(var(--navi-app-inset-right) + env(safe-area-inset-right, 0px));
    --navi-safe-area-inset-bottom: calc(var(--navi-app-inset-bottom) + env(safe-area-inset-bottom, 0px));
    --navi-safe-area-inset-left: calc(var(--navi-app-inset-left) + env(safe-area-inset-left, 0px));
    --navi-free-band-height: calc(100dvh - var(--navi-safe-area-inset-top) - max(var(--navi-safe-area-inset-bottom),
            100dvh - var(--navi-vvh)));
  }

  :root[data-navi-keyboard-overlay]:not(:has([data-navi-safe-area])):after {
    height: calc(var(--navi-keyboard-inset-bottom) + var(--navi-keyboard-strip-allowance));
    content: "";
    display: block;
  }
}
`;
import.meta.css = [SAFE_AREA_CSS, "@jsenv/navi/src/layout/safe_area.js"];

installImportMetaCssBuild(import.meta);

const button = document.createElement("button");
button.style.display = "none";
document.body.appendChild(button);
const computedStyle = getComputedStyle(button);
const controlDefaultFontFamily = computedStyle.fontFamily;
const controlDefaultFontSize = computedStyle.fontSize;
document.body.removeChild(button);

const css = /* css */ `@layer navi {
  :root {
    --navi-vvw: 100dvw;
    --navi-vvh: 100dvh;
    --navi-app-width: calc(var(--navi-vvw) - var(--navi-app-inset-left) - var(--navi-app-inset-right));
    --navi-app-height: calc(var(--navi-vvh) - var(--navi-app-inset-top) - var(--navi-app-inset-bottom));
    --navi-focus-outline-width: 2px;
    --navi-focus-outline-color: light-dark(#4476ff, #3b82f6);
    --navi-loader-color: light-dark(#355fcc, #3b82f6);
    -webkit-tap-highlight-color: var(--navi-tap-highlight-color);
    --navi-tap-highlight-color: transparent;
    --navi-control-font-size: ${controlDefaultFontSize};
    --navi-control-border-radius: 2px;
    --navi-checkbox-border-radius: min(var(--navi-control-border-radius),
        .25em);
    --navi-control-accent-color: light-dark(#1875ff, #3b82f6);
    --navi-control-border-width: 1px;
    --navi-control-border-color: light-dark(#767676, #8e8e93);
    --navi-control-padding-x-default: 2px;
    --navi-control-padding-y-default: 1px;
    --navi-button-padding-x-default: 6px;
    --navi-button-padding-y-default: 1px;
    --navi-button-background-color: light-dark(#f3f4f6, #2d3748);
    --navi-callout-success-color: #4caf50;
    --navi-callout-info-color: #2196f3;
    --navi-callout-warning-color: #ff9800;
    --navi-callout-error-color: #f44336;
    --navi-callout-neutral-color: var(--navi-control-border-color);
    --navi-list-item-padding-x-default: 4px;
    --navi-list-item-padding-y-default: 1px;
    --navi-picker-padding-x-default: var(--navi-control-padding-x-default);
    --navi-picker-padding-y-default: var(--navi-control-padding-y-default);
    --navi-popup-border-radius: 8px;
    --navi-popup-border-color: light-dark(#d0d0d0, #3b3b3b);
    --navi-popup-box-shadow: 0 4px 8px #00000014, 0 12px 40px #00000038;
    --navi-popup-background-color: var(--navi-surface-color);
    --navi-popup-color: var(--navi-surface-text-color);
    --navi-backdrop-close-background: #00000014;
    --navi-backdrop-close-backdrop-filter: none;
    --navi-backdrop-discrete-background: #00000005;
    --navi-backdrop-discrete-backdrop-filter: none;
    --navi-backdrop-capture-background: #ffffff14;
    --navi-backdrop-capture-backdrop-filter: blur(30px) saturate(180%);
    --navi-backdrop-lift-background: #060a14e0;
    --navi-backdrop-lift-backdrop-filter: blur(4px);
    --navi-popup-theme-color: auto;
    --navi-link-color: #00e;
    --navi-link-color-pressed: red;
    --navi-link-current-indicator-color: #cd3425;
    --navi-selection-border-color: #0078d4;
    --navi-selection-background-color: #eaf1fd;
    --navi-accent-color: #031e3c;
    --navi-surface-color: light-dark(#fff, #1c1c1e);
    --navi-surface-text-color: CanvasText;
    --navi-chrome-color: color-mix(in srgb,
        var(--navi-surface-color) 94%,
        var(--navi-color-dark));
    --navi-separator-color-default: #d1d9e0;
    --navi-color-white: white;
    --navi-color-dark: #373c45;
    --navi-info-color-light: #eaf6fc;
    --navi-info-color: #376cc2;
    --navi-success-color-light: #ecf9ef;
    --navi-success-color: #50c464;
    --navi-warning-color-light: #fdf6e3;
    --navi-warning-color: #f19c05;
    --navi-error-color-light: #fcebed;
    --navi-error-color: #eb364b;
    --navi-xxs: .125em;
    --navi-xs: .25em;
    --navi-s: .5em;
    --navi-m: 1em;
    --navi-l: 1.5em;
    --navi-xl: 2em;
    --navi-xxl: 3em;
    --navi-typo-xxs: .625rem;
    --navi-typo-xs: .75rem;
    --navi-typo-s: .875rem;
    --navi-typo-m: 1rem;
    --navi-typo-l: 1.125rem;
    --navi-typo-xl: 1.25rem;
    --navi-typo-xxl: 1.5rem;
    --navi-line-height: 1.25;
    font-family: ${controlDefaultFontFamily};
    line-height: var(--navi-line-height);
    --navi-control-line-height: round(calc(var(--navi-line-height) * 1em),
        1px);
    --navi-color-secondary-mix: 80%;
    --navi-color-emphasis-mix: 50%;
    --navi-color-discrete-mix: 60%;
    --navi-color-hint-mix: 25%;
    --navi-color-primary: var(--navi-surface-text-color);
    --navi-placeholder-color: var(--navi-color-discrete);
    --navi-placeholder-font-weight: initial;
    --navi-placeholder-font-style: normal;
    --navi-placeholder-font-size: 1em;
  }

  .navi_popover, .navi_dialog, .navi_callout {
    --navi-color-primary: var(--navi-popup-color);
  }

  :root, .navi_popover, .navi_dialog, .navi_callout {
    --navi-color-secondary: color-mix(in srgb,
        currentColor var(--navi-color-secondary-mix),
        transparent);
    --navi-color-emphasis: color-mix(in srgb,
        currentColor var(--navi-color-emphasis-mix),
        black);
    --navi-color-discrete: color-mix(in srgb,
        currentColor var(--navi-color-discrete-mix),
        transparent);
    --navi-color-hint: color-mix(in srgb,
        currentColor var(--navi-color-hint-mix),
        transparent);
  }
}

input[navi-visually-hidden], button[navi-visually-hidden], div[navi-visually-hidden] {
  z-index: -1;
  white-space: nowrap;
  clip-path: inset(50%);
  appearance: none;
  border: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  position: absolute;
  top: 0;
  left: 0;
  overflow: hidden;

  &[navi-debug] {
    clip-path: none;
    appearance: auto;
    width: auto;
    height: auto;
    margin: 0;
    position: static;
  }
}
`;
import.meta.css = [css, "@jsenv/navi/src/navi_css_vars.js"];

effect(() => {
  document.documentElement.style.setProperty(
    "--navi-vvw",
    `${visualViewportWidthSignal.value}px`,
  );
  document.documentElement.style.setProperty(
    "--navi-vvh",
    `${visualViewportHeightSignal.value}px`,
  );
});

// Placement follows the same rectangle the size caps above describe: the JS
// that positions popups (pickPositionRelativeTo in @jsenv/dom) computes
// against the visual viewport narrowed by the app's own bands, so a dialog
// centers on the app column and a side panel docks flush against the app's
// edge rather than the window's. Here rather than in each component: it is
// one decision about the whole window, and this is the module that makes
// those.
setPlacementViewportInsets(getAppInsets);

export { getAppHeight, getAppWidth, getSafeAreaInsets, installImportMetaCssBuild, setTouchScreen, smallTouchScreenSignal, touchScreenSignal, visualViewportHeightSignal, visualViewportWidthSignal, windowHeightSignal, windowWidthSignal };
//# sourceMappingURL=jsenv_navi_side_effects.js.map
