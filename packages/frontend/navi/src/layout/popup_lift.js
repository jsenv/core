/**
 * A popup that is the anchor, brought to the front.
 *
 * Opening a surface out of the element that asked for it is not the surface
 * appearing while that element stays put: it is that element leaving its place
 * in the page to stand in front of it — one box becoming another. The browser
 * draws exactly that on its own — the same `view-transition-name` on the anchor
 * before the change and on the popup after it, and it morphs the first box
 * into the second — so all this file does is hand that name over at the two
 * instants it can be handed over, and give it back afterwards.
 *
 * The pictures are taken around a DOM change, which is why the movement cannot
 * be written from outside: what a caller can reach — a command, `onClose` — is
 * either before the change or after it, never around it. The change that opens
 * a popup, and above all the one that closes it, belongs to the open
 * controller, which is what `transitionChange` (open_controller.js) exists to
 * let a popup wrap.
 *
 * The two changes are not photographed the same way. Closing is photographed
 * whole: the picture of the popup has to be taken before the close takes it
 * off screen. Opening is done on the spot, with the popup held unpainted
 * (ARRIVING_ATTRIBUTE, opacity 0 in dialog.jsx), and what the transition
 * photographs is the reveal alone. Between a tap and the first frame there is
 * then only the open itself — showing, building, placing — and not, on top of
 * it, a picture of the page before and a picture of the popup after. That
 * first frame is also the picture the movement starts from, anchor included,
 * so it shows the page untouched: the wall arrives from nothing over the
 * movement (see the [data-lifting] backdrop rules in dialog.jsx), and the box
 * lifts out of the anchor from there.
 *
 * What is lifted is named: `data-lift` on the one node that IS the anchor
 * once in front — inside the popup, or the popup itself when the popup is
 * that node whole. It is often not there when the opening asks for it: code
 * that arrives with the address, a row fetched for the popup, both land a
 * task or a round trip later. A movement started before it exists would carry
 * the anchor into an empty box — the card dissolving into nothing, and the
 * content appearing later where the box landed. So the opening waits for it
 * (TARGET_WAIT_MS), and lifts the moment it is there.
 *
 * A closing may land where no opening took off: a dialog or a popover opened
 * the plain way (`animation={{ open, close: "lifting" }}`), closing into a box
 * the close itself brings — the state `onClose` writes renders the place the
 * lifted node belongs to. A popover lifts on this close only: it opens placed
 * against its anchor, never out of it. So the box a closing comes back to is read once the change is
 * made, inside the transition, and when the caller named it (`liftAnchor`) it
 * is waited for (LANDING_WAIT_MS): the new picture is taken once it is there.
 *
 * One name serves the whole movement, because only one of the two boxes is on
 * screen at a time: it names the anchor while the popup is closed, and the
 * lifted node while it is open.
 *
 * The page around is photographed too, the browser's default, kept on
 * purpose: the wall and what the popup holds around the lifted node live in
 * the top layer, which the browser paints during a transition only as part of
 * the root's picture (see the css below). The fixed bars are part of
 * that picture, under the wall like the rest of the page.
 *
 * The moving box is drawn on its own, above everything and outside the boxes
 * clipping it in the page, so what hides part of it at either end is given
 * back to its picture (measureVisibleRoom): the bars over a box in the page,
 * and every box it is scrolled or clipped in, up to the top layer. A card half
 * under the bottom bar leaves from under it and comes back under it; a crest
 * scrolled half under a dialog's header lands under it.
 */

import { trapScrollInside } from "@jsenv/dom";

import { holdRendering } from "../nav/rendering_hold.js";
import {
  removeTransitionValue,
  setTransitionValue,
} from "../nav/transition_values.js";
import { ensureDocumentStartViewTransition } from "../transition/start_view_transition_polyfill.js";

