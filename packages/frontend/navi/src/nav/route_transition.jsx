/**
 * How two routes move against each other, said one relation at a time —
 * without putting them in a row, and without a box in the tree.
 *
 * A page one goes INTO (a game, a profile, a place) is entered from wherever
 * one opened it, and left back out the same way. That is a fact about a PAIR
 * of pages, and only about the pairs it is written for:
 *
 *   defineRouteTransition(MY_GAMES_PAGE, GAME_PAGE, "slide-x");
 *   defineRouteTransition(RADAR_PAGE, GAME_PAGE, "slide-x");
 *
 * Going from the first page to the second plays forward, the reverse plays
 * back, and two pages never written in the same relation play nothing between
 * each other — two tabs of a bottom bar are side by side, neither is before
 * the other, and being animated by the same mechanism does not order them.
 * This is what tells this apart from <RouteTravel>: a travel box is a ROW, a total
 * order the browser scrolls, while this declares individual relations and nothing
 * else.
 *
 * A relation is reciprocal by DEFAULT, not by decree: the way back is the same
 * movement run the other way, because that is what lets a user build a map of
 * the app — but a relation written for the exact way travelled wins over being
 * the reverse of another, so B → A can be given a movement of its own, or
 * silenced with "none", by writing it (see findRelation).
 *
 * One shape of page has no pair to write: the one whose door is in the fixed
 * furniture — a gear in a top bar, a "+" in a tab bar — and which is therefore
 * opened from every screen and closed back onto whichever one the reader was
 * on. The relation is real and it is a single sentence; only the `from` is
 * missing, so it is left out:
 *
 *   defineRouteTransition(null, SETTINGS_PAGE, "cover-top");
 *
 * Arriving there plays forward from wherever, leaving plays back to wherever.
 * It is tried after every written pair, and it is not
 * defineRouteDefaultTransition: a default is about every navigation nothing
 * was said about, this is about ONE destination.
 *
 * A default may read its way round from the history — a push one level
 * deeper, a back one level up — which is the grammar of a navigation stack.
 * Leaving a page written from anywhere is then KNOWN to be closing it or not,
 * where without it leaving is assumed to be closing (see findRelation).
 *
 * The relation says WHEN something plays and which way; the transition says
 * WHAT plays — a movement navi ships, or a name the application defines in its
 * own CSS (see the JSDoc below). Said without one, the relation plays the
 * browser's cross-fade.
 *
 * A relation holds for every way of reaching a page, and one navigation may
 * know better: the rare way round a pair — a badge that jumps back OUT to the
 * game it belongs to, a card that leads to the player it describes — is walked
 * against the map, and there is no telling it from the common way by the
 * routes alone. So the navigation itself may ask for something: a `<Link
 * routeTransition>`, or navTo(url, { routeTransition }). What it asks holds
 * for THAT navigation and no other, and only for the fields it names —
 * `{ direction: "back" }` keeps the pair's movement and turns it round (see
 * readNavigationRequest). A pair no relation was ever written for animates the
 * same way, for the one press that asks.
 *
 * A history traversal is none of these: it RETRACES a crossing. The entry a
 * push creates remembers the crossing that created it — what played, which
 * way, from which entry — and a back onto the entry it came from plays that
 * crossing reversed, a forward onto it plays it again as it was (see
 * readTraversalReplay). That outranks everything the registry DEDUCES — the
 * reverse of a pair, a page written from anywhere, the default — so the way
 * back does not depend on how the table orders the two pages, and what a
 * link asked for covers its own way back too. It does not outrank a relation
 * WRITTEN for the exact way travelled: that line is the author's one tool for
 * breaking reciprocity, and the back button is the way back it has to reach —
 * `defineRouteTransition(B, A, "none")` silences every return from B to A,
 * the button included. The relations alone answer a traversal that retraces
 * no recorded crossing: several steps at once, or an entry another document
 * wrote.
 *
 * There is no box in the tree: by default what animates is the document itself
 * (its `root` view transition group), which is right for pages that ARE the
 * whole viewport. An application whose pages live between fixed bars marks the
 * region they live in with `data-navi-route-transition-area` — one attribute
 * on an element it already has — and the movement then plays on that region's
 * own pictures, clipped at its bounds, while the bars simply never move (see
 * TRANSITION_AREA_ATTRIBUTE for why the root pictures cannot do this job).
 *
 * The URL leads and the picture follows, as everywhere in navi: the change is
 * a navigation somebody else started (a <Link>, the back button), this only
 * watches it land and photographs the page being left in time (see
 * rendering_hold.js for how the picture is kept honest). A browser without
 * view transitions navigates without the movement.
 *
 * A movement can be turned round. A page whose door is in the furniture is
 * opened and closed by the same control, so the press that closes it often
 * lands while it is still opening: the navigation answering is exactly the way
 * back of the one on screen, and the pictures are walked backwards with the
 * state put under them before they are dropped (see
 * turnRunningTransitionRound). A second transition cannot do this — it
 * photographs the state being undone — and it would first skip the one playing,
 * which is the page snapping fully open before it closes. That press has to
 * arrive at all, and everything photographed is deaf to the pointer for the
 * length of the movement: transition_press.js is the other half.
 *
 * A movement can also be held by a hand (see navToHeld): the navigation starts
 * as a swipe forms, before anyone knows whether it will happen, and the
 * pictures stand where the finger puts them until it lets go. Past the point of
 * no return they play on; short of it the navigation is undone, and that is the
 * way back above: the same pictures walked home, the page put back under them.
 *
 * However many relations are defined, there is ONE watcher: every definition
 * lands in a shared registry, and the watcher is rebuilt over the whole of it
 * — a navigation is a single fact about the document, and the first relation
 * that speaks about it answers for it.
 */

import { computed } from "@preact/signals";

import {
  observeAfterRouting,
  observeBeforeRouting,
  observeTraversalAsked,
} from "./browser_integration/before_routing.js";
import { navBack, navTo } from "./browser_integration/browser_integration.js";
import {
  getNavDepth,
  NAV_DEPTH_STATE_KEY,
} from "./browser_integration/document_back_and_forward.js";
import { documentStateSignal } from "./browser_integration/document_state_signal.js";
import { documentUrlSignal } from "./browser_integration/document_url_signal.js";
import { Box } from "../box/box.jsx";
import {
  isPageChangeAlongRow,
  isRenderingPageChange,
  mayAnimateMovement,
  notePageChange,
} from "./page_change.js";
import { keepLeavingPages, observeRouteRender } from "./route.jsx";
import { pageIsCurrent } from "./route_page.js";
import { routeTransitionPlayingSignal } from "./route_transition_playing.js";
import { readAskedRouteTransition } from "./route_transition_request.js";
import {
  holdRenderingForRouting,
  releaseRoutingRenderingHold,
  takeoverRoutingRenderingHold,
} from "./rendering_hold.js";
import {
  holdTransitionDestination,
  releaseTransitionDestination,
} from "./transition_destination.js";
import {
  holdTransitionDoor,
  isTransitionDoor,
  measureTransitionDoor,
  releaseTransitionDoor,
} from "./transition_door.js";
import {
  holdTransitionPress,
  releaseTransitionPress,
} from "./transition_press.js";
import {
  FURNITURE_NAME_PREFIX,
  holdTransitionFurniture,
  installTransitionFurnitureCss,
  nameTransitionFurniture,
  releaseTransitionFurniture,
  startTransitionFurniture,
} from "./transition_furniture.js";
import {
  carryNestedGroups,
  holdTransitionWindow,
  measureTransitionWindowState,
  placeTransitionWindow,
  releaseTransitionWindow,
  installTransitionWindowCss,
} from "./transition_window.js";
import {
  removeTransitionValue,
  setTransitionValue,
} from "./transition_values.js";
import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import { warnOnce } from "../utils/warn_once.js";
import {
  ensureDocumentStartViewTransition,
  holdViewTransition,
} from "../transition/start_view_transition_polyfill.js";
import {
  hurryPictures,
  scrubPictures,
  viewTransitionAnimations,
  walkPicturesHome,
  walkPicturesOn,
  whenPicturesArrived,
} from "../transition/view_transition_revert.js";

const startViewTransition = ensureDocumentStartViewTransition();
// A browser without view transitions runs the polyfill: the change, and no
// picture of what it leaves, so nothing to move between.
const viewTransitionsPlay = !document.startViewTransition.isPolyfill;

const TRANSITION_ATTRIBUTE = "data-navi-route-transition";
const TRANSITION_TYPE_ATTRIBUTE = "data-navi-route-transition-type";
const TRANSITION_DURATION_PROPERTY = "--navi-route-transition-duration";
// Which page the other one COVERS, when the movement is one page over the
// other: "old" (the page arriving comes over the page being left) or "new"
// (the page being left slides off the page arriving). Published by the type
// as a value on the root, like its keyframes (see the css), and mirrored as an
// attribute for the length of the transition so the rules that depend on it
// — which page is on top, what is cut, where the furniture goes — can be
// written statically. Absent for a movement where neither page covers the
// other.
const TRANSITION_COVERED_PROPERTY = "--navi-route-transition-covered";
const TRANSITION_COVERED_ATTRIBUTE = "data-navi-route-transition-covered";
// What the movement is played on. The root snapshot spans the viewport, and
// the regions of elements captured on their own (a named bar) are BLANK in it
// — a page sliding vertically then drags a blank band across the screen where
// the top bar was. An application with fixed bars therefore marks the region
// its pages live in with this attribute: the marked element is captured on its
// own, the movement plays on ITS pictures, clipped at its bounds, and the bars
// simply never move. Without the mark the document itself travels, which is
// right for a page that IS the whole viewport.
const TRANSITION_AREA_ATTRIBUTE = "data-navi-route-transition-area";
const TRANSITION_TARGET_ATTRIBUTE = "data-navi-route-transition-target";
// What the pages and the popups over them keep their layers by (the area's rule
// below, layout/popup_css.js), worn longer than the others: the compositor must
// have drawn a frame without the pictures first, which nothing tells the page.
// On a phone, let go 16ms after the end a popup is still blank, from 32ms it
// never is. The rest is margin for a slower one, and costs nothing.
const TRANSITION_LAYERS_ATTRIBUTE = "data-navi-route-transition-layers";
const LAYERS_KEPT_MS = 300;
// Worn while a hand holds the movement (see navToHeld): its pictures stand
// still, where the hand last put them.
const TRANSITION_HELD_ATTRIBUTE = "data-navi-route-transition-held";
// What a history entry remembers of the crossing that created it, in the
// entry's own state: `{ fromDepth, type, direction, duration, door }` (see
// recordCrossing).
const CROSSING_STATE_KEY = "jsenv_route_transition";
const AREA_NAME = "navi-route-transition";
// The pictures carrying the movement, among everything else it takes along —
// the pages', or the document's own when the pages ARE the document (see
// findLeadAnimation).
const LEAD_NAMES = [AREA_NAME, "root"];
// The same movements, written once and played on either target: the document,
// or the marked area. The guard keeps the two exclusive — with an area marked,
// the root pictures must NOT move (they carry the whole viewport, blank bands
// included).

