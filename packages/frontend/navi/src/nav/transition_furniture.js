/**
 * The furniture of the pages — the fixed bars, and the popups standing over
 * them in the top layer — photographed with them for the length of a
 * route transition, so that a piece of it belonging to ONE of the two states
 * takes part in the movement instead of appearing or vanishing in a frame.
 *
 * Whether a bar is the frame or part of what changes is a fact about the PAIR
 * of states, never about the bar: the top bar of a list is the frame while one
 * goes into a row of that list, and part of what changes when the next page
 * takes the whole screen. So nothing is declared — a name is written on every
 * bar for the length of the movement, and the browser derives the rest:
 *
 * - a bar the two states SHARE is one element wearing one name on both sides.
 *   The browser pairs the two pictures into one group and holds it where it
 *   stands: the frame, and the pages move behind it exactly as before.
 * - a bar only one state has never meets a counterpart. It belongs to the page
 *   that has it, so it travels with that page — leaving by the keyframes the
 *   page being left leaves by, arriving by the ones the page arriving arrives
 *   by — instead of going out with the render. Over that page, as it is at
 *   rest: the page runs under it, and what it paints outside its box (a button
 *   standing up out of a tab bar) is not cut by its own page. Under the pages
 *   only when its page is covered by the other one — a cover-* movement — so
 *   the sheet comes over it; a popup over everything, standing where it
 *   stands in the document (see the z-order in route_transition.jsx). Which
 *   side a bar is on is said by a class on its group, written here.
 *
 * A popup shown in the top layer is furniture of the same kind, and its case
 * is the sharper one: it is a DOM descendant of the area, yet painted outside
 * the area's picture, so being captured on its own is the only way it is on
 * screen at all for those few hundred milliseconds (layout/popup_css.js). One
 * the two states share holds where it stands, one only a single state has
 * travels with that state's page — the same two outcomes, derived the same way.
 *
 * Which keyframes those are is published by the movement itself
 * (--navi-route-transition-leave / -enter, see route_transition.jsx): a
 * selector cannot say "the bars that have no counterpart" — the names are per
 * element, so there is nothing static to write — so the rule is written for
 * the length of the movement, over the names this one turned out to have.
 *
 * A bar is furniture wherever it is rendered, by the shell around the area or by
 * a page inside it. It gives its room back in both cases, and the pages'
 * pictures are cut at that band (route_transition.jsx): left in its page's
 * picture, a bar would be cut away with it. Chrome on Android also leaves what is
 * fixed out of the picture of a page scrolled far (docs/view_transitions.md).
 *
 * The name is per ELEMENT and kept for the element's whole life, which is what
 * makes "shared" mean shared: several bars can live on one edge
 * (layout/fixed_bar/fixed_bar_space.js), so a bar leaving and another one
 * arriving on that same edge are two names and two movements, not one bar
 * changing its mind.
 *
 * Worn only while a transition of navi's plays: named the rest of the time, a
 * bar would be captured during every view transition the APPLICATION starts —
 * dead to the pointer and drawn in the top layer for the length of a movement
 * that has nothing to do with it. Being unable to answer a press is the price
 * of being photographed, and a route transition is where it costs nothing:
 * both pages are pictures for those few hundred milliseconds anyway.
 *
 * The WALL of a popup goes the other way round: it is not photographed at
 * all. The top layer is drawn during a transition only as part of the root's
 * picture, which is opted out while an area is marked (route_transition.jsx),
 * and a modal dialog's wall is its ::backdrop — a pseudo-element, which wears
 * no name; a popover's is a real element, but named it would be a picture the
 * size of the screen, sliding across the page arriving. Captured on its own,
 * the popup's box travels; its wall is painted nowhere for the length of the
 * movement, and the page under it leaves undimmed. So the wall is painted
 * INTO the page's picture instead: a stand-in laid over the area before each
 * of the two pictures is taken, painting what the wall paints, and removed
 * with the movement. Carried by the page's picture, it leaves with the page
 * being left and arrives with the page arriving, cut at the page's edge — and
 * under the popup's own picture, which stands over the pages (the z-order in
 * route_transition.jsx). The bars are under the wall as much as the page is,
 * and each is a picture of its own, dimmed by a filter rather than a stand-in:
 * a bar's picture is transparent wherever the bar paints nothing, around what
 * it paints outside its box (a button standing up out of a tab bar) as much as
 * anywhere, and a rectangle laid there dims the page a second time, over the
 * area's own stand-in — no rectangle is right, whatever its size. The filter
 * floods the wall's colour atop the bar's own pixels, keeping their alpha, and
 * blurs the bar within its own shape, which it never paints past. It
 * is worn by the bar, not written on its pictures, for the frames the live
 * document is shown (the first and the last, see the CSS). A bar the two
 * states share is one group with two pictures — dimmed on the side that has a
 * wall — and its cross-fade is the wall fading out as the page leaves, or in
 * as it arrives; a bar only one state has carries the wall with it. What no
 * picture covers — the glass beside a narrowed app, the window below a page
 * shorter than it — shows the live document through, and only the live
 * document can paint a wall there: one fixed stand-in over the window, under
 * the pictures, with a hole cut where each picture stands, its opacity taken
 * from the state being left to the state arriving on the movement's own clock.
 * A popup with layer="local" paints its wall inside the page and needs none of
 * this.
 */