// The name the two boxes take turns wearing. A single literal one is enough,
// and unique by construction: a document has one view transition, so it has at
// most one popup lifting, and the movement being replaced gives the name back
// before the next one takes it (see releaseLiftInProgress).
const NAME = "navi-popup-lift";
const NAME_PROPERTY = "view-transition-name";
// Worn by the root for the length of the movement, saying which way it goes
// ("opening" | "closing") — what the CSS keys the page's own opt-out and the
// clip near the anchor's end on, and the movement's only trace in the document.
const ROOT_ATTRIBUTE = "data-navi-popup-lift";
// What the two boxes are to each other (Dialog's `lift`: "box" | "scene"),
// worn by the root too — it decides how each picture sits in the moving box.
const KIND_ATTRIBUTE = "data-navi-popup-lift-kind";
// Worn by the root when the two pictures fit the moving box the whole way
// (see picturesFitTheBox): the box's edge then has nothing to cut but the
// pictures' own ink — a halo, a shadow — and the CSS lets it through.
const FIT_ATTRIBUTE = "data-navi-popup-lift-fit";
// The one node that IS the anchor once in front: the popup itself, or a node
// inside it.
const TARGET_SELECTOR = "[data-lift]";
// Worn by the popup from its opening to the reveal, keeping it unpainted
// (dialog.jsx): the popup is brought in by the movement, not by the open.
const ARRIVING_ATTRIBUTE = "data-navi-popup-lift-arriving";
// How long an opening waits for something to lift. What arrives with an
// opening — code fetched for the address, a row fetched for the popup — is a
// matter of a few hundred milliseconds; past this the popup is shown where it
// stands, without a movement, so a target that never comes cannot keep it
// unpainted.
const TARGET_WAIT_MS = 1000;
// How long a closing waits for the box it comes back to, when that box is
// brought by the close (see this file's top comment). The page is frozen on
// the picture of the open popup meanwhile, so the wait is short: what it
// covers is a render, not a fetch. Past it the popup's picture plays out on
// its own.
const LANDING_WAIT_MS = 300;
// What the pictures are told — the popup's pace, the lifted card's paint, the
// corners — is written on ::view-transition (transition_values.js), the root of
// the pseudo-element tree they inherit from. Never on the document's root: a
// custom property there is inherited by every element, and writing or removing
// it restyles the whole document — at the press, again when the app reads
// style before the first picture, and once more as the movement ends.
//
// The popup's own animation duration, for the pictures; the wall reads it off
// the popup itself (dialog.jsx).
const DURATION_PROPERTY = "--navi-popup-lift-duration";
// The fixed bars (fixed_bar.jsx), painted over the page: a box in the page
// shows between them only, unless it is in a bar (see measureVisibleRoom).
const FIXED_BAR_SELECTOR = ".navi_fixed_bar";
// What is shown in the top layer: above the page and its bars, and clipped by
// nothing around it.
const TOP_LAYER_SELECTOR = ":modal, :popover-open";
// The paint of the lifted node: the box wears the card's own background, so
// where it has grown past the picture it carries it is the card that has
// grown, not a picture fading into a bigger one. Read off the lifted node
// rather than the anchor: the anchor is often a bare trigger around the card,
// painting nothing of its own, while the lifted node IS the card — and a card
// does not change colour on the way.
const BACKGROUND_COLOR_PROPERTY = "--navi-popup-lift-background-color";
const BACKGROUND_IMAGE_PROPERTY = "--navi-popup-lift-background-image";
// The corners of the box the movement starts from — and, unlike the paint, not
// kept for the length of the movement: a corner is written per box, on
// purpose, the same card at two sizes not wanting the same round (a 6px corner
// stops showing on a big card). The moving box leaves with the corners of the
// box it leaves and arrives with those of the box it arrives on, the two
// authored values interpolated on the group's own clock (see
// animateMovingBox).
const BORDER_RADIUS_PROPERTY = "--navi-popup-lift-border-radius";
// Under lift="scene", where the band the anchor shows was cut from the scene:
// 0 its top, 1 its bottom (see readSceneCut). Read off the anchor whichever
// way the movement goes, the band being the anchor's.
const SCENE_CUT_PROPERTY = "--navi-popup-lift-scene-cut";