const css = /* css */ `
  /* The values a type publishes (see the types below): the only ones this
     sheet declares on the root rather than on ::view-transition, because JS
     reads them there (the covered page, the keyframes the furniture travels
     by — see transition_furniture.js), and an application's own type publishes
     them there too. Not inherited, though: a value every element inherits,
     changed on the root, restyles the whole document — and these change as
     the movement starts, in the frame the browser photographs the page being
     left. The pictures that play the keyframes take them explicitly; the
     covered page is read by JS alone. */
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
  :root::view-transition,
  :root::view-transition-group(*),
  :root::view-transition-image-pair(*),
  :root::view-transition-old(*),
  :root::view-transition-new(*) {
    --navi-route-transition-leave: inherit;
    --navi-route-transition-enter: inherit;
  }

  /* The marked region is a picture of its own for the length of a transition of
     OURS, and only then — the name is what makes the pages a picture the
     movement below can carry.

     Named outside that, it would be a picture during every view transition the
     APPLICATION starts — two rows swapping, a list changing — and a page is
     several screens tall: its picture is the whole element, drawn in the top
     layer from wherever the element starts, so it paints over the fixed bars
     and past the bottom of the screen for the length of a movement that has
     nothing to do with the pages. Unnamed, it stays part of the document's own
     picture, where the browser cuts it at the viewport like everything else. */
  :root[data-navi-route-transition] [data-navi-route-transition-area] {
    view-transition-name: navi-route-transition;
  }

  /* Kept in the layer its capture gives it, a little past the movement. Let go
     as the pictures are dropped, what the page paints joins a layer nothing is
     drawn in yet, and with a popup open Chrome for Android shows the page
     without it for a frame (docs/view_transitions.md). opacity rather than
     transform, which would make the area what its position: fixed descendants
     are placed against. */
  :root[data-navi-route-transition-layers] [data-navi-route-transition-area] {
    will-change: opacity;
  }

  /* A named descendant — a thumbnail named for a morph, a row named for a
     reorder gesture — is a hole in the area's picture and a group of its own.
     Nested groups keep that group inside the area's, which is what cuts it at
     the pages' edge instead of letting it paint across the screen. What it does
     NOT do is make it travel: the movement is carried by the area's two
     pictures, and a group is not one of them, so a named descendant stands
     where it was captured while the pages slide under it. A morph wants exactly
     that; a component that names its parts for changes of its own does not, and
     drops its names for the length of the movement (see list.jsx). A name
     only one of the two pages has is never a morph, and is warned about (see
     warnAboutNamesEscapingArea). */
  @supports (view-transition-group: contain) {
    :root[data-navi-route-transition] [data-navi-route-transition-area] {
      view-transition-group: contain;
    }
  }

  /* Only while a transition of OURS is playing: everything below changes how
     the document animates, and the document belongs to the application the
     rest of the time. */
  :root[data-navi-route-transition] {
    /* Everything the movement draws, cut at the app's own rectangle
       (--navi-app-inset-*, layout/safe_area.js). On a device the screen's edge
       does this by construction; an app narrowed with --navi-app-max-width has
       glass beside it that is not the app's to paint, and the pictures are
       drawn in the top layer, where no clip of the document reaches them — a
       dialog or a bar travelling with its page would otherwise be watched
       sliding across that glass. Said on the pseudo-tree's root so ONE rule
       answers for every picture: the pages have a tighter cut of their own
       below, and the furniture pictures (transition_furniture.js) have only
       this one. Zero insets make the rectangle the screen, and this a no-op. */
    &::view-transition {
      clip-path: inset(
        var(--navi-app-inset-top) var(--navi-app-inset-right)
          var(--navi-app-inset-bottom) var(--navi-app-inset-left)
      );
    }

    /* With an area marked, the page AROUND it is not taken as one picture —
       so exactly one of the two names below exists at a time, and the
       movements can be written once for both. It is also the only way the
       furniture can take part in the movement: photographed with the whole
       document it is one picture the size of the screen, and a bar can be
       neither held where it stands nor moved with the page it belongs to
       inside it. Each bar is photographed on its own instead (see
       transition_furniture.js), and nothing shows through where the pages are
       — their two pictures cover the area's rectangle between them at every
       moment. */
    &[data-navi-route-transition-target="area"] {
      view-transition-name: none;

      /* Where the pages are cut, and how far they travel — said on the root of
         the pictures, ::view-transition, so that EVERY picture of the movement
         inherits them and no element of the document does: a fixed bar or a
         popup travelling with the page it belongs to (transition_furniture.js)
         crosses the same window's worth of distance the pages do, whatever its
         own size. The window's numbers they are made of are written there too
         (transition_values.js). The pages are then cut with what is written
         here, on their group below.

         The cut: the area's own box, and on top of it whatever covers the area.
         The pictures are drawn in the top layer, so they cover a fixed bar as
         easily as anything else — and the area runs UNDER the bars by design:
         that is what a fixed bar is for, and what the room it gives back is
         for. An area taller than the screen therefore ends below the bottom
         bar, and a scrolled one starts above the top bar, so the movement would
         be watched painting over them for its whole length.

         Two bands are left free, and they answer for two different things: the
         app's own safe area (layout/safe_area.js), everything pinned to the
         WINDOW's edges, and --navi-transition-cover-* (transition_window.js),
         what covers the area from inside the document — a sticky header above
         the pages covers the top of the area exactly as a fixed bar covers the
         top of the screen. Both are read rather than asked for, so one that
         grows, shrinks or unmounts mid-transition is followed without anything
         being told.

         Read live, though, they describe the state ARRIVING and nothing else,
         so the cut is taken at the smaller of that and the band the state
         being left kept free (--navi-transition-old-band-*, photographed while
         both still existed). Furniture standing in BOTH states is the frame:
         the pages move behind it and are cut at it. Furniture standing in one
         of them is part of what changes, and cutting the page being left at a
         bar it never had shows its own header being sliced instead of
         leaving. */
      &::view-transition {
        --navi-route-transition-clip-top: max(
          0px,
          min(
              var(--navi-safe-area-inset-top) + var(--navi-transition-cover-top),
              var(--navi-transition-old-band-top)
            ) - var(--navi-transition-window-top)
        );
        --navi-route-transition-clip-left: max(
          0px,
          min(
              var(--navi-safe-area-inset-left) +
                var(--navi-transition-cover-left),
              var(--navi-transition-old-band-left)
            ) - var(--navi-transition-window-left)
        );
        --navi-route-transition-clip-bottom: max(
          0px,
          var(--navi-transition-window-top) +
            var(--navi-transition-window-height) +
            min(
              var(--navi-safe-area-inset-bottom) +
                var(--navi-transition-cover-bottom),
              var(--navi-transition-old-band-bottom)
            ) -
            100dvh
        );
        --navi-route-transition-clip-right: max(
          0px,
          var(--navi-transition-window-left) +
            var(--navi-transition-window-width) +
            min(
              var(--navi-safe-area-inset-right) +
                var(--navi-transition-cover-right),
              var(--navi-transition-old-band-right)
            ) -
            100dvw
        );

        /* How far a page travels: the WINDOW it is seen through, not its own
           size. A page is as tall as its content — several screens of it — and a
           movement measured on the picture would send it thousands of pixels
           away, off screen for most of the transition and flying past at the
           end. What one page crossing another means is one window's worth of
           movement, whatever the pages are made of (see the keyframes). */
        --navi-route-transition-travel-x: calc(
          var(--navi-transition-window-width) - var(
              --navi-route-transition-clip-left
            ) - var(--navi-route-transition-clip-right)
        );
        --navi-route-transition-travel-y: calc(
          var(--navi-transition-window-height) - var(
              --navi-route-transition-clip-top
            ) - var(--navi-route-transition-clip-bottom)
        );
      }

      /* The bars stand over the pages, as they do at rest. Everything captured
         while an area is marked wears a name of navi's own for the length of
         the movement (transition_furniture.js), and its class says which side
         it is on: a bar the two states SHARE is the frame, held where it
         stands while the pages move behind it; a bar only one state has
         travels with the page it belongs to, over it — the page runs under
         its bar by design, and what the bar paints outside its box (a button
         standing up out of a tab bar, a shadow cast on the page) must not be
         cut by its own page. The pages are cut at the frame's band anyway
         (the clip formulas above), so over a shared bar the order only
         decides what is seen of it outside its box.

         The one exception is a page COVERED by the other one — a cover-*
         movement, said by the type (TRANSITION_COVERED_PROPERTY): the sheet
         coming over it must come over its furniture too, so the bars of the
         covered page go under the pages, and that page's own picture is cut
         at its own band instead (see below), which is what keeps it from
         being drawn over its bar. What such a bar paints outside its box is
         cut by its page for the length of the movement: the bar cannot be
         both over its own page and under the other one, the two pictures
         being one group. Negative, for a bar rendered inside the area: where
         groups are nested, its group is a child of the pages', beside their
         pictures, and drawn over them at 0.

         An open popup stands in the top layer, over everything the document
         paints, so its picture stands over all of them — a page sliding under
         a dialog, not over it (the class comes from layout/popup_css.js).

         A name worn inside a piece of furniture — the indicator a Nav in a
         bar names for a movement between two of its tabs — is nested in that
         furniture's group where the browser can (transition_furniture.js
         writes view-transition-group: contain with the name): drawn over its
         bar's pictures, travelling with them. Without nested groups it is a
         group of its own, ranked with everything unclassified, under the
         pages and its bar. The indicator of a Nav is the exception, ranked
         with the bars and over its own, captured before it: it wears a name
         only when its row stands in both states (see nav.jsx), so there is
         nothing for it to travel with.

         Ordered here rather than left to the DOM, which decides it otherwise:
         where an application puts its bars relative to the area is its own
         business. A name and a class weigh what a type selector does and
         \`*\` weighs nothing, so the \`*\` rule is written first, where any
         other rule overrides it. */
      &::view-transition-group(*) {
        z-index: 0;
      }
      &::view-transition-group(navi-route-transition) {
        z-index: 1;
      }
      &::view-transition-group(.navi_furniture_leaving),
      &::view-transition-group(.navi_furniture_arriving),
      &::view-transition-group(.navi_furniture_shared),
      &::view-transition-group(.navi_nav_indicator) {
        z-index: 2;
      }
      &::view-transition-group(.navi_popup) {
        z-index: 3;
      }
      &[data-navi-route-transition-covered="old"] {
        &::view-transition-group(.navi_furniture_leaving) {
          z-index: -1;
        }
      }
      &[data-navi-route-transition-covered="new"] {
        &::view-transition-group(.navi_furniture_arriving) {
          z-index: -1;
        }
      }

      /* And on the transition's own clock, whatever was captured. How long the
         movement lasts is a fact about the movement, not about the pages: a bar
         left on the browser's own 250ms would be gone a third of the way into a
         longer one, instead of being covered by the page coming over it. */
      &::view-transition-group(*),
      &::view-transition-old(*),
      &::view-transition-new(*) {
        animation-duration: var(--navi-route-transition-duration, 300ms);
      }

      /* A shared bar's two pictures must add up to one on every frame, or the
         bar lets the live document through, or plus-lighter burns it. The
         browser's own fades leave one end of their keyframes to the base style,
         and Chrome then restarts them on the compositor at each main frame: on
         a busy page (Android, around a long frame) the two restarts can land a
         frame apart. With both ends written (see the keyframes) they start
         together, once, and the fade carries on while the main thread is
         blocked, where one custom property read by both pictures would freeze
         with it. Still the browser's cross-fade, plus-lighter said here since
         naming the fades replaces the animation that sets it: fading only the
         new picture over an opaque old one would stack shadows and keep what a
         transparent bar paints until the last frame. */
      &::view-transition-old(.navi_furniture_shared) {
        mix-blend-mode: plus-lighter;
        animation-name: navi-route-transition-fade-out;
      }
      &::view-transition-new(.navi_furniture_shared) {
        mix-blend-mode: plus-lighter;
        animation-name: navi-route-transition-fade-in;
      }
    }

    &::view-transition-old(root),
    &::view-transition-new(root),
    &::view-transition-old(navi-route-transition),
    &::view-transition-new(navi-route-transition) {
      /* Written on the direction alone, so a relation with no type — the
         browser's cross-fade — answers to it like every other. */
      animation-duration: var(--navi-route-transition-duration, 300ms);
    }

    /* The window the pages are seen through, when it is an area. Nothing here
       names \`root\`: the root picture IS the window when the whole document
       travels, already the size of the screen and already cut by it. */
    &::view-transition-group(navi-route-transition) {
      /* Held still for the whole transition, at the rectangle that contains
         both states (see transition_window.js). Held by dropping the group's
         animation rather than by winning against it with !important. Until
         the pictures exist the browser puts the group where the ARRIVING area
         stands, and it is moved from there back to the window's own corner by
         a corner read every frame; from then on it is placed by the rule
         below. */
      top: calc(
        var(--navi-transition-window-top) - var(
            --navi-transition-window-new-top
          )
      );
      left: calc(
        var(--navi-transition-window-left) - var(
            --navi-transition-window-new-left
          )
      );
      width: var(--navi-transition-window-width);
      height: var(--navi-transition-window-height);
      /* The one cut of everything the pages draw, the nested groups of named
         descendants included: the group's own box, less what covers the area
         (worked out on the root above). Said here because these pictures are
         drawn in the top layer, where no overflow of the document reaches
         them. Never an \`overflow: clip\` on the group or its image pair:
         Chrome then paints nothing of a page standing thousands of pixels
         down its scroll. */
      clip-path: inset(
        var(--navi-route-transition-clip-top)
          var(--navi-route-transition-clip-right)
          var(--navi-route-transition-clip-bottom)
          var(--navi-route-transition-clip-left)
      );
      animation-name: none;
    }
    /* A bar rendered by a page is a group inside this one, where groups are
       nested. It stands in the very band that is cut, so the cut goes on the
       pictures alone, whose box is the group's. What else is nested is then
       not cut at the band, and runs under the bar as it does at rest. */
    @supports (view-transition-group: contain) {
      &[data-navi-route-transition-bar-inside] {
        &::view-transition-group(navi-route-transition) {
          clip-path: none;
        }
        &::view-transition-image-pair(navi-route-transition) {
          clip-path: inset(
            var(--navi-route-transition-clip-top)
              var(--navi-route-transition-clip-right)
              var(--navi-route-transition-clip-bottom)
              var(--navi-route-transition-clip-left)
          );
        }
      }
    }
    /* What is nested in this group — a name shared by the two pages, a bar one
       of them renders — the browser places from the corner of the area: as it
       stood in the state being left for what only that state has, as it stands
       in the state arriving for the rest. This group stands at the window's
       corner, so each is offset as the picture of its page is (below). Said on
       what holds the nested groups, for they alone inherit it, and taken back
       under each of them, where the inner offset is undefined but for a bar
       leaving: a group nested deeper is placed from its parent. Where a group
       travels FROM is written by carryNestedGroups (transition_window.js),
       which reads the first of these to know which are nested. */
    &::view-transition-group-children(*) {
      --navi-transition-nested-top: var(--navi-transition-nested-inner-top);
      --navi-transition-nested-left: var(--navi-transition-nested-inner-left);
      --navi-transition-nested-leaving-top: var(
        --navi-transition-nested-inner-top
      );
      --navi-transition-nested-leaving-left: var(
        --navi-transition-nested-inner-left
      );
      --navi-transition-nested-carried-top: initial;
      --navi-transition-nested-carried-left: initial;
      --navi-transition-nested-in-arriving: initial;
    }
    &::view-transition-group-children(navi-route-transition) {
      --navi-transition-nested-top: calc(
        var(--navi-transition-window-new-top) - var(
            --navi-transition-window-top
          )
      );
      --navi-transition-nested-left: calc(
        var(--navi-transition-window-new-left) - var(
            --navi-transition-window-left
          )
      );
      --navi-transition-nested-leaving-top: calc(
        var(--navi-transition-window-old-top) - var(
            --navi-transition-window-top
          )
      );
      --navi-transition-nested-leaving-left: calc(
        var(--navi-transition-window-old-left) - var(
            --navi-transition-window-left
          )
      );
      --navi-transition-nested-carried-top: calc(
        var(--navi-transition-window-new-top) - var(
            --navi-transition-window-old-top
          )
      );
      --navi-transition-nested-carried-left: calc(
        var(--navi-transition-window-new-left) - var(
            --navi-transition-window-old-left
          )
      );
    }
    &::view-transition-group(*) {
      top: var(--navi-transition-nested-top, 0px);
      left: var(--navi-transition-nested-left, 0px);
      --navi-transition-nested-inner-top: initial;
      --navi-transition-nested-inner-left: initial;
    }
    /* No selector says that a group has one picture, so what only the state
       being left has is moved by its picture. Not a bar: what is named in it is
       nested in its group, which has to be in place. */
    &::view-transition-old(*):only-child {
      top: calc(
        var(--navi-transition-nested-leaving-top, 0px) - var(
            --navi-transition-nested-top,
            0px
          )
      );
      left: calc(
        var(--navi-transition-nested-leaving-left, 0px) - var(
            --navi-transition-nested-left,
            0px
          )
      );
    }
    &::view-transition-group(.navi_furniture_leaving) {
      top: var(--navi-transition-nested-leaving-top, 0px);
      left: var(--navi-transition-nested-leaving-left, 0px);
      /* The browser carries this bar to the corner of the state arriving, and
         not what is named in it: placed from the bar all the same, that stands
         off by the distance between the two corners. Undefined, so nothing to
         give back, for a bar outside the area. */
      --navi-transition-nested-inner-top: var(
        --navi-transition-nested-carried-top
      );
      --navi-transition-nested-inner-left: var(
        --navi-transition-nested-carried-left
      );
    }
    &::view-transition-old(.navi_furniture_leaving):only-child {
      top: 0;
      left: 0;
    }
    /* Once the pictures exist the group owes nothing to the live area: the
       browser paints the group where IT puts the area, which is not always
       where the area is read, and the page being left would stand off by the
       difference. So where the viewport stands in the pictures' space is
       taken once, and the group is held at the window from there (see
       placeTransitionWindow). */
    &[data-navi-transition-window-placed]::view-transition-group(
        navi-route-transition
      ) {
      top: calc(
        var(--navi-transition-window-top) + var(--navi-transition-viewport-top)
      );
      left: calc(
        var(--navi-transition-window-left) +
          var(--navi-transition-viewport-left)
      );
      transform: none;
    }
    /* Each picture at the corner its own state stood at, which is not the
       window's: the window contains both states, and a state that is scrolled
       — or that stands under a bar the other one does not have — is somewhere
       inside it (see transition_window.js). Offset here rather than by
       \`translate\`, which the movement itself uses. */
    &::view-transition-old(navi-route-transition) {
      top: calc(
        var(--navi-transition-window-old-top) - var(
            --navi-transition-window-top
          )
      );
      left: calc(
        var(--navi-transition-window-old-left) - var(
            --navi-transition-window-left
          )
      );
    }
    &::view-transition-new(navi-route-transition) {
      top: calc(
        var(--navi-transition-window-new-top) - var(
            --navi-transition-window-top
          )
      );
      left: calc(
        var(--navi-transition-window-new-left) - var(
            --navi-transition-window-left
          )
      );
    }

    /* The page the other one covers is cut at its OWN band, on top of the
       group's cut at the frame's: its furniture stands under the pages for
       the length of the movement (the z-order above), and a page that runs
       under a bar of its own would otherwise be drawn over it. Written on
       the picture, in the picture's own coordinates — the band is where it
       stood on the screen, minus the picture's own corner — which is the
       screen's for a page that does not move, and a covered page does not:
       it is the one standing still under the sheet. A polygon rather than
       an inset: the cut is a line from the picture's corner, and the
       picture's own size is nobody's to write. */
    &[data-navi-route-transition-target="area"] {
      &[data-navi-route-transition-covered="old"] {
        &::view-transition-old(navi-route-transition) {
          clip-path: polygon(
            calc(
                var(--navi-transition-old-band-left) - var(
                    --navi-transition-window-old-left
                  )
              )
              calc(
                var(--navi-transition-old-band-top) - var(
                    --navi-transition-window-old-top
                  )
              ),
            calc(
                100dvw - var(--navi-transition-old-band-right) - var(
                    --navi-transition-window-old-left
                  )
              )
              calc(
                var(--navi-transition-old-band-top) - var(
                    --navi-transition-window-old-top
                  )
              ),
            calc(
                100dvw - var(--navi-transition-old-band-right) - var(
                    --navi-transition-window-old-left
                  )
              )
              calc(
                100dvh - var(--navi-transition-old-band-bottom) - var(
                    --navi-transition-window-old-top
                  )
              ),
            calc(
                var(--navi-transition-old-band-left) - var(
                    --navi-transition-window-old-left
                  )
              )
              calc(
                100dvh - var(--navi-transition-old-band-bottom) - var(
                    --navi-transition-window-old-top
                  )
              )
          );
        }
      }
      &[data-navi-route-transition-covered="new"] {
        &::view-transition-new(navi-route-transition) {
          clip-path: polygon(
            calc(
                var(--navi-safe-area-inset-left) +
                  var(--navi-transition-cover-left) - var(
                    --navi-transition-window-new-left
                  )
              )
              calc(
                var(--navi-safe-area-inset-top) +
                  var(--navi-transition-cover-top) - var(
                    --navi-transition-window-new-top
                  )
              ),
            calc(
                100dvw - var(--navi-safe-area-inset-right) - var(
                    --navi-transition-cover-right
                  ) - var(--navi-transition-window-new-left)
              )
              calc(
                var(--navi-safe-area-inset-top) +
                  var(--navi-transition-cover-top) - var(
                    --navi-transition-window-new-top
                  )
              ),
            calc(
                100dvw - var(--navi-safe-area-inset-right) - var(
                    --navi-transition-cover-right
                  ) - var(--navi-transition-window-new-left)
              )
              calc(
                100dvh - var(--navi-safe-area-inset-bottom) - var(
                    --navi-transition-cover-bottom
                  ) - var(--navi-transition-window-new-top)
              ),
            calc(
                var(--navi-safe-area-inset-left) +
                  var(--navi-transition-cover-left) - var(
                    --navi-transition-window-new-left
                  )
              )
              calc(
                100dvh - var(--navi-safe-area-inset-bottom) - var(
                    --navi-transition-cover-bottom
                  ) - var(--navi-transition-window-new-top)
              )
          );
        }
      }
    }

    /* ------------------------------------------------------------------
       The movements. One of \`root\` and \`navi-route-transition\` exists at a
       time (see the opt-out above), so each is written for both.
       ------------------------------------------------------------------ */
    /* What a NAMED movement is made of, whatever the movement is — the types
       navi ships and the ones an application writes alike. The attribute is
       present for a type and only for a type ("cross-fade" normalizes to no
       type at all, "none" starts nothing), so the browser's own cross-fade
       keeps every default below: scaling one picture into the other and seeing
       through both IS the movement there. */
    &[data-navi-route-transition-type] {
      &::view-transition-old(root),
      &::view-transition-new(root),
      &::view-transition-old(navi-route-transition),
      &::view-transition-new(navi-route-transition) {
        width: auto;
        /* Each picture at the size it was taken at: a page is not resized by
           the page it crosses. The picture is as wide as the box the browser
           gives it — the arriving one's — so a page leaving a narrower box (a
           scrollbar appeared, a side panel closed) would be seen zooming over
           the length of the movement, and one leaving a shorter box would be
           seen inflating. */
        height: auto;
        object-fit: none;
        object-position: top left;
        /* Two pages crossing are two solid things, and seeing through one to
           the other says they are the same page changing its mind. A movement
           that fades on one of its two sides wants the opposite, and says so —
           see zoom below. */
        mix-blend-mode: normal;
        animation-fill-mode: both;
      }
    }

    /* Which keyframes a page leaves and arrives by, said as a VALUE on the
       root rather than only as a rule on the pictures. That pair IS the
       movement, and the pages are not the only thing playing it: a fixed bar
       the two states do not share travels with the page it belongs to, and its
       picture wears a name nobody can write a selector for (it is per element
       — see transition_furniture.js). Read from here, it is given the same
       two. A type an application defines its own way is free to publish them
       and have its furniture travel too. */
    &[data-navi-route-transition-type="slide-x"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-start;
        --navi-route-transition-enter: navi-route-transition-enter-from-end;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-end;
        --navi-route-transition-enter: navi-route-transition-enter-from-start;
      }
    }

    /* The same four movements, along the other axis: the start of a column is
       its top, so going forward there is the page rising and the next one
       coming up from below. */
    &[data-navi-route-transition-type="slide-y"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-top;
        --navi-route-transition-enter: navi-route-transition-enter-from-bottom;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-bottom;
        --navi-route-transition-enter: navi-route-transition-enter-from-top;
      }
    }

    /* One page over the other, the way a sheet covers a desk: the page
       arriving slides in ON TOP of one that does not move, and going back it
       slides off, uncovering it. The edge in the name is the one it comes IN
       from, which is where its door is: a page reached from a bottom bar comes
       up from the bottom, one pulled down from a top bar comes down from the
       top. The still page is animated all the same — to a keyframe that goes
       nowhere — because left to the browser it would fade. */
    &[data-navi-route-transition-type="cover-right"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-leave: navi-route-transition-still;
        --navi-route-transition-enter: navi-route-transition-enter-from-end;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-end;
        --navi-route-transition-enter: navi-route-transition-still;
      }
    }
    &[data-navi-route-transition-type="cover-left"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-leave: navi-route-transition-still;
        --navi-route-transition-enter: navi-route-transition-enter-from-start;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-start;
        --navi-route-transition-enter: navi-route-transition-still;
      }
    }
    &[data-navi-route-transition-type="cover-bottom"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-leave: navi-route-transition-still;
        --navi-route-transition-enter: navi-route-transition-enter-from-bottom;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-bottom;
        --navi-route-transition-enter: navi-route-transition-still;
      }
    }
    &[data-navi-route-transition-type="cover-top"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-leave: navi-route-transition-still;
        --navi-route-transition-enter: navi-route-transition-enter-from-top;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-leave: navi-route-transition-leave-towards-top;
        --navi-route-transition-enter: navi-route-transition-still;
      }
    }
    /* One page over the other, said as a value like the keyframes: the still
       page is the covered one, and everything that follows from being
       covered — being drawn under, being cut at its own band, its furniture
       going under the pages — is written on the attribute mirroring this
       (TRANSITION_COVERED_ATTRIBUTE). A type of the application's own that
       covers says it the same way. */
    &[data-navi-route-transition-type="cover-right"],
    &[data-navi-route-transition-type="cover-left"],
    &[data-navi-route-transition-type="cover-bottom"],
    &[data-navi-route-transition-type="cover-top"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-covered: old;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-covered: new;
      }
    }
    /* The page leaving is the cover on the way back: it must slide off ABOVE
       the one it uncovers, against the browser's default of drawing the new
       page on top. */
    &[data-navi-route-transition-covered="new"] {
      &::view-transition-old(root),
      &::view-transition-old(navi-route-transition) {
        z-index: 1;
      }
    }

    /* Going deeper is coming closer: the page arriving lands from slightly too
       big, and going back it is the page leaving that grows away. The other
       side fades, which is what the browser would have done there anyway —
       written out so that this type says both of its halves like every
       other. */
    &[data-navi-route-transition-type="zoom"] {
      &[data-navi-route-transition="forward"] {
        --navi-route-transition-leave: navi-route-transition-fade-out;
        --navi-route-transition-enter: navi-route-transition-zoom-in;
      }
      &[data-navi-route-transition="back"] {
        --navi-route-transition-leave: navi-route-transition-zoom-out;
        --navi-route-transition-enter: navi-route-transition-fade-in;
      }
      &::view-transition-old(root),
      &::view-transition-new(root),
      &::view-transition-old(navi-route-transition),
      &::view-transition-new(navi-route-transition) {
        /* One side of this one is a fade, and a fade is two half-transparent
           pictures: they must ADD up rather than cover each other, or the page
           behind shows through the middle of the movement. */
        mix-blend-mode: plus-lighter;
      }
    }

    /* The pages play what the type published. Written once for the types navi
       ships and for those only: a type an application defines writes its own
       rule, and one of navi's here would race it on cascade order. */
    &[data-navi-route-transition-type="slide-x"],
    &[data-navi-route-transition-type="slide-y"],
    &[data-navi-route-transition-type="cover-right"],
    &[data-navi-route-transition-type="cover-left"],
    &[data-navi-route-transition-type="cover-bottom"],
    &[data-navi-route-transition-type="cover-top"],
    &[data-navi-route-transition-type="zoom"] {
      &::view-transition-old(root),
      &::view-transition-old(navi-route-transition) {
        animation-name: var(--navi-route-transition-leave);
      }
      &::view-transition-new(root),
      &::view-transition-new(navi-route-transition) {
        animation-name: var(--navi-route-transition-enter);
      }
    }

    /* Eased, which is a taste about THESE four: a custom type says its own
       curve, and zoom keeps the browser's. */
    &[data-navi-route-transition-type="slide-x"],
    &[data-navi-route-transition-type="slide-y"],
    &[data-navi-route-transition-type="cover-right"],
    &[data-navi-route-transition-type="cover-left"],
    &[data-navi-route-transition-type="cover-bottom"],
    &[data-navi-route-transition-type="cover-top"] {
      &::view-transition-old(root),
      &::view-transition-new(root),
      &::view-transition-old(navi-route-transition),
      &::view-transition-new(navi-route-transition) {
        animation-timing-function: ease;
      }
    }
  }

  /* Held by a hand (see navToHeld): nothing plays on its own, and the pictures
     stand where the hand last put them. Paused here rather than from JS: the
     animations only exist once the browser has its pictures, frames after the
     hand set off, and played meanwhile a quick swipe would be over before it
     was ever in hand. Important because a type written with the \`animation\`
     shorthand would set it running again. Worn by the document, so it holds
     whatever transition runs: let go of before any other one starts (see
     holdViewTransition). */
  :root[data-navi-route-transition-held] {
    &::view-transition-group(*),
    &::view-transition-image-pair(*),
    &::view-transition-old(*),
    &::view-transition-new(*) {
      animation-play-state: paused !important;
    }
  }

  /* One window's worth of movement. The fallback is the picture's own size,
     which is what the window is when the whole document travels: the root
     picture IS the viewport. */
  @keyframes navi-route-transition-leave-towards-start {
    to {
      translate: calc(-1 * var(--navi-route-transition-travel-x, 100%)) 0;
    }
  }
  @keyframes navi-route-transition-enter-from-end {
    from {
      translate: var(--navi-route-transition-travel-x, 100%) 0;
    }
  }
  @keyframes navi-route-transition-leave-towards-end {
    to {
      translate: var(--navi-route-transition-travel-x, 100%) 0;
    }
  }
  @keyframes navi-route-transition-enter-from-start {
    from {
      translate: calc(-1 * var(--navi-route-transition-travel-x, 100%)) 0;
    }
  }
  @keyframes navi-route-transition-leave-towards-top {
    to {
      translate: 0 calc(-1 * var(--navi-route-transition-travel-y, 100%));
    }
  }
  @keyframes navi-route-transition-enter-from-bottom {
    from {
      translate: 0 var(--navi-route-transition-travel-y, 100%);
    }
  }
  @keyframes navi-route-transition-leave-towards-bottom {
    to {
      translate: 0 var(--navi-route-transition-travel-y, 100%);
    }
  }
  @keyframes navi-route-transition-enter-from-top {
    from {
      translate: 0 calc(-1 * var(--navi-route-transition-travel-y, 100%));
    }
  }
  @keyframes navi-route-transition-zoom-in {
    from {
      opacity: 0;
      scale: 1.1;
    }
  }
  @keyframes navi-route-transition-zoom-out {
    to {
      opacity: 0;
      scale: 1.1;
    }
  }
  /* Standing still, said as an animation: naming it replaces the browser's own
     fade on that side, which is the whole point. */
  @keyframes navi-route-transition-still {
    to {
      translate: 0 0;
    }
  }
  /* The browser's own fade, written out: a movement says both of its halves,
     so that whoever else plays it (transition_furniture.js) can be given the
     same one. Both ends of each, unlike the browser's: see the shared bars. */
  @keyframes navi-route-transition-fade-out {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  @keyframes navi-route-transition-fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
`;