import { givePageBack } from "../transition/photographed_apart.js";
import { readBackdropColor } from "./theme_color.js";

// The browser's top layer: painted above everything the document paints, so
// outside the area's picture whatever the DOM says.
const TOP_LAYER_SELECTOR = ":modal, :popover-open";
// Worn by an element of the application's own that stands over the pages from
// outside the area — a toast box, a floating button, a mini-player — and asks to
// be furniture: photographed on its own, held when both states have it,
// travelling with its page otherwise. Unmarked, anything live outside the area
// that is neither a fixed bar nor in the top layer is painted under the pages'
// pictures, and hidden by them for the length of the movement.
export const FURNITURE_MARKER_ATTRIBUTE = "data-navi-furniture";
// What counts as furniture: what is pinned to an edge of the window and gives
// its room back to the content (layout/fixed_bar/fixed_bar.jsx), what stands
// over the pages in the top layer, and what the application marked outside the
// area (see isApartFromPages). A sticky row inside the pages needs none of this
// — it lives in the area, so it is already part of the pages' own picture, and
// so is a popup rendered with layer="local".
const FURNITURE_SELECTOR = `.navi_fixed_bar, .navi_popover:is(${TOP_LAYER_SELECTOR}), .navi_dialog:is(${TOP_LAYER_SELECTOR}), .navi_popup_group:is(${TOP_LAYER_SELECTOR}), [${FURNITURE_MARKER_ATTRIBUTE}]`;
// What wears its side as a class of navi's (see FURNITURE_ATTRIBUTE): a popup's
// class is written by layout/popup_css.js, and a second rule on the same
// property would replace it.
const SIDE_CLASSED_SELECTOR = `.navi_fixed_bar, [${FURNITURE_MARKER_ATTRIBUTE}]`;
const POPUP_SELECTOR = ".navi_popover, .navi_dialog, .navi_popup_group";
// What a furniture's own named parts are nested in, where the browser can: a
// part of a bar (the current tab's indicator of a Nav in it, see nav.jsx) is
// then drawn over its bar's pictures and travels with them, rather than ranked
// as a group of its own under the bar (see the z-order in route_transition.jsx).
const GROUP_PROPERTY = "view-transition-group";
// Worn by the root for the length of a route transition (route_transition.jsx
// owns it). Written out rather than imported: importing the module that owns
// it back into this one would close a cycle.
const TRANSITION_ATTRIBUTE = "data-navi-route-transition";
const NAME_PROPERTY = "view-transition-name";
// Inherited by what is nested in a furniture only the state arriving has: the
// name of that furniture (see nestedInArrivingRules). Taken back one level
// deeper in route_transition.jsx, with the other offsets.
export const NESTED_IN_ARRIVING_PROPERTY =
  "--navi-transition-nested-in-arriving";
export const FURNITURE_NAME_PREFIX = "navi-transition-furniture-";
// The walls painted in the top layer: a modal dialog's (a PopupGroup's too,
// layout/popup_group.jsx), which is its ::backdrop, and a popover's, which is
// a real element shown as a popover
// beside it (layout/popover.jsx) — unnamed, so covered by the pictures for
// the length of the movement all the same. A top-layer dialog without a wall
// is shown as a popover and has nothing to stand in for.
const TOP_LAYER_WALL_SELECTOR =
  ".navi_dialog:modal, .navi_popover_backdrop:popover-open, .navi_popup_group:modal";
const WALL_ATTRIBUTE = "data-navi-transition-wall";
// Worn by a bar dimmed by a filter of navi's; the property holds the whole
// chain, the bar's own filter first (see dimBarPicture).
const WALL_FILTER_ATTRIBUTE = "data-navi-transition-wall-filter";
const WALL_FILTER_PROPERTY = "--navi-transition-wall-filter";
const WALL_FILTERS_ATTRIBUTE = "data-navi-transition-wall-filters";
// Which side of the movement a bar is on, worn by the bar and read by the
// browser as the class of its group (the CSS below): "leaving" from the first
// picture, "arriving" for a bar the state arriving brought, "shared" for one
// that stands in both states, written over "leaving" at the hold. The group's
// class is the one captured with the LAST state the element stands in, so a
// bar only the state being left has keeps "leaving" from the first capture,
// and a shared one takes "shared" from the second. The z-order in
// route_transition.jsx is written on these three. A bar, or what the
// application marked as furniture — not a popup (see SIDE_CLASSED_SELECTOR).
const FURNITURE_ATTRIBUTE = "data-navi-transition-furniture";
// Worn by the root while a bar rendered inside the area is photographed: in a
// browser with nested groups, that bar's group is inside the pages' own, whose
// cut then has to spare it (see "A bar rendered by a page" in
// route_transition.jsx).
const BAR_INSIDE_ATTRIBUTE = "data-navi-route-transition-bar-inside";
// What the wall paints, resolved on the matched element in both cases (the
// dialog for its ::backdrop, the popover's wall for itself), and what a colour
// in it depends on: color-scheme for light-dark() and the system colours,
// color for currentcolor. Copied onto the stand-in, which paints them in a
// context of its own.
const WALL_PROPERTIES = [
  "--backdrop-background",
  "--backdrop-filter",
  "color-scheme",
  "color",
];