const css = /* css */ `
  /* While a popup is lifting out of the element that opened it, or back into
     one. The page around IS taken as a picture, the browser's own default, and
     on purpose: the wall and what the popup holds around the lifted node live
     in the top layer, and the browser paints the top layer during a transition
     only as part of the root's picture — with the root opted out
     (view-transition-name: none), wall and popup go unpainted for the length
     of the movement, and the picture of the lifted node comes out empty
     (Chrome 153, reproduced in a bare page). The price is a page frozen and
     unpressable while the movement plays: under a modal wall at the opening,
     and for the popup's --popup-animation-duration at the closing. */
  :root[data-navi-popup-lift] {
    /* The popup's own pace, published on ::view-transition below: the
       pictures inherit from nowhere else. A dialog's wall reads it off the
       dialog itself (the [data-lifting] backdrop rules in dialog.jsx). */
    &::view-transition-group(navi-popup-lift),
    &::view-transition-old(navi-popup-lift),
    &::view-transition-new(navi-popup-lift),
    /* The page's own picture too: it carries the wall's arrival and what the
       popup holds around the lifted node, and one movement has one clock —
       left to the browser's default, the wall would be up in a quarter of a
       second under a card still travelling. */
    &::view-transition-group(root),
    &::view-transition-old(root),
    &::view-transition-new(root) {
      animation-duration: var(--navi-popup-lift-duration, 0.25s);
    }

    /* Each picture is drawn at its own size, from the box's top-left corner,
       and clipped to the box: the box is what changes size, the content it
       carries does not — a card growing wider does not zoom its own text, it
       gains room, and the picture of what it becomes is uncovered as the box
       grows and covered back as it shrinks. Drawn as wide as the box instead
       (the browser's default), the picture being left would be scaled with
       the box, and a change of width would read as the same card zooming
       then swapping.

       A picture holds the element's ink past its own box too — a halo, a
       shadow — and the clip cuts that along with the content, at the box's
       corners. When both pictures fit the box the whole way
       (picturesFitTheBox) there is no content to uncover, only ink to lose:
       the clip is lifted and the box carries its ink along.

       The box paints what the lifted card paints behind its content
       (publishBoxPaint): where it has grown past the picture it carries, it
       is the card that has grown. Its corners are those of the box it leaves,
       and travel to those of the box it arrives on — a corner is written per
       box, the same card at two sizes not wanting the same round (see
       animateMovingBox). */
    &::view-transition-image-pair(navi-popup-lift) {
      background-image: var(--navi-popup-lift-background-image, none);
      background-color: var(--navi-popup-lift-background-color, transparent);
      border-radius: var(--navi-popup-lift-border-radius, 0);
      overflow: clip;
    }
    &::view-transition-old(navi-popup-lift),
    &::view-transition-new(navi-popup-lift) {
      block-size: auto;
      inline-size: auto;
    }
    &[data-navi-popup-lift-fit]::view-transition-image-pair(navi-popup-lift) {
      overflow: visible;
    }

    /* The card leaves as itself and arrives as what it became: the picture
       being left stays whole for most of the way, the arriving one only shows
       near the end. The browser's own cross-fade over the whole movement is
       what makes a change of size read as a fade. Blended normally rather than
       added (the browser's plus-lighter is for two pictures summing to one over
       nothing): over the box's own paint, added pictures would burn. */
    &::view-transition-old(navi-popup-lift) {
      mix-blend-mode: normal;
      animation-name: navi-popup-lift-leave;
    }
    &::view-transition-new(navi-popup-lift) {
      mix-blend-mode: normal;
      animation-name: navi-popup-lift-arrive;
    }

    /* One scene through two frames (lift="scene"): the thumbnail is a band
       cut from the scene, as wide as it. Here the content DOES scale with the
       box — a drawing enlarged is the same drawing bigger — so both pictures
       are drawn at the box's width, and placed the way object-position places
       a cut: a picture of height P in a box of height G at cut × (G − P), the
       inset a share of the box and the translate a share of the picture. The
       band then lands where it was cut from the whole scene at every width
       the box passes through; cut in the middle (0.5), both are centred. Not
       covered: a cover scales each picture to its own box, and the band,
       covered into the whole scene's square, arrives three times too big and
       off to one side. */
    &[data-navi-popup-lift-kind="scene"] {
      &::view-transition-old(navi-popup-lift),
      &::view-transition-new(navi-popup-lift) {
        inset-block-start: calc(var(--navi-popup-lift-scene-cut, 0.5) * 100%);
        inline-size: 100%;
        translate: 0 calc(var(--navi-popup-lift-scene-cut, 0.5) * -100%);
      }
    }
  }
  @keyframes navi-popup-lift-leave {
    0%,
    55% {
      opacity: 1;
    }
    85%,
    100% {
      opacity: 0;
    }
  }
  @keyframes navi-popup-lift-arrive {
    0%,
    45% {
      opacity: 0;
    }
    85%,
    100% {
      opacity: 1;
    }
  }
`;

// Shared by Dialog and Popover, which both lift (a popover on its close only).
export const installPopupLiftCss = () => {
  import.meta.css = css;
};

let releaseLiftInProgress = null;
// What the moving box is told frame by frame on top of the browser's own morph
// (animateMovingBox: its corners, its clip to where each box shows),
// cancelled with the movement so a finished one cannot go on applying its
// last values to the next movement's picture.
let boxAnimationInProgress = null;
// The page held still from the first read about it to the end of the
// movement. Its picture is frozen anyway, and the browser keeps following the
// live anchor: a scroll would carry the arriving box along under a page that
// does not move, and past its clip, computed where the boxes stood — and read
// once, before the opening waits for its target (see liftPopupFromAnchor).
let releaseScrollHold = null;
// Who is waiting for the page to hold still (see afterPopupLift).
const liftOverCallbackSet = new Set();

/**
 * Runs `callback` once no popup is lifting: at once when none is, otherwise
 * when the movement is over. For what has to measure a box, or put something
 * in the top layer, inside a popup being lifted: its box is still being moved
 * by the transition, and whatever the top layer gains meanwhile is painted
 * only inside the root's frozen picture — see `--navi-grab` in commands.js.
 *
 * Also through the time an opening waits for its `data-lift` target, with the
 * popup open and unpainted: the movement has not begun, and nothing in the
 * popup is where it will be.
 */
export const afterPopupLift = (callback) => {
  if (!releaseLiftInProgress) {
    callback();
    return;
  }
  liftOverCallbackSet.add(callback);
};

/**
 * Runs `applyChange` — the DOM change that opens or closes `popupEl` — inside
 * a view transition morphing the anchor's box into the lifted node's, or back.
 *
 * `opened` says which way: the box being left is the anchor when the popup is
 * opening and the lifted node when it is closing. `resolveAnchor` is read on
 * the spot for an opening, and once the change is made for a closing;
 * `waitForAnchor` has a closing wait for it when it is not there yet. `lift`
 * is Dialog's own prop of that name.
 */
