/**
 * The carrying interactions: `move`, `reorder`, `land`, `toss`, `leave` (what a
 * release means), `moving` and `carrying` (told on every frame), `grab`,
 * `release`, `settle` and `refuse` (the moments). What each means to an
 * application, its `event.detail` and its attributes: docs/drag_interactions.md.
 *
 * One detector for all of them: it is one press and one carry, and something has
 * to arbitrate what letting go of it means. The gesture itself is
 * `startDragTo`'s, in @jsenv/dom (the copy, the drop hint, the places, the throw,
 * the way back); this file says which elements are the items, how they are named,
 * and what a release is answered with.
 *
 * Choices that are easy to undo by mistake:
 *
 * - The outcome is waited on, the moments are not. `moving` and `carrying` would
 *   be a frame late if they were.
 * - `refuse` walks no axis, so what travels or pans around a locked element still
 *   answers a press on it: a dead zone the size of the object would be wrong most
 *   of the time.
 * - What would refuse the release (the control's gate, the network policy) is
 *   asked where the grab would be acquired. Asked at the release, the hand
 *   carries the thing across the board before being told it was never free to go.
 * - A `reorder` or a `land` let go of while another is being answered among the
 *   same places waits its turn (see answerInTurn), unless it is `optimistic`.
 * - An `optimistic` `reorder` is answered inside a view transition started here:
 *   what it draws is known (the item where its copy comes down), and so is when
 *   (at once). Elsewhere the transition is the application's: only it knows when
 *   it draws, and for a `land` which element the copy comes down on.
 * - An `optimistic` `land` reads the transition the answer started off the funnel
 *   `ensureDocumentStartViewTransition()` returns: the answer hands back its
 *   write, not its transition.
 * - `--navi-grab` hands over a press made elsewhere, and brings a copy or nothing:
 *   `move` and `moving` carry the element itself, which would leave its place just
 *   for being handed a press.
 */

import {
  findEvent,
  markDragSource,
  refuseDragTo,
  startDragTo,
} from "@jsenv/dom";

import {
  ensureDocumentStartViewTransition,
  peekLastViewTransition,
} from "../../transition/start_view_transition_polyfill.js";
import { defineInteractionDetector } from "./interaction_registry.js";
import {
  findControlRefusingWrites,
  sayControlRefusal,
  sayHeldByNetworkPolicy,
  sayRefusal,
} from "./interaction_refusal.js";

const MOVE = "move";
// The same carry, told while it happens instead of once it is over.
const MOVING = "moving";
// What an item is called in what it belongs to: a List's item by the name the
// list knows it by, which a run gives it whatever DOM id it wears (two lists of
// the same items in one document need two DOM ids per item), anything else by
// its DOM id.
const idOfItem = (itemElement) =>
  itemElement.getAttribute("navi-list-item-real") ?? itemElement.id;

// The carry of a copy, told while it happens.
const CARRYING = "carrying";
const REORDER = "reorder";
// "drop" is taken: it is the name of the platform's own drag-and-drop event, and
// an interaction is dispatched as an event of its own name — so anything listening
// for a file being dropped on the page would get this one and read it as such.
const LAND = "land";
const TOSS = "toss";
// Let go of away from every place — not a throw, which is judged on its speed.
const LEAVE = "leave";
// The moment the press stops being a press and becomes a hold on the object.
const GRAB = "grab";
// And the moment that hold ends, whatever it ended up meaning.
const RELEASE = "release";
// The moment that hold is not acquired, on something that would be carried and
// says no.
const REFUSE = "refuse";
// And the moment the carry is over: whatever was carried is at rest again.
const SETTLE = "settle";

