/**
 * `move`, `reorder`, `land`, `toss`, `leave` — one grab, and what letting go of
 * it means.
 *
 * All five are the same gesture: the element is picked up and carried. What
 * differs is the answer at the release, so one detector reads them all — it is one
 * press, and something has to arbitrate it.
 *
 *   interactions={{ reorder: moveBefore, toss: remove }}
 *   interactions={{ land: swapPlaces }}
 *   interactions={{ move: remember, leave: remove }}
 *
 * `toss` and `leave` each combine with `reorder` and with `land`: a task dragged
 * onto another changes places, the same task thrown far and fast is gotten rid
 * of, a marker let go of off its plan is removed. `leave` combines with `move` as
 * well. `move`, `reorder` and `land` do not combine with each other — an element
 * either goes where it is put, takes a place in a list, or comes down on a place,
 * and no two of those answers can both be true of one release.
 *
 * `move` carries the element ITSELF and leaves it where it was put; the others
 * carry a copy and put the original back. That is the same difference said in
 * layout terms: something moved has a new place of its own, something reordered
 * had its place taken by the list. Where that place is KEPT is the answer's:
 * an application that redraws the element from state while answering (a new
 * `left`/`top`) owns the position from then on, and the drag's own translate
 * goes; one that draws nothing leaves it to the element, where it is baked in.
 *
 * `reorder` VS `land`: both come down on an item, and what separates them is what
 * a place IS. A row of a list is a place BETWEEN two others — free by construction,
 * so the answer is an insertion, and putting a row back where it already was is a
 * no-op. A place of a board is a place of its own, which may already be taken — so
 * nothing is inserted, nothing is a no-op, and the answer is simply "this one came
 * down on that one". What that means is the application's: take the place, swap the
 * two, refuse.
 *
 *   interactions={{ land: (event) => {
 *     const { fromId, toId, x, y, syncCloneWithDropTarget } = event.detail;
 *     …
 *   }}}
 *
 * `toId` names an element and is never null: a copy over nothing is a release that meant
 * nothing, and the interaction does not happen at all — unless the element
 * declares `leave` (see below), which gives that release a meaning of its own.
 *
 * WHERE ON IT, in `x`, `y`, `width`, `height`: the box the copy came down in,
 * measured inside the place — its border and its scroll taken out. A place that is
 * a SURFACE — a plan, a map, a floor — has no element under the copy to name and
 * nothing to swap with: where it came down IS the answer, and `toId` says which
 * surface rather than which piece.
 *
 * `syncCloneWithDropTarget` takes an element here, which `reorder` has no use for:
 * a place of a board can be larger than what stands on it (a quarter of a court, a
 * square holding a smaller piece), and the copy has to come down where the piece
 * will be rather than filling the place. Left alone, it lands on the place itself —
 * so a surface either passes what the thing becomes or does not call it at all,
 * which leaves the copy where the hand put it, over the thing appearing there.
 *
 * WHICH ELEMENTS ARE PLACES: those marked `data-droppable`, and only those.
 * Declaring `land` says an element can be CARRIED, which on a board is a different
 * thing from being somewhere one can be put: a zone receives without ever being
 * carried, a piece is carried without ever receiving, and both at once is a third
 * case (dropped on a piece, the two swap). A list has no such distinction — every
 * row is both, which is why `reorder` needs no marker in the markup.
 *
 * WHERE THE PLACES ARE LOOKED FOR: inside the carried element's PARENT, so a place
 * and a piece are siblings — and `data-drop-container` on an ancestor says
 * otherwise. Two arrangements need it, and both are the same one: what is carried
 * does not stand among the places. A palette is a strip BESIDE the surface it
 * fills, a marker already placed is drawn INSIDE the surface it can be put back
 * on, and in each case the search must cover what holds both. It holds the places
 * rather than being one — a surface carrying it would never be found from inside
 * itself. It is also what lets the copy travel there: named, the area it may cross
 * is the page rather than the source's own scroll area.
 *
 *   <div data-drop-container>
 *     <aside>{shapes.map((shape) => <Shape interactions={{ land: add }} />)}</aside>
 *     <Plan id="plan" data-droppable>…</Plan>
 *   </div>
 *
 * LET GO OF AWAY FROM EVERY PLACE: `leave`. A throw is a GESTURE — far and fast,
 * the flick that gets rid of a row, judged before any landing. A release outside
 * is a PLACE — the hand let go with nothing under the thing, judged after a
 * landing was looked for. They share the outcome an application usually attaches
 * to them and nothing else, so each has its name: `toss` is the throw, `leave` is
 * the release outside, and neither reads the other's rules — there is no speed to
 * a release, and on a plan a fast drag that ends ON it has not asked for the
 * thing to go.
 *
 *   interactions={{
 *     move: (event) => remember(event.detail.x, event.detail.y),
 *     leave: () => remove(id),
 *   }}
 *
 * Beside `land` or `reorder`, "outside" is away from every place. Beside `move`
 * — the element itself travels, and nothing is a place — it is outside the
 * surface the element stands in: the nearest `data-droppable` ancestor, or,
 * without one, what can be seen of the scroll container. Either way it is judged
 * on the element's box no longer overlapping it, not on the pointer, which is
 * still well inside the frame when a 30px marker has just left it. The detail is
 * `toss`'s, `{ id, x, y }`, the distance travelled being what an exit is animated
 * with. A refused `leave` travels back, as a refused `move` does; picked up and
 * put straight back down stays a cancel — it has to have gone somewhere to be
 * away from anything.
 *
 * Nothing of the gesture is decided here. `startDragTo` owns all of it — the
 * copy carried above the page while the original keeps its place in the layout, the
 * drop hint, the drop targets found by intersection, the no-op drops filtered out,
 * the flight of a thrown copy and its return when the answer refuses. This says
 * which elements are the items, how they are named, and what a given release means.
 *
 * WHICH ELEMENTS, for `reorder`. Every element declaring it marks itself, so the
 * set of items IS the set of elements that declared it — no selector to pass, nothing to
 * keep in sync with the markup, and an item that must not move simply does not
 * declare it. An element that only declares `toss` marks nothing: it is not a place
 * anything lands.
 *
 * HOW THEY ARE NAMED: by `id`. A reorder is answered in terms of what moved and
 * what it landed before, and a DOM index cannot say it — a list draws fewer rows
 * than it has, and a search reorders them.
 *
 * WHAT COMES BACK, in the interaction's own detail:
 *
 *   interactions={{
 *     reorder: (event) => {
 *       const { fromId, toId, syncCloneWithDropTarget } = event.detail;
 *       return startViewTransition(() => {
 *         syncCloneWithDropTarget();
 *         setOrder(moveBefore(order, fromId, toId));
 *       }).finished;
 *     },
 *     toss: (event) => remove(event.detail.id),
 *   }}
 *
 * `toId` is null for a drop at the end. `syncCloneWithDropTarget` must be called
 * synchronously inside the transition callback, next to the state change, so the
 * copy is captured where it lands rather than where it was let go of.
 *
 * And the promise matters in both cases: the gesture holds its copy until the
 * answer settles. Returning the transition is what makes a landing continuous;
 * rejecting brings the copy back over the original, because the thing still
 * exists and the screen has to say so. That holds for every outcome that carries
 * a copy — `land` and `reorder` as much as `toss` and `leave` — so a place can be
 * asked about rather than taken: refuse, and the board is as it was. Another
 * `reorder` or `land` let go of meanwhile among the same places is answered after
 * it, its copy waiting where it came down (see answerInTurn).
 *
 * WHY IT WAS REFUSED is said on the element once it is back where it was, in an
 * error callout — what the person needs to know about a seat that was taken in
 * the meantime, and what a control says when its action fails. What the outcome
 * rejected with is read the way an `errorMapping` answer is: an error, a string
 * or an element is shown; `{ message, target }` is shown on that target;
 * rejecting with nothing (`return Promise.reject()`) refuses without a word. An
 * outcome answered by "request_action" is said by its control, not twice.
 *
 * Starting a document transition is the application's call and not navi's: a
 * `view-transition-name` must be unique per document, so only the application can
 * name what moves.
 *
 * WHILE IT IS BEING MOVED: `moving`.
 *
 *   interactions={{ moving: (event) => setHourFrom(event.detail) }}
 *
 * `move` says where the element ended up, once. That is the answer for something
 * whose position is its own — a marker put down on a plan, remembered as it lies.
 * It is not the answer for something whose position is STATE: a disc pushed along
 * the course of the sun sets the hour, the shadows turn with it, and the disc
 * itself may never leave its course by a pixel. What such a thing needs is the
 * gesture told all along, and to be the one drawing.
 *
 * `moving` is that, and declaring it says both: the element is told where the hand
 * has taken it on every frame, and NOTHING here moves it — no translate, nothing
 * to hand back at the release. The caller draws, from the numbers it is given.
 *
 * Its detail is `{ x, y, velocityX, velocityY }`: where it is now, counted from
 * the grab — the very numbers `move` ends with, said all along rather than once.
 * Not steps since the last frame (which is what `pan` gives, having no grab to
 * count from): a caller adding up steps drifts, and has nothing to re-read after
 * a frame it missed. The velocity is the hand's, signed, in px/ms, measured on
 * the events' own timestamps over the trailing window a throw is judged on — a
 * caller finishing a pull at the hand's speed reads it rather than timing the
 * frames it handled, which a busy main thread delays.
 *
 * Nothing travels back either: a `move` or a `leave` beside it whose answer
 * rejects normally sends the element home, and there is no home to send it to
 * when navi never moved it — the state the frames wrote is the caller's to put
 * back.
 *
 * Told, not asked, like `grab` and `release` — a draw that has to be awaited
 * before the next frame is a draw one frame late. It differs from them in being a
 * gesture of its own: `moving` alone is a complete declaration, and `move` beside
 * it is only worth writing when the release settles something the frames did not.
 * It is the element that is carried, so it goes with `move` and `leave` and not
 * with the three that carry a copy.
 *
 * WHILE A COPY IS CARRIED: `carrying`.
 *
 *   interactions={{
 *     land: book,
 *     carrying: (event) => drawGhostUnder(event.detail),
 *   }}
 *
 * What `moving` is for the element itself, said of the copy a `reorder`, a
 * `land` or a `toss` carries: something drawn by hand that follows it — a
 * ghost of the booking under the slot it hovers. The copy is navi's, so the
 * caller does not draw it: it is told where it is and where a release would
 * put it, and draws the rest.
 *
 * Its detail is `{ id, copy, x, y, rect, toId }`: the copy itself (the
 * `[navi-drag-clone]` element, for what is written on it as it goes), its box
 * and its centre, in the viewport — the point places are found at, so what is
 * drawn agrees with what lands — and the place a release now would answer
 * with, the `toId` the outcome would get (`null` for a `reorder` at the end,
 * `undefined` over no place). Told, not asked, on every frame.
 *
 * WHEN THE PRESS BECOMES A HOLD: `grab`.
 *
 *   interactions={{ toss: remove, grab: () => navigator.vibrate?.(10) }}
 *
 * The five above all answer the RELEASE, and between the press and the release
 * there is one instant that counts for the hand making the gesture: the one where
 * the object stops being pressed and starts being held. `grab` is that instant,
 * and it is the same one whichever way the drag was entered — a finger held still,
 * a mouse travelled a few pixels.
 *
 * It matters most where it is least visible. On a screen the held object is under
 * the thumb that hides it, so the only feedback available is the one that is felt;
 * without it the hand waits, doubts the press was heard, and lets go too early. A
 * vibration is the usual answer, but nothing here is about vibration — a sound, a
 * class, a measure are the same moment.
 *
 * It is told, not asked: `grab` reports, so what it returns is not waited on and
 * preventing its event does not call the gesture off. And it is not an interaction
 * on its own — declared without one of the five above there is no gesture for it
 * to be the beginning of.
 *
 * A `longpress` needs nothing of this: it already happens at the moment the hold
 * is acquired rather than at the release (see interaction_press.js).
 *
 * WHEN THE HOLD IS LET GO: `release`.
 *
 *   interactions={{
 *     grab: () => setCarrying(kind),
 *     land: (event) => add(kind, event.detail),
 *     release: () => setCarrying(null),
 *   }}
 *
 * The mirror of `grab`, and the only one always told. Each of the five above
 * answers ONE meaning, so a release that means none of them — let go of over
 * nothing, taken away by the system — reaches nobody, and whatever the grab set up
 * stays set up with nothing to take it down: a bank counting the chip in the hand
 * before it lands has no way to stop counting it when it lands nowhere.
 *
 * Its detail is `{ id, x, y, velocityX, velocityY, outcome }`. `outcome` is which
 * of the five is about to answer, or null when the release means none of them —
 * told BEFORE that answer runs, so what the grab put up can come down at the
 * moment the hand lets go while still knowing whether something is on its way.
 *
 * Told, not asked, like `grab`, and no more an interaction of its own: a moment of
 * a drag needs a drag to happen in.
 *
 * WHEN THE HAND PULLS AND NOTHING FOLLOWS: `refuse`.
 *
 *   interactions={{
 *     move: locked ? "refuse" : remember,
 *     refuse: () => shake(),
 *   }}
 *
 * Something that can be carried is not always free to be: a court whose place is
 * settled, a marker pinned by whoever owns the plan. Taking the interaction away
 * — `move: false` — makes the element deaf rather than locked: the press is then
 * nobody's, so whatever it stands on answers it (a surface pans under an object
 * that was aimed at), and the hand pulling is told nothing at all. A thing that
 * does not move and says nothing reads as a screen that is broken, and the hand
 * insists.
 *
 * So the interaction stays declared and says "refuse" in place of what it does.
 * The threshold is the same one — a mouse travelling a few pixels, a finger
 * holding still, or travelling those same few pixels inside a
 * `data-drag-on-contact` — and at the instant the grab would have been
 * acquired there is none: nothing translates, no copy is made, no release is
 * answered. `refuse` is that instant.
 *
 * It walks no axis, so it takes none: a box that travels and a surface that pans
 * both step over an element that is refusing, and a gesture starting on a locked
 * object is theirs. "This one cannot be carried" and "I want to look around" are
 * two sentences, and the second is the one the hand says nine times out of ten —
 * a thing that cannot be taken hold of is exactly the one a finger rests on
 * without thinking, and a plan with a dead zone the size of an object in the
 * middle of it is wrong every time.
 *
 * The press itself stays the element's, and the click it leaves behind is
 * swallowed as a real drag's is — it was answered, by the refusal. A surface
 * declaring `pan`/`zoom` is the one thing that takes even that: it holds the hand
 * in every direction, so it keeps the press whole and the refusal takes nothing
 * at all, told while the surface pans under it.
 *
 * One outcome refusing refuses the whole gesture — the five answer one carry, and
 * something that must not be carried has none of them.
 *
 * Told, not asked, like `grab` and `release`, and no more an interaction of its
 * own. Its detail is `{ pointerType }`: there is no `gestureInfo` because there
 * was no gesture, and what the feedback wants to know is which hand asked — a
 * vibration for a finger, nothing more for a mouse whose cursor has already said
 * it.
 *
 * Two more things refuse a carry the same way, at the same instant, without being
 * declared. A control around the element that a write would not get through —
 * disabled, read-only, busy — says why, as it answers a press: every outcome
 * goes through its gate, and a gate asked only at the release would let the hand
 * carry the thing across the board before saying it was never free to go. And
 * an outcome declaring what it writes (`reorder: { answer, verb: "PUT" }`, see
 * interaction_registry.js) is held by a network policy holding writes: the
 * policy's words are said, and `refuse` is told. A write that fails after the
 * gesture played is what the policy exists to avoid.
 *
 * ANSWERED AT ONCE: `optimistic`.
 *
 *   interactions={{
 *     land: {
 *       optimistic: true,
 *       answer: async (event) => {
 *         const { syncCloneWithDropTarget } = event.detail;
 *         await startViewTransition(() => {
 *           syncCloneWithDropTarget();
 *           applyMove(move);
 *         }).finished;
 *         try {
 *           await GAME.PATCH(move);
 *         } catch (error) {
 *           undoMove(move);
 *           throw error;
 *         }
 *       },
 *     },
 *   }}
 *
 * A `reorder` or a `land` whose answer is drawn at once and written after — a
 * player already stands where they were put, the card is the game — must not hold its
 * copy in the air for the length of the request. Declared `optimistic`, the carry
 * is over once the answer has DRAWN: when the transition it started (through the
 * function `ensureDocumentStartViewTransition()` returns, the one this can see)
 * has finished, or a couple of frames after it ran when it started none. The
 * answer's promise is the write: the element wears `data-optimistic` until it
 * settles, `settle` is told then, and a rejection is said on the element once it
 * stands visible again — the answer puts its own state back, as it would after
 * any refusal. Refused before the drawing is over, the copy goes home like any
 * refused carry. Nothing waits for a write still out: a second carry is answered
 * on its own.
 *
 * Only those two: a `move` hands its position over at the end of the answer, and
 * a throw has nothing to draw at once.
 *
 * `optimistic` may also be a function of the outcome's detail (what the answer
 * reads as `event.detail`), asked as the answer is about to run: one `land`
 * drawn at once on a seat holds its copy over a zone that asks a question first.
 *
 * WHEN IT IS ALL OVER: `settle`.
 *
 *   interactions={{ land: placeSeat, settle: () => setCarrying(false) }}
 *
 * `release` is told the instant the hand lets go, before the answer runs; the
 * carry goes on after that — the copy waits on the answer, comes down or flies
 * home, and the original stays hidden (`navi-drag-clone-source`) until it is
 * over. `settle` is when it is over: the copy gone and the original shown again,
 * or the element at rest where it stays. Its detail is `{ id, outcome, refused }`
 * — `outcome` as `release` says it, `refused` when the answer said no.
 *
 * Told, not asked, like the other moments, and no more an interaction of its
 * own. A copy taken back in hand on its way home has not settled: that carry
 * goes on, and its own end is told.
 *
 * WHEN THE PRESS WAS MADE ELSEWHERE: `--navi-grab`.
 *
 *   triggerNaviCommand(seatElement, "--navi-grab", openEvent);
 *
 * A hold opens a popup, and something in it is what the hand meant to take: the
 * finger is still down, and moving it should move that thing without lifting and
 * pressing again. The press cannot get there by itself — it landed on something
 * the popup now covers, before the element even existed — so it is handed over
 * with the event it set off, and read from that chain. Let go of in the
 * meantime, nothing is picked up. The carry is the element's own, outcomes and
 * refusal included, without the wait for intent (the hold was the proof), and
 * the copy is brought to the finger rather than following it from wherever the
 * element stands. Let go of there before it has travelled — the hold only meant
 * to open the popup — it goes back and nothing is answered, whatever it was
 * brought over. A copy or nothing: `move` and `moving` carry the thing itself,
 * which would leave its place just for being handed a press. When it starts is
 * navi's — after a popup still being lifted (see `--navi-grab` in commands.js).
 *
 * What the copy LOOKS like is the application's too. A copy of a transparent
 * element is invisible — a row usually gets its background from the list around it,
 * which the copy has left — so it is dressed through the attributes the gesture
 * writes: `navi-drag-clone` on the copy, `navi-drag-clone-source` on the original.
 */