export const liftPopupFromAnchor = (
  popupEl,
  resolveAnchor,
  applyChange,
  { opened, lift, waitForAnchor },
) => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    // Whoever asked to see less motion is answered first: the popup opens or
    // closes where it stands. Not a cross-fade in its place: that is still a
    // view transition, and the page is frozen under its pictures as long as it
    // plays (see the css above) — for a fade nobody asked for.
    applyChange();
    return;
  }
  const startViewTransition = ensureDocumentStartViewTransition();
  // A movement still wearing the name would make the name two elements wide,
  // and a name belonging to two elements aborts the transition for the whole
  // document.
  releaseLiftInProgress?.();

  const elementLeaving = opened ? resolveAnchor() : resolveLiftTarget(popupEl);
  // Everything read about the leaving side, before the first write: a read
  // brings the style up to date, and one placed after the writes below would
  // pay for them on the spot, in the press. Nothing on the leaving side moves
  // before the movement, the page being held from here on.
  releaseScrollHold = trapScrollInside(popupEl, { backdrop: true });
  const duration = getComputedStyle(popupEl)
    .getPropertyValue("--popup-animation-duration")
    .trim();
  const cornersLeaving = readCorners(elementLeaving);
  const roomBetweenBars = measureRoomBetweenBars();
  const boxLeaving = elementLeaving.getBoundingClientRect();
  const roomLeaving = measureVisibleRoom(elementLeaving, roomBetweenBars);
  const paintLeaving = opened ? null : readBoxPaint(elementLeaving);
  const sceneCutLeaving =
    opened && lift === "scene" ? readSceneCut(elementLeaving) : null;
  const giveBackNameLeaving = wearLiftName(elementLeaving);
  const root = document.documentElement;
  root.setAttribute(ROOT_ATTRIBUTE, opened ? "opening" : "closing");
  root.setAttribute(KIND_ATTRIBUTE, lift);
  if (duration) {
    // Empty would substitute into `animation-duration:` as nothing at all,
    // which computes to 0s — a movement nobody sees rather than one at the
    // browser's own pace.
    setTransitionValue(DURATION_PROPERTY, duration);
  }
  setTransitionValue(BORDER_RADIUS_PROPERTY, cornersLeaving);
  if (paintLeaving) {
    publishBoxPaint(paintLeaving);
  }
  if (sceneCutLeaving !== null) {
    setTransitionValue(SCENE_CUT_PROPERTY, sceneCutLeaving);
  }

  let giveBackNameArriving = null;
  let stopWaitingForTarget = null;
  let stopWaitingForAnchor = null;
  let giveBackRendering = null;
  const release = () => {
    if (releaseLiftInProgress !== release) {
      return;
    }
    releaseLiftInProgress = null;
    giveBackRendering?.();
    stopWaitingForTarget?.();
    stopWaitingForAnchor?.();
    boxAnimationInProgress?.cancel();
    boxAnimationInProgress = null;
    releaseScrollHold?.();
    releaseScrollHold = null;
    // Given up on, or replaced, while still waiting to be lifted: shown where
    // it stands rather than left unpainted.
    popupEl.removeAttribute(ARRIVING_ATTRIBUTE);
    giveBackNameLeaving();
    giveBackNameArriving?.();
    root.removeAttribute(ROOT_ATTRIBUTE);
    root.removeAttribute(KIND_ATTRIBUTE);
    root.removeAttribute(FIT_ATTRIBUTE);
    removeTransitionValue(DURATION_PROPERTY);
    removeTransitionValue(BORDER_RADIUS_PROPERTY);
    removeTransitionValue(BACKGROUND_COLOR_PROPERTY);
    removeTransitionValue(BACKGROUND_IMAGE_PROPERTY);
    removeTransitionValue(SCENE_CUT_PROPERTY);
    callLiftOverCallbacks();
  };
  releaseLiftInProgress = release;

  const startMovement = (change, resolveElementArriving) => {
    let boxArriving = null;
    let roomArriving = null;
    let cornersArriving = null;
    // The page is photographed whole, at the next frame (see rendering_hold.js):
    // a render queued with the press that closes — what it wrote beside the
    // close, a page it navigates to — would be drawn under the popup still
    // open: the page changing before the movement rather than with it.
    giveBackRendering = holdRendering();
    const viewTransition = startViewTransition(async () => {
      // Drawn first, so the change is applied to the page as asked, and the
      // landing below waits for renders that are free to run.
      giveBackRendering();
      // The name is the arriving box's from here on: worn by both, it is worn
      // by neither. Written rather than removed, so a name the element also
      // has from a stylesheet cannot resurface for the length of the movement.
      elementLeaving.style.setProperty(NAME_PROPERTY, "none");
      change();
      const elementArriving = await resolveElementArriving();
      // Replaced while waiting for its landing: the movement replacing it
      // holds the name now.
      if (releaseLiftInProgress !== release) {
        return;
      }
      if (elementArriving) {
        giveBackNameArriving = wearLiftName(elementArriving);
        cornersArriving = readCorners(elementArriving);
        boxArriving = elementArriving.getBoundingClientRect();
        roomArriving = measureVisibleRoom(elementArriving, roomBetweenBars);
        const sceneCutArriving =
          !opened && lift === "scene" ? readSceneCut(elementArriving) : null;
        if (picturesFitTheBox(lift, boxLeaving, boxArriving)) {
          root.setAttribute(FIT_ATTRIBUTE, "");
        }
        if (sceneCutArriving !== null) {
          setTransitionValue(SCENE_CUT_PROPERTY, sceneCutArriving);
        }
      } else {
        // Nothing to arrive at: the picture fades out, and the box's paint
        // would stay behind it, whole, until the movement ends.
        removeTransitionValue(BACKGROUND_COLOR_PROPERTY);
        removeTransitionValue(BACKGROUND_IMAGE_PROPERTY);
      }
    });
    viewTransition.ready.then(() => {
      if (cornersArriving === null) {
        return;
      }
      animateMovingBox({
        cornersFrom: cornersLeaving,
        cornersTo: cornersArriving,
        roomFrom: roomLeaving,
        roomTo: roomArriving,
        boxFrom: boxLeaving,
        boxTo: boxArriving,
      });
    }, ignore);
    viewTransition.finished.then(release, release);
  };

  if (!opened) {
    startMovement(applyChange, () => {
      const anchorElement = resolveAnchor();
      if (anchorElement?.isConnected) {
        return anchorElement;
      }
      // Gone from the document while the popup was open (the row it stood in
      // was removed): nothing to arrive at, and the browser plays the popup's
      // picture out on its own.
      if (!waitForAnchor) {
        return null;
      }
      return new Promise((resolve) => {
        stopWaitingForAnchor = whenAnchorAppears(resolveAnchor, (element) => {
          stopWaitingForAnchor = null;
          // Not when stopped by a movement replacing this one.
          if (
            import.meta.dev &&
            !element &&
            releaseLiftInProgress === release
          ) {
            console.warn(
              `[navi] "liftAnchor" named nothing on screen within ${LANDING_WAIT_MS}ms of the close, so the popup closes without landing. The element it names is where the box comes back to: in the document at the close, or rendered by what the close changes (onClose).`,
            );
          }
          resolve(element);
        });
      });
    });
    return;
  }

  // Opened on the spot (see this file's top comment): the next frame shows
  // the backdrop, and the movement has only the reveal to photograph.
  popupEl.setAttribute(ARRIVING_ATTRIBUTE, "");
  applyChange();
  const reveal = () => {
    popupEl.removeAttribute(ARRIVING_ATTRIBUTE);
  };
  const liftTarget = (target) => {
    if (import.meta.dev && lift === "box") {
      warnDrawingLiftedAsBox(target);
    }
    publishBoxPaint(readBoxPaint(target));
    startMovement(reveal, () => target);
  };
  const targetNow = findLiftTarget(popupEl);
  if (targetNow) {
    liftTarget(targetNow);
    return;
  }
  stopWaitingForTarget = whenLiftTargetAppears(popupEl, (target) => {
    stopWaitingForTarget = null;
    if (target) {
      liftTarget(target);
      return;
    }
    if (import.meta.dev) {
      console.warn(
        `[navi] animation="lifting": nothing carrying data-lift appeared in the popup within ${TARGET_WAIT_MS}ms, so it is shown without a movement. Put data-lift on what the anchor becomes once in front — the popup itself, or a node inside it — and render it at once (a copy of the anchor while its content loads) so the lift starts with the opening.`,
      );
    }
    release();
  });
};