// What makes an element a place something can land, written by the detector itself.
const REORDERABLE_ATTRIBUTE = "data-reorderable";
// The same for `land`, except the markup is what writes it: a place of a board is
// not the same thing as a piece of it (a zone receives without ever being
// carried).
const DROPPABLE_ATTRIBUTE = "data-droppable";
// What holds the places, when the carried element does not stand among them.
const DROP_CONTAINER_ATTRIBUTE = "data-drop-container";
// Which axes the drag walks: "x", "y" or "xy". Its default is not the same for
// every outcome — a list runs one way, and something being put somewhere goes
// wherever it is put.
const AXIS_ATTRIBUTE = "data-drag-axis";
// Which of those axes a press takes it by, when not all of them: a card pulled
// up out of a strip that scrolls sideways, then carried both ways. Said nothing,
// it is every axis the drag walks.
const INTENT_AXIS_ATTRIBUTE = "data-drag-intent-axis";
// How the items of a reordered list are laid out: "column", "row", or "wrap" for
// side by side over several lines. Said nothing, it is read from where the
// items stand.
const FLOW_ATTRIBUTE = "data-reorder-flow";
// "none": the scroll container stays where it is, whatever edge the hand
// reaches. Said nothing, it follows the hand.
const SCROLL_ATTRIBUTE = "data-drag-scroll";
const DELAY_ATTRIBUTE = "data-drag-delay";
const SLOP_ATTRIBUTE = "data-drag-slop";
const THRESHOLD_ATTRIBUTE = "data-drag-threshold";
const TOSS_DISTANCE_ATTRIBUTE = "data-toss-distance";
const TOSS_SPEED_ATTRIBUTE = "data-toss-speed";