/**
 * The region the pages live in, where the movements play.
 *
 * Wrap the `<Route>` tree with it in an application that has fixed bars: the
 * movements are then clipped to THIS element and the bars never move. Without
 * it the document itself travels, dragging a blank band where the bars stand.
 *
 * It is a `Box`, so it takes the layout the pages need. It has to be a real one:
 * with `display: contents` nothing is photographed. An element already holding
 * the pages can wear `data-navi-route-transition-area` instead.
 * See docs/route_transitions.md, "Pages between fixed bars".
 *
 * @type {import("preact").FunctionComponent<{ children?: any, [key: string]: any }>}
 */
export const RouteTransitionArea = ({ children, ...rest }) => {
  const props = { ...rest, [TRANSITION_AREA_ATTRIBUTE]: "" };
  return <Box {...props}>{children}</Box>;
};

/**
 * Declare how a pair of pages moves against each other. Going from `from` to
 * `to` plays forward, the reverse plays back, and two pages no relation names
 * play nothing. Which movement to choose, and why: docs/route_transitions.md.
 *
 * @param {object|null} from - a route, the `routeFallback()` page, or
 *   `{ route, params }` when a param is what makes the page (a param named
 *   `undefined`: the address leaves it out). `null` says `to` is reached FROM
 *   ANYWHERE, its door being in a fixed bar: arriving plays forward, leaving
 *   plays back. Any pair naming the same destination wins over it.
 * @param {object} to - same forms. Write the reverse as a relation of its own
 *   only to give it another movement, or `"none"`: with the same one, both ways
 *   play forward (navi warns).
 * @param {string|{type?: string, duration?: number|string}} [transition] -
 *   a type name, or `{ type, duration }`
 *   (`--navi-route-transition-duration` says the pace for everyone). Omitted,
 *   the browser's cross-fade. Shipped with navi:
 *   - `"slide-x"`, `"slide-y"`: the two pages slide past each other;
 *   - `"cover-right"`, `"cover-left"`, `"cover-bottom"`, `"cover-top"`: the
 *     page arriving slides OVER one that does not move. The edge named is the
 *     one it comes IN from, where its door is;
 *   - `"zoom"`: the page arriving lands from slightly too big;
 *   - `"cross-fade"`: the omitted case, nameable;
 *   - `"none"`: a cut, to override the reverse of a pair or the default.
 *
 *   Any other name belongs to the application, whose CSS draws it, for both
 *   groups (`root` when the document travels, `navi-route-transition` when an
 *   area is marked). See "Custom movements" in docs/route_transitions.md.
 *
 *     :root[data-navi-route-transition-type="spin"][data-navi-route-transition="forward"] {
 *       &::view-transition-new(root),
 *       &::view-transition-new(navi-route-transition) {
 *         animation-name: my-spin-in;
 *       }
 *     }
 *
 *   One navigation can ask for something else: `<Link routeTransition>`, or
 *   navTo(url, { routeTransition }).
 * @returns {() => void} remove this relation.
 */