/**
 * The element a `liftAnchor` names, read at the close: a popup one walks
 * through puts something else in front than what was pressed — a row of cards
 * shown one at a time, the walk carrying on from the card the press opened on
 * — and the box then has to come back to what is in front NOW, which only the
 * caller knows. A function is asked with what the popup was open on, which
 * the signal holding it no longer says once the close has started (see
 * usePopupValue). Null when it names nothing: the close may be what renders
 * it, and liftPopupFromAnchor asks again until it is there.
 */
export const resolveNamedLiftAnchor = (liftAnchor, popupValue) => {
  const named =
    typeof liftAnchor === "function" ? liftAnchor(popupValue) : liftAnchor;
  if (!named) {
    return null;
  }
  if (typeof named === "string") {
    return document.getElementById(named);
  }
  // A ref is unwrapped even when it holds nothing: the ref object itself has
  // no box to come back to.
  return "current" in named ? named.current : named;
};

// A drawing under lift="box" is drawn at its own size in a box that is not:
// the big picture cropped to a corner of the shrinking box, the small one
// riding a corner of the growing box, then a swap. Nothing about it errors,
// and at normal speed it only reads as a jolt, so it is named here.
const DRAWING_SELECTOR = "svg, img, picture, canvas, video";
const warnDrawingLiftedAsBox = (liftedElement) => {
  let current = liftedElement;
  while (current) {
    if (current.matches(DRAWING_SELECTOR)) {
      console.warn(
        `[navi] animation="lifting" with lift="box" lifts a <${current.localName}>: its pictures keep their own size while the box moving between them changes size, so the drawing is cropped then swapped rather than scaled. For a drawing, a photo or a video, use lift="scene".`,
      );
      return;
    }
    current = sameBoxChild(current);
  }
};

// Read and published apart, so that a closing can read the paint with the
// rest of what it reads and write it with the rest of what it writes.
const readBoxPaint = (liftedElement) => {
  const { backgroundColor, backgroundImage } = getComputedStyle(
    findPaintedBox(liftedElement),
  );
  return { backgroundColor, backgroundImage };
};

