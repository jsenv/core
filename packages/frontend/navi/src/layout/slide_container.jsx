/**
 * Slides that replace one another inside one box.
 *
 * Every slide sits in the same grid cell, so the box measures itself on the
 * LARGEST of them and nothing resizes as one moves through them; a slide
 * travels by exactly one box, so a short one and a tall one move the same
 * distance.
 *
 * `layout` says where the slides are: a word for a line, or a map of named
 * areas spelled like grid-template-areas (the grammar is in the JSDoc). One
 * place to read the shape, drawn as it looks; a slide only says which area it
 * is, so moving a screen is an edit to the map and nothing else. There is no
 * "grid" keyword, because a grid without names says nothing — the map IS the
 * grid. A word is the map one would have drawn for a line, so it is drawn here
 * and everything below only ever knows about maps.
 *
 * Rows of different lengths are not a map, and there is no "rows" layout for
 * them on purpose. A column of rows (levels, and the titles of each) is a
 * container in each slide of a column, all bound to one signal: what a row
 * holds besides its slides — its header — stays still while the row travels
 * and leaves with it when the column does, which one map cannot draw, and the
 * short rows of a map are holes. The containers share the state through the
 * DOM (data-slide-shares-state): the holder reads which of its slides holds
 * the area the state names, and where the container inside the slide it
 * arrives at stands.
 *
 * A travel is ONE BOX long, whatever the distance between the two slides on the
 * map: the slide arriving is placed next to the one being left for the duration
 * and put back where the map says afterwards, so a tab bar jumping from the
 * first tab to the last shows those two and nothing else. Nobody wants to watch
 * the slides in between fly past — least of all in a tab bar, where they are
 * not a road one travels but places one goes straight to.
 *
 * A hand is the browser's: this box is a scroller with one snap point per slide,
 * so a touch, a trackpad and a wheel are followed on the compositor and read by
 * what knows what the page cannot be told (a notch from a trackpad, the end of a
 * stroke from its momentum). Nothing is interpreted here. What is left to do is
 * read where the row stands and when it has come to rest (native_row_scroll.js),
 * and the slide it rests on becomes the current one. A mouse does not drag: it
 * never scrolls anything on the web either.
 *
 * One stroke moves one slide at most, so the row is the slide on screen and its
 * neighbours. The others are taken off it at rest (writeRowAtRest), and a fling
 * stops at its end whatever its speed. `scroll-snap-stop: always` cannot do it:
 * Chrome counts it from where the row stands 50 to 95ms after the lift, and a
 * fast fling is past the slide by then. Far slides losing only their snap points
 * cannot either: the fling runs past the neighbour and comes back. Taken off at
 * the touch rather than at rest, they are still on the row when the fling
 * starts. A second stroke landing while the first still snaps moves one slide
 * from where the first goes (reachFromHeading).
 *
 * A stroke that turns back has the slide it set off from in the middle of the
 * row, with nothing but that stop to hold it there. So it is not left to its
 * momentum: the row is brought back to that slide (headNativeRow).
 *
 * So there are two movements and they do not share a mechanism. A hand scrolls.
 * A travel asked for (a tab, a key, a command, a state) plays over the track in
 * `duration` while the scroll position stands still, and the position is written
 * in one go when it lands: the browser's own smooth scroll has no duration to
 * ask for and would fly past every slide in between.
 *
 * The slides live INSIDE the box, which is what makes this work for a popup: a
 * dialog and a popover are both promoted to the browser's top layer, so no
 * container of ours could ever hold two of them side by side and translate the
 * pair. One popup holding slides of its own contents has no such problem — and
 * it is the same component in the document, in a dialog or in a popover.
 *
 * Padding belongs on the SLIDE, never on this box nor on anything above it.
 * Overflow clips at the PADDING edge, so a padding given to the container is a
 * band the clipping does not cover: a slide travelling through it is seen there
 * before it has reached the frame. And a padding above the slides does not
 * travel — the two contents crossing each other pass with nothing between them,
 * each flush against the other, instead of arriving already inset. Put on the
 * slide, the inset moves with what it insets, and a travel shows two paddings'
 * worth of gutter between the two.
 *
 * What SCROLLS is the slide too, and for the same reason read the other way
 * round: the box is as big as its largest slide, so a scroller placed above the
 * slides is always scrolling the tallest of them — stand on a short one and it
 * carries the scrollbar of a neighbour, scrolling through emptiness. The cap on
 * the height comes from above (a max-height on the popup, a column it has to
 * fit in) and must reach the slides as a CONSTRAINT rather than as a scroller:
 * this box shrinks into it (flex: 0 1 auto below), the grid hands that height
 * to every slide, and a slide with an overflow of its own scrolls only when ITS
 * content is taller than that. The tall slide scrolls; the short ones are tall
 * boxes with a short content in them, which is exactly what one wants — they
 * take the height the context imposes and ignore the height of their neighbour.
 * So: nothing scrollable between the cap and the slides (a shared [data-body]
 * around them IS a scroller, see box.jsx), and `overflow="auto"` on each Slide.
 */

import {
  afterRendersSettle,
  focusIsLoose,
  markOutOfReach as markPartsOutOfReach,
} from "../utils/focus/focus_hand_over.js";
import {
  markAutofocusRestore,
  prepareFocusTransfer,
} from "../utils/focus/focus_transfer.js";
import { createContext } from "preact";
import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import { Box } from "../box/box.jsx";
import {
  dispatchCustomEvent,
  getScrollContainer,
  scrollRoomTowards,
} from "@jsenv/dom";
import { onNaviCommand } from "../control/commands.js";
import { warnSignalCollision } from "../control/control_value.js";
import { navBackToState } from "../nav/route.js";
import {
  isRenderingPageChange,
  mayAnimateMovement,
} from "../nav/page_change.js";
import { holdPageForRowTravel } from "../nav/row_travel_playing.js";
import { useDebugFocus } from "../navi_debug.jsx";
import { Button } from "../control/input/button.jsx";
import {
  durationOfWayBack,
  isOnItsWayBackTo,
  pageAtRest,
  readRowStretch,
  restsOn,
  watchRowScroll,
  WAY_BACK_MAX_MS,
} from "./native_row_scroll.js";
import {
  ChevronDownSvg,
  ChevronFirstSvg,
  ChevronLastSvg,
  ChevronLeftSvg,
  ChevronRightSvg,
  ChevronUpSvg,
} from "../graphic/icons/chevron_stroke_svg.jsx";
import { createOnKeyDownForShortcuts } from "../keyboard/keyboard_shortcuts.js";
import { Icon } from "../text/text.jsx";
import { chainHandlers } from "../utils/chain_handlers.js";
import { durationToMs } from "../utils/css_timing.js";
import { freezeSize, unfreezeSize } from "./freeze_size.js";
import { SlideContainerContext } from "./slide_container_context.js";
import {
  readSlideContainerState,
  sameSlideContainerState,
  SLIDE_CURRENT_ATTRIBUTE,
  SLIDE_HEADING_ATTRIBUTE,
  SLIDE_HELD_ATTRIBUTE,
  SLIDE_STATE_EVENT,
  SLIDE_BASE_ATTRIBUTE,
  SLIDE_TOWARD_ATTRIBUTE,
  SLIDE_WAYS_ATTRIBUTE,
  readSlideOnScreen,
  useSlideContainer,
} from "./use_slide_container.js";
import {
  afterSnapEnded,
  giveScrollerBack,
  isTakenFromSnap,
  takeScrollerFromSnap,
} from "../utils/snap_left_running.js";

const css = /* css */ `
  /* Where the picture stands relative to the slide that is current, in boxes
     (see paintTravelProgress). Declared, so that it is a NUMBER the browser can
     interpolate: the trait an indicator draws has to travel with the slides,
     and an undeclared custom property only ever jumps from one value to the
     next. Inherited, so what a follower draws inside itself can read it, and 0
     by default — at rest there is nothing to lean towards. On the box itself it
     reaches its own pseudo-elements and its track, and stops at the slides (see
     [data-slide] below): what draws the travel is outside the slides. */
  @property --slide-travel-progress {
    syntax: "<number>";
    inherits: true;
    initial-value: 0;
  }

  /* Every slide in the same grid cell: the box then measures itself on the
     LARGEST of them, in both directions, without anything being measured by
     hand — which is also why nothing here resizes as the slides change. Each
     slide travels by exactly one box, so a short one and a tall one move the
     same distance. */
  .navi_slide_container {
    /* The ring of the slide holding the keyboard is drawn on the CONTAINER,
       not on the slide: a slide is deliberately square (its corners belong to
       this box, see [data-slide] below), so a ring drawn on one would come out
       square inside a rounded box and cut across the curve. Here it follows
       whatever radius this box was given.
       Not on the track either, for the other half of the reason: the track is
       what travels, and a ring riding along would slide out of the frame for
       the length of a travel. The two have the same geometry at rest, so
       nothing is lost by drawing it on the one that stays still.
       :has(), not a class set from JS: which slide is showing its focus is
       something the DOM already says. */
    position: relative;
    display: grid;
    min-width: 0;
    min-height: 0;
    /* Never bigger than what holds it: the box is as big as its largest slide,
       but a slide scrolls its own body, so the room it would need is not room
       it must be given. Shrinking is enough for that (the slides then scroll);
       GROWING is a decision the caller makes with expandY, for a box that must
       fill a container it does not need — see the dialog demo. */
    flex: 0 1 auto;
    /* Passed down rather than owned: this is usually the whole content of a
       rounded popup, and a slide (with its header) has to follow that curve —
       nothing between them may flatten it on the way. */
    border-radius: inherit;
    /* The scroller. Hidden on an axis no hand travels, which code can still write:
       see data-slide-hand below. */
    overflow: hidden;
    overflow-anchor: none;
    scroll-snap-type: both mandatory;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
    /* A travel asked for plays on the track and the position stands still until it
       lands. Left on, Firefox snaps back to where the track is headed all along:
       the two movements cancel out and nothing is seen moving. */
    &[data-slide-travelling] {
      scroll-snap-type: none;
    }
    /* Every slide moved by a box under a finger taking the row (reachFromHeading). */
    &[data-slide-row-shifted] {
      scroll-snap-type: none;
    }
    &[data-slide-hand*="x"] {
      overflow-x: auto;
      overscroll-behavior-x: contain;
    }
    &[data-slide-hand*="y"] {
      overflow-y: auto;
      overscroll-behavior-y: contain;
    }
    /* The browser's own ring, suppressed in favour of the one below: this box
       is focusable (see its tabIndex) and would otherwise get the UA outline
       drawn on top of ours, on its own terms. Same as the wheel does. */
    &:focus {
      outline: none;
    }

    /* A wheel may travel an axis a finger may not (travelByDrag): the box scrolls
       on it, so a touch has to be told. */
    &[data-slide-no-touch="x"] {
      touch-action: pan-y;
    }
    &[data-slide-no-touch="y"] {
      touch-action: pan-x;
    }
    &[data-slide-no-touch="xy"] {
      touch-action: none;
    }
    /* Outside the box, which is where an outline is drawn by default: nothing
       inside can paint over it (the slides are all within), and this box's own
       overflow does not clip it either — an element's outline is not its own
       overflow's business. So it needs no element of its own, unlike the
       wheel's ring, which marks a window inside the wheel. */
    &[data-focus-visible] {
      outline-width: var(--navi-focus-outline-width);
      /* A style of its own, not the shorthand, so whoever holds this box can
         take the ring over by setting the variable to "none" — the delegation
         offered by data-focus-outline-delegate. */
      outline-style: var(--navi-focus-outline-style, solid);
      outline-color: var(--navi-focus-outline-color);
      outline-offset: calc(-0.5 * var(--navi-focus-outline-width));
    }

    /* A travel asked for moves the track, and only that: the slides are laid out
       once and for all, each at its own place on the map. So two neighbours
       cannot end up a pixel apart mid-travel, and there is one duration and one
       easing whatever the number of slides. At rest the track is not offset, the
       scroll position says where one is. */
    > [data-slide-track] {
      display: grid;
      min-width: 0;
      min-height: 0;
      grid-area: 1 / 1;
      border-radius: inherit;
      /* Animated from JS: a transition would have to be watched from the outside
         to know when it ends, and an animation has a finished promise of its own. */
      translate: var(--slide-container-offset, 0);

      > [data-slide] {
        /* Its place on the map, in boxes. Offsets and not a translate, for the
           same reason it is all one grid cell: the scroll range and the snap
           points are the slides' laid out places, the same in every browser. */
        position: relative;
        top: var(--slide-top, 0);
        left: var(--slide-left, 0);
        /* All in the one cell, so the box is as big as its largest slide and
           the others stretch to it (grid stretches by default) rather than
           floating in a corner of it. No display of its own here: a slide is a
           Box and keeps whatever it was given.
           Never thinner than a pixel: a box with no area adds nothing to what
           the row can scroll, so a container squeezed flat (a sheet collapsed on
           the head above it) would lose its range, and the browser would put the
           row at its start, on another slide. */
        min-width: 1px;
        min-height: 1px;
        grid-area: 1 / 1;
        /* Square, deliberately: two rounded slides passing each other leave a
           pinched gap between their curves where the page shows through. The
           corners belong to the container, which clips them (overflow: clip
           above) — so what one sees is rounded at rest and butt-jointed in
           motion, with nothing between two slides at any point of the travel. */
        border-radius: 0;
        /* Never on the slide: the ring is drawn on the container above, which
           is where the corners are. */
        outline: none;
        scroll-snap-align: start;
        /* One stroke does not skip a slide it can stop on. Not enough on a fling,
           which Chrome lets past a slide before it looks for one to stop on: the row
           ends at the neighbours of the slide on screen for that (data-off-row). */
        scroll-snap-stop: always;
        /* The travel's progress stops at the slides (see the property above):
           inherited into one, it would restyle every element of the slide at each
           frame a travel moves, whether anything reads it or not. */
        --slide-travel-progress: 0;
      }
      /* Off stage, while a travel asked for plays: everything but its two ends. It
         is one box long whatever the distance on the map, and the slides in
         between are not crossed, but on a map wider than one box they would still
         sit in the frame. Not display: this box is measured on its LARGEST slide,
         and a slide taken out of the layout would take its size out with it. Nor
         visibility, which is inherited: toggled, it restyles everything in the
         slide, and what sets its own visibility (a Text skeleton) shows through.
         The pointer, the keyboard and find in page are kept off it by inert, on
         every slide but the current one before it gets here. */
      > [data-slide][data-slide-offstage] {
        opacity: 0;
      }
      /* Out of one stroke's reach: past the neighbours of the slide on screen, or
         past one it holds the user from. Stacked under it, so the row ends there
         and nothing can be scrolled to: a fling stops at that end whatever its
         speed, and refusing a direction on a scroller is the same thing. Hidden as
         off stage is, for the same reasons. */
      > [data-slide][data-off-row] {
        opacity: 0;
      }
      /* Nothing here for a slide not on screen: [inert] (set from JS) already
         takes it out of reach of the pointer, of Tab and of a screen reader —
         one attribute instead of pointer-events plus aria-hidden, and the only
         one the browser does not argue with about a focused descendant. */
    }
  }
`;

// How far a scroll position written can read back from what was written: rounded to
// the device's pixels.
const WRITE_ROUNDING = 1;

// What a row left moving shows when a travel is asked for over it, read before the
// slides are written: the one or two slides in the frame, and how far the track has
// to stand, in a box that is no scroller, for that frame not to move.
const readRowStand = (containerEl, slideElements) => {
  const restElement = slideElements.find((slideElement) =>
    slideElement.hasAttribute("data-current"),
  );
  if (!restElement) {
    return null;
  }
  const { base, toward, fraction } = readRowStretch(
    containerEl,
    slideElements,
    restElement,
  );
  return {
    base: readArea(base),
    toward: toward && fraction > 0 ? readArea(toward) : null,
    fraction,
    offset: `${-containerEl.scrollLeft}px ${-containerEl.scrollTop}px`,
  };
};
// The stage of a travel asked for over a row left moving. What is in the frame stays
// where it is, and the slide asked for comes one box past it, unless it is already
// there: then what is left to make is a part of a box.
const stageOverRow = (rowStand, area, realPlaceOf, stepAsked) => {
  const { base, toward, fraction } = rowStand;
  const basePlace = realPlaceOf(base);
  const placeByArea = new Map([[base, basePlace]]);
  const towardPlace = toward ? realPlaceOf(toward) : null;
  if (toward) {
    placeByArea.set(toward, towardPlace);
  }
  if (area === base || area === toward) {
    const otherArea = area === base ? toward : base;
    if (!otherArea) {
      return { placeByArea, leaningArea: null, progress: 0 };
    }
    const from = realPlaceOf(otherArea);
    const to = realPlaceOf(area);
    const sign = Math.sign(to.x - from.x) || Math.sign(to.y - from.y);
    return {
      placeByArea,
      leaningArea: otherArea,
      progress: sign * (area === base ? fraction : 1 - fraction),
    };
  }
  const to = realPlaceOf(area);
  const step = stepAsked || {
    x: Math.sign(to.x - basePlace.x),
    y: Math.sign(to.y - basePlace.y),
  };
  const pastToward =
    towardPlace &&
    (towardPlace.x - basePlace.x) * step.x +
      (towardPlace.y - basePlace.y) * step.y >
      0;
  const side = pastToward ? towardPlace : basePlace;
  placeByArea.set(area, { x: side.x + step.x, y: side.y + step.y });
  return {
    placeByArea,
    leaningArea: toward && fraction >= 0.5 ? toward : base,
    progress: step.x || step.y,
  };
};