export const defineRouteTransition = (from, to, transition) => {
  if (!to) {
    throw new TypeError(
      `defineRouteTransition needs a destination: "to" is ${to}. The page reached from anywhere is written defineRouteTransition(null, THAT_PAGE, ...) — there is no relation the other way round, a page LEFT for anywhere being the back half of that one.`,
    );
  }
  const { type, duration } = normalizeTransition(transition);
  const relation = {
    from: normalizePage(from),
    to: normalizePage(to),
    type,
    duration,
  };
  warnAboutBothWaysWritten(relation);
  relations.push(relation);
  rebuildWatcher();
  installRouteTransitionCss();
  return () => {
    const index = relations.indexOf(relation);
    if (index > -1) {
      relations.splice(index, 1);
      rebuildWatcher();
    }
  };
};

/**
 * What plays on a navigation that puts another page on screen and that no
 * relation covers. Not when the page stays (a search param written, a layer
 * opening), nor between two pages of a mounted <RouteTravel> row, nor at a load.
 *
 * A default has no direction, so give it a movement that needs none:
 * `"cross-fade"`, or a type whose CSS is keyed on the type alone. Or let the
 * history say it: `{ type: "slide-x", direction: "history" }` is a navigation
 * stack, where a push plays forward, a back plays back and a replace plays
 * nothing. See docs/route_transitions.md, "A default transition — when".
 *
 * @param {string|{type?: string, duration?: number|string, direction?: "history"}} transition -
 *   same forms as defineRouteTransition's. `"none"` (or removing the default)
 *   puts the silence back.
 * @returns {() => void} remove this default.
 */
export const defineRouteDefaultTransition = (transition) => {
  const { direction } =
    typeof transition === "object" && transition !== null ? transition : {};
  if (direction !== undefined && direction !== "history") {
    throw new TypeError(
      `defineRouteDefaultTransition takes direction: "history" or no direction, not ${JSON.stringify(direction)}: a default is about pages no relation orders, and "history" is the one thing that orders them — the depth of the entries the navigation goes between.`,
    );
  }
  const value = {
    ...normalizeTransition(transition),
    readsHistory: direction === "history",
  };
  if (
    import.meta.dev &&
    !value.readsHistory &&
    DIRECTED_TYPES.includes(value.type)
  ) {
    console.warn(
      `defineRouteDefaultTransition("${value.type}") plays nothing of its own: "${value.type}" is drawn on a way round, and a default has none. The page would stand under the browser's cross-fade, deaf to the pointer meanwhile. Give it { type: "${value.type}", direction: "history" }, or a type that needs no way round ("cross-fade").`,
    );
  }
  defaultTransition = value;
  installRouteTransitionCss();
  return () => {
    if (defaultTransition === value) {
      defaultTransition = null;
    }
  };
};

/**
 * Navigate with the movement held by a hand: what a swipe towards a
 * neighbouring page calls as it forms, so that the page follows the finger.
 *
 * The navigation happens at once, as navTo's would, and the page arriving
 * renders; only its pictures wait for the hand. The movement is the one named in
 * `routeTransition`, or the one a relation answers.
 *
 * @param {string} target - Where to go, as navTo takes it.
 * @param {object} [options] - navTo's options. `routeTransition` names the
 *   movement held (`{ type, direction }`).
 * @returns {{
 *   progress: (ratio: number) => void,
 *   commit: (options?: { duration?: number }) => void,
 *   cancel: () => void,
 * } | null} The hand, or null when nothing may move here (no view transitions,
 *   reduced motion, already there): nothing navigated, navigate at the release.
 *   - `progress(ratio)`: how far the hand has pulled, from 0 (the page left) to
 *     1 (the page arriving), in distance.
 *   - `commit({ duration })`: let go towards the page arriving, the distance
 *     left played at the movement's own pace, or in `duration` ms.
 *   - `cancel()`: let go back to the page left; the navigation is undone. A push
 *     leaves its entry ahead in the history, `replace: true` leaves nothing.
 */
export const navToHeld = (target, options = {}) => {
  if (!viewTransitionsPlay || !mayAnimateMovement()) {
    return null;
  }
  const hand = createHand();
  const asked = options.routeTransition;
  const routeTransition =
    typeof asked === "string" ? { type: asked, hand } : { ...asked, hand };
  if (navTo(target, { ...options, routeTransition }) === null) {
    return null;
  }
  return {
    progress: (ratio) => {
      moveHand(hand, ratio);
    },
    commit: ({ duration } = {}) => {
      commitHand(hand, duration);
    },
    cancel: () => {
      cancelHand(hand);
    },
  };
};

// navi's own movements, each drawn on a way round (forward, back): the CSS
// above keys every one of them on the direction.
const DIRECTED_TYPES = [
  "slide-x",
  "slide-y",
  "cover-right",
  "cover-left",
  "cover-bottom",
  "cover-top",
  "zoom",
];

// "cross-fade" is a name for what plays when nothing is asked for — the
// browser's own animation — so it normalizes to asking for nothing. Having the
// name lets one way of a pair say it out loud while the other way slides.
const normalizeTransition = (transition) => {
  const { type, duration } =
    typeof transition === "string" ? { type: transition } : transition || {};
  return { type: type === "cross-fade" ? undefined : type, duration };
};

/**
 * What THIS navigation asked for, whatever the relations say.
 *
 * A relation is about the map of the app and holds for every way of reaching a
 * page; a request is about one crossing of it. The rare way round a pair — a
 * badge that jumps back out to the game it belongs to, a card that leads to
 * the player it describes — is a navigation that knows something the pair does
 * not, and this is where it says it.
 *
 * Two mouths, one meaning: the element being pressed wears it (a `<Link
 * routeTransition>`, or the attribute by hand on any anchor), or navTo() is
 * handed it. Both arrive here through the announcement the navigation makes
 * before it writes anything (see before_routing.js).
 *
 * A request answers FIELD BY FIELD: what it does not say, the relation — or
 * the default — still answers for. So `{ direction: "back" }` keeps the pair's
 * movement and only turns it round, and `"none"` cuts where something would
 * have played — and lands a <RouteTravel> row without its travel, which reads
 * the same request (see page_change.js).
 */
const readNavigationRequest = (details) => {
  const asked = readAskedRouteTransition(details);
  return asked === undefined ? null : normalizeRequest(asked);
};

const normalizeRequest = (transition) => {
  const { type, duration, direction, hand, undoes } =
    typeof transition === "string" ? { type: transition } : transition;
  return {
    type: type === "cross-fade" ? undefined : type,
    // Whether a type was SAID, which is not the same as having one: asking for
    // "cross-fade" is asking for the browser's own animation, and a request
    // that names no type at all keeps the relation's.
    typeSaid: type !== undefined,
    duration,
    direction,
    // The hand holding the movement, for a navigation navToHeld made, and the
    // hand whose navigation this one undoes (see undoHandNavigation).
    hand,
    undoes,
  };
};

/**
 * What a TRAVERSAL asks for: the crossing it retraces.
 *
 * The entry a push creates remembers the crossing that created it (see
 * recordCrossing). A back onto the entry that crossing came from undoes it —
 * the same movement, the other way — and a forward onto an entry whose
 * crossing came from the entry being left plays it again as it was. Both
 * entries are read because each side is the only one that knows its case: the
 * entry being LEFT says how it was reached (a back), the entry being REACHED
 * says how it was reached (a forward).
 *
 * An entry is named by its depth in the stack, never by its url: a replace
 * keeps the entry and its state while it rewrites the address — a param of
 * the page settling, a list writing where it stands — and the crossing is
 * still between the same two entries. A crossing always comes from below the
 * entry it is recorded on, so at most one of the two cases matches.
 *
 * Answers in the shape of readNavigationRequest, with every field said, so
 * that the relations have nothing left to answer for — except the one written
 * for the exact way travelled, which outranks it (see the watcher's onMove).
 */
const readTraversalReplay = (state, fromState) => {
  const depthIn = navDepthOf(state);
  const depthOut = navDepthOf(fromState);
  if (depthIn === undefined || depthOut === undefined) {
    return null;
  }
  const crossingIn = crossingRecordedOn(state);
  if (crossingIn !== null && crossingIn.fromDepth === depthOut) {
    return replayOf(crossingIn);
  }
  const crossingOut = crossingRecordedOn(fromState);
  if (crossingOut !== null && crossingOut.fromDepth === depthIn) {
    return replayOf(reverseCrossing(crossingOut));
  }
  return null;
};

const crossingRecordedOn = (state) => {
  if (!state) {
    return null;
  }
  const crossing = state[CROSSING_STATE_KEY];
  if (!crossing || typeof crossing.fromDepth !== "number") {
    return null;
  }
  return crossing;
};

/**
 * Which way the history says a navigation goes, for a default that reads it
 * (see defineRouteDefaultTransition): a push is one level deeper, a traversal
 * goes where the depth of the entry it lands on puts it — back when that is
 * not known —, and anything else (a replace) stays on its level: null.
 */