const publishBoxPaint = ({ backgroundColor, backgroundImage }) => {
  setTransitionValue(BACKGROUND_COLOR_PROPERTY, backgroundColor);
  setTransitionValue(BACKGROUND_IMAGE_PROPERTY, backgroundImage);
};

// The corners of a box: the first round found going down through children
// that are the same box, the outermost one being what clips the others; a
// bare trigger around a card carries its corners on itself or on the card,
// and either is found. Square when none does.
const readCorners = (element) => {
  let current = element;
  while (current) {
    const { borderRadius } = getComputedStyle(current);
    if (borderRadius && !/^(?:0px\s*)+$/.test(borderRadius)) {
      return borderRadius;
    }
    current = sameBoxChild(current);
  }
  return "0px";
};

// Where the band an anchor shows was cut from its scene, 0 the top and 1 the
// bottom: what the drawing that is the anchor's box says in `object-position`
// when it covers that box, found going down as readCorners goes. Its vertical
// offset is a share of the room the cut leaves, plus a length: "70%",
// "12px", "calc(100% - 12px)". The middle when no covered drawing says
// otherwise, or when nothing is cut vertically and the cut does not matter.
const SCENE_MIDDLE = 0.5;
const COVERED_DRAWING_SELECTOR = "img, video";
const readSceneCut = (anchor) => {
  let drawing = anchor;
  while (drawing && !drawing.matches(COVERED_DRAWING_SELECTOR)) {
    drawing = sameBoxChild(drawing);
  }
  if (!drawing) {
    return SCENE_MIDDLE;
  }
  const { objectFit, objectPosition } = getComputedStyle(drawing);
  if (objectFit !== "cover") {
    return SCENE_MIDDLE;
  }
  const offsetY = parseLengthPercentage(splitPosition(objectPosition)[1]);
  if (!offsetY) {
    return SCENE_MIDDLE;
  }
  if (offsetY.length === 0) {
    return offsetY.percentage / 100;
  }
  const room = roomLeftByCover(drawing);
  if (Number.isNaN(room) || room < 1) {
    return SCENE_MIDDLE;
  }
  return offsetY.percentage / 100 + offsetY.length / room;
};

// How much taller the drawing is drawn than its box under object-fit: cover.
// NaN until its pixels have arrived.
const roomLeftByCover = (drawing) => {
  const isVideo = drawing.localName === "video";
  const naturalWidth = isVideo ? drawing.videoWidth : drawing.naturalWidth;
  const naturalHeight = isVideo ? drawing.videoHeight : drawing.naturalHeight;
  const { clientWidth, clientHeight } = drawing;
  const scaleToWidth = clientWidth / naturalWidth;
  const scaleToHeight = clientHeight / naturalHeight;
  const scale = scaleToWidth > scaleToHeight ? scaleToWidth : scaleToHeight;
  return naturalHeight * scale - clientHeight;
};

// "50% calc(100% - 12px)" → ["50%", "calc(100% - 12px)"]: split on the spaces
// that are not inside parentheses.
const splitPosition = (value) => {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of value) {
    if (char === "(") {
      depth++;
    } else if (char === ")") {
      depth--;
    } else if (char === " " && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
};

// A computed <length-percentage> — "70%", "12px", "calc(100% - 12px)" — as
// its percentage and its length in px; null for anything else.
const parseLengthPercentage = (value) => {
  if (!value) {
    return null;
  }
  const sum = value.startsWith("calc(") ? value.slice(5, -1) : value;
  let percentage = 0;
  let length = 0;
  for (const term of sum.replace(/ - /g, " + -").split(" + ")) {
    const match = /^(-?[\d.]+(?:e-?\d+)?)(%|px)$/.exec(term.trim());
    if (!match) {
      return null;
    }
    const number = parseFloat(match[1]);
    if (match[2] === "%") {
      percentage += number;
    } else {
      length += number;
    }
  }
  return { percentage, length };
};

// The lifted node is often a wrapper painting nothing, around the card that
// paints: what the moving box has to wear is the card's paint, found by going
// down through children that are the same box, until one paints.
const findPaintedBox = (element) => {
  let current = element;
  while (current) {
    const { backgroundColor, backgroundImage } = getComputedStyle(current);
    if (backgroundImage !== "none" || !isTransparent(backgroundColor)) {
      return current;
    }
    const child = sameBoxChild(current);
    if (!child) {
      return element;
    }
    current = child;
  }
  return element;
};

const isTransparent = (color) =>
  color === "transparent" || /^rgba\(\d+, \d+, \d+, 0\)$/.test(color);

const sameBoxChild = (element) => {
  const { width, height } = element.getBoundingClientRect();
  for (const child of element.children) {
    const childRect = child.getBoundingClientRect();
    if (
      Math.abs(childRect.width - width) < 1 &&
      Math.abs(childRect.height - height) < 1
    ) {
      return child;
    }
  }
  return null;
};

const findLiftTarget = (popupEl) => {
  if (popupEl.matches(TARGET_SELECTOR)) {
    return popupEl;
  }
  return popupEl.querySelector(TARGET_SELECTOR);
};

// The node leaving on a close. What was lifted is normally still there (a
// popup throwing its content away does so once its exit has played, see
// popup_content_mount.js); the popup stands in when it is not.
const resolveLiftTarget = (popupEl) => {
  return findLiftTarget(popupEl) || popupEl;
};

// Calls `callback` with the lift target once one is in the popup, or with
// null once TARGET_WAIT_MS have passed without one. Returns how to stop
// waiting.
const whenLiftTargetAppears = (popupEl, callback) => {
  const observer = new MutationObserver(() => {
    const target = findLiftTarget(popupEl);
    if (!target) {
      return;
    }
    stop();
    callback(target);
  });
  observer.observe(popupEl, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-lift"],
  });
  const timeout = setTimeout(() => {
    stop();
    callback(null);
  }, TARGET_WAIT_MS);
  const stop = () => {
    observer.disconnect();
    clearTimeout(timeout);
  };
  return stop;
};