// The pictures the wall is painted into: the pages', and every bar's own.
const FIXED_BAR_SELECTOR = ".navi_fixed_bar";

const TRANSITION_FURNITURE_CSS = /* css */ `
  /* Read by the browser at each capture; the group keeps the class of the
     last state the element stands in (see FURNITURE_ATTRIBUTE). */
  :is(
    .navi_fixed_bar,
    [data-navi-furniture]
  )[data-navi-transition-furniture="leaving"] {
    view-transition-class: navi_furniture_leaving;
  }
  :is(
    .navi_fixed_bar,
    [data-navi-furniture]
  )[data-navi-transition-furniture="arriving"] {
    view-transition-class: navi_furniture_arriving;
  }
  :is(
    .navi_fixed_bar,
    [data-navi-furniture]
  )[data-navi-transition-furniture="shared"] {
    view-transition-class: navi_furniture_shared;
  }

  /* Laid over the area's rectangle from wherever its containing block turns
     out to be (see paintTransitionWalls), and above everything the pages can
     paint: it stands for the top layer. Deaf to the pointer for the same
     reason the pictures are — the movement holds every press anyway
     (transition_press.js). */
  [data-navi-transition-wall] {
    position: absolute;
    top: 0;
    left: 0;
    z-index: var(--navi-z-index-top-layer);
    background: var(--backdrop-background);
    backdrop-filter: var(--backdrop-filter);
    pointer-events: none;

    /* Over the whole window, for what no picture covers; the holes are cut
       by paintRestWalls. Live DOM rather than a picture, so it fades by
       itself, on the pictures' clock and curve (the bars' own cross-fade is
       ease). */
    &[data-navi-transition-wall="rest"] {
      position: fixed;
      inset: 0;
      clip-path: var(--wall-holes);
      transition: opacity var(--navi-route-transition-duration, 300ms) ease;
    }
  }

  /* A bar's walls, carried on after its own filter (see dimBarPicture), over
     an inline one too. For the movement the bar is then the containing block
     of its fixed descendants; a popup in the top layer escapes it. */
  .navi_fixed_bar[data-navi-transition-wall-filter] {
    filter: var(--navi-transition-wall-filter) !important;
  }

  /* Rendered: a filter defined in a display: none subtree is ignored by some
     browsers. */
  [data-navi-transition-wall-filters] {
    position: fixed;
    width: 0;
    height: 0;
    pointer-events: none;
    overflow: hidden;
  }

  /* The last frame: the pictures are dropped and the live document paints
     again, with the stand-ins of the state arriving in it, so the holes are
     that state's rectangles — the ones a hole was cut for during the
     movement are where a picture stood at every moment, which is less. Said
     by the pseudo-class rather than by the finished callback, which runs a
     frame later; a browser without it shows that frame with the movement's
     holes. */
  :root:not(:active-view-transition) [data-navi-transition-wall="rest"] {
    clip-path: var(--wall-holes-arriving, var(--wall-holes));
  }

  /* The real wall is off for exactly as long as the stand-ins are up, so no
     frame ever shows both or neither. The frame the first picture is taken on
     is rendered and shown, with the top layer painted as usual: the real wall
     over the stand-in there is one frame twice as dark, read as a flash under
     the press. And the last frame goes the other way: the pictures are
     dropped, the top layer paints again, and the stand-ins are still there
     until the finished callback removes them, along with the attribute —
     one DOM write, one frame, and that frame is painted by the stand-ins
     alone, which paint what the wall paints. A wall's background is not one
     of its transitioned properties, so it goes and comes back at once.
     Scoped to a movement played on an area, the only one that puts stand-ins
     up: a movement played on the whole document keeps the root's picture,
     which paints the top layer, wall included — as does a view transition of
     the application's own. */
  :root[data-navi-route-transition-target="area"] {
    .navi_dialog::backdrop,
    .navi_popup_group::backdrop,
    .navi_popover_backdrop {
      background: transparent;
      backdrop-filter: none;
    }
  }
`;

// Called where a route movement is declared or starts, never at module scope:
// a page that never travels between routes must not carry this sheet, and a
// build that sees no caller drops the css with the function.
export const installTransitionFurnitureCss = () => {
  import.meta.css = TRANSITION_FURNITURE_CSS;
};

const nameByElement = new WeakMap();
let nameCount = 0;

