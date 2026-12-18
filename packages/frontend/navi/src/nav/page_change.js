/**
 * Whether the render running now is the one putting a new page on screen.
 *
 * A layer drawn over the pages — a popup bound to the address, the slides
 * inside it — can open, close or change place in the very navigation that
 * replaces the page beneath it: a link inside the layer leads to another page
 * and the layer's weak params are dropped, a back to the page it was open over
 * brings them back. For the layer that is not a movement of its own: the page
 * changing IS the movement. A route transition already carries it, photographed
 * as furniture with the page it belongs to (transition_furniture.js), and with
 * no transition the page cuts and the layer cuts with it. Played on its own as
 * well, it moves twice — an entrance or an exit over a page sliding past, or
 * appearing at once.
 *
 * So whatever reacts to such a change in a render — a popup's open state, a
 * slide container's current slide — asks here whether that render carries a
 * page change, and if so arrives where it goes without travelling there.
 *
 * A page is what navi animates between (route_page.js): a route, and the
 * params telling apart branches of one route. Which routes match is decided by
 * the path alone, so a navigation that changes the path changes the page; one
 * that keeps it changes the page only where a param IS a page — and navi knows
 * those only through the relation or the RouteTravel row that names them, so
 * that is who says so. A search param a page merely reads is not one: writing
 * it is the page answering, and a layer opened by it (the `?settings` its door
 * pushes, the back button taking it out) moves on its own.
 *
 * The answer lasts until the render applying the navigation is over: the held
 * one when somebody photographs the change, Preact's own otherwise, over by the
 * next frame (see whenPageRendered). Asked from a layout effect it is exact; an
 * opening deferred past the commit takes the answer with it, read when the
 * effect ran.
 */

import { untracked } from "@preact/signals";

import { prefersReducedMotion } from "../utils/css_timing.js";
import { observeBeforeRouting } from "./browser_integration/before_routing.js";
import { whenPageRendered } from "./rendering_hold.js";
import { readAskedRouteTransition } from "./route_transition_request.js";

// Counted: a navigation noted while the render of another is on its way lasts
// until its own render, not until the first one's.
let pageChangesRendering = 0;

export const notePageChange = () => {
  pageChangesRendering++;
  whenPageRendered(() => {
    pageChangesRendering--;
  });
};

export const isRenderingPageChange = () => pageChangesRendering > 0;

// A traversal the browser has shown moving already: a back swiped in Safari,
// where its own picture of the entry reached slid in under the finger
// (PopStateEvent.hasUAVisualTransition). Played again, the page left would come
// back to slide off a second time. For a layer it is the same as the page
// changing (see above): it lands where the address puts it. Noted by the
// integration as the traversal is announced, and lasting like the page change.
let shownByBrowserRendering = 0;

export const noteShownByBrowser = () => {
  shownByBrowserRendering++;
  whenPageRendered(() => {
    shownByBrowserRendering--;
  });
};

export const isRenderingShownByBrowser = () => shownByBrowserRendering > 0;

/**
 * Whether navi may play a movement of its own for what is being rendered: a
 * route's transition, a row travelling to its page (RouteTravel), a slide
 * (SlideContainer). Not for someone who asked their system for less motion,
 * nor for a navigation the browser has shown moving already. The answer is the
 * one place this is decided; every movement asks it as it would start, and a
 * movement that may not play lands where it goes at once — what it would have
 * played is still what the navigation decided (a route's crossing is recorded
 * all the same, see route_transition.jsx). One navigation may also ask for no
 * movement between its pages (navigationAskedToCut below): that is for the two
 * movements between pages only.
 */
export const mayAnimateMovement = () =>
  !isRenderingShownByBrowser() && !prefersReducedMotion();

/**
 * Whether the navigation landing goes between two pages of a row of routes
 * that is mounted (RouteTravel): the page the row rests on and the page the
 * address has moved to are both pages of it. The row travels from one to the
 * other, and that travel is the movement of the page change, so the default
 * route transition stands down for it (route_transition.jsx), pushed, replaced
 * or retraced. Played as well, the page moves twice: the whole area one way,
 * the row inside the picture of the page arriving, often the other way, over a
 * pane not built yet.
 *
 * Each row answers for itself, since its pages and the page it rests on are
 * its own to read, and the route transition reads this without bringing a row
 * along. Asked once the address has moved and before the rows have rendered
 * it: the page a row rests on is the one it last rendered.
 */
const rowsOfPages = new Set();

export const registerRowOfPages = (travelsPageChange) => {
  rowsOfPages.add(travelsPageChange);
  return () => {
    rowsOfPages.delete(travelsPageChange);
  };
};

// A row reads the routes' signals to know which of its pages is current. Read
// untracked: the end of a navigation is announced inside whatever started it,
// an effect writing the address included, and that effect would be subscribed
// to every route of the row.
export const isPageChangeAlongRow = () =>
  untracked(() => {
    for (const travelsPageChange of rowsOfPages) {
      if (travelsPageChange()) {
        return true;
      }
    }
    return false;
  });

/**
 * Whether the navigation landing asked to show no movement between its pages:
 * `routeTransition: "none"`, passed to navTo() or worn by the element pressed
 * (`<Link routeTransition="none">`). The route transition reads the request
 * itself, field by field (route_transition.jsx). A row of routes (RouteTravel)
 * asks here as its page changes, and lands on the page of the address at once
 * rather than travelling there. One word for both, because they are the two
 * movements navi plays between pages, and "none" is said about the page change.
 * A hand landing a row asks for it (RouteTravel's onTravel): a row around the
 * page the hand changed lands without travelling a box for it.
 *
 * A movement inside a page is not one of them: a SlideContainer bound to the
 * address, a popup opened by it, keep their own. So one navigation can land an
 * outer row at once and still slide the slides inside the page it lands on.
 *
 * About the last navigation announced, which is the one a row's page moves
 * for: the address moves through a navigation and nothing else, and a row reads
 * this only when its page changes.
 */
let cutAsked = false;

observeBeforeRouting((details) => {
  const asked = readAskedRouteTransition(details);
  const type = typeof asked === "string" ? asked : asked ? asked.type : null;
  cutAsked = type === "none";
});

export const navigationAskedToCut = () => cutAsked;