// Calls `callback` with the anchor once `resolveAnchor` finds it in the
// document, or with null past LANDING_WAIT_MS — or when stopped, since the
// transition's update is waiting on it. Returns how to stop.
const whenAnchorAppears = (resolveAnchor, callback) => {
  const observer = new MutationObserver(() => {
    const anchorElement = resolveAnchor();
    if (anchorElement?.isConnected) {
      stop(anchorElement);
    }
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["id"],
  });
  const timeout = setTimeout(() => {
    stop(null);
  }, LANDING_WAIT_MS);
  let stopped = false;
  const stop = (anchorElement = null) => {
    if (stopped) {
      return;
    }
    stopped = true;
    observer.disconnect();
    clearTimeout(timeout);
    callback(anchorElement);
  };
  return () => {
    stop(null);
  };
};

const ignore = () => {};

// The rooms below are in viewport coordinates, and bounded by the viewport on
// a side nothing else bounds: the clip slides from one end's room to the
// other's (see animateMovingBox), and a side open to infinity at one end would
// only reach the other end's edge on the last frame.
const measureViewport = () => {
  return {
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
    left: 0,
  };
};

// The room the fixed bars leave in the viewport.
const measureRoomBetweenBars = () => {
  const room = measureViewport();
  for (const bar of document.querySelectorAll(FIXED_BAR_SELECTOR)) {
    const rect = bar.getBoundingClientRect();
    const area = bar.getAttribute("data-area");
    if (area === "top" && rect.bottom > room.top) {
      room.top = rect.bottom;
    } else if (area === "bottom" && rect.top < room.bottom) {
      room.bottom = rect.top;
    } else if (area === "left" && rect.right > room.left) {
      room.left = rect.right;
    } else if (area === "right" && rect.left < room.right) {
      room.right = rect.left;
    }
  }
  return room;
};

// Where `element` shows. Its picture is drawn on its own, above everything and
// outside the boxes clipping it in the page, so what hides part of it there is
// given back to the picture: the overflow of each ancestor it is placed in (a
// scroller, a local dialog's frame, the popup holding it), and for a box under
// the bars the bars painted over it. Nothing around the top layer clips what
// is in it, and the bars are under it; a box in a bar is painted with it, not
// under it. A box scrolled out of its scroller's view gets a room it is not
// in: hidden at that end, it is hidden in its picture too, and comes out from
// behind that edge on the way.
const measureVisibleRoom = (element, roomBetweenBars) => {
  const topLayerElement = element.closest(TOP_LAYER_SELECTOR);
  const underTheBars = !topLayerElement && !element.closest(FIXED_BAR_SELECTOR);
  const room = underTheBars ? { ...roomBetweenBars } : measureViewport();
  let position = getComputedStyle(element).position;
  let child = element;
  while (child !== topLayerElement) {
    const ancestor = child.parentElement;
    // Their overflow is the viewport's, or clips at the document's whole size:
    // nothing that hides a box.
    if (
      !ancestor ||
      ancestor === document.body ||
      ancestor === document.documentElement
    ) {
      break;
    }
    child = ancestor;
    const style = getComputedStyle(ancestor);
    // No box of its own: it neither clips nor places anything.
    if (style.display === "contents") {
      continue;
    }
    if (!placesBox(style, position)) {
      continue;
    }
    position = style.position;
    cutRoomToOverflow(room, ancestor, style);
  }
  return room;
};

// Whether a box positioned `position` is placed in the element of `style`, or
// in a box inside it, so that this element's overflow clips it: an absolute
// box escapes the static ancestors up to the positioned one it is placed
// against, a fixed box every ancestor up to one framing fixed boxes.
const placesBox = (style, position) => {
  if (position === "absolute") {
    return style.position !== "static" || framesFixedBoxes(style);
  }
  if (position === "fixed") {
    return framesFixedBoxes(style);
  }
  return true;
};

// What makes an element the frame of the fixed boxes inside it, the viewport
// being their frame otherwise: a transform, a filter, a containment.
const FIXED_FRAME_PROPERTIES = [
  "transform",
  "translate",
  "rotate",
  "scale",
  "perspective",
  "filter",
];
const framesFixedBoxes = (style) => {
  for (const property of FIXED_FRAME_PROPERTIES) {
    if (style[property] !== "none") {
      return true;
    }
  }
  return (
    /paint|layout|strict|content/.test(style.contain) ||
    /transform|perspective|filter/.test(style.willChange)
  );
};