defineInteractionDetector({
  name: "drag",
  claims: (type) =>
    type === MOVE ||
    type === MOVING ||
    type === REORDER ||
    type === LAND ||
    type === TOSS ||
    type === LEAVE ||
    type === CARRYING ||
    type === GRAB ||
    type === RELEASE ||
    type === REFUSE ||
    type === SETTLE,
  // The five outcomes and `moving` can be turned down; the moments cannot: a
  // moment is told, and there is nothing in it to refuse.
  refusable: (type) =>
    type === MOVE ||
    type === MOVING ||
    type === REORDER ||
    type === LAND ||
    type === TOSS ||
    type === LEAVE,
  // What an outcome rejects with is said here, on the element once it is home
  // (see sayRefusal).
  claimsRefusals: (type) =>
    type === MOVE ||
    type === REORDER ||
    type === LAND ||
    type === TOSS ||
    type === LEAVE,
  // The press is the beginning of the gesture, not an answer: nothing may read
  // it until it is known whether the hand is dragging or just pressing.
  disputesPress: true,
  setup: (
    element,
    trigger,
    {
      types,
      readConfig,
      isRefused,
      isDeclared,
      isHeldByNetworkPolicy,
      isOptimistic,
    },
  ) => {
    const canMove = types.includes(MOVE);
    const canMoving = types.includes(MOVING);
    const canReorder = types.includes(REORDER);
    const canLand = types.includes(LAND);
    const canToss = types.includes(TOSS);
    const canLeave = types.includes(LEAVE);
    if (
      !canMove &&
      !canMoving &&
      !canReorder &&
      !canLand &&
      !canToss &&
      !canLeave
    ) {
      // Only moments: there is no gesture for them to be told of, unless a surface
      // is declared here, whose grab and release are the same two words (see
      // interaction_surface.js). Its names are written out rather than imported:
      // what detectors know of each other must not become what order they are
      // registered in (see interactions.js).
      if (import.meta.dev && !isDeclared("pan") && !isDeclared("zoom")) {
        const moments = types.filter(
          (type) =>
            type === CARRYING ||
            type === GRAB ||
            type === RELEASE ||
            type === REFUSE ||
            type === SETTLE,
        );
        const them = moments.length === 1 ? "it" : "them";
        console.warn(
          `interactions: "${moments.join(`", "`)}" ${moments.length === 1 ? "is a moment of a drag, so it needs" : "are moments of a drag, so they need"} a drag to happen in. Declare ${them} beside "${MOVE}", "${MOVING}", "${REORDER}", "${LAND}", "${TOSS}" or "${LEAVE}".`,
        );
      }
      return undefined;
    }
    const tellsWhenGrabbed = types.includes(GRAB);
    const tellsWhenReleased = types.includes(RELEASE);
    const tellsWhenRefused = types.includes(REFUSE);
    const tellsWhenSettled = types.includes(SETTLE);
    const tellsWhileCarrying = types.includes(CARRYING);
    // `startDragTo` arbitrates the same conflicts and says so too, and that voice
    // is not heard from here: @jsenv/dom publishes one build with `import.meta.dev`
    // false, so nothing of its dev code exists for whoever consumes navi. What a
    // caller wrote is `interactions`, so this is also where the warning can name it.
    if (import.meta.dev && canMove && (canReorder || canLand || canToss)) {
      // The other three all carry a copy and put the original back — there is no
      // move anywhere in that gesture, so the element itself never travels.
      const other = canLand ? LAND : canReorder ? REORDER : TOSS;
      const instead =
        other === TOSS
          ? ` Something that moves in place AND goes away when dragged off its surface declares "${LEAVE}" beside "${MOVE}": a release outside the surface is what "${LEAVE}" answers, and it is not a throw.`
          : "";
      console.warn(
        `interactions: "${MOVE}" and "${other}" cannot both answer one release — "${MOVE}" leaves the element where the hand put it, "${other}" carries a copy and puts the original back. "${other}" wins here, so the element never travels.${instead}`,
      );
    }
    if (import.meta.dev && canMoving && (canReorder || canLand || canToss)) {
      const other = canLand ? LAND : canReorder ? REORDER : TOSS;
      console.warn(
        `interactions: "${MOVING}" tells the element ITSELF being carried, and "${other}" carries a copy while the original stays where it is — so there is nothing being moved to tell. "${other}" wins here.`,
      );
    }
    if (import.meta.dev && canReorder && canLand) {
      console.warn(
        `interactions: "reorder" and "land" cannot both answer one release — a release either takes a place between two items or comes down on one. "land" wins here.`,
      );
    }
    if (import.meta.dev) {
      for (const type of [MOVE, MOVING, TOSS, LEAVE]) {
        if (types.includes(type) && isOptimistic(type)) {
          console.warn(
            `interactions: "${type}" is declared optimistic, and only "${REORDER}" and "${LAND}" can be — they draw where the copy comes down and write after. "${type}" waits for its answer.`,
          );
        }
      }
    }
    // Read at setup rather than at the press: a container can say it, and it is
    // what the gesture is about rather than something it discovers.
    const itemFlow =
      element.closest(`[${FLOW_ATTRIBUTE}]`)?.getAttribute(FLOW_ATTRIBUTE) ||
      undefined;
    const axisHolder = element.closest(`[${AXIS_ATTRIBUTE}]`);
    const axes =
      axisHolder?.getAttribute(AXIS_ATTRIBUTE) ||
      // A list runs one way, and reordering walks it: down a column, along a
      // row, and both for a row that wraps, whose copy changes line. Anything
      // else goes wherever the hand takes it.
      (canReorder && !canLand && !canToss && !canLeave
        ? itemFlow === "row"
          ? "x"
          : itemFlow === "wrap"
            ? "xy"
            : "y"
        : "xy");
    const intentAxis =
      element
        .closest(`[${INTENT_AXIS_ATTRIBUTE}]`)
        ?.getAttribute(INTENT_AXIS_ATTRIBUTE) || axes;
    // Where the places are, read at setup for the same reason as the axes: they
    // are what the gesture is about, and it is what holds the two sides of it
    // that says them.
    const dropContainer = element.closest(`[${DROP_CONTAINER_ATTRIBUTE}]`);
    // What a `leave` is outside of when nothing is a place: the surface the
    // element stands in. Looked for above the parent — the element itself may be
    // a place of its own (a piece that receives), which is not what it is inside.
    const outsideOf =
      element.parentElement.closest(`[${DROPPABLE_ATTRIBUTE}]`) || undefined;
    if (import.meta.dev && canLeave && !canLand && !canReorder && !outsideOf) {
      console.warn(
        `interactions: "${LEAVE}" is judged against the surface this element stands in, and nothing above it is marked ${DROPPABLE_ATTRIBUTE} — so it is judged against what can be seen of the scroll container, which on a page is the window. Mark the surface it leaves.`,
        element,
      );
    }

    if (canReorder) {
      element.setAttribute(REORDERABLE_ATTRIBUTE, "");
    }
    // What @jsenv/dom puts on a drag source: the axes a press takes it by,
    // written in the DOM for whoever else answers this press, no iOS callout, and
    // the touch left to the scroll until the press becomes a grab. Once taken, the
    // copy walks `axes`.
    const unmarkDragSource = markDragSource(element, intentAxis);

    // What a release can mean, which is not all of what was declared: the moments
    // and `moving` are not outcomes, and the gesture must not read them as ones.
    const effects = types.filter(
      (type) =>
        type === MOVE ||
        type === REORDER ||
        type === LAND ||
        type === TOSS ||
        type === LEAVE,
    );
    // And what the element saying no is about: the carry, whether it is told at
    // the release or all along.
    const carries = canMoving ? [...effects, MOVING] : effects;
    // Whether what travels is a copy — the element itself stays for `move` and
    // `moving`, and for a `leave` beside either.
    const carriesCopy =
      canReorder || canLand || canToss || (canLeave && !canMove && !canMoving);
    if (import.meta.dev && tellsWhileCarrying && !carriesCopy) {
      console.warn(
        `interactions: "${CARRYING}" tells a copy being carried, and "${canMoving ? MOVING : MOVE}" carries the element itself — there is no copy to tell. What follows the element itself is "${MOVING}".`,
      );
    }

    // Whether there is anywhere to land, asked at the first release rather than
    // here or at the press: the places are drawn by whatever renders them, which
    // at setup may not have happened yet, and a place shown only while something
    // is carried (a bin) is drawn by the grab.
    let placesLookedFor = false;
    // The same for how the items are laid out.
    let flowLookedAt = false;

    // The carry itself, from a press on the element or from one handed over.
    // `causeEvent` is what the interactions are chained to: the press, or the
    // request that handed it over — which reaches back to the press through
    // its own chain, and says how it got here as well.
    const carry = (pressEvent, causeEvent, { handedOver } = {}) => {
      if (import.meta.dev && canReorder && !canLand && !flowLookedAt) {
        flowLookedAt = true;
        warnAboutItemsOnALine(element, { itemFlow, axes, canLeave });
      }
      const tellSettled = (outcome, refused) => {
        if (tellsWhenSettled) {
          trigger(SETTLE, causeEvent, {
            id: idOfItem(element),
            outcome,
            refused,
          });
        }
      };
      // Nothing answered it (its event was prevented, its control refuses):
      // refused without a word.
      const askOutcome = (type, detail) =>
        trigger(type, causeEvent, detail) || Promise.reject();
      // The write of the last optimistic answer of this carry, which goes on
      // once the carry is over: `settle` and a refusal wait for it.
      let optimisticWrite = null;
      // The answer of this carry still waiting its turn (see answerInTurn).
      let waitingAnswer = null;
      // The one that had its turn and is not in yet. The application may draw it
      // only then: until it has, where the element stands says nothing of where it
      // is going.
      let answerOut = null;
      // A `reorder` or a `land` declared optimistic: the carry holds its copy for
      // the drawing only, and the answer's promise (the write) is followed on its
      // own.
      // `onOwnPlace`: let go of where the element stands, which is told only while
      // an answer is out. `ownToId` is the `toId` of that place for a reorder; for
      // a land, `findPlaceAgain` reads the place under the copy once its turn has
      // come (see onLand in @jsenv/dom).
      const answer = (
        type,
        detail,
        { onOwnPlace, ownToId, findPlaceAgain },
      ) => {
        if (onOwnPlace || !isOptimistic(type, detail)) {
          const { toId } = detail;
          const answerBefore = answerOut;
          if (
            type === REORDER &&
            onOwnPlace &&
            answerBefore &&
            answerBefore.toId === toId
          ) {
            // Let go of where that answer sent it, and where it is drawn already:
            // nothing more to ask, only to hear how it ends.
            detail.syncCloneWithDropTarget(element);
            return answerBefore.pending;
          }
          const thisAnswer = {};
          waitingAnswer = thisAnswer;
          const runAnswer = ({ hasWaited }) => {
            if (waitingAnswer !== thisAnswer || !element.isConnected) {
              // The copy was taken back in hand, or the element went away,
              // before its turn came.
              return null;
            }
            waitingAnswer = null;
            let detailNow = detail;
            if (type === LAND && (hasWaited || onOwnPlace)) {
              const placeNow = findPlaceAgain();
              if (!placeNow) {
                // It stands there.
                return null;
              }
              if (onOwnPlace && answerBefore && answerBefore.refused) {
                // It was drawn there by that answer alone: let go of there again,
                // it is what was refused.
                return Promise.reject(answerBefore.error);
              }
              detailNow = { ...detail, ...placeNow };
            }
            if (
              type === REORDER &&
              answerBefore &&
              answerBefore.refused &&
              answerBefore.toId !== toId &&
              answerBefore.ownToId === toId
            ) {
              // Put back where that answer took it from, and refused it stands
              // there.
              return null;
            }
            const pending = askOutcome(type, detailNow);
            followAnswerOut(pending, { toId, ownToId });
            return pending;
          };
          return answerInTurn(
            dropContainer || element.parentElement,
            runAnswer,
          );
        }
        const ask = () => askOutcome(type, detail);
        const answered =
          type === REORDER
            ? answerInViewTransition(ask, detail.syncCloneWithDropTarget)
            : answerStartingViewTransition(ask);
        const { pending, drawn } = answered;
        const write = {
          settled: false,
          refused: false,
          error: undefined,
          carryOver: false,
          outcome: type,
        };
        optimisticWrite = write;
        markOptimistic(element);
        const writeSettled = () => {
          write.settled = true;
          unmarkOptimistic(element);
          if (write.carryOver) {
            if (write.refused) {
              sayRefusalOnceShown(element, write.error);
            }
            tellSettled(write.outcome, write.refused);
            return;
          }
          if (write !== optimisticWrite && write.refused) {
            // A copy taken back in hand answered again meanwhile: that answer
            // ends the carry, and this refusal has only its words left to say.
            sayRefusalOnceShown(element, write.error);
          }
        };
        pending.then(writeSettled, (error) => {
          write.refused = true;
          write.error = error;
          writeSettled();
        });
        // Refused before the drawing is over, the copy goes home with the
        // refusal, as any refused carry's does.
        return new Promise((resolve, reject) => {
          drawn.then(resolve);
          pending.catch(reject);
        });
      };
      const followAnswerOut = (pending, { toId, ownToId }) => {
        const thisAnswerOut = {
          pending,
          toId,
          ownToId,
          refused: false,
          error: undefined,
        };
        answerOut = thisAnswerOut;
        pending
          .catch((error) => {
            thisAnswerOut.refused = true;
            thisAnswerOut.error = error;
          })
          .then(() => afterFrames(2))
          .then(() => {
            if (answerOut === thisAnswerOut) {
              answerOut = null;
            }
          });
      };
      // What this element says a release can mean. The gesture then runs only what
      // those need — no copy for a move, no drop hint for something that can only
      // be thrown away.
      startDragTo(pressEvent, effects, {
        draggedElement: element,
        handedOver,
        // Nothing to land on when nothing reorders.
        itemSelector: canLand
          ? `[${DROPPABLE_ATTRIBUTE}]`
          : canReorder
            ? `[${REORDERABLE_ATTRIBUTE}]`
            : undefined,
        containerElement: dropContainer || undefined,
        outsideOf,
        itemFlow,
        getItemId: idOfItem,
        direction: { x: axes.includes("x"), y: axes.includes("y") },
        // A thing that is put somewhere stays inside what one can SEE of its
        // container ("scrollport", not "scroll": the scrollable area can be far
        // larger than the box). `data-drag-free` lifts that, and so do a named
        // container of places, which are somewhere else by construction, and
        // "leave", which has to be able to get outside. Left alone for a throw,
        // which frees the area on its own.
        areaConstraint:
          dropContainer || element.closest(`[data-drag-free]`) || canLeave
            ? "none"
            : canMove || canMoving
              ? "scrollport"
              : undefined,
        // Apart from where it may go: a board whose places are all on screen and
        // whose way out lies past its edge must not scroll under a hand reaching
        // for it.
        autoScroll: !element.closest(`[${SCROLL_ATTRIBUTE}="none"]`),
        threshold: readConfig(THRESHOLD_ATTRIBUTE, undefined),
        longPressDelay: readConfig(DELAY_ATTRIBUTE, undefined),
        longPressSlop: readConfig(SLOP_ATTRIBUTE, undefined),
        tossDistance: readConfig(TOSS_DISTANCE_ATTRIBUTE, undefined),
        tossSpeed: readConfig(TOSS_SPEED_ATTRIBUTE, undefined),
        // Told from here rather than from the press that led to it: a finger holds
        // still, a mouse travels a few pixels, and it is the same instant, the
        // object is held. Nothing is done with what comes back.
        onDragStart: (gestureInfo, { copy } = {}) => {
          waitingAnswer = null;
          if (tellsWhenGrabbed) {
            trigger(GRAB, causeEvent, {
              pointerType: pressEvent.pointerType,
              gestureInfo,
              copy,
            });
          }
        },
        // Told before the outcome below is answered, whatever the hold ended up
        // meaning. Nothing is done with what comes back either.
        onRelease: ({ gestureInfo, x, y, outcome }) => {
          if (import.meta.dev && canLand && !placesLookedFor) {
            placesLookedFor = true;
            warnWhenNothingToLandOn(element, dropContainer, canLeave);
          }
          // A release of its own, whatever an earlier one of this carry left
          // writing (a copy taken back in hand on its way home).
          optimisticWrite = null;
          if (tellsWhenReleased) {
            trigger(RELEASE, causeEvent, {
              id: idOfItem(element),
              dx: x,
              dy: y,
              velocityX: gestureInfo.velocityX,
              velocityY: gestureInfo.velocityY,
              outcome,
            });
          }
        },
        // Handed straight back in every case: what `trigger` returns is a
        // promise while the answer is still going, which is what the gesture waits
        // on before it lets go of what it carries.
        onReorder: (fromId, toId, syncCloneWithDropTarget, { ownToId }) =>
          answer(
            REORDER,
            { fromId, toId, syncCloneWithDropTarget },
            { onOwnPlace: toId === ownToId, ownToId },
          ),
        isAnswerOut: () => answerOut !== null,
        onLand: (detail, { onOwnPlace, findPlaceAgain }) =>
          answer(LAND, detail, { onOwnPlace, findPlaceAgain }),
        // Over: what an answer refused with is said now that the thing stands
        // where it was, and the moment is told — or, for an optimistic answer
        // still writing, once the write is in.
        onCarryEnd: ({ outcome, refused, error }) => {
          if (refused) {
            sayRefusal(element, error);
            tellSettled(outcome, refused);
            return;
          }
          const write = optimisticWrite;
          if (write && !write.settled) {
            write.carryOver = true;
            return;
          }
          if (write?.refused) {
            // Refused between the end of the drawing and the end of the carry.
            sayRefusal(element, write.error);
            tellSettled(outcome, true);
            return;
          }
          tellSettled(outcome, false);
        },
        onToss: ({ gestureInfo }) =>
          askOutcome(TOSS, {
            id: idOfItem(element),
            velocity: gestureInfo.velocity,
            dx: gestureInfo.layout.xDelta,
            dy: gestureInfo.layout.yDelta,
          }),
        onLeave: ({ x, y }) =>
          askOutcome(LEAVE, { id: idOfItem(element), dx: x, dy: y }),
        onMove: ({ gestureInfo, x, y }) =>
          askOutcome(MOVE, {
            dx: x,
            dy: y,
            velocityX: gestureInfo.velocityX,
            velocityY: gestureInfo.velocityY,
          }),
        // Every frame, and nothing is waited on: the caller is drawing, and a
        // draw that has to be awaited before the next frame is one frame late.
        onCarrying:
          tellsWhileCarrying && carriesCopy
            ? ({ copy, x, y, rect, toId }) => {
                trigger(CARRYING, causeEvent, {
                  id: idOfItem(element),
                  copy,
                  x,
                  y,
                  rect,
                  toId,
                });
              }
            : undefined,
        onMoving: canMoving
          ? ({ gestureInfo, x, y }) => {
              trigger(MOVING, causeEvent, {
                dx: x,
                dy: y,
                velocityX: gestureInfo.velocityX,
                velocityY: gestureInfo.velocityY,
              });
            }
          : undefined,
      });
    };

    // Why this carry cannot happen, or null when it can. Asked at every press
    // and never once: a thing is locked and unlocked while its listeners stay
    // where they are. One of them saying no is enough: the element is carried or
    // it is not. The answer is how the refusal is said, given the event it
    // answers.
    const readRefusal = () => {
      if (carries.some(isRefused)) {
        return (refusalEvent, pointerType) => {
          if (tellsWhenRefused) {
            trigger(REFUSE, refusalEvent, { pointerType });
          }
        };
      }
      // The gate every outcome goes through, asked now rather than at the
      // release: what it would refuse then, it refuses before anything moves.
      // No `refuse` is told, since that callback would be one more
      // interaction the gate refuses.
      const controlHost = findControlRefusingWrites(element);
      if (controlHost) {
        return (refusalEvent) => {
          sayControlRefusal(controlHost, refusalEvent, carries[0]);
        };
      }
      if (carries.some(isHeldByNetworkPolicy)) {
        return (refusalEvent, pointerType) => {
          sayHeldByNetworkPolicy(element);
          if (tellsWhenRefused) {
            trigger(REFUSE, refusalEvent, { pointerType });
          }
        };
      }
      return null;
    };

    const onPointerDown = (pointerDownEvent) => {
      const sayRefused = readRefusal();
      if (sayRefused) {
        refuseDragTo(pointerDownEvent, {
          draggedElement: element,
          threshold: readConfig(THRESHOLD_ATTRIBUTE, undefined),
          longPressDelay: readConfig(DELAY_ATTRIBUTE, undefined),
          longPressSlop: readConfig(SLOP_ATTRIBUTE, undefined),
          // Said where the grab would have come: up to there the gesture could
          // still have been anything. Who keeps the press meanwhile is
          // refuseDragTo's to say.
          onRefuse: () => {
            sayRefused(pointerDownEvent, pointerDownEvent.pointerType);
          },
        });
        return;
      }
      carry(pointerDownEvent, pointerDownEvent);
    };
    element.addEventListener("pointerdown", onPointerDown);

    // A press made somewhere else, handed to this element (see --navi-grab in
    // commands.js). What opened without a press — a key, a right click — has
    // none to hand over, and nothing happens.
    const onRequestGrab = (requestEvent) => {
      const pressEvent = findEvent(requestEvent, "pointerdown");
      if (!pressEvent) {
        return;
      }
      const sayRefused = readRefusal();
      if (sayRefused) {
        sayRefused(requestEvent, pressEvent.pointerType);
        return;
      }
      if (!carriesCopy) {
        if (import.meta.dev) {
          console.warn(
            `interactions: a press handed over (--navi-grab) brings a copy to the hand, and "${canMoving ? MOVING : MOVE}" carries the element itself — it would leave its place just by being handed the press. Nothing is carried.`,
            element,
          );
        }
        return;
      }
      carry(pressEvent, requestEvent, { handedOver: true });
    };
    element.addEventListener("navi_request_grab", onRequestGrab);

    return () => {
      element.removeAttribute(REORDERABLE_ATTRIBUTE);
      unmarkDragSource();
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("navi_request_grab", onRequestGrab);
    };
  },
});