// How much of a travel is left to make, as a fraction of the travel that was
// asked for: 1 for a move starting from rest, less for one picked up while the
// track was already moving. Everything is measured in px against the track's
// own box, because that is what its percentages resolve to.
const ratioOfOneTravel = (track, from, to, targetBefore) => {
  const box = track.getBoundingClientRect();
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const target = offsetToPx(to, box);
  const asked = distance(offsetToPx(targetBefore, box), target);
  if (!asked) {
    return 1;
  }
  const left = distance(offsetToPx(from, box), target);
  const ratio = left / asked;
  return ratio > 1 ? 1 : ratio;
};
// The same for a travel taken over a row, which nobody asked for from anywhere in
// particular: what is left, in boxes. Laid out sizes, like the scroll position that
// `from` is read off: a row inside a popup still growing is not its transformed size.
const ratioOfOneBox = (track, from, to) => {
  const box = { width: track.offsetWidth, height: track.offsetHeight };
  const start = offsetToPx(from, box);
  const end = offsetToPx(to, box);
  const ratio =
    Math.abs(end.x - start.x) / box.width +
    Math.abs(end.y - start.y) / box.height;
  return ratio > 1 ? 1 : ratio;
};

// A translate ("-100% 0%", "-260px 0px", "none") as two numbers of pixels.
// Percentages are the size of the box, which is what a translate resolves them
// against — so an offset written either way can be measured against another.
// Where the track stands right now, in pixels, read off the box it draws in
// rather than off the value that moves it: mid-animation the browser reports
// that value as a calc() of a percentage and a length ("calc(-43% - 119px)"),
// which no simple parse survives. Against the box the track rests in, past the
// border (clientLeft/clientTop), and plus what the box has scrolled, which the
// track's rectangle carries and its translate does not.
const trackOffsetPx = (track, containerElement) => {
  const trackRect = track.getBoundingClientRect();
  const containerRect = containerElement.getBoundingClientRect();
  return {
    x:
      trackRect.x -
      containerRect.x -
      containerElement.clientLeft +
      containerElement.scrollLeft,
    y:
      trackRect.y -
      containerRect.y -
      containerElement.clientTop +
      containerElement.scrollTop,
  };
};

const offsetToPx = (offset, box) => {
  if (!offset || offset === "none") {
    return { x: 0, y: 0 };
  }
  const [x = "0", y = "0"] = String(offset).trim().split(/\s+/);
  const toPx = (value, size) =>
    value.endsWith("%")
      ? (parseFloat(value) / 100) * size
      : parseFloat(value) || 0;
  return { x: toPx(x, box.width), y: toPx(y, box.height) };
};

// A press landing while the track is already travelling: what is playing is
// sent home in a fifth of the time it has left, and the press it could not take
// yet is taken as soon as it lands. A press has to be FELT — merely nudging the
// pace of a travel already in flight reads as "nothing happened", because the
// thing was moving before the click too. Getting there
// almost at once and setting off again is the click being answered.
// Played out fast rather than cut short: ending it on the spot would jump.
// Compounds, so two presses during one travel bring it home twice as sharply,
// up to a rate past which nobody sees the difference anyway.
const HURRY_FACTOR = 5;
const HURRY_RATE_MAX = 25;
const hurryTravel = (animation) => {
  if (!animation || animation.playState !== "running") {
    return;
  }
  const rate = animation.playbackRate * HURRY_FACTOR;
  animation.playbackRate = rate > HURRY_RATE_MAX ? HURRY_RATE_MAX : rate;
};

// Which axes an option opens, from a prop that says either yes/no or the axes
// themselves — and never more than the map has: a `travelByScroll="y"` on a row
// of slides opens nothing, because there is nothing that way to open.
const axesAllowedBy = (option, mapAxes) => {
  if (!option || !mapAxes) {
    return null;
  }
  if (option === true) {
    return mapAxes;
  }
  let allowed = "";
  for (const axis of mapAxes) {
    if (option.includes(axis)) {
      allowed += axis;
    }
  }
  return allowed || null;
};

// Which axes the map has anything on, read from the layout alone: it is what
// says which way a touch may travel, and a touch is answered before any of the
// DOM below has been looked at.
const travelAxesOf = (layout) => {
  if (typeof layout === "string") {
    return layout === "column" ? "y" : "x";
  }
  const { placeOf } = parseAreas(layout);
  let hasX = false;
  let hasY = false;
  for (const { x, y } of placeOf.values()) {
    if (x > 0) {
      hasX = true;
    }
    if (y > 0) {
      hasY = true;
    }
  }
  if (hasX && hasY) {
    return "xy";
  }
  return hasY ? "y" : "x";
};

// The ways out of a slide: whatever carries a travel command, the built-in
// chevrons (SlideNavButton) and anything a caller wired by hand alike. They are
// the container's chrome, not its content — see rememberFocus.
const WAY_OUT_SELECTOR = [
  '[command="--navi-left"]',
  '[command="--navi-right"]',
  '[command="--navi-up"]',
  '[command="--navi-down"]',
  '[command="--navi-back"]',
  '[command^="--navi-go-to-slide"]',
].join(",");
const isWayOut = (element) =>
  Boolean(element && element.closest && element.closest(WAY_OUT_SELECTOR));

// One object, shared: the areas nothing was ever handed to all read the same
// empty map, and a re-render changes nothing for them.
const EMPTY_VALUE_BY_AREA = {};

// What a slide tells what is inside IT: whether leaving it is allowed right
// now, so its own prev/next buttons say so instead of failing when pressed.
const SlideContext = createContext(null);
// What the travel into THIS slide carried (see SlideContainer's valueByArea).
const SlideValueContext = createContext(undefined);

/**
 * What the command that opened this slide was about: the `value` of whatever
 * asked for the travel — a button saying which entry it is editing
 * (`value={{ name }}` next to `command="--navi-right"`), a `--navi-down`
 * dispatched by hand with one.
 *
 * Undefined until something hands one over, and kept until the next travel into
 * the same slide hands over another: a screen opened again about something else
 * is about that something else.
 */
export const useSlideValue = () => useContext(SlideValueContext);

/**
 * The map, as cells: ["pick edit", "create"] becomes a lookup from a place to
 * the area sitting there, and from an area to the place it starts at. Written
 * once here so nothing else has to know how a map is spelled.
 */
const parseAreas = (areas) => {
  const rows = (Array.isArray(areas) ? areas : String(areas).split("\n"))
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row) => row.split(/\s+/));
  const areaAt = new Map();
  const placeOf = new Map();
  const order = [];
  let y = 0;
  for (const row of rows) {
    let x = 0;
    for (const name of row) {
      if (name !== ".") {
        areaAt.set(`${x},${y}`, name);
        // The first cell it appears in: an area spanning several cells is shown
        // from its top left corner, like a grid item is.
        if (!placeOf.has(name)) {
          placeOf.set(name, { x, y });
          order.push(name);
        }
      }
      x++;
    }
    y++;
  }
  return { areaAt, placeOf, order };
};

// A word is a map too: "row" is every slide on one line, "column" is one per
// line, both in the order they are written.
const lineAreas = (slideElements, layout) => {
  const names = slideElements.map(readArea);
  return parseAreas(layout === "column" ? names : [names.join(" ")]);
};

// The area one step from `area` on the map, past its own cells, so a spanning area
// leaves by its far edge. Nothing past an edge, nor on a hole: a step landing there
// is not offered (see `layout`).
const areaNextTo = (areaAt, placeOf, area, dx, dy) => {
  let { x, y } = placeOf.get(area) || { x: 0, y: 0 };
  while (true) {
    x += dx;
    y += dy;
    if (x < 0 || y < 0) {
      return undefined;
    }
    const nextArea = areaAt.get(`${x},${y}`);
    if (nextArea !== area) {
      return nextArea;
    }
  }
};

// What asked for a travel, read off the event that carried it: the hand said
// "somewhere over there" (a gesture one browses with), or it said a name (a tab
// pressed, a key, a command — a place aimed at). Nothing at all when the travel
// came from code, which has no interaction to speak of.
const causeOfEvent = (event) => {
  if (!event) {
    return "code";
  }
  const { type } = event;
  if (type === "scrollend") {
    return "drag";
  }
  if (type === "keydown" || type === "keyup") {
    return "keyboard";
  }
  return "command";
};

// The causes that are not places one went, whatever the state they are written
// into says (see writeAreaAsked).
const CAUSES_WRITTEN_BY_REPLACEMENT = ["drag", "refusal", "state"];

const readArea = (slideElement) =>
  slideElement.getAttribute("data-slide-area") || slideElement.id || "";

const slidesOf = (containerElement) =>
  Array.from(
    containerElement.querySelectorAll(
      ":scope > [data-slide-track] > [data-slide]",
    ),
  );

// Who is drawing something about a box from outside it: a tab bar saying where
// one is, a row of dots. They name the box they follow by its id, the way
// everything else that talks to it across the document does (commandfor).
const readFollowerElements = (containerElement) => {
  const { id } = containerElement;
  if (!id) {
    return [];
  }
  return Array.from(
    document.querySelectorAll(
      `[data-slide-container-follows="${CSS.escape(id)}"]`,
    ),
  );
};

// The containers inside a slide bound to the same state as the slide's own
// container (see `signal`) — the ones directly under it, a container sharing
// with one of those is that one's business.
const sharingContainersIn = (slideElement) => {
  const holderElement = slideElement.closest("[data-slide-container]");
  return Array.from(
    slideElement.querySelectorAll("[data-slide-shares-state]"),
  ).filter(
    (innerElement) =>
      innerElement.parentElement.closest("[data-slide-container]") ===
      holderElement,
  );
};

// Whether the state holding `area` is on screen when this slide is: it is the
// slide's own area, or a slide of a container sharing the state inside it.
const slideShows = (slideElement, area) =>
  readArea(slideElement) === area ||
  sharingContainersIn(slideElement).some((innerElement) =>
    slidesOf(innerElement).some((innerSlide) => slideShows(innerSlide, area)),
  );

// What the state holds while this slide is on screen: the area a container
// sharing the state inside it stands on, its own area when there is none.
const areaHeldOn = (slideElement) => {
  const [innerElement] = sharingContainersIn(slideElement);
  const innerCurrent =
    innerElement &&
    slidesOf(innerElement).find((innerSlide) =>
      innerSlide.hasAttribute("data-current"),
    );
  return innerCurrent ? areaHeldOn(innerCurrent) : readArea(slideElement);
};

/**
 * The slide shown can be driven from outside (a `signal`, or `current` +
 * `onCurrentChange`) or left to the container, which then answers the
 * --navi-left/--navi-right/--navi-up/--navi-down commands sent from anything
 * inside it.
 *
 * Which slides there are is read from the DOM, not from the children: a slide
 * is whatever <Slide> put there, wherever it came from — a fragment, a .map(),
 * a component of your own wrapping one. Nothing here assumes the children ARE
 * the slides, so nothing breaks when they are not.
 *
 * Only slides go in it, so everything drawn AROUND the travel is written around
 * the box and reaches it by id: a chevron pinned to the edge of a full-screen
 * viewer, a "3 / 8" counter under it, a tab bar. Two things are said to such an
 * element, and both are needed for it to feel part of the same thing:
 * `commandFor={id}` on a button, which is how it asks for a travel
 * (--navi-left/--navi-right/--navi-first/…), and
 * `data-slide-container-follows={id}` on whatever holds them, which makes it a
 * follower: the travel's progress is painted onto it to draw with, and the
 * arrows walk the slides wherever the focus is inside it — otherwise they stop
 * working the moment one Tabs onto the chevron that walks them. Say it on the
 * outermost element of the surface — the <Dialog> itself rather than a box
 * inside it — since that is what holds the keyboard when nothing in it does.
 * <Nav slideContainer={id}> is a tab bar built out of exactly that. See the
 * full-screen section of the demo.
 *
 * @param {object} props
 * @param {"row"|"column"|string[]} [props.layout="row"] - where the slides are.
 *   A word for a line — "row" to the right, "column" downwards, both in DOM
 *   order — or a map of named areas, one string per row: `["pick edit",
 *   "create"]`. Spelled like grid-template-areas ("." is a hole, a name
 *   repeated spans), except that a row needs no trailing hole: what is not
 *   written is simply not there.
 *   A map is read as a map: a step landing on a hole is not offered. So rows
 *   of different lengths, each walked on its own and changed as a whole (a
 *   column of levels, a row of titles in each), are not a map but a container
 *   in each slide of a column, all bound to one signal — see `signal`.
 * @param {string} [props.current] - area (or id) of the slide being shown; omit
 *   to keep it here and drive it by command. An area named from outside is a
 *   REQUEST rather than a placement — see `signal` for what that means.
 * @param {import("@preact/signals").Signal<string>} [props.signal] - where the
 *   area lives, said the way every navi control says it: the container shows
 *   the area the signal holds, and writes into it the area it travels to. One
 *   binding instead of `current` + `onCurrentChange`, and the state stays where
 *   the app put it — which is what lets something else read where the slides
 *   are (a field carrying the current tab into a form, see
 *   docs/control_object.md#a-settings-sheet) or move them by writing it.
 *   Excludes `current`; `onCurrentChange` still fires, for the `cause` and for
 *   the right to refuse.
 *   An area written from outside is WALKED to, not jumped to — the first one
 *   included, which is the one an address arrives as: every slide between here
 *   and there is asked to let go the way a key going that way would ask it, and
 *   the first one that holds (`preventNav`, a `required` step still unanswered)
 *   is where one stops — after which the signal is written with the area
 *   actually shown, so it says where one IS and never where one asked to be.
 *   The walk starts from where the state itself opens (see `defaultCurrent`).
 *   An area no slide carries yet is left as asked, and walked to by the render
 *   that brings its slide (content arriving a request later).
 *   PUTTING THE AREA IN THE URL is that binding and nothing more: hand it a
 *   `stateSignal` a route declares as a search param, and `?step=<area>` is
 *   written on every travel, read on a load, a bookmark, a link, a traversal —
 *   through the walk above, so an address cannot open a slide the walk may not
 *   reach.
 *   ```js
 *   const stepSignal = stateSignal("when", { id: "step", weak: true });
 *   route("/alerts/:id/edit", { searchParams: { step: stepSignal } });
 *   ```
 *   ```jsx
 *   <SlideContainer signal={stepSignal}>
 *   ```
 *   Where it opens is the state's own default (`stateSignal`'s first argument,
 *   or the route's own `{ signal, default }` where the same state starts
 *   elsewhere depending on the page), and the param stays out of the address
 *   while the area IS that default. `weak` keeps the step from being inherited
 *   by links built to that route. Written by replacement unless the state says
 *   `history: "push"`, and even then a slide reached by DRAGGING replaces, and
 *   a slide pressed for that the entry right behind shows is a BACK to it —
 *   see docs/navigation.md.
 *   ONE STATE FOR CONTAINERS INSIDE ONE ANOTHER: a container in a slide,
 *   bound to the SAME signal as the container holding it, shares that state.
 *   For screens where one place is said at two levels — a column of
 *   tournament levels with a row of titles in each, the address saying which
 *   title (`?cup=P100:2`): the level is not a second state, it is read from
 *   the title.
 *   ```jsx
 *   const cupSignal = stateSignal(undefined, { id: "cup" });
 *
 *   <SlideContainer layout="column" signal={cupSignal}>
 *     {levels.map((level) => (
 *       <Slide area={level.name}>
 *         <LevelHeader level={level} />
 *         <SlideContainer signal={cupSignal} defaultCurrent={level.entryKey}>
 *           {level.titles.map((title) => (
 *             <Slide area={title.key}>…</Slide>
 *           ))}
 *         </SlideContainer>
 *       </Slide>
 *     ))}
 *   </SlideContainer>
 *   ```
 *   - The state holds an area of an INNER container. The outer one shows the
 *     slide holding it, the inner ones that do not have it stay where they
 *     are.
 *   - A travel of the outer one writes the area the inner one stands on in the
 *     slide it arrives at: a row left keeps its place for when one comes back,
 *     and a row not seen yet opens on its `defaultCurrent`.
 *   - A value written from outside (an address, a traversal) is walked to by
 *     both, each on its own axis.
 *   - The arrows of the inner one on screen are heard on the outer box and on
 *     what follows it (`data-slide-container-follows`), so a surface follows
 *     the OUTER one and all four arrows walk it.
 *   - `onCurrentChange` still tells each one its own area: the level to the
 *     outer one, the title to the inner one.
 *   What an outer slide holds is read in the DOM: one whose content is not
 *   built (`mount="near"`) holds nothing the state can name.
 *   Neither `current` + `onCurrentChange` on each, ignoring `cause: "state"`
 *   and remembering by hand where each row was left — that is a second copy of
 *   the state (see docs/state_binding.md) — nor one map with rows of different
 *   lengths (see `layout`).
 * @param {string} [props.defaultCurrent] - which slide to open on, for a
 *   container that owns its position. Mount-only, like every other `default*`:
 *   it says where one starts, not where one is — say `current` for that.
 *   Without it the first slide is the one shown, the way a stack of pages opens
 *   on its first page.
 *   A container bound to a `signal` does not own its position, and where it
 *   opens is that state's own default (`stateSignal`'s first argument) rather
 *   than this: one place says where the area starts, and it is the place a
 *   reset goes back to. This still answers for a signal holding nothing at
 *   all. And for a container sharing the state of the one holding it (see
 *   `signal`), it is where it opens while the state names a place elsewhere.
 * @param {(area: string, detail: {cause: "drag"|"keyboard"|"command"|"code"|"state", event: Event}) => void|false|Promise<void|false>} [props.onCurrentChange]
 *   - the slide being shown has changed. `cause` says what asked for it, which
 *   is what tells a place browsed past from a place aimed at — a slide dragged
 *   to rather than pressed for. `cause: "state"` is the bound state asking (a
 *   write from the application, a load on a link, a traversal) rather than
 *   anything done inside the box, and its `event` is null.
 *   Answer `false` to REFUSE the change and the slide goes back where it came
 *   from — a guard that says no, a session that is gone. A promise refuses it
 *   late, once whatever it had to ask has answered; the travel plays meanwhile
 *   and is undone if the answer is no.
 *   Asked BEFORE the bound `signal` is written: it still holds the slide being
 *   left, and a refused travel writes nothing — no history entry stacked, none
 *   rewritten. A promise holds the write until it answers. For
 *   `cause: "state"` the state already holds what was asked, and a refusal
 *   writes the slide on screen back over it.
 *   It is not where the area is REMEMBERED: `signal` does that in both
 *   directions and is written by every way of travelling, while a callback
 *   assigning it catches only the ones it was written for — see
 *   docs/state_binding.md. What is left here is the `cause` and the refusal.
 * @param {"now"|"rest"} [props.commit="now"] - when the change is told.
 *   "rest" waits for the travel to be over, and lets the container hold the
 *   slide it is going to meanwhile: the picture moves with the finger and the
 *   caller is told once, at the end. For a change that costs something or shows
 *   somewhere — the URL, a server — and cannot be asked for per frame.
 * @param {boolean} [props.loop] - the slides are a window over something
 *   endless (days, months, a carousel) rather than places one stays at. A
 *   travel plays as usual and then the window comes back to the slide it rests
 *   on, without a travel of its own — so the content is expected to have moved
 *   one step meanwhile, which is what `onLoop` is for. Travelling off one end
 *   comes back on the other, since a window has no end.
 * @param {(detail: {area: string, dx: number, dy: number, event: Event}) => void} [props.onLoop]
 *   - the window has rolled one step this way and is back at rest: move the
 *   content by one step, here, so the picture that lands in the middle is the
 *   one that just travelled there. Called once the travel is over, and in the
 *   same render as the return to rest — anything later shows the old content
 *   for a frame.
 * Each way of travelling can be shut off, or narrowed to one axis: `true`
 * (every axis the map has), `false`, `"x"`, `"y"`, `"xy"`.
 *
 * @param {boolean|"x"|"y"|"xy"} [props.travelByKeyboard=true] - whether the
 *   arrows (and Home/End) walk the map. On by default: a map one can see is a
 *   map one expects to walk. Off when the arrows mean something else where
 *   these slides are — a list of choices one moves through, a picker whose
 *   screens are steps rather than places — so the keys keep the meaning the
 *   content gives them, and travelling stays something one asks for (a button,
 *   a command).
 *   WHERE they are heard is a separate question, and it is not answered here: a
 *   key only ever reaches what has the focus, so this box hears the ones pressed
 *   inside it — and every follower of it hears the rest. A chevron pinned to the
 *   edge of a full-screen surface is outside the box by necessity (only slides
 *   go in it), so the surface says `data-slide-container-follows={id}` and the
 *   arrows keep walking wherever the keyboard is in it. See the paragraph above
 *   about what is drawn AROUND the travel.
 * @param {boolean|"x"|"y"|"xy"} [props.travelByDrag=true] - whether a finger or
 *   a pen pushing the slides travels: the browser pans them, a mouse does not.
 *   Off where the gesture belongs to the content (a canvas one draws on, a map
 *   one pans), or where the slides are steps of a form rather than a row one
 *   browses.
 * @param {boolean|"x"|"y"|"xy"} [props.travelByScroll="x"] - whether a wheel or a
 *   trackpad pushing the box travels. Sideways only by default, because a page is
 *   hardly ever scrollable that way: a sideways scroll over the box can only have
 *   been meant for the box. Down the page it is the page's OWN gesture, handed on
 *   to what scrolls around the box, so a map that travels vertically has to be
 *   told (`travelByScroll` / `"y"` / `"xy"`) before a wheel moves it.
 * @param {string|number} [props.duration="300ms"] - how long a slide change
 *   asked for takes ("300ms", "0.3s", or a number of milliseconds): a tab, a key,
 *   a command, a state. A hand goes at its own pace.
 * @param {"largest"|"frozen"} [props.sizing="largest"] - what decides the size
 *   of the box. "largest": the largest slide, at every moment — the box follows
 *   whatever the slides do. "frozen": the box is measured once and kept at that
 *   size, and what no longer fits (or no longer fills it) is the scroll's
 *   business. For slides one ACTS on rather than merely reads: a row marked as
 *   read leaves one panel for the other, the tallest slide is not the same one
 *   anymore, and with "largest" the box resizes under the finger aiming at the
 *   next row. The measure is taken at the first render where this says
 *   "frozen", so a container opening on skeletons says
 *   `sizing={loading ? "largest" : "frozen"}` and is measured once the real
 *   content is there. The freeze holds against what happens INSIDE the box, not
 *   against the room it is given: a window resize measures again.
 * @param {"always"|"near"} [props.mount="always"] - when a slide's CONTENT is
 *   rendered. The <Slide> element always is, so areas, tabs following the box
 *   and `aria-labelledby` are the same either way. "always": every slide's,
 *   from the start. "near": once a travel can show it — the slide on screen,
 *   the one a travel is going to, and at rest the ones a hand dragging the box
 *   would bring alongside (neighbours on the map, along the axes
 *   `travelByDrag` opens, the other end of a `loop` included) — and kept from
 *   then on. For slides that are costly to build (a grid of a few hundred
 *   items each): opening builds the slide shown and its neighbours rather
 *   than all of them, and a jump to a far slide builds that one and none of
 *   those in between, which a travel never shows. The box is then as large as
 *   the largest slide BUILT so far (see `sizing`), so it grows as a larger one
 *   is reached: give it a size of its own when the slides differ.
 *   `<Slide mount>` says it for one slide — a heavy one among light ones.
 *   A slide not built has no controls, and a group around the container keeps
 *   their keys for them: what it was handed reaches them once built. What is
 *   shared between slides is written through that group (its `signal`, a
 *   `--navi-update` aimed at it), never into one control's own `signal`, which
 *   nobody reads while that control is not built; and nothing validates a
 *   field before its slide is built. See docs/control_object.md, "A control
 *   that is not there".
 */