// Whose movement the names belong to, for the same reason the window has an
// owner (transition_window.js): a movement ending after another has replaced
// it must not strip what the new one is wearing.
let furnitureOwner = null;
let namedElements = new Set();
// The side each named element stands on for the movement playing (see
// FURNITURE_ATTRIBUTE), popups included, and whether the state arriving has
// rendered yet: what pressLandsOnFurniture reads.
let sideByElement = new Map();
let furnitureHeld = false;
// The rule giving the one-sided bars their movement, written for one movement
// and taken down with it.
let travelStyleElement = null;
// The walls open in the top layer, painted for one picture and taken down
// before the next: the area's stand-ins, the bars wearing a filter for them,
// and the <svg> holding those filters.
let wallElements = [];
let dimmedBars = [];
let wallFilterSvg = null;
let wallFilterCount = 0;
// The stand-ins for what no picture covers, kept for the whole movement, and
// the opacity they are heading to once it plays.
let restWallElements = [];
let restWallOpacity = "0";
// Where each picture stood in the state being left, by element: a hole in
// the rest walls is cut only where a picture stands at EVERY moment of the
// movement, which takes both states' rectangles.
let leavingRects = new Map();

/**
 * Name what stands around the area, before the picture of the state being left
 * is taken: the browser reads the names off the DOM as it stands when the
 * transition starts.
 */
export const nameTransitionFurniture = (owner, areaElement) => {
  givePageBack();
  if (owner !== furnitureOwner) {
    furnitureOwner = owner;
    namedElements = new Set();
    sideByElement = new Map();
    document.documentElement.removeAttribute(BAR_INSIDE_ATTRIBUTE);
  }
  furnitureHeld = false;
  nameFurnitureAround(areaElement, "leaving");
  const sources = paintTransitionWalls(areaElement);
  // The state being left has walls: what no picture covers starts dimmed.
  // The frame the first picture is taken on shows the live document, so the
  // holes are this state's rectangles, stand-ins inside.
  removeRestWalls();
  leavingRects = measurePictureRects(areaElement);
  paintRestWalls(sources, "1");
  cutRestWalls([...leavingRects.values()]);
};

/**
 * The state arriving has rendered and the second picture has not been taken:
 * the one moment both states of the furniture are known. A bar that just
 * mounted is named — one that survived the render keeps the name it has, which
 * is what pairs its two pictures — and the bars only one of the two states has
 * are given the movement of the page they belong to.
 */
export const holdTransitionFurniture = (owner, areaElement) => {
  if (owner !== furnitureOwner) {
    return;
  }
  furnitureHeld = true;
  const namesLeaving = [];
  for (const element of namedElements) {
    if (!isRendered(element)) {
      namesLeaving.push(nameByElement.get(element));
      continue;
    }
    sideByElement.set(element, "shared");
    if (
      element.matches(SIDE_CLASSED_SELECTOR) &&
      !element.matches(POPUP_SELECTOR)
    ) {
      element.setAttribute(FURNITURE_ATTRIBUTE, "shared");
    }
  }
  const namesArriving = nameFurnitureAround(areaElement, "arriving");
  const sources = paintTransitionWalls(areaElement);
  // The state arriving has walls: what no picture covers ends dimmed. Painted
  // from the state being left when that one had walls (they stay up if both
  // have), from the state arriving otherwise (they come up from nothing).
  restWallOpacity = sources.length > 0 ? "1" : "0";
  if (restWallElements.length === 0) {
    paintRestWalls(sources, "0");
  }
  // For the length of the movement a picture is only ever where the two
  // states' rectangles meet: the pages' pictures slide, and a taller page
  // arriving does not make the one leaving any taller. A picture only one
  // state has travels away from where it stood, so it gets no hole at all.
  const arrivingRects = measurePictureRects(areaElement);
  const holes = [];
  for (const [target, arrivingRect] of arrivingRects) {
    const leavingRect = leavingRects.get(target);
    if (!leavingRect) {
      continue;
    }
    const left =
      leavingRect.left > arrivingRect.left
        ? leavingRect.left
        : arrivingRect.left;
    const top =
      leavingRect.top > arrivingRect.top ? leavingRect.top : arrivingRect.top;
    const right =
      leavingRect.right < arrivingRect.right
        ? leavingRect.right
        : arrivingRect.right;
    const bottom =
      leavingRect.bottom < arrivingRect.bottom
        ? leavingRect.bottom
        : arrivingRect.bottom;
    if (right > left && bottom > top) {
      holes.push({ left, top, right, bottom });
    }
  }
  cutRestWalls(holes, [...arrivingRects.values()]);
  const cssText = `${travelRule("old", namesLeaving, "--navi-route-transition-leave")}${travelRule("new", namesArriving, "--navi-route-transition-enter")}${nestedInArrivingRules(namesArriving)}`;
  if (!cssText) {
    return;
  }
  travelStyleElement = document.createElement("style");
  travelStyleElement.textContent = cssText;
  document.head.appendChild(travelStyleElement);
};