// A `reorder` or a `land` whose copy is held for the whole answer waits for the
// ones let go of before it among the same places. Until an answer is in, the
// application may not have drawn it, and the next one would start from the state
// of before. And what it drew is hidden under a copy that stays where it came
// down: drawn again, the item would leave a hole at its new place.
const lastAnswerMap = new WeakMap(); // WeakMap<containerElement, Promise>
const answerInTurn = (containerElement, runAnswer) => {
  const previousAnswer = lastAnswerMap.get(containerElement);
  const pending = previousAnswer
    ? previousAnswer.then(() => runAnswer({ hasWaited: true }))
    : runAnswer({ hasWaited: false });
  if (!pending) {
    return pending;
  }
  // Two frames past the answer: what it wrote is rendered, and its copy gone.
  const answered = pending.then(NOOP, NOOP).then(() => afterFrames(2));
  lastAnswerMap.set(containerElement, answered);
  answered.then(() => {
    if (lastAnswerMap.get(containerElement) === answered) {
      lastAnswerMap.delete(containerElement);
    }
  });
  return pending;
};

// An optimistic answer: `pending` is its write, `drawn` settles once what it
// shows is on screen.
const answerInViewTransition = (ask, syncCloneWithDropTarget) => {
  const startViewTransition = ensureDocumentStartViewTransition();
  let drawn;
  const pending = new Promise((resolve, reject) => {
    const viewTransition = startViewTransition(() => {
      const transitionBefore = peekLastViewTransition();
      syncCloneWithDropTarget();
      try {
        resolve(ask());
      } catch (e) {
        reject(e);
        return;
      }
      if (import.meta.dev && peekLastViewTransition() !== transitionBefore) {
        console.warn(
          `interactions: an optimistic "${REORDER}" is answered inside a view transition navi started, and the answer started another one, which skips it. Write the new order straight away.`,
        );
      }
    });
    drawn = viewTransition.finished.then(NOOP, NOOP);
  });
  return { pending, drawn };
};
const answerStartingViewTransition = (ask) => {
  const transitionBefore = peekLastViewTransition();
  const pending = ask();
  // Started while the answer ran, before its first await: what it drew with.
  const transitionAfter = peekLastViewTransition();
  const drawn =
    transitionAfter === transitionBefore
      ? afterFrames(2)
      : transitionAfter.finished.then(NOOP, NOOP);
  return { pending, drawn };
};