const readHistoryDirection = (navigationType, { state, fromState }) => {
  if (navigationType === "push") {
    return "forward";
  }
  if (navigationType !== "traverse") {
    return null;
  }
  const depthIn = navDepthOf(state);
  const depthOut = navDepthOf(fromState);
  if (depthIn !== undefined && depthOut !== undefined && depthIn > depthOut) {
    return "forward";
  }
  return "back";
};

const navDepthOf = (state) => {
  if (state && typeof state[NAV_DEPTH_STATE_KEY] === "number") {
    return state[NAV_DEPTH_STATE_KEY];
  }
  return undefined;
};

const reverseCrossing = (crossing) => {
  return { ...crossing, direction: reverseDirection(crossing.direction) };
};

// A direction that is neither ("" — a default has none) stays what it is.
const reverseDirection = (direction) => {
  if (direction === "forward") {
    return "back";
  }
  if (direction === "back") {
    return "forward";
  }
  return direction;
};

const replayOf = ({ type, direction, duration, door }) => {
  return {
    type,
    typeSaid: true,
    duration,
    direction,
    door: isTransitionDoor(door) ? door : undefined,
  };
};

// What a press asked, field by field, over the crossing its traversal
// retraces: a press naming only a direction keeps the movement retraced and
// turns it round, as it would a relation's (see readNavigationRequest). The
// door is not something a press asks: it stays the crossing's (see
// resolveDoor).
const layerRequest = (request, replay) => {
  if (!replay) {
    return request;
  }
  if (!request) {
    return replay;
  }
  return {
    type: request.typeSaid ? request.type : replay.type,
    typeSaid: true,
    duration:
      request.duration === undefined ? replay.duration : request.duration,
    direction:
      request.direction === undefined ? replay.direction : request.direction,
    door: replay.door,
    hand: request.hand,
  };
};

// The request first, field by field, then what was defined for this pair (or
// for everything). Written as one function because both ends of the file
// resolve the same way: the one that knows the pair, and the one that only
// knows a navigation landed.
const resolveTransition = (request, base) => {
  const baseType = base ? base.type : undefined;
  const baseDuration = base ? base.duration : undefined;
  if (!request) {
    return { type: baseType, duration: baseDuration };
  }
  return {
    type: request.typeSaid ? request.type : baseType,
    duration: request.duration === undefined ? baseDuration : request.duration,
  };
};

// Every relation defined, and the single watcher standing over all of them.
const relations = [];
let watcher = null;
const rebuildWatcher = () => {
  if (watcher) {
    watcher.stop();
    watcher = null;
  }
  if (relations.length === 0) {
    return;
  }
  // Every page any relation mentions, each once: the position of the current
  // page in this list is what turns "some signal moved" into "the document
  // went from page A to page B". A relation written from anywhere mentions one
  // page only — the other end is whatever the reader was on, and -1 is how it
  // reads here.
  const pages = [];
  for (const { from, to } of relations) {
    if (from && pageIndexOf(pages, from) === -1) {
      pages.push(from);
    }
    if (pageIndexOf(pages, to) === -1) {
      pages.push(to);
    }
  }
  const currentIndexSignal = computed(() => currentPageIndex(pages));
  let currentIndex;
  let firstReading = true;
  const onMove = (index) => {
    const fromIndex = currentIndex;
    currentIndex = index;
    if (firstReading) {
      // Where the document already is — nothing changed, there is nothing to
      // animate. Also the first reading after a definition landed mid-life:
      // the watcher is standing again on whatever page is current.
      firstReading = false;
      return;
    }
    if (fromIndex === index) {
      return;
    }
    if (!routingNavigation) {
      // Not a navigation: a page's own lifecycle moved the index — a fallback
      // wired as its container mounts, unwired as it unmounts or parks (see
      // route_fallback.js). Where the document stands is all there is to know.
      return;
    }
    // A page of a relation can be a param: a move between two of them is a
    // page change the path does not show (see page_change.js).
    notePageChange();
    if (navigationAnimated) {
      // The movement on screen was turned round for this very navigation (see
      // turnRunningTransitionRound): it is already being answered, by the
      // pictures the relations would otherwise photograph over.
      return;
    }
    // A page in no relation at all is a real end of the crossing, not a
    // missing one: it is the "anywhere" a page reached from the furniture is
    // opened over and closed back onto (see findRelation).
    const fromPage = fromIndex === -1 ? null : pages[fromIndex];
    const toPage = index === -1 ? null : pages[index];
    const found = findRelation(fromPage, toPage);
    // A traversal retraces its crossing over everything deduced here — the
    // reverse of a pair, a page from anywhere — and not over a relation
    // written for this exact way: that line is the author's one tool for
    // breaking reciprocity, and the back button is the way back it has to
    // reach. A request made by a link or a navTo() is never dropped, not even
    // when its push was taken as a traversal: it is about this one crossing,
    // and a written relation is about every one.
    const request = layerRequest(
      navigationRequest,
      found && found.written ? null : navigationReplay,
    );
    if (!found && !(request && request.typeSaid)) {
      // No relation says anything about these two and this navigation asked
      // for no movement: they are side by side, and silence is the fact — not
      // a missing case. A request naming only a pace or a way round re-times
      // or turns round what was going to play, and nothing was.
      return;
    }
    const { type, duration } = resolveTransition(
      request,
      found ? found.relation : null,
    );
    navigationDecisionFoundAgain = !request && Boolean(found && found.written);
    if (type === "none") {
      // Silence said out loud: this way of the pair was written to play
      // nothing — or this one navigation asked for nothing — where the reverse
      // of the other way, or the default, would have played.
      navigationAnimated = true;
      navigationDecision = { type: "none" };
      return;
    }
    beginTransition({
      page: toPage,
      url: navigationUrl,
      fromUrl: navigationFromUrl,
      // Which way it plays: what the navigation itself said first — the link
      // being pressed is where the way the app is being walked is known, and
      // a traversal says the way it retraces — then the relation, and forward
      // for a navigation that asked for a movement between two pages no
      // relation orders.
      direction:
        request && request.direction !== undefined
          ? request.direction
          : (found && found.direction) || "forward",
      type,
      duration,
      pressElement: navigationPressElement,
      retracedDoor: request ? request.door : undefined,
      hand: request ? request.hand : undefined,
    });
  };
  // `subscribe` rather than `effect`: it hands the value to a callback that is
  // not being tracked, and starting a view transition releases holds that make
  // the very signals this is watched through move again.
  const unsubscribe = currentIndexSignal.subscribe(onMove);
  watcher = { stop: unsubscribe };
};

// What plays when no relation matched (see defineRouteDefaultTransition), what
// the navigation now landing asked for on its own (see readNavigationRequest),
// where it goes, and whether it found an answer already — a relation's
// transition, a "none". The last three are read at the
// start of every navigation, so they are always about the latest one.
let defaultTransition = null;
let navigationRequest = null;
// The crossing a traversal retraces (see readTraversalReplay), kept apart from
// what was asked: a relation written for the exact way drops the one and never
// the other.
let navigationReplay = null;
let navigationUrl = null;
// The element pressed to start the navigation, when a press did: where a
// movement opens from (see resolveDoor).
let navigationPressElement = null;
// Where the document stands as the navigation begins — the other end of the
// crossing, and what lets the NEXT navigation be recognised as this one's way
// back. Read off the document url rather than off window.location: a traversal
// on a browser without the Navigation API is announced from "popstate", where
// the address has already moved and location would answer with the destination.
let navigationFromUrl = null;
// Where the entry being left stands in the stack: what a push's crossing names
// as the entry it came from (see recordCrossing).
let navigationFromDepth;
let navigationAnimated = false;
// Whether the navigation now landing may move at all (see navigationMayMove).
let navigationCut = false;
// Between the two ends of a navigation (see observeBeforeRouting): the only
// time a page index moving is a navigation.
let routingNavigation = false;
// "push", "replace", "traverse", … — a push is the one navigation that creates
// the entry a crossing is recorded on.
let navigationType = null;
// Which way the history says this navigation goes — "forward", "back", or null
// for a replace — when the default reads it (see readHistoryDirection), and
// undefined when nothing does.
let navigationHistoryDirection;
// What was decided for the navigation now landing — a movement, or "none" —
// which is what its entry remembers (see recordCrossing). Null while nothing
// has been decided, and for a navigation nothing was said about.
let navigationDecision = null;
// Whether a traversal over the entry this navigation creates decides the same
// crossing without reading it there: what was decided came from nothing but a
// relation written for this very way, or the default — both still say it when
// the reader comes back, the way back being the written way's reverse, or the
// default reading the history. A request (a link's, a navTo()'s), a deduction
// (a pair's reverse, a page from anywhere) and a movement turned round are not
// found again, and are written on the entry (see recordCrossing).
let navigationDecisionFoundAgain = false;

// Whether a navigation may move at all: navi may play a movement for it (see
// mayAnimateMovement — not for someone who asked for less motion, nor for a
// traversal the browser has shown moving), on a browser that can take its
// pictures, between two pages — a load or a reload leaves none to photograph.
// One that may not is still decided: its entry records what it would have
// played, which a traversal back retraces where movements may play (see
// recordCrossing). It holds nothing, photographs nothing, and cuts.
const navigationMayMove = (type) =>
  viewTransitionsPlay &&
  type !== "load" &&
  type !== "reload" &&
  mayAnimateMovement();

// The two ends of every navigation, watched from here on. The picture of the
// page being left has to be honest, so rendering is held from before the
// navigation's first write (see rendering_hold.js) — but only when something
// could be photographed: a document where nothing is defined and nothing is
// asked for holds nothing. It is given back at the far end, which is also the
// one moment the DEFAULT can decide: every relation has had its say by then.
observeBeforeRouting((details) => {
  routingNavigation = true;
  navigationAnimated = false;
  navigationDecision = null;
  navigationDecisionFoundAgain = false;
  navigationType = details.navigationType;
  navigationCut = !navigationMayMove(navigationType);
  navigationUrl = details.url;
  navigationPressElement =
    details.element && details.element.getAttribute ? details.element : null;
  navigationFromUrl = documentUrlSignal.peek();
  // Read before the document state moves, so the state peeked is the entry
  // being left.
  const fromState = documentStateSignal.peek();
  navigationFromDepth = navDepthOf(fromState);
  // A traversal is asked something only when a push to the entry ahead
  // was taken as one, and then carries its press (see the integrations). What
  // else it asks is the crossing it retraces — reversed for a back, as it was
  // for a forward.
  navigationRequest = readNavigationRequest(details);
  if (navigationRequest && navigationRequest.hand) {
    // What letting go short returns to (see undoHandNavigation).
    navigationRequest.hand.from = {
      url: navigationFromUrl,
      state: fromState,
      depth: navigationFromDepth,
    };
  }
  navigationReplay =
    navigationType === "traverse"
      ? readTraversalReplay(details.state, fromState)
      : null;
  navigationHistoryDirection =
    defaultTransition && defaultTransition.readsHistory
      ? readHistoryDirection(navigationType, {
          state: details.state,
          fromState,
        })
      : undefined;
  // Nothing to decide, unless a movement is on screen: this navigation may be
  // its way back (see below), asked with nothing said — a back undoing a
  // traversal, the press that closes what a link's request opened.
  if (
    relations.length === 0 &&
    !defaultTransition &&
    !navigationRequest &&
    !navigationReplay &&
    !currentTransition
  ) {
    return;
  }
  if (navigationCut) {
    // Nothing will be photographed. A movement still on screen is taken off
    // at once, or its pictures would go on playing over the page arriving.
    if (currentTransition && currentTransition.viewTransition) {
      currentTransition.viewTransition.skipTransition();
    }
    return;
  }
  holdRenderingForRouting();
  // Said HERE, before the relations have their say: what is on screen may be
  // this navigation's own way back, and that is a fact about the two ends of
  // the crossing alone. A pair written "none" would silence a movement — it
  // must not silence the undoing of one already playing.
  if (
    turnRunningTransitionRound(navigationFromUrl, navigationUrl, {
      undoesHand: undoesHeldNavigation(currentTransition, details),
    })
  ) {
    navigationAnimated = true;
  }
});
// A push taken as a traversal is announced when the browser answers it, a task
// after the press: whatever the press wrote in the meantime (a mode switched,
// the bars it shows) would be drawn on the page being left before its picture.
// The hold is taken from the press, and the traversal's own announcement keeps
// that share. What it retraces cannot be read before it lands, so only what is
// defined and what the press asks decide here.
observeTraversalAsked((details) => {
  if (
    relations.length === 0 &&
    !defaultTransition &&
    !readNavigationRequest(details)
  ) {
    return;
  }
  if (!navigationMayMove("traverse")) {
    return;
  }
  holdRenderingForRouting();
});
observeAfterRouting(() => {
  const request = layerRequest(navigationRequest, navigationReplay);
  // Where the navigation landed: where it was going, or further when a
  // navigation asked from inside its routing took it there — a param put back,
  // a state written in reaction to the arrival (see announceRouting).
  const url = documentUrlSignal.peek();
  const fromUrl = navigationFromUrl;
  const fromDepth = navigationFromDepth;
  const type = navigationType;
  const historyDirection = navigationHistoryDirection;
  const pressElement = navigationPressElement;
  const hand = request ? request.hand : undefined;
  // Read here and dropped here: a request answers for the navigation it was
  // made on, and the next one is back to the relations.
  navigationRequest = null;
  navigationReplay = null;
  navigationUrl = null;
  navigationPressElement = null;
  navigationFromUrl = null;
  navigationFromDepth = undefined;
  navigationType = null;
  navigationHistoryDirection = undefined;
  // A default is about pages: it plays when the navigation puts another page
  // on screen, not on one that keeps it — a search param bound to a signal,
  // written at each keystroke or at each frame of a drag, a push opening a
  // layer over the page, which moves the layer (see page_change.js). Nor
  // between two pages of a row of routes mounted (RouteTravel): the row
  // travelling is that movement. A relation, or a request, still plays there:
  // it speaks about this pair or this navigation, a default about none.
  // Reading the history, it plays between two pages a level apart: not on a
  // replace.
  const base =
    defaultTransition &&
    isRenderingPageChange() &&
    !isPageChangeAlongRow() &&
    (!defaultTransition.readsHistory || historyDirection !== null)
      ? defaultTransition
      : null;
  // A request naming no movement only amends the default's, as it amends a
  // relation's: with no default it plays nothing.
  if (!navigationAnimated && ((request && request.typeSaid) || base)) {
    const { type, duration } = resolveTransition(request, base);
    navigationDecisionFoundAgain = !request && Boolean(base);
    if (type === "none") {
      navigationDecision = { type: "none" };
    } else {
      beginTransition({
        page: null,
        url,
        fromUrl,
        // A default has no direction: nothing says which of two arbitrary
        // pages is before the other, and the attribute is then worn empty —
        // present for whoever keys on "one of ours is playing", silent on the
        // way — unless it reads the history. A request is the other case: a
        // navigation IS a way round, so a press that names the movement means
        // forward unless it says otherwise — and a movement of navi's is
        // written on the direction, so left empty it would play nothing at
        // all.
        direction:
          request && request.direction !== undefined
            ? request.direction
            : request && request.typeSaid
              ? "forward"
              : base && base.readsHistory
                ? historyDirection
                : "",
        type,
        duration,
        pressElement,
        retracedDoor: request ? request.door : undefined,
        hand,
      });
    }
  }
  if (type === "push" && !navigationDecisionFoundAgain) {
    recordCrossing({ url, fromDepth, decision: navigationDecision });
  }
  navigationDecision = null;
  navigationDecisionFoundAgain = false;
  navigationCut = false;
  routingNavigation = false;
  releaseRoutingRenderingHold();
  if (hand) {
    hand.landedDepth = getNavDepth();
    if (hand.letGo === "cancel") {
      // Let go short before there was anything to undo. Undone once this
      // routing has given back what it held, as a navigation of its own.
      queueMicrotask(() => {
        undoHandNavigation(hand);
      });
    }
  }
});