// Returns the elements it had to name, which are the ones the state arriving
// brought: everything else was already wearing its name from the first pass.
// `side` is what a bar named here is told it is on (see FURNITURE_ATTRIBUTE).
const nameFurnitureAround = (areaElement, side) => {
  const namesAdded = [];
  for (const element of document.querySelectorAll(FURNITURE_SELECTOR)) {
    if (namedElements.has(element)) {
      continue;
    }
    if (!isApartFromPages(element, areaElement)) {
      continue;
    }
    let name = nameByElement.get(element);
    if (!name) {
      // A name the application wrote itself answers for that element, and it
      // is saying something navi is not: it wants that bar moved on the pages'
      // clock, by its own CSS.
      if (getComputedStyle(element).viewTransitionName !== "none") {
        continue;
      }
      nameCount++;
      name = `${FURNITURE_NAME_PREFIX}${nameCount}`;
      nameByElement.set(element, name);
    }
    element.style.setProperty(NAME_PROPERTY, name);
    if (CSS.supports(GROUP_PROPERTY, "contain")) {
      element.style.setProperty(GROUP_PROPERTY, "contain");
    }
    if (
      element.matches(SIDE_CLASSED_SELECTOR) &&
      !element.matches(POPUP_SELECTOR)
    ) {
      element.setAttribute(FURNITURE_ATTRIBUTE, side);
    }
    if (element.matches(FIXED_BAR_SELECTOR) && areaElement.contains(element)) {
      document.documentElement.setAttribute(BAR_INSIDE_ATTRIBUTE, "");
    }
    sideByElement.set(element, side);
    namedElements.add(element);
    namesAdded.push(name);
  }
  return namesAdded;
};

// Inside the area, an element is the page: naming it would punch a hole in the
// picture the movement is played on. Except what that picture does not show
// anyway: what stands in the top layer (a modal dialog rendered by a page), and
// a fixed bar, whose band is cut out of it. A bar in a popup of the top layer is
// in the popup's picture. What the application marked stays in its page's: under
// a page covering its own, it would be hidden by its own page, which has a cut
// for the bars alone.
const isApartFromPages = (element, areaElement) => {
  if (!areaElement.contains(element)) {
    return true;
  }
  if (element.matches(TOP_LAYER_SELECTOR)) {
    return true;
  }
  return (
    element.matches(FIXED_BAR_SELECTOR) && !element.closest(TOP_LAYER_SELECTOR)
  );
};

// The movement, played on pictures no static rule can name. The keyframes are
// read rather than guessed: a type navi ships publishes them, and so may one
// an application writes — a type that publishes nothing leaves its furniture
// to the browser's own fade, which is what the rule not being written means.
const travelRule = (side, names, movementProperty) => {
  if (names.length === 0) {
    return "";
  }
  const animationName = getComputedStyle(document.documentElement)
    .getPropertyValue(movementProperty)
    .trim();
  if (!animationName) {
    return "";
  }
  const selector = names
    .map(
      (name) =>
        `:root[${TRANSITION_ATTRIBUTE}]::view-transition-${side}(${name})`,
    )
    .join(",");
  return `${selector}{animation-name:${animationName};animation-timing-function:ease;animation-fill-mode:both}`;
};

// Says, to every group nested in the group of a furniture only the state
// arriving has, which furniture that is: no API gives the parent of a group (see
// carryNestedGroups in transition_window.js, which reads it).
const nestedInArrivingRules = (namesArriving) => {
  if (!CSS.supports(GROUP_PROPERTY, "contain")) {
    return "";
  }
  return namesArriving
    .map(
      (name) =>
        `:root[${TRANSITION_ATTRIBUTE}]::view-transition-group-children(${name}){${NESTED_IN_ARRIVING_PROPERTY}:${name}}`,
    )
    .join("");
};

/**
 * Where the groups nested in a furniture's own are placed from, in the window:
 * the corner of its padding box.
 */
export const readFurnitureCorner = (furnitureName) => {
  for (const element of namedElements) {
    if (nameByElement.get(element) === furnitureName) {
      const { top, left } = element.getBoundingClientRect();
      return { top: top + element.clientTop, left: left + element.clientLeft };
    }
  }
  return null;
};

/**
 * The pictures are up and about to move: what no picture covers heads to the
 * state arriving, on the same clock.
 */
export const startTransitionFurniture = (owner, { duration } = {}) => {
  if (owner !== furnitureOwner) {
    return;
  }
  for (const restWall of restWallElements) {
    // A duration of the movement's own is written for its pictures alone (see
    // transition_values.js); the stand-in is an element, and is told.
    if (duration !== undefined) {
      restWall.style.setProperty("--navi-route-transition-duration", duration);
    }
    restWall.style.opacity = restWallOpacity;
  }
};

export const releaseTransitionFurniture = (owner) => {
  if (owner !== furnitureOwner) {
    return;
  }
  furnitureOwner = null;
  furnitureHeld = false;
  document.documentElement.removeAttribute(BAR_INSIDE_ATTRIBUTE);
  for (const element of namedElements) {
    element.style.removeProperty(NAME_PROPERTY);
    element.style.removeProperty(GROUP_PROPERTY);
    element.removeAttribute(FURNITURE_ATTRIBUTE);
  }
  namedElements = new Set();
  sideByElement = new Map();
  if (travelStyleElement) {
    travelStyleElement.remove();
    travelStyleElement = null;
  }
  removeTransitionWalls();
  removeRestWalls();
};