const itemsOnALineWarnedSet = new WeakSet(); // of containers
const warnAboutItemsOnALine = (element, { itemFlow, axes, canLeave }) => {
  const container = element.parentElement;
  if (!container || itemsOnALineWarnedSet.has(container)) {
    return;
  }
  const onALine =
    itemFlow === undefined
      ? standsBesideAnotherItem(element, container)
      : itemFlow !== "column";
  if (!onALine) {
    return;
  }
  if (!axes.includes("x")) {
    itemsOnALineWarnedSet.add(container);
    console.warn(
      `interactions: "${REORDER}" on items side by side, and the copy only walks "${axes}": it cannot follow the hand sideways. Write ${FLOW_ATTRIBUTE}="row" on what holds them, or "wrap" when they take several lines.`,
      container,
    );
  }
  if (canLeave) {
    itemsOnALineWarnedSet.add(container);
    console.warn(
      `interactions: "${LEAVE}" never answers beside "${REORDER}" on items side by side: wherever the copy is let go of, one of their places is the nearest. "${TOSS}" is what takes an item away from a row or a grid.`,
      container,
    );
  }
};
const standsBesideAnotherItem = (element, container) => {
  const rect = element.getBoundingClientRect();
  for (const item of container.children) {
    if (item === element || !item.hasAttribute(REORDERABLE_ATTRIBUTE)) {
      continue;
    }
    const itemRect = item.getBoundingClientRect();
    const itemMiddle = itemRect.top + itemRect.height / 2;
    if (
      itemRect.height > 0 &&
      itemMiddle > rect.top &&
      itemMiddle < rect.bottom
    ) {
      return true;
    }
  }
  return false;
};