// The entry a push created remembers what was decided on the way in, so that
// the traversals leaving it or landing on it retrace it (see
// readTraversalReplay). Written once the navigation has landed — the decision
// needs the pages to be current, which is after the entry was created — as a
// state-only replace: it announces nothing and routes nothing, but it is a
// second history write for the push, and browsers count them (Safari refuses
// past 100 in 10 seconds). So it is written only when a traversal would not
// find the crossing again on its own (see navigationDecisionFoundAgain):
// nothing for the default or a relation written for this way, which every
// push of an app with a default would otherwise pay. Nothing either when
// nothing was decided: the silence between two unrelated pages is not a
// crossing to remember. A replace keeps its entry's state, so an entry
// reached by one keeps the crossing that led to where it stands.
const recordCrossing = ({ url, fromDepth, decision }) => {
  if (!decision || fromDepth === undefined) {
    return;
  }
  const state = documentStateSignal.peek();
  if (navDepthOf(state) !== fromDepth + 1) {
    // A push asked from inside this one's routing stacked an entry of its own
    // (see announceRouting): the entry this push created is behind it now,
    // and only the current one can be written. Named by its depth rather than
    // its url, which a param put back on the same entry changes.
    return;
  }
  const crossing = { fromDepth };
  if (decision.type !== undefined) {
    crossing.type = decision.type;
  }
  if (decision.direction !== undefined) {
    crossing.direction = decision.direction;
  }
  if (decision.duration !== undefined) {
    crossing.duration = decision.duration;
  }
  if (decision.door !== undefined) {
    crossing.door = decision.door;
  }
  navTo(url, {
    replace: true,
    state: { ...(state || {}), [CROSSING_STATE_KEY]: crossing },
  });
};

// The exact way travelled first, over the whole registry, then the reverses,
// and last the pages written from anywhere.
//
// A relation written B → A owns that way, and being the reverse of one written
// A → B never outranks it. This is what makes reciprocity a default rather
// than a decree — write the way back to give it a movement of its own, or
// "none" to silence it.
//
// A page reached from anywhere is tried after every pair, so a pair naming the
// same destination still owns its crossing — the map, where it was drawn, is
// more precise than "from wherever". Arriving is read before leaving: between
// two such pages, the one being opened says what plays.
//
// Only the first answer is `written`: a sentence the author wrote about this
// exact way. Every other answer is deduced from a sentence about something
// else, and a traversal retracing its own crossing knows better than a
// deduction (see readTraversalReplay).
const findRelation = (fromPage, toPage) => {
  for (const relation of relations) {
    if (!relation.from) {
      continue;
    }
    if (samePage(relation.from, fromPage) && samePage(relation.to, toPage)) {
      return { direction: "forward", relation, written: true };
    }
  }
  for (const relation of relations) {
    if (!relation.from) {
      continue;
    }
    if (samePage(relation.from, toPage) && samePage(relation.to, fromPage)) {
      return { direction: "back", relation };
    }
  }
  for (const relation of relations) {
    if (relation.from) {
      continue;
    }
    if (samePage(relation.to, toPage)) {
      return { direction: "forward", relation };
    }
  }
  // Leaving such a page plays back because leaving it is assumed to be
  // closing it. With the default reading the history, that is known instead:
  // a link out of it is a push, one level deeper, and the default answers.
  if (
    navigationHistoryDirection !== undefined &&
    navigationHistoryDirection !== "back"
  ) {
    return null;
  }
  for (const relation of relations) {
    if (relation.from) {
      continue;
    }
    if (samePage(relation.to, fromPage)) {
      return { direction: "back", relation };
    }
  }
  return null;
};

// The door a movement opens from, or closes back into (see transition_door.js).
// A way in opens from what was pressed, on the page being left. A way back
// closes into the door of the crossing it undoes: what is pressed to close the
// page — an arrow on it, the back button — is not where the page came from.
const resolveDoor = (direction, { pressElement, retracedDoor }) => {
  if (direction === "back") {
    return retracedDoor;
  }
  if (pressElement) {
    const pressed = measureTransitionDoor(
      pressElement,
      document.querySelector(`[${TRANSITION_AREA_ATTRIBUTE}]`),
    );
    if (pressed) {
      return pressed;
    }
  }
  return retracedDoor;
};

// navi's own movements read no door, and the browser's cross-fade neither: only
// a type of the application's own may, and only for one is a door measured and
// remembered.
const typeMayReadDoor = (type) =>
  type !== undefined && !DIRECTED_TYPES.includes(type);

// The transition whose direction the document is currently wearing. One per
// document, as with view transitions themselves: a new one starting takes the
// attributes over, and only their owner may take them off.
let currentTransition = null;

const beginTransition = ({
  page,
  url,
  fromUrl,
  direction,
  type,
  duration,
  // The element pressed, handed by the caller: the routing end decides once
  // the navigation's own fields are dropped (see observeAfterRouting).
  pressElement,
  retracedDoor,
  // The hand holding this movement, for a navigation navToHeld made.
  hand,
}) => {
  navigationAnimated = true;
  // Measured here, while rendering is held on the page being left: a movement
  // waiting for the one on screen to land plays later, and the entry records
  // the door before that (see recordCrossing).
  const door =
    navigationCut || !typeMayReadDoor(type)
      ? undefined
      : resolveDoor(direction, { pressElement, retracedDoor });
  navigationDecision = { type, direction, duration, door };
  if (door) {
    // Where a movement opened from is a fact about one press: a traversal
    // finds the movement again on its own, never its door.
    navigationDecisionFoundAgain = false;
  }
  if (navigationCut) {
    // Decided, recorded, not played (see navigationMayMove).
    return;
  }
  // The two ends of the crossing, kept for the length of the movement: they are
  // what lets the navigation after this one be recognised as its way back (see
  // turnRunningTransitionRound) — and what it decided, which that way back
  // then undoes.
  const transition = {
    fromUrl: absoluteUrl(fromUrl),
    url: absoluteUrl(url),
    decision: navigationDecision,
    walkHome: null,
    releaseReverting: null,
    duration: undefined,
    restoreDuration: null,
    // The pages kept hidden until the movement is over (see keepLeavingPages
    // in route.jsx): its own, and those of a movement it took over from.
    leavingPagesReleases: [],
    // A movement waiting for this one's pictures to land before it starts.
    next: null,
    hand: hand || null,
    // Its animations, once the browser has them, while a hand holds them.
    pictures: null,
    dropViewTransitionHold: null,
  };
  if (hand) {
    hand.transition = transition;
  }
  const releaseRendering = takeoverRoutingRenderingHold();
  // Armed from here rather than from inside the update callback: the browser
  // calls that callback a frame later, and a navigation that has already
  // been decided renders its page in between — a wait armed then waits for
  // something that has already happened.
  const renderWait = armRouteRenderWait();
  const play = () => {
    playTransition(transition, {
      page,
      url,
      direction,
      type,
      duration,
      releaseRendering,
      renderWait,
    });
  };
  const running = currentTransition;
  if (!running) {
    play();
    return;
  }
  // A movement already waiting on the one on screen is about a navigation
  // this one has gone past: it is not played at all.
  if (running.next) {
    running.next.cancel();
    running.next = null;
  }
  // A hand still holding the movement on screen loses it to this navigation:
  // its pictures go on where they were going, hurried with the rest below,
  // rather than jumping there as the next movement skips them.
  if (heldTransition === running) {
    letPicturesGoOn(running);
  }
  // Starting a view transition skips the one on screen, and its pictures go
  // at once: the page jumps to where they were going, and the movement after
  // it opens on that page whole. A press is answered at full strength
  // instead: the pictures are hurried to where they are going, and this
  // movement photographs the page once they are there — the page the DOM
  // shows by then, its own render held until its picture is taken.
  if (!running.viewTransition || !hurryPictures(viewTransitionAnimations())) {
    // No picture on screen yet — the movement was asked for a frame ago — or
    // none walking any more: nothing to see jump.
    play();
    return;
  }
  if (transition.url && transition.url === running.url) {
    // Back where the pictures on screen are going: once they are there,
    // there is nothing left to move.
    renderWait.stop();
    releaseRendering();
    return;
  }
  // Kept on the movement on screen, which starts it as it ends (see end).
  running.next = {
    transition,
    play,
    cancel: () => {
      renderWait.stop();
      releaseRendering();
    },
  };
};