// Cuts `room` to the padding box of `element` on each axis its overflow clips:
// what it holds shows there, its border and scrollbars stay outside. An inline
// box clips nothing, overflow not applying to it.
const cutRoomToOverflow = (room, element, style) => {
  const { overflowX, overflowY } = style;
  if (style.display === "inline") {
    return;
  }
  if (overflowX === "visible" && overflowY === "visible") {
    return;
  }
  const rect = element.getBoundingClientRect();
  const left = rect.left + element.clientLeft;
  const top = rect.top + element.clientTop;
  if (overflowY !== "visible") {
    const bottom = top + element.clientHeight;
    if (top > room.top) {
      room.top = top;
    }
    if (bottom < room.bottom) {
      room.bottom = bottom;
    }
  }
  if (overflowX !== "visible") {
    const right = left + element.clientWidth;
    if (left > room.left) {
      room.left = left;
    }
    if (right < room.right) {
      room.right = right;
    }
  }
};

// What the moving picture is told on top of the browser's own morph, from one
// end of the movement to the other, on the group's own clock: its corners,
// from those of the box it leaves to those of the box it arrives on; and its
// clip, from where the box it leaves shows to where the box it arrives on
// shows (measureVisibleRoom). The clip is written in the moving box's own
// coordinates, and the box goes from one rectangle to the other along the
// browser's own easing: each inset is an affine function of that progress, so
// two keyframes with the group's timing follow the box exactly, the room
// itself sliding from one end's to the other's, and a negative inset — the box
// clear of that edge — clips nothing.
// The easing is the one on the group's keyframes: a CSS animation carries it
// there, and the animation's own timing reads linear.
const animateMovingBox = ({
  cornersFrom,
  cornersTo,
  roomFrom,
  roomTo,
  boxFrom,
  boxTo,
}) => {
  const groupAnimation = document
    .getAnimations()
    .find(
      (animation) =>
        animation.effect?.pseudoElement === `::view-transition-group(${NAME})`,
    );
  if (!groupAnimation) {
    return;
  }
  const { duration } = groupAnimation.effect.getTiming();
  const [firstKeyframe] = groupAnimation.effect.getKeyframes();
  const easing = firstKeyframe?.easing || "ease";
  const from = {
    borderRadius: cornersFrom,
    clipPath: insetToRoom(roomFrom, boxFrom),
    easing,
  };
  const to = {
    borderRadius: cornersTo,
    clipPath: insetToRoom(roomTo, boxTo),
  };
  boxAnimationInProgress?.cancel();
  boxAnimationInProgress = document.documentElement.animate([from, to], {
    duration,
    fill: "both",
    pseudoElement: `::view-transition-image-pair(${NAME})`,
  });
};

// Whether both pictures fit the moving box from one end to the other. The
// box's clip (dialog.jsx) is its edge for a picture larger than the box: what
// a card gaining room uncovers, what a scene shows past the band cut from it.
// Under "box" each picture keeps its own size, so both fit only when the two
// boxes are the same size; under "scene" both are drawn as wide as the box,
// so they fit when the two boxes have the same aspect ratio — each picture,
// drawn at the other box's width, is then that box's height, and where the
// band was cut moves neither.
// A picture's ink past its own box (a halo, a shadow) is not content the clip
// is there to cut, so when they fit, the clip is lifted.
const picturesFitTheBox = (lift, boxFrom, boxTo) => {
  if (lift === "scene") {
    const heightFromAtWidthTo = (boxTo.width * boxFrom.height) / boxFrom.width;
    const heightToAtWidthFrom = (boxFrom.width * boxTo.height) / boxTo.width;
    return (
      Math.abs(heightFromAtWidthTo - boxTo.height) < 1 &&
      Math.abs(heightToAtWidthFrom - boxFrom.height) < 1
    );
  }
  return (
    Math.abs(boxFrom.width - boxTo.width) < 1 &&
    Math.abs(boxFrom.height - boxTo.height) < 1
  );
};

const insetToRoom = (room, box) =>
  `inset(${room.top - box.top}px ${box.right - room.right}px ${box.bottom - room.bottom}px ${room.left - box.left}px)`;

// Wears the movement's name, and gives back whatever the element had written
// inline of its own once the movement is over.
const wearLiftName = (element) => {
  const nameBefore = element.style.getPropertyValue(NAME_PROPERTY);
  element.style.setProperty(NAME_PROPERTY, NAME);
  return () => {
    if (nameBefore) {
      element.style.setProperty(NAME_PROPERTY, nameBefore);
      return;
    }
    element.style.removeProperty(NAME_PROPERTY);
  };
};

// Asked again a microtask later rather than told at once: a movement is also
// released by the one replacing it, which takes the page over in the same run
// of code, and that one has to be waited out as well.
const callLiftOverCallbacks = () => {
  if (liftOverCallbackSet.size === 0) {
    return;
  }
  const callbacks = [...liftOverCallbackSet];
  liftOverCallbackSet.clear();
  queueMicrotask(() => {
    for (const callback of callbacks) {
      afterPopupLift(callback);
    }
  });
};