const DRAG_CLONE_SELECTOR = "[navi-drag-clone-wrapper]";
// A place is looked for INSIDE the container and nowhere else, so the surface a
// piece already stands on is not one of them — a search never finds what it starts
// from. Nothing then happens at all, and beside `leave` it is worse than nothing:
// every release is away from every place, so every release is a leave.
const warnWhenNothingToLandOn = (element, dropContainer, canLeave) => {
  const container = dropContainer || element.parentElement;
  if (!container) {
    return;
  }
  for (const droppable of container.querySelectorAll(
    `[${DROPPABLE_ATTRIBUTE}]`,
  )) {
    // The copy in hand is a clone of the element, attributes included, and it
    // stands among the places until the answer is over.
    if (droppable !== element && !droppable.closest(DRAG_CLONE_SELECTOR)) {
      return;
    }
  }
  const consequence = canLeave
    ? ` Every release is then away from every place, which "${LEAVE}" answers.`
    : " Nothing answers a release.";
  const droppableAround = element.parentElement?.closest(
    `[${DROPPABLE_ATTRIBUTE}]`,
  );
  if (droppableAround) {
    console.warn(
      `interactions: "${LAND}" has nowhere to land — this element sits INSIDE the only place there is, and places are looked for inside ${dropContainer ? `the [${DROP_CONTAINER_ATTRIBUTE}]` : `the element's parent`}, never above it.${consequence} Put ${DROP_CONTAINER_ATTRIBUTE} on an ancestor of both, so the surface is among the places rather than around them.`,
      droppableAround,
    );
    return;
  }
  console.warn(
    `interactions: "${LAND}" has nowhere to land — nothing marked ${DROPPABLE_ATTRIBUTE} is inside ${dropContainer ? `the [${DROP_CONTAINER_ATTRIBUTE}]` : `the element's parent`}, which is where the places are looked for.${consequence} Mark them, and when they are not siblings of this element put ${DROP_CONTAINER_ATTRIBUTE} on an ancestor of both.`,
    container,
  );
};