const playTransition = (
  transition,
  { page, url, direction, type, duration, releaseRendering, renderWait },
) => {
  const documentElement = document.documentElement;
  // The document wears one transition at a time, and the one this interrupts
  // ends only after this one has begun — too late to take off what it wears
  // (see end). Taking over therefore starts by taking it off, so that what is
  // put on below describes this transition alone, including what it leaves
  // unset: a type, an area, a duration.
  if (currentTransition) {
    releaseTransitionRoot(currentTransition);
  }
  currentTransition = transition;
  routeTransitionPlayingSignal.value = true;
  // Said before the picture is taken: whoever names something for a movement
  // between two pages decides on it now (see transition_destination.js).
  holdTransitionDestination(transition, url);
  // Before anything is read: placing the walls and reading the band need their
  // sheets (see installRouteTransitionCss).
  installRouteTransitionCss();
  // Looked up per transition, not once: the area is the application's own
  // element and follows its lifecycle — a page layout without bars has none,
  // and the movement then plays on the document itself.
  const areaElements = document.querySelectorAll(
    `[${TRANSITION_AREA_ATTRIBUTE}]`,
  );
  if (areaElements.length > 1) {
    warnOnce(
      "several-areas",
      `${areaElements.length} elements carry ${TRANSITION_AREA_ATTRIBUTE}. They all take the same view-transition-name, and a name belongs to one element at a time: the browser refuses EVERY route transition while this holds. Mark the one element the pages live in.`,
    );
  }
  const areaElement = areaElements.length > 0 ? areaElements[0] : null;
  // Everything about to be photographed goes deaf to the pointer; the controls
  // that asked to keep answering are heard at the document instead (see
  // transition_press.js).
  holdTransitionPress(transition, areaElement);
  // The area as it stands before anything moves, and the band the furniture
  // around it leaves free: rendering is held, so both are still the page being
  // left (see transition_window.js).
  let areaStateBefore = null;
  if (areaElement) {
    // Said before the picture is taken, like every name (see
    // transition_furniture.js): what the bars are wearing when the transition
    // starts is what the browser photographs.
    nameTransitionFurniture(transition, areaElement);
    areaStateBefore = measureTransitionWindowState(areaElement);
  }
  // Worn only once everything above has been read: the types' rules change
  // custom properties on the root, which every element inherits, so a read
  // after these writes restyles the whole page being left, inside the press.
  // The three go on together: layout/popup_css.js names a popup when the
  // direction is worn without the area, and nameTransitionFurniture would take
  // that name for the application's own.
  documentElement.setAttribute(TRANSITION_ATTRIBUTE, direction);
  holdTransitionLayers();
  if (type) {
    documentElement.setAttribute(TRANSITION_TYPE_ATTRIBUTE, type);
  }
  if (areaElement) {
    documentElement.setAttribute(TRANSITION_TARGET_ATTRIBUTE, "area");
  }
  if (transition.decision.door) {
    holdTransitionDoor(transition.decision.door, direction);
  }
  // Born still, unless the hand let go towards the page arriving before the
  // movement could start (it waited for the one on screen to land).
  if (transition.hand && transition.hand.letGo !== "commit") {
    holdForHand(transition);
  }
  // A duration of this relation's own, worn by the pictures for the length of
  // the transition, over whatever the application says on the root.
  if (duration !== undefined) {
    transition.duration =
      typeof duration === "number" ? `${duration}ms` : duration;
    setTransitionValue(TRANSITION_DURATION_PROPERTY, transition.duration);
    transition.restoreDuration = () => {
      removeTransitionValue(TRANSITION_DURATION_PROPERTY);
    };
  }
  const viewTransitionReady = () => {
    // Read before anything below writes to the document.
    placeTransitionWindow(transition, AREA_NAME);
    carryNestedGroups(transition, AREA_NAME);
    startTransitionFurniture(transition, { duration: transition.duration });
    warnAboutCapture(areaElements, areaElement);
    if (heldTransition === transition) {
      transition.pictures = viewTransitionAnimations();
      // The hand has moved on while the browser took its pictures: they
      // catch up with it here rather than set off from the start. Let go
      // short meanwhile, they stay where the reader saw the page: at home.
      if (!transition.hand.letGo) {
        scrubPictures(transition.pictures, LEAD_NAMES, transition.hand.ratio);
      }
    }
  };
  const viewTransition = startViewTransition(async () => {
    // The picture the browser is about to take must be of the page that was
    // asked for, and a route matching is not yet a page rendered. Whatever
    // is awaited here must be able to resolve without a frame: the document
    // is frozen for the whole of this callback.
    try {
      // The page being left is photographed already: it only has to stay out
      // of the second picture, not be taken down before it (see
      // keepLeavingPages in route.jsx).
      transition.leavingPagesReleases.push(keepLeavingPages());
      // Releasing flushes the held render synchronously, so a route that
      // rendered has already resolved the wait by the next line.
      releaseRendering();
      if (page === null) {
        // Which page is arriving is unknown — a default transition, or a page
        // reached from anywhere being left for wherever — and some navigations
        // render no route at all (a search param bound to a signal): waited
        // on, those would freeze the page until the browser gives up. The wait
        // is raced with a short timer instead.
        await Promise.race([renderWait.rendered, waitMs(50)]);
      } else if (pageIsCurrent(page)) {
        // Bounded all the same, well under the browser's own limit: a callback
        // left pending past it is skipped by the browser and leaves `finished`
        // pending with it — nothing would ever hand the document back (see
        // end). A page that never says it rendered (a page rendered outside a
        // <Route>) is photographed as it stands.
        const rendered = await Promise.race([
          renderWait.rendered.then(() => true),
          waitMs(RENDER_WAIT_LIMIT_MS).then(() => false),
        ]);
        if (import.meta.dev && !rendered) {
          console.warn(
            `A route transition to ${page.route} waited ${RENDER_WAIT_LIMIT_MS}ms for the page to render, with the document frozen, and photographed it as it stood. The page it plays to has to be rendered by a <Route> (or a RouteTravel row) to be waited for.`,
          );
        }
      }
    } finally {
      renderWait.stop();
    }
    // The page arriving is in the DOM and the transition has not started
    // playing: the one moment both states of the area can be known. The
    // browser runs this callback even for a transition skipped before its
    // first picture — the next one starting skips it — and a transition
    // replaced holds nothing: what it wore was taken off at the takeover.
    if (currentTransition !== transition) {
      return;
    }
    if (type) {
      // Not read as the transition begins: the type's values live on the root,
      // so the read restyles the whole document, and there it is the page
      // being left, inside the press. Here the page arriving has to be styled
      // anyway, and nothing needs the attribute sooner — every rule written on
      // it is on a pseudo-element, styled once this callback is done. A value
      // a type does not publish leaves the attribute off.
      const covered = getComputedStyle(documentElement)
        .getPropertyValue(TRANSITION_COVERED_PROPERTY)
        .trim();
      if (covered === "old" || covered === "new") {
        documentElement.setAttribute(TRANSITION_COVERED_ATTRIBUTE, covered);
      }
    }
    if (areaElement) {
      holdTransitionFurniture(transition, areaElement);
      holdTransitionWindow(transition, areaElement, areaStateBefore);
    }
  });
  const end = () => {
    // Whatever ends it — played out, skipped by another transition starting,
    // failed before its callback ever ran — the hold is given back and the
    // document is handed back to the application. Both are idempotent, and
    // the document is handed back only by the LAST transition begun: an
    // earlier one ending late was taken off by the one that replaced it, and
    // must not strip what that one is wearing. A movement waiting for these
    // pictures to land starts here, on a document handed back.
    renderWait.stop();
    releaseRendering();
    const next = transition.next;
    transition.next = null;
    const successor = next
      ? next.transition
      : currentTransition !== transition
        ? currentTransition
        : null;
    // Taken down once nobody sees them any more — and while another movement
    // plays, somebody does: taken down now, they would be taken down inside
    // its update callback, the frozen frame they were kept out of. That one
    // takes them over, hidden, and takes them down when it is over.
    const leavingPagesReleases = transition.leavingPagesReleases.splice(0);
    if (successor) {
      successor.leavingPagesReleases.push(...leavingPagesReleases);
    } else {
      for (const releaseLeavingPages of leavingPagesReleases) {
        releaseLeavingPages();
      }
    }
    // The hold a way back took, when it is still standing: the pictures were
    // turned round a second time and played out, or something else took the
    // document over mid-walk. A hold nobody gives back freezes the page.
    if (transition.releaseReverting) {
      transition.releaseReverting();
      transition.releaseReverting = null;
    }
    if (currentTransition === transition) {
      currentTransition = null;
      releaseTransitionRoot(transition);
      if (!next) {
        routeTransitionPlayingSignal.value = false;
      }
    }
    if (next) {
      next.play();
    }
  };
  transition.viewTransition = viewTransition;
  if (heldTransition === transition) {
    // Registered once this one has started: starting it lets go of whatever
    // hold came before.
    transition.dropViewTransitionHold = holdViewTransition(() => {
      releaseHandHold(transition);
    });
  }
  viewTransition.ready.then(viewTransitionReady, ignoreSkipped);
  viewTransition.finished.then(end, end);
};

// Everything a transition wears on the document for its length, taken off by
// its own end or by the transition taking over from it.
const releaseTransitionRoot = (transition) => {
  const documentElement = document.documentElement;
  documentElement.removeAttribute(TRANSITION_ATTRIBUTE);
  documentElement.removeAttribute(TRANSITION_TYPE_ATTRIBUTE);
  documentElement.removeAttribute(TRANSITION_COVERED_ATTRIBUTE);
  documentElement.removeAttribute(TRANSITION_TARGET_ATTRIBUTE);
  releaseTransitionLayers();
  releaseTransitionWindow(transition);
  releaseTransitionDestination(transition);
  releaseTransitionFurniture(transition);
  releaseTransitionPress(transition);
  releaseHandHold(transition);
  if (transition.decision.door) {
    releaseTransitionDoor();
  }
  if (transition.restoreDuration) {
    transition.restoreDuration();
  }
};

let layersReleaseTimeout;
const holdTransitionLayers = () => {
  clearTimeout(layersReleaseTimeout);
  document.documentElement.setAttribute(TRANSITION_LAYERS_ATTRIBUTE, "");
};
const releaseTransitionLayers = () => {
  layersReleaseTimeout = setTimeout(() => {
    document.documentElement.removeAttribute(TRANSITION_LAYERS_ATTRIBUTE);
  }, LAYERS_KEPT_MS);
};

/**
 * The movement playing, turned round rather than replaced: this navigation is
 * exactly the way back of the one on screen — the door pressed again while the
 * page it opened is still arriving.
 *
 * A second transition cannot do this. It photographs the state it leaves, which
 * here is the state being undone, and animates from there to the one the reader
 * came from: a way forward to somewhere, not a return. It also skips the one
 * playing, so the page snaps fully open before it slides back off — the
 * teleport a toggle must never show. The same pictures are walked back instead,
 * and the state is put under them before they are dropped (see
 * view_transition_revert.js).
 *
 * Only the exact way back qualifies — for a movement a hand holds, the
 * navigation back to the entry its own left (see undoesHeldNavigation), whatever
 * the address reads by then. Anything else — a third page, a bar entry
 * — is a different crossing, and gets a movement of its own, once the pictures
 * on screen have landed (see beginTransition). While they walk home it gets
 * none: no picture of the page it leaves can be taken (see below).
 */
const turnRunningTransitionRound = (fromUrl, url, { undoesHand }) => {
  const running = currentTransition;
  if (!running || !running.viewTransition || !fromUrl || !url) {
    return false;
  }
  const from = absoluteUrl(fromUrl);
  const to = absoluteUrl(url);
  const isWayBack =
    !running.walkHome &&
    (undoesHand || (from === running.url && to === running.fromUrl));
  // The door pressed a third time, while the way back is still being walked:
  // the pictures turn round once more, where the last press left them, rather
  // than a fresh movement starting over them.
  const isWayInAgain =
    running.walkHome && from === running.fromUrl && to === running.url;
  if (!isWayBack && !isWayInAgain) {
    if (!running.walkHome) {
      return false;
    }
    // Somewhere else, asked while the pictures walk home. The DOM is held on
    // the state they walk away from, which neither they nor the address show
    // any more: a movement photographed from it would open on that page
    // whole. The state they walk to cannot be drawn either — the address has
    // moved past it. So they are hurried home, and this navigation lands
    // under them as they are dropped (see the walk's arrival below): the walk
    // ends at once, and the page asked for cuts in.
    hurryPictures(viewTransitionAnimations());
    return true;
  }
  const animations = viewTransitionAnimations();
  if (isWayInAgain) {
    navigationDecision = running.decision;
    navigationDecisionFoundAgain = false;
    // The token is dropped first: the walk it stands for is the one that must
    // not arrive anywhere anymore, and its promise is still pending.
    running.walkHome = null;
    walkPicturesOn(animations, LEAD_NAMES);
    // The pages stay held. The pictures are going to the state they were going
    // to all along, which is the one the DOM has held since the way back began
    // — what must not land under them is the render the way back queued. The
    // movement's hold is given back when it ends (see end), and this routing's
    // own share with its routing.
    return true;
  }
  const walking = walkPicturesHome(animations, LEAD_NAMES);
  // Pictures a hand held are this walk's from here: it let go short, or the
  // way back was pressed under it.
  releaseHandHold(running);
  if (!walking) {
    // No picture is moving yet: the browser has not taken them (the movement
    // was asked for this very frame), or is still waiting for the page
    // arriving to render, the page being left frozen on screen meanwhile.
    // Either way the reader still sees the page this way back returns to:
    // nothing moved, and nothing has to. The movement is dropped, and this
    // navigation lands on the page it never left, with no movement of its
    // own — one would photograph the page being left on both sides (still
    // held, or the page arriving that nobody saw) and slide it onto the page
    // on screen.
    running.viewTransition.skipTransition();
    navigationDecision = reverseCrossing(running.decision);
    navigationDecisionFoundAgain = false;
    return true;
  }
  // What this navigation plays, for the entry it may create: the movement on
  // screen, the other way.
  navigationDecision = reverseCrossing(running.decision);
  navigationDecisionFoundAgain = false;
  // Which walk home this is, so the one that arrives is the one still wanted: a
  // walk turned round mid-way leaves a promise nobody cancelled, and it settles
  // when the pictures reach the far end.
  const walkHome = {};
  running.walkHome = walkHome;
  // The pages are held where they are until the pictures are home. The picture
  // of the state ARRIVING is live — it is the element being drawn, not a
  // photograph of it — so a page put back under it while it is still on screen
  // shows on BOTH sides of the movement, and the way back is watched happening
  // to nothing.
  //
  // One hold for the movement, taken by its first way back: from then until
  // the pictures are home the DOM is not what they show, however many times
  // the door turns them round on the way. A later turn's routing share is a
  // copy of it, given back with its routing.
  if (!running.releaseReverting) {
    running.releaseReverting = takeoverRoutingRenderingHold();
  }
  whenPicturesArrived(animations).then(() => {
    if (currentTransition !== running || running.walkHome !== walkHome) {
      // Turned round again on the way home, or replaced by another movement
      // altogether: whoever did that owns the pictures now.
      return;
    }
    running.walkHome = null;
    const releaseRendering = running.releaseReverting;
    running.releaseReverting = null;
    // The state goes back UNDER the pictures before they are dropped, so the
    // two are the same thing at the instant they are swapped — or, when the
    // address went elsewhere on the way, the page it went to cuts in.
    releaseRendering();
    running.viewTransition.skipTransition();
  });
  return true;
};

// The movement a hand holds still, if any (see navToHeld). One at a time, like
// the hold itself: it is the document's (see the css).
let heldTransition = null;

const holdForHand = (transition) => {
  heldTransition = transition;
  document.documentElement.setAttribute(TRANSITION_HELD_ATTRIBUTE, "");
};

// Whoever let go of the pictures — the hand, a way back turned round under
// it, another movement — has set them going, or is about to skip them.
const releaseHandHold = (transition) => {
  if (heldTransition !== transition) {
    return;
  }
  heldTransition = null;
  document.documentElement.removeAttribute(TRANSITION_HELD_ATTRIBUTE);
  if (transition.dropViewTransitionHold) {
    transition.dropViewTransitionHold();
    transition.dropViewTransitionHold = null;
  }
};

// On to the page arriving, from where the hand left the pictures. Before the
// browser has them there is nothing to send: they appear at the start, which
// is where the reader still sees the page, and play from there.
const letPicturesGoOn = (transition, arriveIn) => {
  if (transition.pictures) {
    walkPicturesOn(transition.pictures, LEAD_NAMES, { arriveIn });
  }
  releaseHandHold(transition);
};

const createHand = () => {
  return {
    // How far the hand has pulled, in distance, 0 to 1.
    ratio: 0,
    // "commit" or "cancel", once it has.
    letGo: null,
    // The movement its navigation began, once it has: held only while the
    // hold is still that movement's (heldTransition).
    transition: null,
    // The entry its navigation left: `{ url, state, depth }`.
    from: null,
    // The depth its navigation landed at, once it has.
    landedDepth: undefined,
  };
};