export const SlideContainer = ({
  layout = "row",
  current: currentProp,
  signal: currentSignal,
  defaultCurrent,
  onCurrentChange,
  commit = "now",
  loop,
  onLoop,
  travelByKeyboard = true,
  travelByDrag = true,
  travelByScroll = "x",
  duration = "300ms",
  sizing = "largest",
  mount = "always",
  children,
  ...rest
}) => {
  import.meta.css = css;
  const debugFocus = useDebugFocus();
  const trackRef = useRef();
  // The box itself: it is what takes the keyboard when what is on screen holds
  // nothing that can (see handOverFocus).
  const containerRef = useRef();
  // Bound to the state of the container holding this one: its slides are
  // places inside one of that container's slides (see `signal`).
  const holder = useContext(SlideContainerContext);
  const sharesState =
    Boolean(currentSignal) && holder?.signal === currentSignal;
  // The AREA of the slide being shown, not its rank: a rank would be wrong the
  // moment a slide appears before it, and there is nothing to renumber here.
  // This is where the container's own answer lives, and it is the only one the
  // picture is drawn from — an area coming from outside is a REQUEST that has
  // to be walked to (see the effect reading currentFromCaller), and THE FIRST
  // ONE TOO: an address typed, shared, or kept from a session that has moved on
  // only ever arrives as the first value, so taking it as it is would be
  // walking past every lock in exactly the case the locks are there for.
  // So the picture starts where the state itself would open (a stateSignal's
  // own default), or on `defaultCurrent`, and the walk goes from there.
  // A container sharing its holder's state starts on `defaultCurrent`: the
  // state's default is a place in ONE of the containers sharing it, and the
  // one holding it is walked there like any other.
  const [currentAreaState, setCurrentAreaState] = useState(() =>
    sharesState
      ? defaultCurrent
      : (currentSignal?.options?.getDefaultValue?.() ?? defaultCurrent),
  );
  // The slide this container is travelling to while its controller has not been
  // told yet (commit="rest"): for the length of that travel the container is
  // ahead of whoever holds `current`, and this is where it keeps its own answer
  // — dropped as soon as the controller has caught up, or the change was
  // refused.
  const [provisionalArea, setProvisionalArea] = useState(null);
  // The change waiting for the travel to be over: what to tell the caller, and
  // what to put back if they refuse it.
  const commitAtRestRef = useRef(null);
  // The last change told to the caller (see tellCurrentChange): a late answer
  // to an earlier one has nothing left to decide.
  const askedChangeRef = useRef(null);
  // Where the window is while it rolls, and nothing more: a looping container
  // rests where it rested before (below), so this is the travel itself rather
  // than a change of slide.
  const [rollingArea, setRollingArea] = useState(null);
  // Nothing travels until something changes: the first paint is where the
  // slides ARE (a container opening on its third slide opens there, it does not
  // fly there), and the way back to rest is not a travel either — the content
  // has moved one step under the window, so the picture is already the right
  // one and the track has only to be where the resting slide is. Undone the
  // frame after, or the travel after that would jump too.
  const [noTravel, setNoTravel] = useState(true);
  const rollingRef = useRef(false);
  // The presses that arrived while the window was rolling: kept rather than
  // refused, and taken one per roll (see the effect below) — three quick
  // presses on a carousel are three steps, not one.
  const pendingRollsRef = useRef([]);
  // Where the track was left, so the next move knows what to travel FROM: an
  // animation is written as two ends, and reading the first one off the DOM
  // mid-travel would read a moving value.
  const offsetRef = useRef();
  const trackAnimationRef = useRef(null);
  // Where the slides are while the track moves, which is not where the map says
  // they are: the one being left stays put and the one arriving is placed ONE
  // BOX away from it, whichever way the travel goes and however far apart the
  // two are on the map. So a jump from the first tab to the last is one box of
  // travel and the tabs in between are never seen flying past — and everything
  // not in this map is off stage for the duration. Null at rest, when the map
  // is the whole truth again (see settleTravel).
  const stageRef = useRef(null);
  // The page is not at rest while a stage stands (see row_travel_playing.js):
  // what an app asks on behalf of another page would build in the middle of it.
  const travelHoldRef = useRef(null);
  const holdPageWhileTravelling = (travelling) => {
    if (travelling) {
      travelHoldRef.current ||= holdPageForRowTravel();
      return;
    }
    if (travelHoldRef.current) {
      travelHoldRef.current();
      travelHoldRef.current = null;
    }
  };
  // Which slide the last drawing put on screen: the current one at rest, the
  // one being travelled TO while the track moves. What the next travel departs
  // from, because it is what one is looking at.
  const drawnAreaRef = useRef(undefined);
  // Which way the travel about to be drawn goes, when whatever asked for it
  // knows: a window stepping off its last slide comes back on its first, and
  // only the press says that is a step forward — the map, read between those
  // two places, says the opposite. Undefined for a travel asked for by name
  // (--navi-go-to-slide, --navi-back), where the map is the only thing that
  // knows and is right.
  const travelStepRef = useRef(null);
  // What to do once the travel now starting is over, handed to the animation as
  // soon as there is one.
  const rollBackRef = useRef(null);
  // A focus transfer read off the interaction that asked for the travel, kept
  // until the slide it is meant for holds its final DOM (see handOverFocus).
  const focusHandOverRef = useRef(null);
  // One per element painting the progress: the box, plus everything following
  // it (see followerElementsRef). All started together and with the same
  // options, so they are one movement said in several places.
  const progressAnimationsRef = useRef([]);
  // Elements outside the box that draw something about this travel — a tab bar
  // above it, most of all. A custom property cannot be read across the DOM, so
  // the progress is WRITTEN on each of them: they then interpolate whatever they
  // draw in CSS alone, at the pace of the travel and under the finger, with
  // nothing measured per frame.
  const followerElementsRef = useRef([]);
  // Whether a hand has the row away from the current slide. A render meanwhile
  // must not send it back.
  const handMovingRef = useRef(false);
  // The slide a hand has just landed on, for the render it asks for: it is
  // already there, so there is nothing to play.
  const handLandedRef = useRef(null);
  // The slide a row is being carried away from, pressed: it stays current, so only
  // a render says the row has to come back to it (see goToArea).
  const rowBackAskedRef = useRef(false);
  const [, askRowBack] = useState(0);
  // What the finger left of a row it sent back (see headNativeRow), for the render
  // that brings it home: the travel then goes at the pace of the hand.
  const sentBackRef = useRef(null);
  // Where the box rests on the row, and what the row starts from: a slide that
  // holds on to the user ends the row on that side, and a scroll range starts at
  // its first reachable slide (see writeRowAtRest).
  const restPlaceRef = useRef({ x: 0, y: 0 });
  const originRef = useRef({ x: 0, y: 0 });
  // The slides a hand's strokes have headed for, which the row reaches from as
  // well as from the current slide until the hand lands (see reachFromHeading), and
  // what gives snapping back once the row has moved under the finger.
  const rowReachRef = useRef(null);
  const snapBackRef = useRef(null);
  // What the caller holds, however they hold it: a `current` they re-render
  // themselves, or a `signal` this container also writes (see tellCurrentChange).
  if (currentSignal && currentProp !== undefined) {
    warnSignalCollision({ current: currentProp }, "slide_container", "current");
  }
  const currentFromCaller = currentSignal ? currentSignal.value : currentProp;
  const current = rollingArea ?? provisionalArea ?? currentAreaState;
  // The area of this box a value held outside is shown on: the slide of that
  // name, or the one holding a container that shares the state and has it.
  // Read off the last commit, so a render before the first sees it as it is.
  const ownAreaOf = (value) => {
    const track = trackRef.current;
    if (value === undefined || !track) {
      return value;
    }
    const slideElements = Array.from(track.children);
    if (
      slideElements.some((slideElement) => readArea(slideElement) === value)
    ) {
      return value;
    }
    const holding = slideElements.find((slideElement) =>
      slideShows(slideElement, value),
    );
    return holding ? readArea(holding) : value;
  };
  // The last area this container knows the caller holds, whether it wrote it
  // there or read it from there. What makes a two-way binding stop turning: an
  // area held outside is an INSTRUCTION only when it changed by itself (a load,
  // a traversal, a link, something in the application writing the signal), and
  // what this container put there is not news. Without it, a container ahead of
  // its own state (commit="rest", where the picture arrives before the change
  // is told) would read its own lateness as an order to go back.
  // Undefined at mount on purpose: the first area held outside is news like any
  // other, and it is walked to rather than opened on.
  const areaAskedSeenRef = useRef(undefined);
  // An area held outside that this container has not answered yet: the effect
  // reading currentFromCaller walks to it, after the render that brings it.
  const requestIsNews = () =>
    currentFromCaller !== undefined &&
    currentFromCaller !== areaAskedSeenRef.current;
  // The slide about to be on screen, as far as a render can tell: the area
  // asked from outside while it is news — the picture is walked there before
  // it is painted, the first request included — and the container's own answer
  // otherwise. What a slide waiting for a travel reads to have its content in
  // the very render that shows it (see Slide's `mount`).
  const areaShownNext = requestIsNews()
    ? ownAreaOf(currentFromCaller)
    : current;
  // Where the container stands, said where the caller holds it.
  //
  // Whether a slide is a place one came from is the STATE's own business (see
  // stateSignal's `history`), and this container has no opinion on it. What it
  // does know is which of its own writes are not places at all, and those are
  // written by REPLACEMENT whatever the state declares:
  // - a drag, because browsing back and forth with a thumb is not a trail one
  //   wants to walk home along;
  // - a correction — a request from outside refused, a walk that stopped
  //   before where it was asked to go — because it is the entry that asked for
  //   the wrong thing being amended, not a place one was;
  // - the state itself asking (`cause: "state"`), because reading a value back
  //   and answering it is not somewhere one went.
  // And one place aimed at is not a new one: the slide the entry right behind
  // shows, in a state whose places are ones one came from. That travel is the
  // back button, so it IS a back, and the history keeps the place left as the
  // one ahead. Decided here, where nothing else is written after it in the same
  // move (see navBackToState).
  const writeAreaAsked = (area, { cause } = {}) => {
    if (!currentSignal) {
      areaAskedSeenRef.current = area;
      return;
    }
    const value = valueOfArea(area);
    if (CAUSES_WRITTEN_BY_REPLACEMENT.includes(cause) && currentSignal.set) {
      areaAskedSeenRef.current = value;
      currentSignal.set(value, { history: "replace" });
      return;
    }
    if (
      currentSignal.options?.history === "push" &&
      navBackToState(currentSignal, value)
    ) {
      // The traversal writes the state when it lands. Until then the state
      // still names the slide being left, and that is not news: the area it
      // names once landed is the one this container already stands on.
      return;
    }
    areaAskedSeenRef.current = value;
    currentSignal.value = value;
  };
  // What the state holds for one of this box's areas: the place a container
  // sharing it stands on inside that slide (see areaHeldOn). A state already
  // naming a place in that slide is kept as it is — a container in there may
  // have written it in this very commit, before its DOM says so.
  const valueOfArea = (area) => {
    const held = currentSignal.peek();
    if (held !== area && ownAreaOf(held) === area) {
      return held;
    }
    const slideElement = readMap().slideElements.find(
      (slideElement) => readArea(slideElement) === area,
    );
    return slideElement ? areaHeldOn(slideElement) : area;
  };
  const vertical = layout === "column";
  // What the map has, and what each way of asking is allowed to use of it.
  const mapAxes = travelAxesOf(layout);
  const dragAxes = axesAllowedBy(travelByDrag, mapAxes);
  const scrollAxes = axesAllowedBy(travelByScroll, mapAxes);
  const keyboardAxes = axesAllowedBy(travelByKeyboard, mapAxes);
  // What must not spill onto the page behind the box: every axis a gesture of
  // ours can take, whichever gesture it is.
  const travelAxes =
    dragAxes && scrollAxes
      ? axesAllowedBy(`${dragAxes}${scrollAxes}`, mapAxes)
      : dragAxes || scrollAxes;
  // Which required slides have been answered (see Slide's own `required`). Held
  // here rather than in each slide because answering one says something about
  // the others: the steps after it were answered about a state that has just
  // changed, so they stop counting as answered.
  const [answeredAreas, setAnsweredAreas] = useState([]);
  // What the last travel INTO an area carried, if anything: a button saying
  // which entry it is about (value={{ name }}) hands it to the slide it opens,
  // which reads it back with useSlideValue to fill a form with it. Per area,
  // because two ways in can mean two different things, and kept until the next
  // travel there replaces it.
  const [valueByArea, setValueByArea] = useState(EMPTY_VALUE_BY_AREA);
  // Where each area was reached FROM: what "back" means is a fact about the
  // travel, not about the map — a screen reached from two places goes back to
  // the one it was reached from, and no direction can say that. A ref, not
  // state: nothing on screen depends on it, and a travel must read what the
  // one before it wrote, not what the last render saw.
  const cameFromRef = useRef({});
  // The slides a travel has come near while their content was not rendered
  // (mount="near", see renderNear): only ever grows, and only for a slide that
  // was waiting — a container whose slides all render never re-renders for it.
  const [nearAreas, setNearAreas] = useState([]);
  // Nothing names the slide on screen (no area held outside, no default): it
  // is the first one in the DOM, which the first render cannot read yet. The
  // first Slide to render is that one, so it claims it — the slide on screen
  // then has its content from the first commit (a size frozen at mount, a
  // focus landing in it) rather than one render late.
  const openingClaimRef = useRef(null);
  const claimOpening = (area) => {
    if (openingClaimRef.current === null) {
      openingClaimRef.current = area;
    }
    return openingClaimRef.current === area;
  };

  // The controller has caught up with the slide the container went to on its
  // own (commit="rest"): there are no longer two answers to give, so the
  // container gives its own up rather than holding a copy that can go stale.
  useLayoutEffect(() => {
    if (provisionalArea === null) {
      return;
    }
    const heldOutside = ownAreaOf(currentFromCaller) ?? currentAreaState;
    if (heldOutside === provisionalArea) {
      setProvisionalArea(null);
    }
  }, [provisionalArea, currentFromCaller, currentAreaState]);

  // The travel is given back as soon as the picture it must not animate has
  // been painted: one frame with it off is all it takes.
  useLayoutEffect(() => {
    if (!noTravel) {
      return undefined;
    }
    const frame = requestAnimationFrame(() => {
      setNoTravel(false);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [noTravel]);

  // The box, held at the size it has right now (sizing="frozen"): what the
  // slides do afterwards moves their own content and not this box. Taken where
  // the value changes rather than at mount alone, so a container opening on
  // skeletons is measured on the real thing (see the prop's own doc).
  useLayoutEffect(() => {
    if (sizing !== "frozen") {
      return undefined;
    }
    const containerEl = containerRef.current;
    freezeSize(containerEl);
    // The freeze is about the content, never about the room: a box frozen on a
    // phone held upright has to fit once it is turned, and one frozen in a
    // window has to follow that window. So the measure is taken again whenever
    // the room changes — the only moment the box is allowed to resize.
    const onWindowResize = () => {
      unfreezeSize(containerEl);
      freezeSize(containerEl);
    };
    window.addEventListener("resize", onWindowResize);
    return () => {
      window.removeEventListener("resize", onWindowResize);
      unfreezeSize(containerEl);
    };
  }, [sizing]);

  // What the user was doing on each slide, so coming back comes back to it. The
  // ways out are left out on purpose: pressing one is how one LEAVES a slide,
  // and remembering it would mean coming back to the exit rather than to the
  // work — press →, press ←, and the keyboard would sit on the chevron one
  // pressed instead of on the field one was filling. They are chrome, like a
  // browser's own back button, which never becomes what the page restores.
  const focusMemoryRef = useRef(new WeakMap());
  useLayoutEffect(() => {
    const containerEl = containerRef.current;
    const onFocusIn = (focusInEvent) => {
      const focusedElement = focusInEvent.target;
      if (isWayOut(focusedElement)) {
        return;
      }
      const slideElement = focusedElement.closest?.("[data-slide]");
      if (slideElement && containerEl.contains(slideElement)) {
        focusMemoryRef.current.set(slideElement, focusedElement);
      }
    };
    containerEl.addEventListener("focusin", onFocusIn);
    return () => {
      containerEl.removeEventListener("focusin", onFocusIn);
    };
  }, []);
  // Written down at the moment a slide is left: what is focused now when that
  // is content, what was focused before otherwise, and nothing at all when the
  // slide never held the keyboard anywhere but on its own ways out — the slide
  // arriving then falls back to its ladder, which lands on what there is to do
  // (findFocusTarget, and the chevrons' own "last-resort").
  const rememberFocus = (slideElement, focusedElement) => {
    if (focusedElement && !isWayOut(focusedElement)) {
      markAutofocusRestore(slideElement, focusedElement);
      return;
    }
    const remembered = focusMemoryRef.current.get(slideElement);
    markAutofocusRestore(
      slideElement,
      remembered && slideElement.contains(remembered) ? remembered : null,
    );
  };

  const readMap = () => {
    const slideElements = Array.from(trackRef.current.children);
    const map =
      typeof layout === "string"
        ? lineAreas(slideElements, layout)
        : parseAreas(layout);
    return { slideElements, ...map };
  };

  // Which slide is on screen, said in the DOM: it is what anything outside the
  // box reads to know where one is (a tab bar marking its current tab), and
  // there is nothing else for it to read — a slide the container holds by
  // itself is known to no one else.
  const paintCurrentArea = (area) => {
    containerRef.current?.setAttribute(SLIDE_CURRENT_ATTRIBUTE, area);
  };

  // Where the row is going, for as long as the current slide has not changed:
  // anything saying where one is reads this first, and so does what a press would
  // do from there (see readSlideOnScreen). Left to the caller to announce, a landing
  // having more to say in the same breath.
  const writeHeading = (headingElement) => {
    const containerEl = containerRef.current;
    const area = headingElement ? readArea(headingElement) : null;
    // A window does not change slide, it rolls: it has nowhere to be heading.
    const heading =
      loop ||
      area === null ||
      area === containerEl.getAttribute(SLIDE_CURRENT_ATTRIBUTE)
        ? null
        : area;
    if (heading === containerEl.getAttribute(SLIDE_HEADING_ATTRIBUTE)) {
      return;
    }
    if (heading === null) {
      containerEl.removeAttribute(SLIDE_HEADING_ATTRIBUTE);
    } else {
      containerEl.setAttribute(SLIDE_HEADING_ATTRIBUTE, heading);
    }
    paintWays();
  };

  const markAnswered = (area) => {
    const order = readMap().slideElements.map(readArea);
    const rank = order.indexOf(area);
    setAnsweredAreas((previous) => [
      ...previous.filter((answered) => order.indexOf(answered) < rank),
      area,
    ]);
  };

  // A slide reporting that what it was there for is done (see Slide's own
  // onnavi_done). Onwards, or back to where it came from when there is nothing
  // after it — a step that has been answered is not a step to stay on.
  const done = (area, event) => {
    markAnswered(area);
    if (!moveNext(event, { released: true })) {
      movePrevious(event, { released: true });
    }
  };

  // The slides a hand dragging the box from this area would bring alongside:
  // the map's neighbours on the axes it drags, read the way the drag reads them
  // (areaTowards knows the holes and a loop's two ends).
  const areasAlongside = (area) => {
    const alongside = [];
    if (travelAxes?.includes("x")) {
      alongside.push(areaTowards(-1, 0, area), areaTowards(1, 0, area));
    }
    if (travelAxes?.includes("y")) {
      alongside.push(areaTowards(0, -1, area), areaTowards(0, 1, area));
    }
    return alongside;
  };

  // mount="near": the content of a slide is asked for before a travel shows
  // it. The neighbours are asked for AT REST, never when a travel sets off: the
  // travel shows the slide it goes to and nothing past it, and a slide built in
  // the render that starts it is a frame the travel waits for. At rest nothing
  // moves, and a hand landing next is still answered after the build.
  const renderNear = (area, { alongside }) => {
    // Asked on every render: a container with nothing waiting stops here.
    if (!trackRef.current?.querySelector(":scope > [data-slide-unrendered]")) {
      return;
    }
    const unrendered = readMap()
      .slideElements.filter((slideElement) =>
        slideElement.hasAttribute("data-slide-unrendered"),
      )
      .map(readArea);
    const near = alongside ? [area, ...areasAlongside(area)] : [area];
    const toRender = near.filter((nearArea) => unrendered.includes(nearArea));
    if (!toRender.length) {
      return;
    }
    setNearAreas((previous) => {
      const added = toRender.filter((nearArea) => !previous.includes(nearArea));
      return added.length ? [...previous, ...added] : previous;
    });
  };

  const writeSlidePlace = (slideElement, { x, y }) => {
    slideElement.style.setProperty("--slide-left", `${x * 100}%`);
    slideElement.style.setProperty("--slide-top", `${y * 100}%`);
  };
  // What one stroke reaches from the slide on screen: its neighbours, but one it holds
  // the user from (the same rule as the gate in goToArea). Under a hand, from the
  // slides its strokes head for as well (see reachFromHeading). The row starts at its
  // first reachable slide, since a scroll range starts at 0 and what lies before
  // cannot be scrolled to.
  const readRowAtRest = (
    { slideElements, areaAt, placeOf },
    currentElement,
  ) => {
    const reachable = new Set();
    const reachFrom = (area) => {
      const element = slideElements.find(
        (slideElement) => readArea(slideElement) === area,
      );
      if (!element) {
        return;
      }
      reachable.add(area);
      const { x, y } = placeOf.get(area) || { x: 0, y: 0 };
      // Never round a loop's ends: the other end is at the far end of the row, and
      // everything between would be empty boxes to scroll through.
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        const neighbour = areaNextTo(areaAt, placeOf, area, dx, dy);
        if (neighbour === undefined) {
          continue;
        }
        const place = placeOf.get(neighbour) || { x: 0, y: 0 };
        const forward = place.y === y ? place.x > x : place.y > y;
        if (
          !element.hasAttribute(
            forward ? "data-prevent-nav-next" : "data-prevent-nav-previous",
          )
        ) {
          reachable.add(neighbour);
        }
      }
    };
    reachFrom(readArea(currentElement));
    for (const area of rowReachRef.current || []) {
      reachFrom(area);
    }
    const origin = {
      ...(placeOf.get(readArea(currentElement)) || { x: 0, y: 0 }),
    };
    for (const slideElement of slideElements) {
      const area = readArea(slideElement);
      if (!reachable.has(area)) {
        continue;
      }
      const place = placeOf.get(area) || { x: 0, y: 0 };
      if (place.x < origin.x) {
        origin.x = place.x;
      }
      if (place.y < origin.y) {
        origin.y = place.y;
      }
    }
    return { reachable, origin };
  };
  // Every slide where the map says it is, except what one stroke must not reach:
  // stacked under the slide on screen, so the row ends there on that side.
  const writeRowAtRest = (
    map,
    currentElement,
    { reachable, origin } = readRowAtRest(map, currentElement),
  ) => {
    const { slideElements, placeOf } = map;
    const currentPlace = placeOf.get(readArea(currentElement)) || {
      x: 0,
      y: 0,
    };
    const rest = {
      x: currentPlace.x - origin.x,
      y: currentPlace.y - origin.y,
    };
    for (const slideElement of slideElements) {
      const area = readArea(slideElement);
      const place = placeOf.get(area) || { x: 0, y: 0 };
      const outOfReach = !reachable.has(area);
      slideElement.toggleAttribute("data-off-row", outOfReach);
      writeSlidePlace(
        slideElement,
        outOfReach ? rest : { x: place.x - origin.x, y: place.y - origin.y },
      );
    }
    originRef.current = origin;
    restPlaceRef.current = rest;
  };
  // A finger taking a row a hand has left snapping starts a stroke of its own, one
  // slide from where the last one goes. The row is still set out around the current
  // slide (the hand has not landed), so it is set out around that one too: a
  // neighbour of it off the row comes on. When the finger takes the row, not at the
  // touch: a slide coming on before the others moves them all by a box, and the
  // scroll position written for it is overwritten by a snap still playing, which
  // only a pan stops (see onFingerTakes). Nor at the lift: the snap would run on
  // onto a slide appearing under it.
  const reachFromHeading = () => {
    const containerEl = containerRef.current;
    const heading = containerEl.getAttribute(SLIDE_HEADING_ATTRIBUTE);
    if (
      !handMovingRef.current ||
      heading === null ||
      rowReachRef.current?.has(heading) ||
      isTakenFromSnap(containerEl)
    ) {
      return;
    }
    const map = readMap();
    const currentElement = map.slideElements.find((slideElement) =>
      slideElement.hasAttribute("data-current"),
    );
    if (!currentElement) {
      return;
    }
    rowReachRef.current = new Set(rowReachRef.current).add(heading);
    const row = readRowAtRest(map, currentElement);
    const { offsetLeft, offsetTop } = currentElement;
    if (
      row.origin.x === originRef.current.x &&
      row.origin.y === originRef.current.y
    ) {
      writeRowAtRest(map, currentElement, row);
      renderNear(heading, { alongside: true });
      return;
    }
    // Every slide moves by a box, and Chrome would snap the row again to the slide it
    // was snapping to, where that slide stands now, over the scroll position written
    // with it: the stroke would start from there. So snapping is off until the
    // finger has scrolled the row, which Chrome then leaves alone, or has lifted.
    // Only the axis that moved is written: a position written is the one this thread
    // knows, behind the one the finger has.
    giveSnappingBack();
    containerEl.setAttribute("data-slide-row-shifted", "");
    writeRowAtRest(map, currentElement, row);
    const movedX = currentElement.offsetLeft - offsetLeft;
    const movedY = currentElement.offsetTop - offsetTop;
    if (movedX) {
      containerEl.scrollLeft += movedX;
    }
    if (movedY) {
      containerEl.scrollTop += movedY;
    }
    const written = {
      left: containerEl.scrollLeft,
      top: containerEl.scrollTop,
    };
    const onScroll = () => {
      if (
        Math.abs(containerEl.scrollLeft - written.left) +
          Math.abs(containerEl.scrollTop - written.top) >
        WRITE_ROUNDING
      ) {
        giveSnappingBack();
      }
    };
    containerEl.addEventListener("scroll", onScroll, { passive: true });
    containerEl.addEventListener("touchend", giveSnappingBack, {
      passive: true,
    });
    containerEl.addEventListener("touchcancel", giveSnappingBack, {
      passive: true,
    });
    snapBackRef.current = () => {
      containerEl.removeEventListener("scroll", onScroll);
      containerEl.removeEventListener("touchend", giveSnappingBack);
      containerEl.removeEventListener("touchcancel", giveSnappingBack);
      containerEl.removeAttribute("data-slide-row-shifted");
    };
    renderNear(heading, { alongside: true });
  };
  // Also when the row lands.
  const giveSnappingBack = () => {
    const snapBack = snapBackRef.current;
    snapBackRef.current = null;
    snapBack?.();
  };
  const sendRowToRest = (currentElement) => {
    const containerEl = containerRef.current;
    if (!restsOn(containerEl, currentElement)) {
      containerEl.scrollTo({
        left: currentElement.offsetLeft,
        top: currentElement.offsetTop,
        behavior: "instant",
      });
    }
  };
  // The travel is over: the stage is struck, every slide goes back where the map
  // says it is and the scroll position takes over from the track. Nothing is seen
  // moving for it, the slide on screen standing at the same place either way, as
  // long as it is all written in one go, which is why this is done here rather
  // than left to a render.
  const settleTravel = () => {
    const track = trackRef.current;
    if (!track) {
      return;
    }
    const map = readMap();
    const { slideElements } = map;
    const currentElement = slideElements.find((slideElement) =>
      slideElement.hasAttribute("data-current"),
    );
    if (!currentElement) {
      return;
    }
    stageRef.current = null;
    trackAnimationRef.current = null;
    // At rest the picture IS the current slide, whatever the last gesture wrote
    // there: an indicator has nothing left to lean towards.
    paintTravelProgress(0);
    rowReachRef.current = null;
    giveSnappingBack();
    writeRowAtRest(map, currentElement);
    for (const slideElement of slideElements) {
      slideElement.removeAttribute("data-slide-offstage");
    }
    const currentArea = readArea(currentElement);
    drawnAreaRef.current = currentArea;
    offsetRef.current = "0% 0%";
    track.style.setProperty("--slide-container-offset", "0% 0%");
    // The scroll range counts the track's translate, and Chrome drops it when a
    // translate change lands in the same update as a layout elsewhere in the page
    // (a tab indicator following the travel): the range keeps a mid-travel value
    // until the box is laid out again, clamping the write below and any swipe.
    // Chrome's alone (Firefox and WebKit are right): laying the track out fixes it.
    track.style.minWidth = "1px";
    // eslint-disable-next-line no-void -- a read for its side effect: the layout
    void track.offsetWidth;
    track.style.minWidth = "";
    containerRef.current.removeAttribute("data-slide-travelling");
    holdPageWhileTravelling(false);
    giveScrollerBack(containerRef.current);
    sendRowToRest(currentElement);
    renderNear(currentArea, { alongside: true });
    // Arrived, so the change can be told (commit="rest"): the picture is at
    // rest and whatever the caller does with it — write the URL, ask a server —
    // costs the gesture nothing anymore.
    const commitAtRest = commitAtRestRef.current;
    if (commitAtRest && commitAtRest.area === currentArea) {
      commitAtRestRef.current = null;
      tellCurrentChange(
        commitAtRest.area,
        { cause: commitAtRest.cause, event: commitAtRest.event },
        commitAtRest.leftArea,
      );
    }
  };

  // Everything positional is decided here, from the DOM, once per render: where
  // each slide stands on the map, which one is current, and how far the track
  // must be for that one to be the one on screen. Reading the DOM is what makes
  // the children free — their shape says nothing about the arrangement, the map
  // does — and it is also the only place that has to agree with itself.
  useLayoutEffect(() => {
    // Read on every render rather than subscribed to: a follower says who it
    // follows in the DOM, and the render that mounted one is the render this
    // runs after.
    followerElementsRef.current = readFollowerElements(containerRef.current);
    const map = readMap();
    const { slideElements, placeOf } = map;
    if (slideElements.length === 0) {
      return;
    }
    const currentElement =
      slideElements.find(
        (slideElement) => readArea(slideElement) === current,
      ) ||
      // Nothing named, or a name nothing answers to: the first slide is the one
      // shown, the way a stack of pages opens on its first page.
      slideElements[0];
    const currentArea = readArea(currentElement);
    paintCurrentArea(currentArea);
    // In the commit the slide changes in, so nothing reads the slide left in between.
    if (!handMovingRef.current) {
      writeHeading(null);
    }
    const realPlaceOf = (area) => placeOf.get(area) || { x: 0, y: 0 };
    const sentBack = sentBackRef.current;
    sentBackRef.current = null;
    // Played only when navi may (see mayAnimateMovement): otherwise the
    // slides land where they go, as for a travel of no duration. A row the hand
    // sent back is no travel asked for: `duration` says nothing of it.
    const durationAsked = sentBack ? WAY_BACK_MAX_MS : durationToMs(duration);
    const durationMs = mayAnimateMovement() ? durationAsked : 0;
    // A change of slide the page changing carries is no travel: the page is
    // the movement, and the slides land where the address puts them (see
    // page_change.js). A travel still playing is cut on the spot, and the
    // indicator riding it with it.
    const landsWithPage =
      isRenderingPageChange() &&
      (stageRef.current ? stageRef.current.area : drawnAreaRef.current) !==
        currentArea;
    if (landsWithPage && trackAnimationRef.current) {
      trackAnimationRef.current.cancel();
      trackAnimationRef.current = null;
      cancelTravelProgressAnimation();
      paintTravelProgress(0);
    }
    const handLanded = handLandedRef.current === currentArea;
    handLandedRef.current = null;
    // Landed: the row is set out around the slide it landed on alone.
    if (handLanded) {
      rowReachRef.current = null;
      giveSnappingBack();
    }
    const still = noTravel || landsWithPage || handLanded;
    // Nothing is travelling, so nothing is staged: the picture to paint is the
    // map itself, and a stage left over from a travel that has just been given
    // up on would be painted instead of it.
    if (still) {
      stageRef.current = null;
    }
    let stage = stageRef.current;
    // Which way this travel goes, kept for the indicator: a whole box lies
    // between the picture and the slide arriving, on the axis it walks.
    let travelStep = null;
    const drawnArea = stage ? stage.area : drawnAreaRef.current;
    const rowBackAsked = rowBackAskedRef.current;
    rowBackAskedRef.current = false;
    // Asked for over a row a hand has left moving: the row belongs to what was asked
    // for, and where the hand's snap would have ended decides nothing.
    const rowTaken =
      handMovingRef.current &&
      !handLanded &&
      (drawnArea !== currentArea || rowBackAsked);
    const rowStand = rowTaken
      ? readRowStand(containerRef.current, slideElements)
      : null;
    if (rowTaken) {
      handMovingRef.current = false;
      writeHeading(null);
      paintTravelProgress(0);
    }
    const travelStarts =
      !still &&
      durationMs > 0 &&
      drawnArea !== undefined &&
      (drawnArea !== currentArea || rowTaken) &&
      slideElements.some(
        (slideElement) => readArea(slideElement) === drawnArea,
      );
    let overRow = null;
    if (travelStarts && rowStand) {
      overRow = stageOverRow(
        rowStand,
        currentArea,
        realPlaceOf,
        travelStepRef.current,
      );
      stage = stageRef.current = {
        placeByArea: overRow.placeByArea,
        area: currentArea,
      };
    } else if (travelStarts) {
      // Where the slide being left IS — the place the stage gave it if a travel
      // was already playing (a press landing mid-travel departs from where the
      // eye is, not from the map), its own place otherwise.
      const departurePlace = stage
        ? (stage.placeByArea.get(drawnArea) ?? realPlaceOf(drawnArea))
        : realPlaceOf(drawnArea);
      const step = travelStepRef.current || {
        x: Math.sign(realPlaceOf(currentArea).x - realPlaceOf(drawnArea).x),
        y: Math.sign(realPlaceOf(currentArea).y - realPlaceOf(drawnArea).y),
      };
      travelStep = step;
      // Kept, not replaced: the slides a chain of quick presses has already
      // left behind are still trailing off screen, and taking them off stage
      // now would blink them out mid-travel.
      const placeByArea = new Map(stage?.placeByArea);
      placeByArea.set(drawnArea, departurePlace);
      const arrivalPlace = {
        x: departurePlace.x + step.x,
        y: departurePlace.y + step.y,
      };
      // The cell the arriving slide takes, taken back from whoever was left
      // standing on it: a travel turned around mid-flight comes back over
      // ground it has just covered, and the slide it left there would be
      // underneath the one arriving — two pictures in one box.
      for (const [stagedArea, stagedPlace] of placeByArea) {
        if (
          stagedArea !== drawnArea &&
          stagedArea !== currentArea &&
          stagedPlace.x === arrivalPlace.x &&
          stagedPlace.y === arrivalPlace.y
        ) {
          placeByArea.delete(stagedArea);
        }
      }
      placeByArea.set(currentArea, arrivalPlace);
      stage = stageRef.current = { placeByArea, area: currentArea };
    }
    // Said about the travel now being drawn and about no other: a re-render in
    // the middle of one reads the stage back, which already knows.
    travelStepRef.current = null;
    const placeOfArea = (area) =>
      (stage && stage.placeByArea.get(area)) || realPlaceOf(area);
    const currentPlace = placeOfArea(currentArea);
    // A transfer waiting for a travel that never happened — a controlled
    // `current` the caller chose not to move: dropped, the focus has no
    // business going anywhere. The one for a travel that DID happen stays,
    // and lands once the slide it is for is final (see landFocusHandOver).
    if (
      focusHandOverRef.current &&
      focusHandOverRef.current.area !== readArea(currentElement)
    ) {
      focusHandOverRef.current = null;
    }
    // Read before anything is marked: setting inert below moves the focus out by
    // itself, so afterwards there is no way to tell whether it was inside. What
    // this is for is the travel nobody asked for — a `current` prop moved from
    // outside, with the keyboard still on the slide about to go out of reach. A
    // travel someone asked for has its own transfer waiting (focusHandOverRef),
    // and that one knows what was pressed.
    const focusIsLeaving =
      !focusHandOverRef.current &&
      slideElements.some(
        (slideElement) =>
          slideElement !== currentElement &&
          slideElement.contains(document.activeElement),
      );
    // Read before the row is written: what the slide holds decides where it ends.
    if (!stage) {
      writeRowAtRest(map, currentElement);
    }
    const onRow = ({ x, y }) => ({
      x: x - originRef.current.x,
      y: y - originRef.current.y,
    });
    for (const slideElement of slideElements) {
      const area = readArea(slideElement);
      const isCurrent = slideElement === currentElement;
      slideElement.toggleAttribute("data-current", isCurrent);
      slideElement.toggleAttribute("data-slide-displaced", !isCurrent);
      // Off stage only while a travel asked for plays: at rest a hand can bring in
      // any of them, and it would find them unpainted.
      const onStage = Boolean(stage) && stage.placeByArea.has(area);
      slideElement.toggleAttribute(
        "data-slide-offstage",
        Boolean(stage) && !onStage,
      );
      if (onStage) {
        slideElement.removeAttribute("data-off-row");
        writeSlidePlace(slideElement, onRow(stage.placeByArea.get(area)));
      }
      if (isCurrent) {
        // Reachable again first, so the focus below has somewhere to land: an
        // inert element cannot take it.
        slideElement.removeAttribute("inert");
      }
    }
    const track = trackRef.current;
    containerRef.current.toggleAttribute(
      "data-slide-travelling",
      Boolean(stage),
    );
    holdPageWhileTravelling(Boolean(stage));
    // No scroller for as long as the travel plays (see snap_left_running.js), not
    // only until the snap is over: given back with the track still displaced,
    // Chrome snaps the next write to places the slides do not stand at.
    if (rowTaken) {
      takeScrollerFromSnap(containerRef.current);
    }
    // How far the track stands from where the scroll position rests: none at rest. A
    // box that is no scroller has no position, and the track says it all.
    const rowPlace = onRow(currentPlace);
    const restPlace = isTakenFromSnap(containerRef.current)
      ? { x: 0, y: 0 }
      : restPlaceRef.current;
    const offset = `${(restPlace.x - rowPlace.x) * 100}% ${(restPlace.y - rowPlace.y) * 100}%`;
    // The travel that was ASKED for is still one box, whatever is left of it to
    // cover: what is left takes what is left of the duration.
    const offsetTargetBefore = offsetRef.current;
    // Where the track IS, read before anything is written: a travel asked for
    // while another is still playing must carry on from what is on screen. The
    // previous TARGET is where the last travel was going, not where it got to —
    // starting from it would jump the track to the end of a move that never
    // finished, and only then slide back.
    // Read, rather than left implicit: an animation with only a "to" keyframe
    // starts from the UNDERLYING value, which is the resting offset (the CSS
    // var just below) and not the moving one — the animation being replaced
    // does not contribute to it. So the position on screen is a thing to go and
    // fetch, and having it in hand is also what allows the pace below.
    // Measured off the box, in px, and not read off the computed `translate`:
    // see trackOffsetPx for what that value looks like mid-animation.
    const travelInFlight = trackAnimationRef.current?.playState === "running";
    let offsetOnScreen;
    if (travelInFlight) {
      const onScreenPx = trackOffsetPx(track, containerRef.current);
      offsetOnScreen = `${onScreenPx.x}px ${onScreenPx.y}px`;
    }
    if (overRow) {
      offsetOnScreen = rowStand.offset;
    }
    const offsetBefore = offsetOnScreen ?? offsetRef.current;
    offsetRef.current = offset;
    track.style.setProperty("--slide-container-offset", offset);
    // A travel to this very offset is already playing: left to play. Same
    // courtesy as the stage above — a re-render in the middle of a travel (a
    // signal read higher up answering) changes nothing here, and setting off
    // again from the on-screen position would replay what is left over a full
    // duration (the ask is zero, so ratioOfOneTravel answers 1), slowing the
    // travel at every re-render.
    const sameTravelPlaying = travelInFlight && offsetTargetBefore === offset;
    const travels =
      !sameTravelPlaying &&
      !still &&
      durationMs > 0 &&
      offsetBefore !== undefined &&
      offsetBefore !== offset;
    let arrived = null;
    if (travels) {
      // The time it takes is the distance it has left to cover: a travel picked
      // up a fifth of the way through goes back in a fifth of the time, so what
      // one sees keeps the speed it already had instead of crawling back over a
      // short distance for a full duration. One box in `duration` is the pace;
      // this only ever shortens it (a longer travel is not made slower, which
      // would make a two-box move drag).
      const travelRatio = overRow
        ? ratioOfOneBox(track, offsetBefore, offset)
        : ratioOfOneTravel(track, offsetBefore, offset, offsetTargetBefore);
      const travelMs = sentBack
        ? durationOfWayBack(travelRatio, sentBack.speed)
        : durationMs * travelRatio;
      // Already moving, so there is no ease-in to play: it would stall the track
      // for an instant right where the eye is following it.
      const easing = travelInFlight || overRow ? "ease-out" : "ease";
      // Cancelled rather than layered: two animations on the same property
      // would blend, and what one sees then is neither of the two moves.
      trackAnimationRef.current?.cancel();
      trackAnimationRef.current = track.animate(
        [{ translate: offsetBefore }, { translate: offset }],
        // Backwards: the first frame's clock can read a fraction of a millisecond
        // before the start time Chrome gives the animation, which would show the
        // travel already over.
        { duration: travelMs, easing, fill: "backwards" },
      );
      // The trait travels with the slides, from a whole box away.
      const stepProgress = travelStep ? travelStep.x || travelStep.y : 0;
      const progressFrom = overRow ? overRow.progress : stepProgress;
      // The slide the picture leans on for the length of it is the one being
      // LEFT: it is the second one in the frame until the travel is over.
      animateTravelProgress(
        progressFrom,
        travelMs,
        easing,
        overRow ? overRow.leaningArea : drawnArea,
      );
      if (sentBack) {
        // On the clock of the frame the row was read in: started when it is first
        // drawn, it would hold a row moving this fast still for a frame.
        for (const animation of [
          trackAnimationRef.current,
          ...progressAnimationsRef.current,
        ]) {
          animation.startTime = document.timeline.currentTime;
        }
      }
      // Presses still waiting behind this one: it is already late, so it is
      // sent home at once rather than played out at the pace of someone who
      // has stopped pressing. Someone pressing → four times is asking to be
      // four slides further, not to watch four travels.
      if (pendingRollsRef.current.length) {
        hurryTravel(trackAnimationRef.current);
      }
      // Arrived: the map is the truth again (see settleTravel). Attached before
      // the window's own roll back just below, so the stage is struck first and
      // whatever that one renders is drawn from the map.
      const trackAnimation = trackAnimationRef.current;
      // A row taken a few pixels from where it goes is there before what the
      // browser plays on it is over, which would go on once it is given back.
      arrived = rowTaken
        ? Promise.all([trackAnimation.finished, new Promise(afterSnapEnded)])
        : trackAnimation.finished;
      arrived.then(
        () => {
          if (trackAnimationRef.current === trackAnimation) {
            settleTravel();
          }
        },
        () => {
          // cancelled by the next travel — that one carries the stage on
        },
      );
    } else if (stage && trackAnimationRef.current?.playState !== "running") {
      // Staged with nothing left to play: a travel that was drawn and then had
      // its animation taken away (a duration set to 0, a re-render landing
      // between the two). Struck at once rather than left standing, since the
      // thing it was standing for is over.
      settleTravel();
    }
    // The row taken with nothing playing to give it back (no duration, a page change
    // carrying the slide): no scroller for as long as the compositor takes to hear it.
    if (!stageRef.current && isTakenFromSnap(containerRef.current)) {
      afterSnapEnded(() => {
        if (trackAnimationRef.current?.playState !== "running") {
          settleTravel();
        }
      });
    }
    // A window waiting for its travel to be over (see goToArea's own loop
    // branch): the animation says when, and says it about the move that just
    // started rather than about a duration counted out beside it.
    const rollBack = rollBackRef.current;
    if (rollBack) {
      rollBackRef.current = null;
      if (travels) {
        arrived.then(rollBack, () => {
          // cancelled by the next travel — that one answers for it
        });
      } else {
        requestAnimationFrame(rollBack);
      }
    }
    // The slide a transfer waits for is current (any other one was dropped
    // above): it lands once the renders this commit sets off are over.
    if (focusHandOverRef.current) {
      landFocusHandOver();
    }
    // The keyboard is on a slide about to go out of reach and nobody has moved
    // it: inert would drop it on the floor (document.body), so it is handed to
    // the slide on screen instead. No event to read — this travel was asked for
    // by code — so the transfer has nothing but the modality to go on.
    if (focusIsLeaving) {
      // Nobody pressed anything here, so what is focused is content by
      // definition — but it is still the slide being left that has to remember
      // it, and it has to be done before inert takes it away.
      const leavingElement = slideElements.find(
        (slideElement) =>
          slideElement !== currentElement &&
          slideElement.contains(document.activeElement),
      );
      if (leavingElement) {
        rememberFocus(leavingElement, document.activeElement);
      }
      handOverFocus(
        currentElement,
        prepareFocusTransfer(undefined, debugFocus),
        undefined,
      );
    }
    // Out of reach LAST, once the keyboard has already moved on: a browser
    // takes the focus off an element the moment it becomes inert, and on its
    // own schedule — doing this first would let that undo the landing above and
    // leave the focus on nothing. A transfer still on its way does it itself,
    // once landed.
    if (!focusHandOverRef.current) {
      markOutOfReach(currentElement);
    }
    // What is on screen now, for the travel after this one to depart from.
    // While a travel is playing the stage is the one that knows (it holds the
    // slide being travelled TO, which is what one is looking at), so this is
    // only ever written at rest.
    if (!stageRef.current) {
      drawnAreaRef.current = currentArea;
    }
    // What a travel can show next (mount="near"), around where the picture
    // SETTLES: a request from outside is walked to by an effect running after
    // this one, in the same commit, and the slides around a picture about to be
    // walked away from would be built for nothing. The neighbours only at
    // rest, see renderNear.
    const settlingArea =
      (requestIsNews() &&
        reachableTowards(currentArea, ownAreaOf(currentFromCaller))) ||
      currentArea;
    renderNear(settlingArea, { alongside: !stageRef.current });
    // Something moved the row under it at rest: an opening, a page changing, a
    // slide added before it. Under a hand it stays where the hand has it.
    if (!stageRef.current && !handMovingRef.current) {
      sendRowToRest(currentElement);
    }
    // Said last, and after data-current has been written: what a travel would do
    // is read off the map from the slide on screen, and off the locks that slide is
    // wearing in this very commit.
    paintWays();
    // …and once everything this commit had to write is written, the box says so
    // — a single announcement for a render that may have changed several of the
    // facts at once.
    announceState();
  });

  /**
   * @returns {boolean} whether it moved — false is "there was nowhere to go",
   *   which is what lets a key that changes nothing keep its own meaning.
   */
  const goToArea = (
    area,
    { forward, event, value, released, dx = 0, dy = 0, landed } = {},
  ) => {
    // A window mid-roll cannot travel yet: it is on its way somewhere and the
    // content that goes with it has not moved, so a second travel would be
    // about a picture nobody is looking at. The press is not lost though — it
    // waits for the roll to end, which is what makes three quick presses on a
    // carousel move three steps instead of one.
    if (rollingRef.current) {
      pendingRollsRef.current.push({
        area,
        forward,
        event,
        value,
        released,
        dx,
        dy,
      });
      // And the one in flight is sent home: waiting out a travel at its own
      // pace before the next one starts is what makes a carousel feel
      // unresponsive — the press has to show on screen while the finger is
      // still down, and here that means arriving, then setting off again.
      hurryTravel(trackAnimationRef.current);
      return true;
    }
    const { slideElements, placeOf } = readMap();
    const currentElement =
      slideElements.find((slideElement) =>
        slideElement.hasAttribute("data-current"),
      ) || slideElements[0];
    if (!area) {
      return false;
    }
    // What a press leaves is the slide on screen, which is what paintWays offers from.
    // A landing is the row arriving there, and what it leaves is the current one.
    const areaLeft = landed
      ? readArea(currentElement)
      : (readSlideOnScreen(containerRef.current) ?? readArea(currentElement));
    const elementLeft =
      slideElements.find(
        (slideElement) => readArea(slideElement) === areaLeft,
      ) || currentElement;
    if (forward === undefined) {
      // Asked for by name (--navi-go-to-slide, --navi-back) rather than by a
      // direction: which way it is is still a fact, read off the map, and it is
      // what says which of the two locks below applies.
      const from = placeOf.get(areaLeft) || { x: 0, y: 0 };
      const to = placeOf.get(area) || { x: 0, y: 0 };
      forward = to.y === from.y ? to.x > from.x : to.y > from.y;
    }
    // The one gate every way out goes through — a key, a command, a button, an
    // event dispatched by hand: a slide that holds on to the user holds them
    // whatever they press. Read off the slide being LEFT, because that is what
    // has a reason to keep them (an answer still missing, a step not taken).
    // `released` is the slide letting go itself (--navi-done, see Slide): the
    // one departure the forward hold does not apply to. Said here rather than
    // by dropping the attribute, which stays the render's to write — a hold
    // meant to stay (an explicit preventNavNext) is still there on the way back.
    if (
      area !== areaLeft &&
      (forward
        ? !released && elementLeft.hasAttribute("data-prevent-nav-next")
        : elementLeft.hasAttribute("data-prevent-nav-previous"))
    ) {
      return false;
    }
    if (area === readArea(currentElement)) {
      // Nowhere to go, unless a hand has left the row on its way off this slide.
      if (!handMovingRef.current) {
        return false;
      }
      rowBackAskedRef.current = true;
      askRowBack((count) => count + 1);
      return true;
    }
    // The focus moves here, while the event that asked for it is still in hand:
    // who pressed what, and whether they were on the keyboard, is knowable now
    // and gone a render later. The slide arriving is made reachable on the spot
    // for that — it is out of reach only because it was not on screen, and it is
    // about to be.
    const arrivingElement = slideElements.find(
      (slideElement) => readArea(slideElement) === area,
    );
    if (arrivingElement) {
      const focusedElement = document.activeElement;
      if (focusIsLoose(currentElement, containerRef.current)) {
        // What the slide being left was left on, so coming back comes back to
        // it — the way out one pressed excepted (see rememberFocus).
        rememberFocus(currentElement, focusedElement);
        arrivingElement.removeAttribute("inert");
        focusHandOverRef.current = {
          area,
          focusTransfer: prepareFocusTransfer(event, debugFocus),
          event,
        };
      }
    }
    if (value !== undefined) {
      setValueByArea((previous) => ({ ...previous, [area]: value }));
    }
    cameFromRef.current = {
      ...cameFromRef.current,
      [area]: readArea(currentElement),
    };
    // Which way this travel is drawn, said by what asked for it rather than
    // read off the map: a window stepping off its last slide comes back on its
    // first, and between those two places the map says "all the way back" when
    // the press said "one forward". Nothing to say when the travel was asked
    // for by name — there the map is the only one who knows.
    travelStepRef.current =
      dx || dy ? { x: Math.sign(dx), y: Math.sign(dy) } : null;
    if (loop) {
      // A window does not change slide, it rolls: the travel plays, and once it
      // is over the window is put back where it rests while whoever owns the
      // content moves it one step. Both in the same tick — the return to rest
      // and the new content are the same picture, and a render between them
      // would show the old one in the new place.
      rollingRef.current = true;
      setRollingArea(area);
      rollBackRef.current = () => {
        rollingRef.current = false;
        setRollingArea(null);
        setNoTravel(true);
        onLoop?.({ area, dx, dy, event });
      };
      return true;
    }
    const leftArea = readArea(currentElement);
    setCurrentAreaState(area);
    if (!onCurrentChange && !currentSignal) {
      return true;
    }
    // What asked for this, read off the interaction rather than carried down
    // from every caller: it is a fact about the event, and the event is here.
    // A caller writing the change somewhere that keeps a trace — the URL, a
    // history — needs it to know whether a place was aimed at or browsed past.
    const cause = causeOfEvent(event);
    if (commit === "rest" && !landed) {
      // The travel first, the change once it is over: a caller putting it
      // somewhere expensive or visible (the URL, the address bar, a server)
      // must not be asked for it sixty times a second, and the picture must not
      // wait for it either. The container holds the slide it is travelling to
      // until the answer comes — being ahead of its controller for the length of
      // one travel is the whole point.
      setProvisionalArea(area);
      commitAtRestRef.current = { area, leftArea, cause, event };
      return true;
    }
    tellCurrentChange(area, { cause, event }, leftArea);
    return true;
  };

  // The caller learns where the container is going, and may say no: asked
  // BEFORE the bound state is written, so a refused travel leaves nothing
  // behind — no entry stacked, none rewritten. Told here rather than by the
  // caller so that it hears about the travels that HAPPENED and about no
  // others: the ones a lock refused never reach this point.
  //
  // `false` refuses — a guard that says no, a session that is gone — and a
  // promise answers late, once whatever it had to ask has answered: the travel
  // plays meanwhile and the state waits for the answer, the container ahead of
  // it for that long. A refused change is undone here, so what one sees never
  // disagrees with what the caller holds: the slide goes back where it came
  // from.
  const tellCurrentChange = (area, detail, leftArea) => {
    const askedChange = {};
    askedChangeRef.current = askedChange;
    const answer = onCurrentChange ? onCurrentChange(area, detail) : undefined;
    if (answer === false) {
      goBackToRefusedArea(leftArea);
      return;
    }
    if (!answer || typeof answer.then !== "function") {
      writeAreaAsked(area, { cause: detail.cause });
      return;
    }
    answer.then((value) => {
      // A travel told since is the one the state waits for.
      if (askedChangeRef.current !== askedChange) {
        return;
      }
      if (value === false) {
        goBackToRefusedArea(leftArea);
        return;
      }
      writeAreaAsked(area, { cause: detail.cause });
    });
  };
  const goBackToRefusedArea = (leftArea) => {
    setProvisionalArea(null);
    setCurrentAreaState(leftArea);
    // The state still holds the slide left when the travel was the
    // container's own, and this writes nothing. Asked by the state itself, it
    // is written over rather than stacked on: the entry that asked for the
    // refused slide is the one being corrected, and a refusal is not a place
    // one was.
    writeAreaAsked(leftArea, { cause: "refusal" });
  };

  // Something outside the box asks for a slide: the application writing the
  // bound signal, and — when that signal is a route's own (see
  // docs/navigation.md) — a load on a link, a traversal, an address typed by
  // hand. All the same event here, and the answer to all of them is the same:
  // it is a REQUEST, walked to rather than jumped to.
  //
  // Walked, because the request comes from outside and the road may be closed:
  // every slide between here and there is asked to let go the way a key going
  // that way would ask it, and the first one that holds is where one stops.
  // `?step=done` cannot open a confirmation screen for something nobody sent.
  // Whatever the walk comes to, the state is then written with the area
  // actually shown: it says where one IS, never where one asked to be.
  //
  // Read on every render rather than subscribed to a dependency: the slides are
  // not always there when the request is (a screen whose content arrives a
  // request later), and what nothing has answered yet must still be answered
  // once it can be.
  useLayoutEffect(() => {
    if (!requestIsNews()) {
      // Not news: nothing held outside, nothing moved, or this container
      // reading back what it wrote itself.
      return;
    }
    // The slide asked for is not rendered yet — no slides at all, or one whose
    // content arrives a request later. Not a refusal: nothing is remembered and
    // nothing is written, and the render that brings the slide asks again. A
    // name that will never be a slide is the state's to refuse (`oneOf`), not
    // the container's: from here, "later" and "never" look the same. Nor is a
    // place shown by another container sharing the state — a row of a column
    // of rows stays where it was while the state names a place in another one.
    const areaAsked = ownAreaOf(currentFromCaller);
    if (
      !readMap().slideElements.some(
        (slideElement) => readArea(slideElement) === areaAsked,
      )
    ) {
      return;
    }
    areaAskedSeenRef.current = currentFromCaller;
    // Where the box IS, read off the DOM: `current` is undefined until someone
    // names a slide, and the container standing on its first one is a fact only
    // the map knows (see the layout effect that paints it).
    const areaOnScreen = containerRef.current.getAttribute(
      SLIDE_CURRENT_ATTRIBUTE,
    );
    // Standing on the first slide by default holds a rank, and the slide at
    // that rank changes with their order. Someone outside is naming slides, so
    // the one on screen is held by its name from this answer on.
    if (current !== areaOnScreen) {
      setCurrentAreaState(areaOnScreen);
    }
    if (areaAsked === areaOnScreen) {
      return;
    }
    const reached = reachableTowards(areaOnScreen, areaAsked);
    if (reached && reached !== areaOnScreen) {
      // Told rather than asked: the walk above has already put every lock on
      // the way the question goToArea would have put the first one, and this
      // travel has no interaction behind it to hand a focus to — the slide
      // arriving is handed the keyboard by the layout effect, the way it is for
      // any travel nobody pressed anything for.
      setCurrentAreaState(reached);
      tellCurrentChange(reached, { cause: "state" }, areaOnScreen);
      return;
    }
    // A slide the map gives no place to, or one the walk is not allowed to
    // reach: the state is put back on the slide one is actually looking at,
    // rather than left saying one is somewhere one is not. A caller holding
    // `current` themselves is told instead — it is their value to correct.
    if (currentSignal) {
      writeAreaAsked(areaOnScreen, { cause: "refusal" });
      return;
    }
    onCurrentChange?.(areaOnScreen, { cause: "state", event: null });
  });

  // The press kept during a roll, taken once the window rests and the travel is
  // given back (noTravel off): by direction when there was one, so it is read
  // against the map as it is NOW — the content moved one step under the window
  // in between.
  useLayoutEffect(() => {
    if (noTravel || rollingRef.current || !pendingRollsRef.current.length) {
      return;
    }
    const { area, dx, dy, event, value, released } =
      pendingRollsRef.current.shift();
    if (dx || dy) {
      move(dx, dy, event, { value, released });
      return;
    }
    goToArea(area, { event, value, released });
  }, [noTravel]);

  // Hand the focus to a slide: what it was left on if it remembers something,
  // and otherwise the ladder every container uses — which passes over the ways
  // out (they say so themselves, see SlideNavButton).
  //
  // A slide with nothing focusable in it leaves the ladder empty-handed, and
  // that is what this box is for: it takes the keyboard itself (see its own
  // tabIndex), so the arrows keep working and the ring says where one is.
  //
  // In two steps, and they are two different moments — the same split every
  // openable surface makes (a dialog's openEffect transfers focus once the
  // dialog is OPEN, not when it was asked to open). `prepareFocusTransfer` has
  // to read the interaction — which element a mousedown landed on, whether the
  // modality is the keyboard — while the event is still being dispatched. The
  // landing waits for the slide's DOM to be final (see landFocusHandOver).
  const handOverFocus = (slideElement, focusTransfer, event) => {
    focusTransfer.transferFocus(event, slideElement);
    // Asked of the SLIDE, not of this box: the box contains itself, so asking
    // it would answer "yes, it is here" for the very case this is about — a
    // slide with nothing focusable, where the keyboard is already on the box
    // and must be put back on it, if only to say so with a ring the modality of
    // this travel decides (arriving by key shows one, by click does not).
    const containerEl = containerRef.current;
    if (containerEl && !slideElement.contains(document.activeElement)) {
      if (document.activeElement === containerEl) {
        // Already here, and .focus() on what is already focused does nothing at
        // all — the browser will not reconsider its focus ring for it. So the
        // focus is given up for an instant and taken back, which is the only
        // way to say "same place, but arrived at with the keyboard this time":
        // travelling by key from a box that was clicked into must show a ring.
        containerEl.blur();
      }
      containerEl.focus({
        preventScroll: true,
        focusVisible: focusTransfer.focusVisible,
      });
    }
  };

  // The transfer prepared in goToArea lands once the slide it is for is the
  // current one AND everything the travel set off has rendered — which is
  // later than this box's own commit. A travel hands the slide a value
  // (useSlideValue), and what reads it below a component that skipped its own
  // render is re-rendered by Preact in a commit of its own, after this one. A
  // screen keyed by it, a form whose uncontrolled fields must start again from
  // a new prefill, replaces its whole subtree there: a focus landed before it
  // goes to document.body with the node. Nor can the slide say when it is done
  // from its own layout effect: rendered in the same pass as this box, its
  // effects run before this box has made it current.
  // Preact drains its render queue in one go, the renders it cascades into
  // included, so a microtask queued from this commit runs after all of them.
  // Until then the slide being left stays within reach (see markOutOfReach):
  // inert would take the keyboard off it first, and drop it on document.body.
  const landFocusHandOver = () => {
    const focusHandOver = focusHandOverRef.current;
    afterRendersSettle(() => {
      // Already landed by an earlier commit of this cascade, given up on, or
      // replaced by the transfer of a newer travel.
      if (focusHandOverRef.current !== focusHandOver || !trackRef.current) {
        return;
      }
      focusHandOverRef.current = null;
      const currentElement = readMap().slideElements.find((slideElement) =>
        slideElement.hasAttribute("data-current"),
      );
      if (!currentElement) {
        return;
      }
      if (readArea(currentElement) === focusHandOver.area) {
        handOverFocus(
          currentElement,
          focusHandOver.focusTransfer,
          focusHandOver.event,
        );
      }
      markOutOfReach(currentElement);
    });
  };

  // Every slide but the one on screen out of reach (see focus_hand_over.js).
  const markOutOfReach = (currentElement) => {
    markPartsOutOfReach(readMap().slideElements, currentElement);
  };

  /**
   * @param {number} dx
   * @param {number} dy
   * @param {string} [fromArea] - where to step from. The slide on screen when
   *   nothing says otherwise; named only by a walk that is not standing there
   *   (see reachableTowards).
   * @returns {string|undefined} the area one step that way, if there is one.
   *   Nothing there means the direction is simply not offered — no wrapping, no
   *   nearest-match: a map is read as a map, and a move landing nowhere would
   *   break that reading. Walks over its own cells first, so a spanning area
   *   leaves by its far edge rather than onto itself.
   */
  const areaTowards = (dx, dy, fromArea) => {
    const { slideElements, areaAt, placeOf } = readMap();
    const currentElement =
      slideElements.find((slideElement) =>
        slideElement.hasAttribute("data-current"),
      ) || slideElements[0];
    const currentArea = fromArea ?? readArea(currentElement);
    if (!loop) {
      return areaNextTo(areaAt, placeOf, currentArea, dx, dy);
    }
    let { x, y } = placeOf.get(currentArea) || { x: 0, y: 0 };
    // How far the line being walked goes: stepping off one of a window's ends
    // comes back on the other, since a window has no ends.
    const line = [...areaAt.keys()]
      .map((key) => key.split(",").map(Number))
      .filter(([cellX, cellY]) => (dx ? cellY === y : cellX === x))
      .map(([cellX, cellY]) => (dx ? cellX : cellY));
    const first = Math.min(...line);
    const last = Math.max(...line);
    let steps = 0;
    while (true) {
      x += dx;
      y += dy;
      if (dx) {
        x = x < first ? last : x > last ? first : x;
      } else {
        y = y < first ? last : y > last ? first : y;
      }
      const area = areaAt.get(`${x},${y}`);
      if (area === currentArea || area === undefined) {
        // A hole, or a cell of the area one is already on: keep walking — and
        // give up once the whole line has been walked, which only happens when
        // there is nowhere else on it to go.
        if ((steps += 1) > line.length) {
          return undefined;
        }
        continue;
      }
      return area;
    }
  };
  const move = (dx, dy, event, { value, released } = {}) =>
    goToArea(areaTowards(dx, dy, readSlideOnScreen(containerRef.current)), {
      forward: dx > 0 || dy > 0,
      event,
      value,
      released,
      dx,
      dy,
    });

  // "next"/"previous" are the same movement said without a direction, which is
  // all a line ever needs: to the right, or downwards when that is where the
  // slides are. On a map they mean the same thing, and fall back to the other
  // axis when there is nothing that way — a step onwards, however the screens
  // happen to be arranged.
  const moveNext = (event, options) =>
    vertical
      ? move(0, 1, event, options) || move(1, 0, event, options)
      : move(1, 0, event, options) || move(0, 1, event, options);
  const movePrevious = (event, options) =>
    vertical
      ? move(0, -1, event, options) || move(-1, 0, event, options)
      : move(-1, 0, event, options) || move(0, -1, event, options);

  /**
   * How far the map lets one get towards an area, walking from where the
   * container stands.
   *
   * What the ADDRESS asks for goes through here rather than straight to
   * goToArea: a URL comes from OUTSIDE the walk — typed, shared, kept from a
   * session that has moved on — so every slide on the way is asked to let go,
   * exactly as a hand or a key going that way would ask it, and the first one
   * that holds is where one stops. Jumped to instead, an address would open the
   * one screen the walk itself cannot reach: the confirmation of something
   * nobody sent. Stopping short is not a failure either — a wizard reopens as
   * far along as it is allowed to, which is where the reader left off.
   *
   * @returns {string|undefined} the area one ends up on, undefined for a name
   *   this map does not know.
   */
  const reachableTowards = (fromArea, targetArea) => {
    const { slideElements, placeOf } = readMap();
    const target = placeOf.get(targetArea);
    if (!target || !placeOf.has(fromArea)) {
      return undefined;
    }
    if (loop) {
      // A window has no walls to walk into: its slides are one endless line,
      // and what they show is whoever owns the content to place.
      return targetArea;
    }
    const holds = (area, forward) => {
      const slideElement = slideElements.find(
        (slideElement) => readArea(slideElement) === area,
      );
      return slideElement?.hasAttribute(
        forward ? "data-prevent-nav-next" : "data-prevent-nav-previous",
      );
    };
    let area = fromArea;
    // A walk crosses each slide at most once — beyond that a map is reading
    // itself in circles.
    let stepsLeft = slideElements.length;
    while (area !== targetArea && stepsLeft--) {
      const place = placeOf.get(area);
      // Along the row first, then down: the order a map is read in.
      const dx = Math.sign(target.x - place.x);
      const dy = dx ? 0 : Math.sign(target.y - place.y);
      if (!dx && !dy) {
        break;
      }
      if (holds(area, dx > 0 || dy > 0)) {
        break;
      }
      const next = areaTowards(dx, dy, area);
      if (!next) {
        break;
      }
      area = next;
    }
    return area;
  };

  // Where a hand has the row, in the terms of --slide-travel-progress: from the
  // current slide while it stands next to it, and past that between the two it
  // stands between, as far as the hand carries it.
  const paintNativeRow = ({ finger }) => {
    const containerEl = containerRef.current;
    if (
      trackAnimationRef.current?.playState === "running" ||
      isTakenFromSnap(containerEl)
    ) {
      return;
    }
    const slideElements = Array.from(trackRef.current.children);
    const currentElement = slideElements.find((slideElement) =>
      slideElement.hasAttribute("data-current"),
    );
    if (!currentElement) {
      return;
    }
    if (restsOn(containerEl, currentElement)) {
      if (handMovingRef.current) {
        if (!finger) {
          writeHeading(null);
        }
        paintTravelProgress(0);
      }
      return;
    }
    handMovingRef.current = true;
    const { base, toward, fraction, forward } = readRowStretch(
      containerEl,
      slideElements,
      currentElement,
    );
    const baseArea = readArea(base);
    for (const element of travelPainters()) {
      if (base === currentElement) {
        element.removeAttribute(SLIDE_BASE_ATTRIBUTE);
      } else {
        element.setAttribute(SLIDE_BASE_ATTRIBUTE, baseArea);
      }
      element.style.setProperty(
        "--slide-travel-progress",
        forward ? -fraction : fraction,
      );
    }
    // Nothing will say when a trackpad's fingers leave, and a long stroke would
    // keep the first tab lit for the whole trip: the nearest slide answers. A finger
    // has a lift to wait for (headNativeRow), and until then the slide held stands.
    if (!finger) {
      writeHeading(fraction >= 0.5 && toward ? toward : base);
    }
    paintTravelToward(toward ? readArea(toward) : null);
  };

  // A finger has lifted and the row moves: on past the slide it stands after, or
  // back to it. Already standing on one, it has arrived, whichever way it came.
  // Sent back to the slide the stroke set off from, it goes there and no further,
  // which its momentum is not left to decide (see native_row_scroll.js).
  const headNativeRow = (lift) => {
    if (
      !handMovingRef.current ||
      trackAnimationRef.current?.playState === "running"
    ) {
      return;
    }
    const slideElements = Array.from(trackRef.current.children);
    const currentElement = slideElements.find((slideElement) =>
      slideElement.hasAttribute("data-current"),
    );
    if (!currentElement) {
      return;
    }
    // Where the last stroke was headed when this one landed on its snap.
    const setOffArea = readSlideOnScreen(containerRef.current);
    const setOffElement = slideElements.find(
      (slideElement) => readArea(slideElement) === setOffArea,
    );
    if (isOnItsWayBackTo(setOffElement, lift)) {
      sentBackRef.current = { speed: lift.speed };
      goToArea(setOffArea, { event: new Event("scrollend") });
      return;
    }
    const { base, toward, fraction, forward } = readRowStretch(
      containerRef.current,
      slideElements,
      currentElement,
    );
    const goesOn = fraction > 0 && lift.forward === forward;
    writeHeading(goesOn && toward ? toward : base);
    announceState();
  };

  const landNativeRow = (scrollEndEvent) => {
    if (!handMovingRef.current) {
      return;
    }
    const containerEl = containerRef.current;
    const { slideElements, placeOf } = readMap();
    const landedElement = pageAtRest(containerEl, slideElements);
    if (!landedElement) {
      return;
    }
    handMovingRef.current = false;
    const area = readArea(landedElement);
    const currentArea = containerEl.getAttribute(SLIDE_CURRENT_ATTRIBUTE);
    if (area === currentArea) {
      writeHeading(null);
      paintTravelProgress(0);
      settleTravel();
      return;
    }
    paintTravelProgress(0);
    const event = scrollEndEvent ?? new Event("scrollend");
    if (loop) {
      // A window does not change slide, it rolls: back at rest in the render the
      // content moves in, the two being the same picture.
      const from = placeOf.get(currentArea) || { x: 0, y: 0 };
      const to = placeOf.get(area) || { x: 0, y: 0 };
      setNoTravel(true);
      onLoop?.({
        area,
        dx: Math.sign(to.x - from.x),
        dy: Math.sign(to.y - from.y),
        event,
      });
      return;
    }
    handLandedRef.current = area;
    if (goToArea(area, { event, landed: true })) {
      return;
    }
    // Refused: the row is put back in view of the slide that stays.
    handLandedRef.current = null;
    writeHeading(null);
    announceState();
    const currentElement = slideElements.find((slideElement) =>
      slideElement.hasAttribute("data-current"),
    );
    containerEl.scrollTo({
      left: currentElement.offsetLeft,
      top: currentElement.offsetTop,
      behavior: mayAnimateMovement() ? "smooth" : "instant",
    });
  };

  // Reached through a ref, and the listeners are never rebuilt for it: a landing
  // changes the current slide, and one is often already on its way when it does.
  const nativeRowHandlersRef = useRef(null);
  nativeRowHandlersRef.current = {
    paintNativeRow,
    headNativeRow,
    landNativeRow,
    reachFromHeading,
  };
  useLayoutEffect(() => {
    return watchRowScroll(containerRef.current, {
      onScroll: (move) => nativeRowHandlersRef.current.paintNativeRow(move),
      onLeftToSnap: (lift) => nativeRowHandlersRef.current.headNativeRow(lift),
      onLand: (event) => nativeRowHandlersRef.current.landNativeRow(event),
      onFingerTakes: () => nativeRowHandlersRef.current.reachFromHeading(),
    });
  }, []);

  // A wheel on an axis only a finger travels (travelByScroll) is not this box's,
  // though a scroller takes it all the same: it goes to what scrolls inside, or
  // on to what scrolls around, which is where it was headed.
  const wheelRefusedAxes = Array.from(dragAxes ?? "")
    .filter((axis) => !scrollAxes?.includes(axis))
    .join("");
  useLayoutEffect(() => {
    if (!wheelRefusedAxes) {
      return undefined;
    }
    const containerEl = containerRef.current;
    const onWheel = (wheelEvent) => {
      const axis =
        Math.abs(wheelEvent.deltaX) > Math.abs(wheelEvent.deltaY) ? "x" : "y";
      if (!wheelRefusedAxes.includes(axis)) {
        return;
      }
      const delta = axis === "x" ? wheelEvent.deltaX : wheelEvent.deltaY;
      if (
        !delta ||
        scrollRoomTowards(
          wheelEvent.target,
          containerEl,
          axis,
          delta > 0 ? -1 : 1,
        )
      ) {
        return;
      }
      wheelEvent.preventDefault();
      getScrollContainer(containerEl.parentElement)?.scrollBy({
        [axis === "x" ? "left" : "top"]: delta,
        behavior: "instant",
      });
    };
    containerEl.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      containerEl.removeEventListener("wheel", onWheel);
    };
  }, [wheelRefusedAxes]);

  // Everything that draws this travel: the box itself and whoever follows it.
  const travelPainters = () => {
    const containerEl = containerRef.current;
    if (!containerEl) {
      return [];
    }
    return [containerEl, ...followerElementsRef.current];
  };

  // Which OTHER slide the picture leans on while it is not on the current one:
  // the slide being pulled in under a finger, the slide being left during a
  // travel. Two slides are in the frame and the number below says how far
  // between them one is — this says which the second one is, so a trait can be
  // drawn between two places rather than merely offset from one.
  const paintTravelToward = (area) => {
    for (const element of travelPainters()) {
      if (area) {
        element.setAttribute(SLIDE_TOWARD_ATTRIBUTE, area);
      } else {
        element.removeAttribute(SLIDE_TOWARD_ATTRIBUTE);
      }
    }
    // The one fact that changes without a render behind it: under a finger this
    // is written per frame, so the announcement is left to say whether any of
    // those writes was a change.
    announceState();
  };

  // What a travel would do right now, said in two lists because they are two
  // different facts: `ways` is where one WOULD go — there is a slide that way
  // and the one on screen lets go of it — and `held` is where there is a slide
  // that way and this one holds on to the user (preventNav, a `required` step
  // still unanswered). A way out leading nowhere is not there; a way out being
  // held is there and says no, which is why it stays visible and explainable.
  //
  // Painted rather than rendered, and on the followers too: only slides go in
  // this box, so the chevrons, the counters and the bars that go with it are
  // written AROUND it — in CSS off these attributes
  // ([data-slide-ways~="right"]), or through useSlideContainer, which watches
  // them. Nothing is told, everything is read: it is what lets them sit
  // anywhere, and what lets a container nobody drives still be followed.
  const paintWays = () => {
    const ways = [];
    const held = [];
    const { slideElements, order } = readMap();
    const areaOnScreen = readSlideOnScreen(containerRef.current);
    const elementOnScreen = slideElements.find(
      (slideElement) => readArea(slideElement) === areaOnScreen,
    );
    // Whether the slide being left says no, this way. The one gate again, read
    // exactly as goToArea reads it at the moment of the travel — so what is
    // published here and what would happen cannot disagree.
    const holdsTowards = (forward) =>
      elementOnScreen?.hasAttribute(
        forward ? "data-prevent-nav-next" : "data-prevent-nav-previous",
      );
    const say = (name, offered, forward) => {
      if (!offered) {
        return;
      }
      (holdsTowards(forward) ? held : ways).push(name);
    };
    for (const direction of Object.keys(DIRECTIONS)) {
      const { dx, dy } = DIRECTIONS[direction];
      if (!mapAxes?.includes(dx ? "x" : "y")) {
        // Not an axis this map has: a row has no up and no down, and saying so
        // would be saying it about every row on the page.
        continue;
      }
      say(
        direction,
        Boolean(areaTowards(dx, dy, areaOnScreen)),
        dx > 0 || dy > 0,
      );
    }
    // The two ends are ways out like the others — "all the way that way", said
    // by the map's own order rather than by a direction (see goToEnd, and
    // SlideContainer.First / .Last). Offered while one is not already standing
    // there, and held by the same lock the direction they lie in would be.
    say("first", order.length > 0 && order[0] !== areaOnScreen, false);
    say(
      "last",
      order.length > 0 && order[order.length - 1] !== areaOnScreen,
      true,
    );
    for (const element of travelPainters()) {
      if (ways.length) {
        element.setAttribute(SLIDE_WAYS_ATTRIBUTE, ways.join(" "));
      } else {
        element.removeAttribute(SLIDE_WAYS_ATTRIBUTE);
      }
      if (held.length) {
        element.setAttribute(SLIDE_HELD_ATTRIBUTE, held.join(" "));
      } else {
        element.removeAttribute(SLIDE_HELD_ATTRIBUTE);
      }
    }
  };

  // The news, as opposed to the state. Everything painted above IS the state:
  // it is what anything arriving later reads, and what CSS draws with. What an
  // attribute cannot say is WHEN it changed — and watching it is the wrong way
  // to ask, because a write is not a change: `data-slide-travel-toward` is
  // written on every frame of a gesture with the same value in it, and every
  // watcher would be woken sixty times a second for nothing. So the box says it
  // itself, once, and only when something is actually different.
  //
  // Said to its followers as well as to itself, exactly as the painting is: a
  // frame drawn around the box hears what the box is doing without knowing its
  // id, and a row of tabs beside it listens on the box by id. Not bubbling, like
  // every other navi event — what is announced is about THIS box, and a box
  // inside another must not be heard as the one around it.
  const announcedRef = useRef(null);
  const announceState = () => {
    const containerEl = containerRef.current;
    if (!containerEl) {
      return;
    }
    const state = readSlideContainerState(containerEl);
    const announced = announcedRef.current;
    if (announced && sameSlideContainerState(announced, state)) {
      return;
    }
    announcedRef.current = state;
    for (const element of travelPainters()) {
      dispatchCustomEvent(element, SLIDE_STATE_EVENT, { ...state });
    }
  };

  // Where the picture stands relative to the slide that is CURRENT, in boxes:
  // 0 on it, +1 one whole box before it, -1 one box after. Written on the
  // container and on its followers so an indicator — a tab bar, a dot row, a
  // trait — follows the finger in CSS alone, with nothing measured and no
  // render per frame. It does not reach into the slides (see the CSS). Said
  // about the current slide rather than about the gesture, so the number stays
  // continuous when the travel commits and the current slide changes under it.
  const paintTravelProgress = (progress, area) => {
    for (const element of travelPainters()) {
      if (progress) {
        element.style.setProperty("--slide-travel-progress", progress);
      } else {
        element.style.removeProperty("--slide-travel-progress");
        element.removeAttribute(SLIDE_BASE_ATTRIBUTE);
      }
    }
    paintTravelToward(progress ? area : null);
  };

  const cancelTravelProgressAnimation = () => {
    for (const animation of progressAnimationsRef.current) {
      animation.cancel();
    }
    progressAnimationsRef.current = [];
  };

  // The indicator, brought home at the pace of the travel it belongs to: the
  // same duration and the same easing as the track, so the trait and the slides
  // are one movement. The value it lands on is the one nothing writes (0), so
  // the animation is left to fall away on its own — only the name of the slide
  // being leant on is taken back by hand, at the end.
  const animateTravelProgress = (from, durationMs, easing, area) => {
    // Read again at the start of every travel, not only at every render: a
    // follower appearing does not make this box render, and the travel it must
    // draw is the one about to start.
    followerElementsRef.current = readFollowerElements(containerRef.current);
    cancelTravelProgressAnimation();
    paintTravelProgress(0);
    const painters = travelPainters();
    if (!painters.length || !from || !durationMs) {
      return;
    }
    paintTravelToward(area);
    progressAnimationsRef.current = painters.map((element) =>
      element.animate(
        [{ "--slide-travel-progress": from }, { "--slide-travel-progress": 0 }],
        { duration: durationMs, easing, fill: "backwards" },
      ),
    );
    progressAnimationsRef.current[0].finished.then(
      () => {
        progressAnimationsRef.current = [];
        paintTravelToward(null);
      },
      () => {
        // cancelled by the next travel — that one says where the trait goes
      },
    );
  };

  useLayoutEffect(() => {
    return () => {
      cancelTravelProgressAnimation();
      holdPageWhileTravelling(false);
    };
  }, []);

  // Arrows walk the map, Home/End jump to its ends — but only where those keys
  // mean nothing else: applyKeyboardShortcuts refuses to intercept a key the
  // focused element has a native use for, so an arrow inside a text field still
  // moves the caret and only a press with nothing else to do travels. Each
  // arrow means its own direction, so the key always matches what one sees
  // move. A shortcut that moved nothing returns null and the key goes back to
  // the page (scrolling, most likely).
  const travelled = (moved) => (moved ? false : null);
  const goToEnd = (last, event) => {
    const { order } = readMap();
    const area = last ? order[order.length - 1] : order[0];
    return goToArea(area, { forward: last, event });
  };
  // Each handler is given the key press that ran it, and hands it on: what the
  // travel does about the focus is decided from the interaction that asked for
  // it (see goToArea), so it has to reach that far.
  const onKeyDownShortcuts = createOnKeyDownForShortcuts({
    // A shortcut that is not offered is not the same as one that does nothing:
    // `enabled` leaves the key to whatever else wants it (see
    // keyboard_shortcuts.js), rather than swallowing it here.
    arrowright: {
      enabled: Boolean(keyboardAxes?.includes("x")),
      handler: (e) => travelled(move(1, 0, e)),
    },
    arrowleft: {
      enabled: Boolean(keyboardAxes?.includes("x")),
      handler: (e) => travelled(move(-1, 0, e)),
    },
    arrowdown: {
      enabled: Boolean(keyboardAxes?.includes("y")),
      handler: (e) => travelled(move(0, 1, e)),
    },
    arrowup: {
      enabled: Boolean(keyboardAxes?.includes("y")),
      handler: (e) => travelled(move(0, -1, e)),
    },
    home: {
      enabled: Boolean(keyboardAxes),
      handler: (e) => travelled(goToEnd(false, e)),
    },
    end: {
      enabled: Boolean(keyboardAxes),
      handler: (e) => travelled(goToEnd(true, e)),
    },
  });
  // …and they are the same shortcuts wherever they are pressed in what follows
  // this box: a shortcut only ever reaches what has the focus, and a way out
  // drawn BESIDE the container — a chevron in the column next to it, a counter
  // one can Tab to — is not inside it. So the arrows that walk the slides stop
  // walking the moment one Tabs onto the chevron that walks them. A follower
  // already says which box it is about (data-slide-container-follows), which is
  // the same thing said for the same reason.
  // Read on every render: a follower appearing is not a render of this box, and
  // the list is refreshed by the layout effect above, which runs first.
  useLayoutEffect(() => {
    const followerElements = followerElementsRef.current;
    if (followerElements.length === 0) {
      return undefined;
    }
    const onFollowerKeyDown = (keyDownEvent) => {
      // Already answered: a follower AROUND this box — the frame of a
      // full-screen surface, holding the slides and the ways out — hears the
      // same press bubbling out of it.
      if (containerRef.current?.contains(keyDownEvent.target)) {
        return;
      }
      onKeyDownShortcuts(keyDownEvent);
    };
    for (const followerElement of followerElements) {
      followerElement.addEventListener("keydown", onFollowerKeyDown);
    }
    return () => {
      for (const followerElement of followerElements) {
        followerElement.removeEventListener("keydown", onFollowerKeyDown);
      }
    };
  });
  // A container sharing the state of the one holding it is part of that one's
  // surface: the arrows it walks are heard on the holder's box and on what
  // follows it, while its slide is the one on screen — a row of a column of
  // rows walks sideways with the keyboard on the column, or on a chevron of
  // the column. A press something already travelled on is left alone (it is
  // marked, see applyKeyboardShortcuts), and so is one pressed inside this box,
  // which heard it first.
  useLayoutEffect(() => {
    const holderElement = sharesState && holder.containerRef.current;
    if (!holderElement) {
      return undefined;
    }
    const surfaceElements = [
      holderElement,
      ...readFollowerElements(holderElement),
    ];
    const onSurfaceKeyDown = (keyDownEvent) => {
      const containerEl = containerRef.current;
      if (
        keyDownEvent.defaultPrevented ||
        !containerEl ||
        containerEl.contains(keyDownEvent.target) ||
        !containerEl.closest("[data-slide]")?.hasAttribute("data-current")
      ) {
        return;
      }
      onKeyDownShortcuts(keyDownEvent);
    };
    for (const surfaceElement of surfaceElements) {
      surfaceElement.addEventListener("keydown", onSurfaceKeyDown);
    }
    return () => {
      for (const surfaceElement of surfaceElements) {
        surfaceElement.removeEventListener("keydown", onSurfaceKeyDown);
      }
    };
  });

  return (
    // Box rather than a plain div: it is how every navi component takes the
    // onnavi_* handlers below — they are navi's own event names, and Box is
    // what carries them onto the element.
    <Box
      {...rest}
      ref={containerRef}
      baseClassName="navi_slide_container"
      data-slide-container=""
      // What the holder reads to show the slide holding the place the state
      // names, and to write the place this box stands on (see `signal`).
      data-slide-shares-state={sharesState ? "" : undefined}
      // Which axes the row scrolls on under a hand, and which of them a finger may
      // not take (see the css above).
      data-slide-hand={travelAxes ?? undefined}
      data-slide-no-touch={
        Array.from(scrollAxes ?? "")
          .filter((axis) => !dragAxes?.includes(axis))
          .join("") || undefined
      }
      // Read by what stands around the box: a press landing here may become a
      // scroll, so a control acting on the press waits for its click, and a box
      // around that a finger pushes leaves this axis alone (see drag_to_travel.js).
      data-travel-by-drag={dragAxes ?? undefined}
      onPointerDown={chainHandlers((e) => {
        // A finger on a travel still playing: it is the row's from here, and the
        // row is where the travel is going.
        if (e.pointerType !== "mouse") {
          trackAnimationRef.current?.finish();
        }
      }, rest.onPointerDown)}
      // The focusable one, and a Tab stop: a slide is not (see Slide), so the
      // keyboard lands on what the current slide holds, and on this box when it
      // holds nothing. It is also what makes the arrows and Home/End reachable
      // at all — a keyboard shortcut only reaches what has the focus.
      tabIndex={rest.tabIndex ?? 0}
      // "not me, unless you have nothing else": whoever hands the focus here —
      // a popup opening, a slide arriving — reads this the same way (see
      // findFocusTarget), so this box takes the keyboard only when what is on
      // screen holds nothing that can.
      navi-autofocus="last-resort"
      // "the box around me may draw my focus ring instead of me": a container
      // filling a dialog or a popover has its ring land on the very edge the
      // popup already outlines, and two rings a pixel apart read as a mistake.
      // The popup answers this attribute (see dialog.jsx / popover.jsx) and
      // silences the ring below through --navi-focus-outline-style.
      data-focus-outline-delegate=""
      // Focusable and a surface, so it says what state it is in — and
      // :focus-visible is what the ring below is drawn from.
      pseudoClasses={SLIDE_CONTAINER_PSEUDO_CLASSES}
      // A direction, never a step: on a map "next" only means something when
      // there is a single axis to walk, so everything that moves a slide — a
      // chevron, --navi-left/right/up/down, a line of code — says which way.
      // Dispatch it (bubbling) from anywhere inside to move.
      onnavi_slide_move={(e) => {
        const { dx, dy, value } = e.detail;
        // `e`, not e.detail.event: a navi event carries the chain it came from
        // (a --navi-right command carries the click that ran it, that click its
        // own mousedown), and the focus transfer reads the whole chain to know
        // where the interaction started.
        move(dx, dy, e, { value });
      }}
      // By name rather than by direction (--navi-go-to-slide): the caller says
      // where, the map says nothing about it.
      onnavi_slide_go_to={(e) => {
        const { area, value } = e.detail;
        goToArea(area, { event: e, value });
      }}
      // …the ends of the walk (--navi-first / --navi-last): the same jump
      // Home and End make, said as a command so a nav bar can offer it.
      onnavi_slide_end={(e) => {
        goToEnd(e.detail.last, e);
      }}
      // …and a step along it (--navi-previous / --navi-next), for a container
      // laid out as a line: which direction that is is this container's own
      // business (a row goes right, a column goes down), which is exactly what
      // a command saying "onwards" leaves to it.
      onnavi_slide_step={(e) => {
        if (e.detail.goal === "next") {
          moveNext(e);
        } else {
          movePrevious(e);
        }
      }}
      // …and back where one came from (--navi-back).
      onnavi_slide_back={(e) => {
        const { slideElements } = readMap();
        const currentElement = slideElements.find((slideElement) =>
          slideElement.hasAttribute("data-current"),
        );
        const cameFrom = cameFromRef.current[readArea(currentElement)];
        if (cameFrom) {
          goToArea(cameFrom, { event: e });
        }
      }}
      // …and the protocol every command target answers: without this the
      // command resolves, finds this element, and nothing runs.
      onnavi_command={(e) => {
        onNaviCommand(e);
      }}
      onKeyDown={chainHandlers((e) => {
        onKeyDownShortcuts(e);
      }, rest.onKeyDown)}
      style={rest.style}
    >
      <div data-slide-track="" ref={trackRef}>
        <SlideContainerContext.Provider
          value={{
            vertical,
            answeredAreas,
            done,
            valueByArea,
            // What a slide reads to know whether its content is rendered yet
            // (see Slide's `mount`).
            mount,
            areaShownNext,
            nearAreas,
            claimOpening: areaShownNext === undefined ? claimOpening : null,
            // What a container nested in a slide compares its own with, to
            // know it shares this state (see `signal`).
            signal: currentSignal,
            // The box itself, for what is written INSIDE it to read the same
            // facts what is written outside reads by id (useSlideContainer):
            // a way out is a way out on either side of the box.
            containerRef,
          }}
        >
          {children}
        </SlideContainerContext.Provider>
      </div>
    </Box>
  );
};

// An area is written into the DOM and read back from it (see readArea), so what
// the container hands to `onCurrentChange` and writes into a bound signal is the
// STRING the attribute holds. A number travels there and comes back as "2",
// which no `===` against the app's own key matches any more — and the only
// symptom is downstream, in whatever that comparison feeds.
const nonStringAreasWarned = new Set();
const warnOnNonStringArea = (area) => {
  if (area === undefined || typeof area === "string") {
    return;
  }
  if (nonStringAreasWarned.has(area)) {
    return;
  }
  nonStringAreasWarned.add(area);
  console.warn(
    `[navi] <Slide area={${String(area)}}> is a ${typeof area}. An area is read back from the DOM, so this container answers with the string "${String(area)}" — a signal bound to it holds that string, and a comparison against ${String(area)} fails. Name the area with a string (String(${String(area)})).`,
  );
};

/**
 * One slide, and its own place on the map: it renders the element the container
 * moves, so anything can put one there — a fragment, a .map(), a component of
 * your own — without the container having to recognise it.
 *
 * It is both SlideContainer.Item and an export of its own: <Slide> where the
 * container is far above, SlideContainer.Item where the two sit side by side.
 *
 * @param {object} props
 * @param {string} [props.area] - which area of the map it is. Defaults to its
 *   id, so a slide that is already named is not named twice.
 * @param {boolean} [props.required] - this step has to be answered before the
 *   ones after it can be reached: it holds the user until something inside it
 *   says it is done (`--navi-done`, which a Form triggers on a successful
 *   send), and lets go afterwards. What makes a slide reachable ONLY by
 *   answering the one before it — an arrow key or a "next" button cannot skip
 *   ahead to a screen that has nothing to show yet. Answering a step
 *   un-answers the ones after it, since what they were answered about has just
 *   changed.
 *   A container remembers nothing across a load, and cannot: a step the app
 *   knows is already answered when the page opens says so itself
 *   (`required={!alreadyFilled}`), which is what lets an address naming a later
 *   step be walked to.
 * @param {boolean} [props.preventNav] - hold the user here, whichever way they
 *   try to leave.
 * @param {boolean} [props.preventNavNext] - hold them from going right or down.
 * @param {boolean} [props.preventNavPrevious] - …left or up.
 * @param {"always"|"near"} [props.mount] - when this slide's content is
 *   rendered; the container's `mount` when not said (see there).
 */
export const Slide = ({
  area,
  mount,
  required,
  preventNav,
  preventNavNext = preventNav,
  preventNavPrevious = preventNav,
  children,
  ...rest
}) => {
  const container = useContext(SlideContainerContext);
  const slideArea = area ?? rest.id;
  if (import.meta.dev) {
    warnOnNonStringArea(slideArea);
  }
  // Asked by every slide, whatever its own mode: the claim goes to the first
  // slide to RENDER, and a slide that skipped asking would hand it to the one
  // after it.
  const opening = container?.claimOpening?.(slideArea);
  // Kept once rendered (mount="near"): going back builds nothing again, and a
  // slide being left keeps its content for as long as it is still in the frame.
  const renderedRef = useRef(false);
  if (
    !renderedRef.current &&
    (!container ||
      (mount ?? container.mount) !== "near" ||
      opening ||
      slideArea === container.areaShownNext ||
      container.nearAreas.includes(slideArea))
  ) {
    renderedRef.current = true;
  }
  const rendered = renderedRef.current;
  const answered = Boolean(container?.answeredAreas.includes(slideArea));
  const holdsUntilAnswered = Boolean(required) && !answered;
  const nextIsLocked = Boolean(preventNavNext) || holdsUntilAnswered;

  const locks = useMemo(
    () => ({ preventNavNext: nextIsLocked, preventNavPrevious }),
    [nextIsLocked, preventNavPrevious],
  );
  // What the travel into this slide carried, if anything (see useSlideValue).
  const slideValue = container?.valueByArea?.[slideArea];
  return (
    <SlideContext.Provider value={locks}>
      <SlideValueContext.Provider value={slideValue}>
        <Box
          flex="y"
          // Not focusable: the keyboard goes to what is IN a slide, and when a
          // slide holds nothing, to the container around it (see
          // SlideContainer's own tabIndex). One stop for the whole thing rather
          // than one per screen — the shape a wheel and its values already have.
          {...rest}
          // The protocol every command target answers — a slide is one now
          // (--navi-done). navi_command does not bubble, so the container's own
          // handler is not an answer for what was aimed here.
          onnavi_command={chainHandlers((e) => {
            onNaviCommand(e);
          }, rest.onnavi_command)}
          // What was in this slide says it is finished (a form that just sent —
          // see resolveAfterSend in commands.js). It says nothing about where to
          // go: that is read here, from this slide's own place in the walk.
          onnavi_done={chainHandlers(() => {
            container?.done(slideArea);
          }, rest.onnavi_done)}
          data-slide=""
          data-slide-area={slideArea}
          data-prevent-nav-next={nextIsLocked ? "" : undefined}
          data-prevent-nav-previous={preventNavPrevious ? "" : undefined}
          // What the container reads to know a slide is waiting for a travel
          // to come near (see renderNear).
          data-slide-unrendered={rendered ? undefined : ""}
          // A surface one interacts with says what state it is in, the way every
          // other surface does — a dialog carries the very same set.
          // :focus-within is the one a slide is really about: it is what tells
          // the slide holding the keyboard from the ones waiting.
          pseudoClasses={SLIDE_PSEUDO_CLASSES}
        >
          {rendered ? children : null}
        </Box>
      </SlideValueContext.Provider>
    </SlideContext.Provider>
  );
};

const SLIDE_CONTAINER_PSEUDO_CLASSES = [
  ":hover",
  ":active",
  ":focus",
  ":focus-visible",
  ":focus-within",
];

const SLIDE_PSEUDO_CLASSES = [
  ":hover",
  ":active",
  ":focus",
  ":focus-visible",
  ":focus-within",
];

const DIRECTIONS = {
  right: {
    dx: 1,
    dy: 0,
    command: "--navi-right",
    Svg: ChevronRightSvg,
    label: "Slide on the right",
  },
  left: {
    dx: -1,
    dy: 0,
    command: "--navi-left",
    Svg: ChevronLeftSvg,
    label: "Slide on the left",
  },
  down: {
    dx: 0,
    dy: 1,
    command: "--navi-down",
    Svg: ChevronDownSvg,
    label: "Slide below",
  },
  up: {
    dx: 0,
    dy: -1,
    command: "--navi-up",
    Svg: ChevronUpSvg,
    label: "Slide above",
  },
};

const SlideNavButton = ({ ChevronSvg, locked, ...rest }) => (
  <Button
    // Read-only, not disabled and not hidden: the way out stays visible and
    // explainable (it can still be reached, hovered, described) — it just does
    // nothing while the slide is holding on to the user.
    readOnly={Boolean(locked)}
    // "not me, unless you have nothing else": arriving on a way out means the
    // first thing offered is leaving again, so whoever hands out the focus —
    // a slide arriving, a dialog holding slides opening — lands on what there
    // is to do instead. It stays perfectly focusable by a click or by Tab, and
    // a slide holding nothing but its chevrons does land on one: there was
    // nothing else, which is exactly what this says.
    autoFocus="last-resort"
    icon
    variant="discrete"
    // Takes the focus like any other button, on purpose. Do not refuse it
    // (mousedown.preventDefault) to keep the keyboard where the user had put
    // it: the travel below only hands the focus to the slide arriving when it
    // was leaving a slide, so a press with nothing focused would arrive on
    // document.body, and the next Tab would start from the top of the page
    // rather than from what is on screen.
    //
    // Letting it focus is both the plain behaviour of a button and what makes
    // the rest fall into place: the press lands on the chevron, and the travel
    // hands the keyboard to the slide arriving. A chevron is chrome, which no
    // slide remembers (see focusMemory and rememberFocus): the slide arriving
    // takes back what it held, or falls back to its ladder (findFocusTarget,
    // then the chevrons' own "last-resort") — so one arrives on what there is
    // to do, going either way.
    {...rest}
  >
    {/* An affordance, not a character: it is sized to be aimed at, so it may be
        drawn bigger than the text it sits next to. A slide with no way out
        reserves the room one would take (visibility + inert) rather than the
        chevron shrinking to fit the line. */}
    <Icon lineOverflow="allow">
      <ChevronSvg />
    </Icon>
  </Button>
);

/**
 * A way out pointing where it goes. It says a direction, not a slide: what is
 * over there is the map's business, and moving a screen changes nothing here.
 * Four of them, matching the four commands (`--navi-left` and friends) — a map
 * has four ways out, and a component per direction is what makes that obvious
 * at the call site.
 *
 * @param {object} props
 * @param {"right"|"left"|"down"|"up"} props.direction
 */
const SlideMove = ({ direction, ...rest }) => {
  const locks = useContext(SlideContext);
  const { dx, dy, command, Svg, label } = DIRECTIONS[direction];
  const forward = dx > 0 || dy > 0;
  // What this way out would DO, read from wherever it is written: off the box it
  // names when it is drawn around the box (only slides go in it, so a chevron
  // pinned to the edge of a full-screen surface has to be), off the box above it
  // otherwise. One answer on either side of the box.
  const slides = useSlideContainer(rest.commandFor);
  // Two reasons to be dead, and they are not the same thing to a reader: this
  // slide holding on to them (worth explaining — see readOnly on SlideNavButton)
  // and there being nothing that way at all (the end of the walk, which explains
  // itself). The lock also comes down as context when this is written inside a
  // slide, which is the same fact one commit earlier: the box publishes it after
  // the render, and there is no frame where the way out is live for nothing.
  const held =
    (forward ? locks?.preventNavNext : locks?.preventNavPrevious) ||
    slides.held(direction);
  const locked = held || !slides.can(direction);
  return (
    <SlideNavButton
      command={command}
      locked={locked}
      ChevronSvg={Svg}
      aria-label={label}
      {...rest}
    />
  );
};

// "All the way that way": the first slide of the walk, or the last one. Not a
// direction — a map reads its own order — so it is its own component rather
// than a fifth arrow. Which is exactly why it cannot work out on its own whether
// it would do anything: only the box knows its order, so only the box can say
// that one is already standing at that end. It says it in the same breath as the
// rest (see paintWays).
const SlideEnd = ({ last, ...rest }) => {
  const slides = useSlideContainer(rest.commandFor);
  const wayOut = last ? "last" : "first";
  return (
    <SlideNavButton
      command={last ? "--navi-last" : "--navi-first"}
      locked={slides.held(wayOut) || !slides.can(wayOut)}
      ChevronSvg={last ? ChevronLastSvg : ChevronFirstSvg}
      aria-label={last ? "Last slide" : "First slide"}
      {...rest}
    />
  );
};
const SlideFirst = (props) => <SlideEnd {...props} last={false} />;
const SlideLast = (props) => <SlideEnd {...props} last />;

const SlideLeft = (props) => <SlideMove {...props} direction="left" />;
const SlideRight = (props) => <SlideMove {...props} direction="right" />;
const SlideUp = (props) => <SlideMove {...props} direction="up" />;
const SlideDown = (props) => <SlideMove {...props} direction="down" />;

SlideContainer.Item = Slide;
SlideContainer.Left = SlideLeft;
SlideContainer.Right = SlideRight;
SlideContainer.Up = SlideUp;
SlideContainer.Down = SlideDown;
SlideContainer.First = SlideFirst;
SlideContainer.Last = SlideLast;