const NOOP = () => {};

const afterFrames = (count) =>
  new Promise((resolve) => {
    const next = (remaining) => {
      if (remaining === 0) {
        resolve();
        return;
      }
      requestAnimationFrame(() => next(remaining - 1));
    };
    next(count);
  });

// The element wears it for as long as one of its optimistic writes is out:
// two carries answered in a row each leave theirs going.
const optimisticWriteCountMap = new WeakMap();
const markOptimistic = (element) => {
  const count = optimisticWriteCountMap.get(element) || 0;
  optimisticWriteCountMap.set(element, count + 1);
  element.setAttribute("data-optimistic", "");
};
const unmarkOptimistic = (element) => {
  const count = optimisticWriteCountMap.get(element) - 1;
  optimisticWriteCountMap.set(element, count);
  if (count === 0) {
    element.removeAttribute("data-optimistic");
  }
};

// A write refused once its carry is over is said where the element stands —
// after the carry that holds it again, if the hand took it meanwhile: hidden
// under its copy, it is nowhere to point at.
const sayRefusalOnceShown = (element, error) => {
  if (!element.hasAttribute("navi-drag-clone-source")) {
    sayRefusal(element, error);
    return;
  }
  const observer = new MutationObserver(() => {
    if (element.hasAttribute("navi-drag-clone-source")) {
      return;
    }
    observer.disconnect();
    sayRefusal(element, error);
  });
  observer.observe(element, {
    attributes: true,
    attributeFilter: ["navi-drag-clone-source"],
  });
};