const moveHand = (hand, ratio) => {
  if (hand.letGo) {
    return;
  }
  if (ratio < 0) {
    hand.ratio = 0;
  } else if (ratio > 1) {
    hand.ratio = 1;
  } else {
    hand.ratio = ratio;
  }
  const { transition } = hand;
  if (transition && heldTransition === transition && transition.pictures) {
    scrubPictures(transition.pictures, LEAD_NAMES, hand.ratio);
  }
};

const commitHand = (hand, duration) => {
  if (hand.letGo) {
    return;
  }
  hand.letGo = "commit";
  const { transition } = hand;
  if (transition && heldTransition === transition) {
    letPicturesGoOn(transition, duration);
  }
};

const cancelHand = (hand) => {
  if (hand.letGo) {
    return;
  }
  hand.letGo = "cancel";
  // Not landed yet: undone as it lands (see observeAfterRouting).
  if (hand.landedDepth !== undefined) {
    undoHandNavigation(hand);
  }
};

/**
 * Back to the entry the hand's navigation left, the way it left it: a push by
 * going back, also one the integration took as a traversal to the entry ahead,
 * a replace by replacing back.
 *
 * The pictures stay held until that navigation lands. It is the way back of the
 * movement on screen, so it turns them round (see undoesHeldNavigation): walked
 * home, the page put back under them before they are dropped. Set going sooner,
 * a walk shorter than the way back takes to route arrives first, the transition
 * ends, and the page being undone shows for a frame.
 */
const undoHandNavigation = (hand) => {
  const { transition } = hand;
  if (getNavDepth() !== hand.landedDepth) {
    // On another entry since: nothing of this navigation is left to undo.
    if (transition && heldTransition === transition) {
      letPicturesGoOn(transition);
    }
    return;
  }
  const { url, state, depth } = hand.from;
  if (depth !== undefined && hand.landedDepth === depth + 1) {
    navBack({ fallback: url });
    return;
  }
  navTo(url, {
    replace: true,
    state,
    // Where the page was left, as the pictures show it.
    asReturn: true,
    routeTransition: {
      // What plays if the pictures are gone by then (another transition took
      // the document): the movement, the other way.
      ...(transition ? reverseRequestOf(transition.decision) : {}),
      undoes: hand,
    },
  });
};

const reverseRequestOf = ({ type, direction, duration }) => {
  return {
    type: type === undefined ? "cross-fade" : type,
    direction: reverseDirection(direction),
    duration,
  };
};

/**
 * Whether the navigation starting lands back on the entry a hand's navigation
 * left: the way back of the movement that hand holds, or held. Recognised by
 * the entry rather than by its address, which the page arriving may have
 * rewritten meanwhile (a param settling, a list saying where it stands): a
 * traversal to the depth it left, or the replace undoing it.
 */
const undoesHeldNavigation = (running, details) => {
  const hand = running ? running.hand : null;
  if (!hand || !hand.from) {
    return false;
  }
  if (navigationRequest && navigationRequest.undoes === hand) {
    return true;
  }
  return (
    navigationType === "traverse" &&
    hand.from.depth !== undefined &&
    navDepthOf(details.state) === hand.from.depth
  );
};

// Null rather than a url built out of nothing: two crossings that both failed
// to say where they went must not look like each other's way back.
const absoluteUrl = (url) =>
  url ? new URL(url, window.location.href).href : null;

const TOP_LAYER_POPUP_SELECTOR =
  ".navi_popover:popover-open, .navi_dialog:is(:modal, :popover-open)";

// A transition skipped by another one starting is an outcome, not a failure.
const ignoreSkipped = () => {};

// What the browser ACTUALLY captured, read once the pictures exist: it is the
// only place the silent misconfigurations show. They are all about the same
// thing — a movement playing on pictures that are not the pages. Development
// only: reading the pictures, and the area's styles when a name pairs with
// nothing, is work a production build has nobody to tell about.
const warnAboutCapture = import.meta.dev
  ? (areaElements, areaElement) => {
      const capturedNames = capturedViewTransitionNames();
      if (areaElements.length > 0) {
        if (!capturedNames.has(AREA_NAME)) {
          warnOnce(
            "area-not-captured",
            `The element marked ${TRANSITION_AREA_ATTRIBUTE} was not captured, so the movement plays on nothing. An element is captured only if it generates a box: \`display: contents\` (or an element not rendered) cannot be the area — its rectangle is what gets photographed and clipped.`,
          );
        }
        warnAboutNamesEscapingArea(areaElement, capturedNames);
        return;
      }
      // An open popup of navi's is captured on its own on purpose (see
      // layout/popup_css.js), under a name the browser generates for
      // `match-element`: "match-element" in Chrome, "-ua-auto-…" in Safari.
      const popupOnItsOwn = document.querySelector(TOP_LAYER_POPUP_SELECTOR);
      for (const name of capturedNames.keys()) {
        if (name === "root") {
          continue;
        }
        if (
          popupOnItsOwn &&
          (name === "match-element" || name.startsWith("-ua-"))
        ) {
          continue;
        }
        // Something stands still while the whole document travels under it.
        // The root picture spans the viewport and has a HOLE where that thing
        // was captured, so what crosses the screen is a blank band.
        warnOnce(
          "pages-travel-under-named-elements",
          `The movement plays on the whole document while "${name}" is captured on its own, so a blank band travels where it stands. Wrap the pages in <RouteTransitionArea> (or mark their element with ${TRANSITION_AREA_ATTRIBUTE}) so the movement plays on them rather than on the document.`,
        );
        break;
      }
    }
  : () => {};

// The names the browser captured, read off the pictures themselves: what was
// asked for in CSS and what was taken are not the same question (see
// viewTransitionReady). Each with the states it was taken in: a name taken in
// only one of them pairs with nothing.
const capturedViewTransitionNames = () => {
  const names = new Map();
  for (const animation of document.getAnimations()) {
    const pseudoElement = animation.effect?.pseudoElement;
    if (!pseudoElement || !pseudoElement.startsWith("::view-transition")) {
      continue;
    }
    const nameStart = pseudoElement.indexOf("(");
    if (nameStart === -1) {
      continue;
    }
    const name = pseudoElement.slice(nameStart + 1, -1);
    let states = names.get(name);
    if (!states) {
      states = { old: false, new: false };
      names.set(name, states);
    }
    if (pseudoElement.startsWith("::view-transition-old(")) {
      states.old = true;
    } else if (pseudoElement.startsWith("::view-transition-new(")) {
      states.new = true;
    }
  }
  return names;
};

// A name written inside the area is a group of its own: it stands where it was
// captured while the area's two pictures carry the movement, in every browser.
// Nested groups only keep it cut at the pages' edge (see the @supports block in
// the CSS above). Paired with the same name on the other page it is a morph;
// taken in one state only it pairs with nothing, and is a piece of its page
// left behind, fading, while that page moves.
const NESTED_GROUPS_SUPPORTED = window.CSS.supports(
  "view-transition-group",
  "contain",
);
// The names looked for already: found inside the area, which was said, or not
// found there — a bar the application names on purpose outside it. Either
// way, the answer is the same at the next navigation.
const namesLookedFor = new Set();
const warnAboutNamesEscapingArea = (areaElement, capturedNames) => {
  const unpairedNames = new Set();
  for (const [name, states] of capturedNames) {
    if (
      name === "root" ||
      name === AREA_NAME ||
      name.startsWith(FURNITURE_NAME_PREFIX) ||
      namesLookedFor.has(name)
    ) {
      continue;
    }
    if (states.old && states.new) {
      continue;
    }
    unpairedNames.add(name);
    namesLookedFor.add(name);
  }
  // A name captured next to the area is not necessarily inside it — a bar the
  // application animates on the same clock is named on purpose. The subtree is
  // walked only once something is there to find, so the common case reads
  // nothing. The page being left is still in it, hidden (keepLeavingPages in
  // route.jsx), so a name taken only in the old state is found too.
  if (unpairedNames.size === 0) {
    return;
  }
  for (const descendant of areaElement.querySelectorAll("*")) {
    const { viewTransitionName } = getComputedStyle(descendant);
    if (!unpairedNames.has(viewTransitionName)) {
      continue;
    }
    const unclipped = NESTED_GROUPS_SUPPORTED
      ? ""
      : " This browser has no nested groups (view-transition-group: contain), so it is a group of its own ranked under the pages, hidden wherever they paint.";
    warnOnce(
      "names-escaping-area",
      `"${viewTransitionName}" is a view-transition-name written inside the element marked ${TRANSITION_AREA_ATTRIBUTE}, and the page on the other side of the navigation has nothing of that name. A name lifts its element out of the pages' pictures, in every browser: with nothing to morph into, it stands where it was captured and fades on its own while the pages move.${unclipped} Give that name only for the length of the gesture it serves, or drop it while the pages move: :root[${TRANSITION_ATTRIBUTE}] <that element> { view-transition-name: none } (with !important over an inline name).`,
    );
    return;
  }
};

// A route matching is a signal changing; how many passes Preact takes to
// answer it is its own business, and the render is the moment the picture can
// be taken. Listening starts before the change, or a render landing while the
// change settles is a render nobody heard.
const armRouteRenderWait = () => {
  let stopListening;
  const rendered = new Promise((resolve) => {
    stopListening = observeRouteRender(resolve);
  });
  return { rendered, stop: () => stopListening() };
};

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RENDER_WAIT_LIMIT_MS = 1000;

// A page written as the route itself, the page named by the absence of every
// route around it (see route_fallback.js), and the page written nowhere:
// `from` may be left out, which is a relation about arriving at `to` from
// anywhere.
const normalizePage = (page) => {
  if (!page) {
    return null;
  }
  if (page.isRoute || page.isRouteFallback) {
    return { route: page, params: undefined };
  }
  return page;
};

// Two pages are the same page when they select the same thing, not when they
// were written by the same hand.
const samePage = (a, b) => {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return a.route === b.route && compareTwoJsValues(a.params, b.params);
};
const pageIndexOf = (pages, page) =>
  pages.findIndex((candidate) => samePage(candidate, page));

// The FIRST page that answers, and every page read all the same: a page that
// is not the current one today is the one that must wake the reader tomorrow.
//
// Two of them answering at once is the one thing this reading cannot get right.
// Relations are declared one pair at a time, so the row read here is the order
// they happened to be written in — an order nothing in the application shows —
// and the movement then played is the one written for whichever page was
// mentioned first. A movement is a movement: it looks deliberate, which is why
// the overlap is said out loud here, where both pages are known.
const currentPageIndex = (pages) => {
  let currentIndex = -1;
  for (let i = 0; i < pages.length; i++) {
    const isCurrent = pageIsCurrent(pages[i]);
    if (!isCurrent) {
      continue;
    }
    if (currentIndex === -1) {
      currentIndex = i;
      continue;
    }
    warnPagesBothCurrent(pages[currentIndex], pages[i]);
  }
  return currentIndex;
};

// Both ways of a pair written with the SAME movement. The exact way travelled
// is searched before any reverse (see findRelation), so each way then finds
// its own relation and BOTH play forward: the pair loses the one thing a
// direction is for. That is not a resolution to fix — it is what makes
// reciprocity a default — it is a definition with no reading under which it is
// what the author meant, so it is said here, where both relations are known.
// Narrow on purpose: a different type is the asymmetry the reverse exists for,
// "none" is silence said out loud, and a different duration is a way out taken
// slower.
const warnAboutBothWaysWritten = ({ from, to, type, duration }) => {
  const reverse = relations.find(
    (candidate) => samePage(candidate.from, to) && samePage(candidate.to, from),
  );
  if (!reverse) {
    return;
  }
  if (reverse.type !== type || reverse.duration !== duration) {
    return;
  }
  if (type === "none") {
    return;
  }
  // The one already written is named first: that is the order the application
  // wrote them in, and the order it will find them in to fix them.
  const written = `${describePage(reverse.from)} → ${describePage(reverse.to)}`;
  const added = `${describePage(from)} → ${describePage(to)}`;
  warnOnce(
    `both-ways-written:${written}|${added}`,
    `${written} and ${added} are both written with the same movement, so BOTH crossings play forward and this pair can never say "back" — the back button included. A relation written for the exact way travelled wins over being the reverse of another, and over the crossing a history traversal retraces (see findRelation), which is what makes reciprocity the default: write the way back only to give it a DIFFERENT movement, or "none" to silence it. A single crossing that walks the map backwards says so on itself instead: <Link routeTransition={{ direction: "forward" }}>, or navTo(url, { routeTransition: { direction: "forward" } }).`,
  );
};

const warnPagesBothCurrent = (pageKept, pageIgnored) => {
  const kept = describePage(pageKept);
  const ignored = describePage(pageIgnored);
  warnOnce(
    `both-current:${kept}|${ignored}`,
    `${kept} and ${ignored} are both current on "${window.location.pathname}": two relations claim this url. A relation is resolved through which page is current, so the one mentioned first in a defineRouteTransition call wins — ${kept} — and its movement plays whichever of the two the application is really showing. Make one of them decline this url with a param constraint (see navigation.md, "Which values a param accepts").`,
  );
};

const describePage = ({ route, params }) =>
  params ? `${route} with ${JSON.stringify(params)}` : `${route}`;

// Everything a movement is written in, adopted where a movement is declared:
// adopting a sheet restyles the whole document, and done by the press that
// starts the first movement, that is the page being left paying for it once
// more. An app that declares a movement moves. The press adopts too — a no-op
// by then — for a link or a navTo() asking for a movement in an app that
// declared none; an app that never moves never carries any of it. The window
// and furniture sheets go with it whether or not an area is marked: the area
// is the application's element as often as <RouteTransitionArea>, and is
// only found as a movement starts.
const installRouteTransitionCss = () => {
  import.meta.css = css;
  installTransitionWindowCss();
  installTransitionFurnitureCss();
};