/**
 * Whether a press at (x, y) on an element lands where that element is drawn,
 * for the movement playing — the one fact a press handed over by its rectangle
 * rests on (see transition_press.js), and a fact about this movement, never
 * about the element: the element stands in furniture the two states share,
 * which the browser holds where it stands, or in furniture of the state being
 * left while the state arriving has not rendered yet, whose picture is the one
 * it was captured as. Never in furniture only one state has: that travels with
 * its page, and its rectangle is where it will be, not where it is drawn. Never
 * under the picture of a popup it is not part of either: a popup stands over
 * the bars (see the z-order in route_transition.jsx), and the press fell on it.
 *
 * @param {Element} element
 * @param {number} x - clientX of the press
 * @param {number} y - clientY of the press
 * @returns {boolean}
 */
export const pressLandsOnFurniture = (element, x, y) => {
  if (!furnitureOwner) {
    return false;
  }
  let furniture = element;
  while (furniture && !sideByElement.has(furniture)) {
    furniture = furniture.parentElement;
  }
  if (!furniture) {
    return false;
  }
  const side = sideByElement.get(furniture);
  if (side !== "shared" && !(side === "leaving" && !furnitureHeld)) {
    return false;
  }
  for (const other of namedElements) {
    if (other.contains(furniture) || !other.matches(TOP_LAYER_SELECTOR)) {
      continue;
    }
    const { left, right, top, bottom } = other.getBoundingClientRect();
    if (x >= left && x <= right && y >= top && y <= bottom) {
      return false;
    }
  }
  return true;
};

// One stand-in per open wall over the pages, and one filter per open wall on
// every bar photographed apart from them, walls in document order: they stack in
// the top layer, and what dims the document is all of them. A wall open anywhere
// covers everything the document paints, so the sources are looked for in the
// whole document — a dialog opened from a bar dims the pages too.
const paintTransitionWalls = (areaElement) => {
  removeTransitionWalls();
  const sources = Array.from(
    document.querySelectorAll(TOP_LAYER_WALL_SELECTOR),
  ).filter(isRendered);
  if (sources.length === 0) {
    return sources;
  }
  for (const source of sources) {
    const wall = createWall(source);
    areaElement.appendChild(wall);
    // The area is not necessarily a containing block (it is a plain box), and
    // made one for the movement it would move whatever the page positioned
    // against an ancestor of it: the wall is placed from wherever its
    // containing block turns out to be, by the offset between that box and
    // the area's.
    const areaRect = areaElement.getBoundingClientRect();
    const wallRect = wall.getBoundingClientRect();
    wall.style.left = `${areaRect.left - wallRect.left}px`;
    wall.style.top = `${areaRect.top - wallRect.top}px`;
    wall.style.width = `${areaRect.width}px`;
    wall.style.height = `${areaRect.height}px`;
    wallElements.push(wall);
  }
  for (const bar of barsApart(areaElement)) {
    dimBarPicture(bar, sources);
  }
  return sources;
};

const removeTransitionWalls = () => {
  for (const wall of wallElements) {
    wall.remove();
  }
  wallElements = [];
  for (const bar of dimmedBars) {
    bar.removeAttribute(WALL_FILTER_ATTRIBUTE);
    bar.style.removeProperty(WALL_FILTER_PROPERTY);
  }
  dimmedBars = [];
  if (wallFilterSvg) {
    wallFilterSvg.remove();
    wallFilterSvg = null;
  }
};

// What is photographed on its own and carries the wall in its picture: the
// pages, and every bar.
const pictureTargets = (areaElement) => {
  return [areaElement, ...barsApart(areaElement)];
};

const barsApart = (areaElement) => {
  const bars = [];
  for (const bar of document.querySelectorAll(FIXED_BAR_SELECTOR)) {
    if (isRendered(bar) && isApartFromPages(bar, areaElement)) {
      bars.push(bar);
    }
  }
  return bars;
};

// Room around what a bar's picture holds for what paints past every box — a
// shadow, the bar's own filter — which no API measures: a filter cuts whatever
// falls outside its region.
const WALL_FILTER_INK_ROOM = 100;
const SVG_NS = "http://www.w3.org/2000/svg";
// A blur() in a computed filter, its radius in px.
const BLUR_FUNCTION_REGEXP = /blur\(([^)]*)\)/g;