import {
  findEvent,
  markDragSource,
  refuseDragTo,
  startDragTo,
} from "@jsenv/dom";

import { peekLastViewTransition } from "../../transition/start_view_transition_polyfill.js";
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
// the same rows in one document need two DOM ids per row), anything else by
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
// not the same thing as a piece of it (see the top of this file).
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
  // The five outcomes can be turned down; the moments cannot — a moment is told,
  // and there is nothing in it to refuse.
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
      // Only moments: there is no gesture to be taken by, so there is no moment to
      // be told about either — unless a surface is declared here, whose grab and
      // release are the same two words said of the other gesture that holds a
      // hand (see interaction_surface.js). Then they are its, and this one has
      // nothing to say about them. Their names are written out rather than
      // imported: what detectors know of each other must not become what order
      // they are registered in (see interactions.js).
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
      // row, and both for a row that wraps — its copy changes line. Anything
      // else goes wherever the hand takes it: a board has places all around, a
      // thing put somewhere has two axes to be put along, a throw goes where it
      // was thrown and a thing that leaves goes out by whichever edge.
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
    // written in the DOM for whoever else answers this press (a sheet pushed
    // down to close it, a row of slides, a finger given back to the scroll), no
    // iOS callout, the touch left to the scroll until the press becomes a grab,
    // and the listener that lets the grab take it back. Once taken, the copy
    // walks `axes`.
    const unmarkDragSource = markDragSource(element, intentAxis);

    // What a release can mean, which is not all of what was declared: "grab",
    // "release" and "refuse" are moments, not outcomes, and "moving" is the carry
    // told while it happens rather than a meaning the release can have — the
    // gesture must not read any of them as ones.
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

    // The carry itself, from a press on the element or from one handed over.
    // `causeEvent` is what the interactions are chained to: the press, or the
    // request that handed it over — which reaches back to the press through
    // its own chain, and says how it got here as well.
    const carry = (pressEvent, causeEvent, { handedOver } = {}) => {
      const tellSettled = (outcome, refused) => {
        if (tellsWhenSettled) {
          trigger(SETTLE, causeEvent, {
            id: idOfItem(element),
            outcome,
            refused,
          });
        }
      };
      // The write of the last optimistic answer of this carry, which goes on
      // once the carry is over: `settle` and a refusal wait for it.
      let optimisticWrite = null;
      // The answer of this carry still waiting its turn (see answerInTurn).
      let waitingAnswer = null;
      // The one that had its turn and is not in yet. The application may draw it
      // only then: until it has, where the element stands says nothing of where it
      // is going.
      let answerOut = null;
      // A `reorder` or a `land` declared optimistic (see the top of this file):
      // the carry holds its copy for the drawing only, and the answer's
      // promise — the write — is followed on its own.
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
            const pending = trigger(type, causeEvent, detailNow);
            if (pending) {
              followAnswerOut(pending, { toId, ownToId });
            }
            return pending;
          };
          return answerInTurn(
            dropContainer || element.parentElement,
            runAnswer,
          );
        }
        const transitionBefore = peekLastViewTransition();
        const pending = trigger(type, causeEvent, detail);
        if (!pending) {
          return pending;
        }
        // Started while the answer ran, before its first await: what it drew
        // with. Read off the transition funnel, since the answer returns its
        // write rather than its transition.
        const transitionAfter = peekLastViewTransition();
        const drawn =
          transitionAfter === transitionBefore
            ? afterFrames(2)
            : transitionAfter.finished.then(NOOP, NOOP);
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
        // Where it may go, said in the DOM. A thing that is put somewhere stays
        // inside what one can SEE of its container ("scrollport", not "scroll":
        // the scrollable area can be far larger than the box, and "inside the box"
        // is what a hand expects). `data-drag-free` lifts that, and so does a
        // named container of places: they are somewhere else by construction, and
        // a copy kept in its own scroll area could never reach them. So does
        // "leave": a thing let go of outside has to be able to get there. Left
        // alone for a throw, which frees the area on its own.
        areaConstraint:
          dropContainer || element.closest(`[data-drag-free]`) || canLeave
            ? "none"
            : canMove || canMoving
              ? "scrollport"
              : undefined,
        // Whether its scroll container follows it near an edge, said in the DOM
        // too, and apart from where it may go: a board whose places are all on
        // screen and whose way out lies past its edge must not scroll under a
        // hand reaching for it.
        autoScroll: !element.closest(`[${SCROLL_ATTRIBUTE}="none"]`),
        threshold: readConfig(THRESHOLD_ATTRIBUTE, undefined),
        longPressDelay: readConfig(DELAY_ATTRIBUTE, undefined),
        longPressSlop: readConfig(SLOP_ATTRIBUTE, undefined),
        tossDistance: readConfig(TOSS_DISTANCE_ATTRIBUTE, undefined),
        tossSpeed: readConfig(TOSS_SPEED_ATTRIBUTE, undefined),
        // The one moment the gesture has that is not a release. Said here rather
        // than from the press that led to it, because the press is only one of the
        // two ways in: a finger holds still, a mouse travels a few pixels, and it
        // is the same instant — the object is now held. Nothing is done with what
        // comes back: this says something happened, it does not ask for work.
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
        // The other moment: the hold ends, whatever it ended up meaning — a
        // landing, a throw, nothing at all, the gesture taken away mid-air. Told
        // before the outcome below is answered, and nothing is done with what
        // comes back either.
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
              x,
              y,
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
          trigger(TOSS, causeEvent, {
            id: idOfItem(element),
            velocity: gestureInfo.velocity,
            x: gestureInfo.layout.xDelta,
            y: gestureInfo.layout.yDelta,
          }),
        onLeave: ({ x, y }) =>
          trigger(LEAVE, causeEvent, { id: idOfItem(element), x, y }),
        onMove: ({ gestureInfo, x, y }) =>
          trigger(MOVE, causeEvent, {
            x,
            y,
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
                x,
                y,
                velocityX: gestureInfo.velocityX,
                velocityY: gestureInfo.velocityY,
              });
            }
          : undefined,
      });
    };

    // Why this carry cannot happen, or null when it can. Asked at every press
    // and never once: what an interaction does is the caller's latest render,
    // and a thing is locked and unlocked while its listeners stay where they
    // are. One outcome saying no is enough — the element is carried or it is
    // not, and each of the five is an answer to that same carry. The answer is
    // how the refusal is said, given the event it answers.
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
          // The refusal comes where the grab would have: nothing to be told
          // before that, since up to there the gesture is one that could still
          // have been anything. Who keeps the press meanwhile is refuseDragTo's
          // to say — a surface under the element pans from it, and nothing else
          // wants it.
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
// application may not have drawn it: the next one would start from the state of
// before. And what it drew is hidden under a copy that stays where it came down:
// drawn again, the row would leave a hole at its new place.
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