// The bar's picture dimmed, not a rectangle over it: each wall's colour is
// flooded atop the bar's own pixels (Porter-Duff source-atop, which no blend
// mode gives), so what the bar leaves transparent stays so. Composited over
// the area's picture and its stand-in, that is the wall over the bar over the
// page: the frame at rest. A wall's filter comes before its colour, as its
// backdrop-filter does at rest.
const dimBarPicture = (bar, sources) => {
  const box = bar.getBoundingClientRect();
  // The filter region is in objectBoundingBox units, which measure from the
  // box: one without an area leaves nothing to measure from.
  if (box.width === 0 || box.height === 0) {
    return;
  }
  const picture = pictureRect(bar);
  const region = {
    x: (picture.left - WALL_FILTER_INK_ROOM - box.left) / box.width,
    y: (picture.top - WALL_FILTER_INK_ROOM - box.top) / box.height,
    width:
      (picture.right - picture.left + 2 * WALL_FILTER_INK_ROOM) / box.width,
    height:
      (picture.bottom - picture.top + 2 * WALL_FILTER_INK_ROOM) / box.height,
  };
  // Read while the bar wears none of navi's: removeTransitionWalls took it.
  const ownFilter = getComputedStyle(bar).filter;
  const chain = ownFilter === "none" ? [] : [ownFilter];
  for (const source of sources) {
    const backdropFilter = readBackdropFilter(source);
    if (backdropFilter !== "none") {
      // Blurred alone, the bar would fade to transparent over its edges and
      // show the live document through them: its blur stays inside its shape.
      chain.push(
        backdropFilter.replace(
          BLUR_FUNCTION_REGEXP,
          (_, radius) =>
            `url(#${createShapeBlurFilter(parseFloat(radius), region).id})`,
        ),
      );
    }
    chain.push(`url(#${createWallFilter(source, region).id})`);
  }
  bar.style.setProperty(WALL_FILTER_PROPERTY, chain.join(" "));
  bar.setAttribute(WALL_FILTER_ATTRIBUTE, "");
  dimmedBars.push(bar);
};

// The wall's backdrop-filter as computed, so a blur radius written in em or
// rem reads in px, as the wall resolves it where it paints.
const readBackdropFilter = (source) => {
  const sourceStyle = getComputedStyle(source);
  const backdropFilter = sourceStyle
    .getPropertyValue("--backdrop-filter")
    .trim();
  if (!backdropFilter || backdropFilter === "none") {
    return "none";
  }
  const probe = document.createElement("div");
  probe.style.fontSize = sourceStyle.fontSize;
  probe.style.filter = backdropFilter;
  document.body.append(probe);
  const filter = getComputedStyle(probe).filter;
  probe.remove();
  return filter;
};

const createWallFilter = (source, region) => {
  const filter = createFilter(region);
  const flood = document.createElementNS(SVG_NS, "feFlood");
  flood.setAttribute("flood-color", readBackdropColor(source));
  const composite = document.createElementNS(SVG_NS, "feComposite");
  composite.setAttribute("in2", "SourceGraphic");
  composite.setAttribute("operator", "atop");
  filter.append(flood, composite);
  return filter;
};

// Colour kept, alpha set to 1.
const OPAQUE_MATRIX = "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1";

// The wall's blur kept inside the bar. At rest the window is blurred as one
// image; a CSS blur() on the bar sees only the bar, so its edges go half
// transparent and its colour spreads past its box. Made opaque, each pixel is
// the mean of the bar's own pixels around it (feColorMatrix works on
// unpremultiplied colours), then cut back to the bar's own alpha.
const createShapeBlurFilter = (stdDeviation, region) => {
  const filter = createFilter(region);
  const blur = document.createElementNS(SVG_NS, "feGaussianBlur");
  blur.setAttribute("stdDeviation", stdDeviation);
  const opaque = document.createElementNS(SVG_NS, "feColorMatrix");
  opaque.setAttribute("type", "matrix");
  opaque.setAttribute("values", OPAQUE_MATRIX);
  const clip = document.createElementNS(SVG_NS, "feComposite");
  clip.setAttribute("in2", "SourceAlpha");
  clip.setAttribute("operator", "in");
  filter.append(blur, opaque, clip);
  return filter;
};

const createFilter = (region) => {
  if (!wallFilterSvg) {
    wallFilterSvg = document.createElementNS(SVG_NS, "svg");
    wallFilterSvg.setAttribute(WALL_FILTERS_ATTRIBUTE, "");
    wallFilterSvg.setAttribute("aria-hidden", "true");
    document.body.appendChild(wallFilterSvg);
  }
  wallFilterCount++;
  const filter = document.createElementNS(SVG_NS, "filter");
  filter.id = `navi-transition-wall-${wallFilterCount}`;
  // linearRGB, the default, floods another colour than the wall's and blurs
  // in another space than its backdrop-filter.
  filter.setAttribute("color-interpolation-filters", "sRGB");
  filter.setAttribute("x", region.x);
  filter.setAttribute("y", region.y);
  filter.setAttribute("width", region.width);
  filter.setAttribute("height", region.height);
  wallFilterSvg.appendChild(filter);
  return filter;
};

const createWall = (source) => {
  const sourceStyle = getComputedStyle(source);
  const wall = document.createElement("div");
  wall.setAttribute(WALL_ATTRIBUTE, "");
  for (const property of WALL_PROPERTIES) {
    wall.style.setProperty(property, sourceStyle.getPropertyValue(property));
  }
  return wall;
};

// One per open wall, over the window, at the opacity of the state they are
// painted from. A hole is cut where a picture stands, since the picture
// carries the wall itself and shows the live document through nowhere — and on
// the frames the live document IS shown, the first and the last, a hole is
// what keeps the two from being painted on top of each other.
const paintRestWalls = (sources, opacity) => {
  for (const source of sources) {
    const restWall = createWall(source);
    restWall.setAttribute(WALL_ATTRIBUTE, "rest");
    restWall.style.opacity = opacity;
    document.body.appendChild(restWall);
    restWallElements.push(restWall);
  }
};

const measurePictureRects = (areaElement) => {
  const rects = new Map();
  for (const target of pictureTargets(areaElement)) {
    rects.set(target, pictureRect(target));
  }
  return rects;
};

// What the picture holds: a bar's picture carries what its content paints
// outside its box (a button standing up out of a tab bar), so its rectangle
// is taken with its descendants'. The pages' is their own box — the movement
// cuts them at it anyway.
const pictureRect = (target) => {
  const rect = target.getBoundingClientRect();
  let { left, top, right, bottom } = rect;
  if (!target.matches(FIXED_BAR_SELECTOR)) {
    return { left, top, right, bottom };
  }
  for (const descendant of target.querySelectorAll("*")) {
    const descendantRect = descendant.getBoundingClientRect();
    if (descendantRect.width === 0 || descendantRect.height === 0) {
      continue;
    }
    if (descendantRect.left < left) {
      left = descendantRect.left;
    }
    if (descendantRect.top < top) {
      top = descendantRect.top;
    }
    if (descendantRect.right > right) {
      right = descendantRect.right;
    }
    if (descendantRect.bottom > bottom) {
      bottom = descendantRect.bottom;
    }
  }
  return { left, top, right, bottom };
};

// The holes for the movement, and the ones for its last frame (see the CSS).
const cutRestWalls = (holes, holesArriving = null) => {
  for (const restWall of restWallElements) {
    restWall.style.setProperty("--wall-holes", holesPolygon(holes));
    if (holesArriving) {
      restWall.style.setProperty(
        "--wall-holes-arriving",
        holesPolygon(holesArriving),
      );
    }
  }
};

// One evenodd polygon: the window, then each hole entered from and left by
// the window's origin, so the bridges between them have no area. The holes
// must not overlap — evenodd fills where two of them do — and they do
// overlap as measured: the pages run under the bars by design, so a bar's
// rectangle lies inside the area's. Each is cut down to what the ones before
// it left.
const holesPolygon = (holes) => {
  let polygon = "0 0, 100% 0, 100% 100%, 0 100%, 0 0";
  for (const { left, top, right, bottom } of disjointRects(holes)) {
    polygon += `, ${left}px ${top}px, ${right}px ${top}px, ${right}px ${bottom}px, ${left}px ${bottom}px, ${left}px ${top}px, 0 0`;
  }
  return `polygon(evenodd, ${polygon})`;
};

const disjointRects = (rects) => {
  const result = [];
  for (const rect of rects) {
    let pieces = [rect];
    for (const placed of result) {
      const remaining = [];
      for (const piece of pieces) {
        remaining.push(...subtractRect(piece, placed));
      }
      pieces = remaining;
    }
    result.push(...pieces);
  }
  return result;
};

// What is left of `rect` outside `hole`: up to four rectangles around it.
const subtractRect = (rect, hole) => {
  if (
    hole.left >= rect.right ||
    hole.right <= rect.left ||
    hole.top >= rect.bottom ||
    hole.bottom <= rect.top
  ) {
    return [rect];
  }
  const pieces = [];
  const innerTop = hole.top > rect.top ? hole.top : rect.top;
  const innerBottom = hole.bottom < rect.bottom ? hole.bottom : rect.bottom;
  if (hole.top > rect.top) {
    pieces.push({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: hole.top,
    });
  }
  if (hole.bottom < rect.bottom) {
    pieces.push({
      left: rect.left,
      top: hole.bottom,
      right: rect.right,
      bottom: rect.bottom,
    });
  }
  if (hole.left > rect.left) {
    pieces.push({
      left: rect.left,
      top: innerTop,
      right: hole.left,
      bottom: innerBottom,
    });
  }
  if (hole.right < rect.right) {
    pieces.push({
      left: hole.right,
      top: innerTop,
      right: rect.right,
      bottom: innerBottom,
    });
  }
  return pieces;
};

// Out of the state arriving: taken out of the document, or in a page kept
// hidden until its movement is over (see keepLeavingPages in route.jsx) —
// where a dialog is still :modal and a popover still :popover-open, and
// neither is painted or photographed.
const isRendered = (element) => {
  return element.isConnected && element.checkVisibility();
};

const removeRestWalls = () => {
  for (const restWall of restWallElements) {
    restWall.remove();
  }
  restWallElements = [];
  restWallOpacity = "0";
  leavingRects = new Map();
};
