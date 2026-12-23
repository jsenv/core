# Travelling: a hand, a screen, and who owns the gesture

A travel is a hand pushing a whole screen aside to bring in the next one. There
are two families, and they do not work the same way:

- **A row of screens** (`SlideContainer`, `RouteTravel`) is a real scroller with
  one snap point per screen. The browser reads the hand. See
  [The browser scrolls the row](#the-browser-scrolls-the-row).
- **A box pushed aside** (a `Dialog` sheet, a `SidePanel` or a `Popover`
  [pushed out to close it](./popup_open.md#pushed-out-by-hand), a row swiped with
  `interactions`, a `BottomSheet` pulled up or down) has nothing to scroll to, so
  the press is read by one module, `drag_to_travel.js` in @jsenv/dom. See
  [A box pushed aside: the press](#a-box-pushed-aside-the-press).

What an application has to know is who gets a press that lands inside such a
box. It is decided before anything moves, so read
[Who owns a gesture](#who-owns-a-gesture) before putting anything that reads
the pointer inside a box that travels.

- [The browser scrolls the row](#the-browser-scrolls-the-row)
- [A box pushed aside: the press](#a-box-pushed-aside-the-press)
- [Who owns a gesture](#who-owns-a-gesture)
  - [Boxes inside boxes](#boxes-inside-boxes)
  - [Something being carried inside a box](#something-being-carried-inside-a-box)
  - [A surface in the top layer](#a-surface-in-the-top-layer)
  - [A navi component that reads the pointer marks ITSELF](#a-navi-component-that-reads-the-pointer-marks-itself)
  - [What is contained, and what still leaks](#what-is-contained-and-what-still-leaks)
- [The two rows](#the-two-rows)

## The browser scrolls the row

A touch pans on the compositor, a trackpad follows the fingers, a wheel is read
for what it is. So a row answers a hand the way any scroll snap carousel on the
web does, and these are its rules, not ours:

- **A trackpad or a finger holds the screen.** Let go past half the box, or with
  momentum, it goes; let go short of that with the hand at rest, it comes back.
- **One notch of a wheel is one screen**, however small the notch. Only the
  browser can tell a notch from a trackpad: the page cannot.
- **One stroke moves a row by one screen at most**, however hard the swipe. Its
  row is the screen at rest and its neighbours, so a fling stops at the next
  screen. A second swipe made while the first is still snapping goes one screen
  further. `scroll-snap-stop` alone does not do this: Chrome lets a fast fling
  past it (see
  [mobile_touch.md](./mobile_touch.md#a-snap-stop-is-read-late)).
- **A stroke that turns back ends on the screen it left.** Pulled towards one
  neighbour, then thrown back before that screen is home again, the row stops
  there, however hard the throw. A finger that has carried the row past it before
  lifting goes on to the other neighbour. A `RouteTravel`'s address that had gone
  ahead with the hand comes back once the row rests. On iOS, a swipe made while
  the row comes back (300ms at most) is ignored, and the next one works. A
  trackpad has no lift to read, and is left to the browser.
- **A stroke stays on what it started on.** A vertical scroll cannot change
  screen, whatever it leans towards on the way. The price is the mirror case: a
  stroke that opens on a sideways crumb is the row's, and the vertical scroll it
  turns into does nothing until the hand lifts.
- **A mouse does not drag**, as it does not scroll anything else on the web.

What stays ours:

- **A travel asked for** (a tab, a key, a command, a state) is one box long whatever
  the distance: the pages in between are not crossed. It plays in `duration`, 300ms
  `ease` by default, in `SlideContainer` and `RouteTravel` alike, so two rows of tabs
  in one app move the same way. A finger landing on it finishes it first. In a
  `RouteTravel` it is the movement of the page change: no default route transition
  plays over it, and a navigation asking `routeTransition: "none"` lands the row at
  once (see
  [route_transitions.md](./route_transitions.md#route-transitions-and-routetravel--one-pair-one-system)).
- **A press beats a row still moving.** It sets off at once from what is on screen,
  and the row never lands where the hand was sending it. In `SlideContainer`
  `onCurrentChange` hears about the slide pressed and not about that one, and on iOS a
  swipe during that travel is ignored, and the next one works.
- **What says where one is follows the screen.** While a hand holds the row, one is on
  the page held. Once it has let go, what reads the row reads where it is going:
  `useSlideContainer` (`current`, `can`, `held`), a `Nav`'s tabs, a `StepList`'s steps
  and the chevrons in `SlideContainer`, so Next pressed during a snap counts from there;
  a link's current state and `routeTravelSettledPageSignal` in `RouteTravel`. A trackpad
  has no lift, so the nearest page answers. What the state holds waits for rest in a
  `SlideContainer`: the bound signal and `onCurrentChange`. A `RouteTravel`'s address
  goes with the hand: for a tab already built, at the lift, where the snap goes (with
  a trackpad, which has no lift, at the landing); for a page not there yet — a page
  of a window, a tab never visited — as soon as the hand has pulled 16px into it,
  since that is what builds it, so a trackpad stroke across several of those writes
  one address per page it crosses.
- **A direction that is refused is the end of the row.** Whatever holds the user
  where they are (a `<Slide required>` waiting for its answer, a `preventNavNext`)
  takes what lies beyond off the row, so nothing can be scrolled to. There is no
  screen walked to and then taken back.
- **What a box cannot say to a scroller is said per axis.** In a `SlideContainer`,
  `travelByDrag` is about a finger, `travelByScroll` about a wheel or a trackpad: off
  on an axis, that hand is handed on to what scrolls inside, then around. A
  `RouteTravel` has `travelByDrag` alone, about every hand: off, the row still
  scrolls for a tab pressed, and no hand moves it.

**`position: sticky` does not stick inside a `RouteTravel` row of two pages or more
while the document scrolls**, `travelByDrag={false}` or not. A horizontal scroller cannot let the other axis
through, so the row is what sticky sticks to, and the row never scrolls vertically.
A page that scrolls by itself inside the row is not concerned.

**What lies above and before a `RouteTravel` row is whole pixels tall and wide.**
A page brought in is painted apart while it travels, and rounds against where
the row starts: a row starting between two device pixels (under a tab band
49.16px tall because a badge grows with its digits) shows the arriving page a
device pixel off, and it drops into place when the row lands. In dev, the first
movement of such a row warns.

## A box pushed aside: the press

- A press is not a gesture until it has wandered 10px with a mouse, 6px with a
  finger or a pen, and the axis it leans on then is the axis it walks, for good.
  The reading leans towards the box's own axis: a thumb swiping sideways moves
  along an arc, and its first pixels lean off-axis far more than the swipe does,
  so the cross axis takes the press only when it clearly dominates. Where
  something under the finger scrolls on that axis, the page included, the reading
  is even, the way the browser's is: a scroll that wobbles stays a scroll, and a
  swipe whose first pixels are steeper than 45° scrolls too. A finger's 6px is a
  deadline rather than a feel: the browser commits a touch to its own pan about
  8px in, and whatever is read after that is read about a pointer it has already
  cancelled (see
  [mobile_touch.md](./mobile_touch.md#the-browser-decides-about-8px-in-and-does-not-wait)).
  Its price is the click of a tap that shook more than 6px.
- **Letting go asks where the hand is about to put things.** Where the box stands,
  plus half a second at the speed the fingertip has as it lifts, against half the
  box. A flick lands far and goes. A hand thrown back lands short and everything
  goes back. A hand that slowed to a stop has no speed left, and the picture
  answers alone. Speed counts from 25px of finger, a tap that slipped not being a
  flick, and past 0.4 px/ms it answers on its own, or half a wide box would be out
  of reach of any flick.
- A box that may rest anywhere along its way, a `BottomSheet`, asks the same
  question for a place: it rests where the hand was about to put it, never
  past either end, and at an end it would land within a fingertip (48px) of.
  Stopping a few pixels short of the top reads as a mistake, not a choice.
- Pulling towards nothing follows the finger at a fraction of its distance and
  comes back: a wall one can lean on, never walk through.
- **Text in the box needs no `user-select: none`.** What the press began to select
  is dropped as the travel starts, and the box selects nothing more until it is let
  go. A press that starts no travel, upwards on a bottom sheet, selects text as it
  does anywhere, and a field being typed in keeps its caret.
- Under a mouse the cursor is `grabbing` for as long as the box travels. What
  declares a cursor of its own keeps it.

How to drive a gesture without a device, and why the obvious way hides the race
that loses swipes on a phone, is
[mobile_touch.md](./mobile_touch.md#verifying-without-a-device).

## Who owns a gesture

A row of screens leaves this to the browser, which hands a touch to the innermost
scroller that can take it. A box pushed aside reads it itself: five things can
claim a pointer that landed on it, and all five are read at the press, before the
box moves:

1. **What says so itself.** What the browser already answers the pointer on — a
   field, a `contenteditable`, a `select`, a range; a dedicated drag handle
   (`data-drag-handle`); anything carrying `data-no-drag-travel`; an element
   whose `selfInteractions` names `drag` or `"*"` (see
   [interactions.md](./interactions.md#an-affordance-inside-somebody-elses-box-selfinteractions));
   and a popover or a `<dialog>` inside the box, which is a layer over it. A
   button, a link or a checkbox is not among them on purpose: a drag from one
   travels, and the click it would have made is swallowed before any listener
   hears it, the ancestors' included: an `onClick` on something that travels
   needs no distance check of its own. For the same reason
   navi refuses the browser's own drag of a link or an image for that press: it
   starts a few pixels in and would take the pointer before the travel forms.
   An app that wants an image dragged out of the page marks it
   `data-no-drag-travel`. A field that only reads the press — a picker's façade
   is an `<input>` that opens a popup — says so with `data-press-only`, and a
   travel starts there like anywhere else.
2. **A scroller in between with room left that way.** It keeps the gesture until
   it has no room left, and only then hands the travel over — so a row that
   scrolls sideways inside a page still scrolls sideways. A swipe declared with
   `interactions` asks too.
3. **Another travelling box in between** — see
   [Boxes inside boxes](#boxes-inside-boxes).
4. **Something in between that is picked up and carried** — see
   [Something being carried inside a box](#something-being-carried-inside-a-box).
5. **A surface in the top layer in between** — see
   [A surface in the top layer](#a-surface-in-the-top-layer).

And one thing narrows it from the other end: a `Dialog` that is a sheet (docked,
or resting flush on the top or bottom edge) reads the press only on its grip —
its header, plus anything carrying `data-swipe-grip`, as the
[`Dialog.Grip`](./popup_open.md#the-bar-that-says-so-dialoggrip) bar does — so a
board, a map or a list it holds keeps its own gestures, and a sheet with neither
is not pushed back at all. The same holds for the part of a dialog marked
`data-swipe-to-close` (see [dialog_shape.md](./dialog_shape.md)). A `SidePanel`, and a `Popover` with `closeByDrag`,
are pushed from their whole surface.

A `BottomSheet` decides by the way the finger goes. Its head is a grip, both
ways, whatever scrolls. Elsewhere:

- **Content pulled down** scrolls first, and shrinks the sheet once it is at
  its top (rule 2 above).
- **Content pushed up** grows a sheet below its full height, wherever it is
  scrolled to, and scrolls it only once it is as tall as it goes (its box, or
  its `maxHeight`). A head that
  scrolls away with the content leaves it the only hold on the sheet: content
  that could only shrink it would let it grow again only once scrolled back to
  the head.
- **A box scrolling inside the content** keeps rule 2 both ways. A body, which
  scrolls all of it in the sheet's place, is not one: its content grows the
  sheet first (see [scroll.md](./scroll.md#a-bottomsheet-and-the-list-in-it)).

This is decided once per stroke, like everything here. A stroke that grows the
sheet to the top leans on it there, and the next one scrolls. A wheel never
moves the sheet: it scrolls the content.

### Boxes inside boxes

A row of slides inside a page that walks between pages, a carousel inside a
carousel, a `SlideContainer` inside a `RouteTravel`: the innermost is the one the
hand is pointing at. It takes the gesture on the axis it walks, and the boxes
around it keep whatever axis it does not, so a row swiped sideways inside a column
of screens keeps the sideways gesture, and the column still answers a finger going
down.

Decided when the stroke starts, once and for all. An inner row sitting on its last
slide does not hand the gesture over: it leans on its wall, the way it does when
it is alone. Travelling the box around it means starting the gesture outside it. A
box pushed aside reads the axes of what is inside it in the DOM
(`data-travel-by-drag`).

When the boxes say ONE place between them — a row of titles in each slide of a
column of levels, the address naming a title — they bind one state: see
[state_binding.md](./state_binding.md#a-control-that-shows-part-of-a-bigger-answer).

### Something being carried inside a box

A drag (`interactions={{ move, reorder, land, toss, leave }}`, see
[drag_interactions.md](./drag_interactions.md)) reads the same press a travel
does and holds the pointer from it, so the two share a finger exactly as two
travelling boxes do: what is picked up says which axes it walks, and the box
above keeps what is left. A list reordered along its own line inside a row of
slides swiped sideways: both gestures live, and neither had to be told about the
other.

When the two want the same axes — a piece carried both ways inside a sheet
pushed down to close it — nothing is left and the press is the piece's, whole.
That is the right way round: the box above is a surface, and the thing in it is
what the hand came for.

Something that is NOT free to be carried takes nothing: `move: "refuse"` walks
no axis, so a swipe that starts on it is the swipe of the box it stands in (see
[drag_interactions.md](./drag_interactions.md#the-hand-pulls-and-nothing-follows-refuse)).
A dedicated handle (`data-drag-handle`) is the opposite case: it has no axis, it
is a place whose only purpose is to be taken hold of, so it takes the press
outright.

### A surface in the top layer

A popover, a modal `<dialog>`, an element gone fullscreen: it is written inside
whatever opened it — a slide, a page that travels — and the browser paints it
over the whole screen. The DOM says "inside", the eye says "on top of", and the
gesture belongs to what the eye sees: a drag across a full-screen dialog opened
from a slide is not a drag on the slides, and nothing about it should reach
them.

So every walk up from the pointer stops there. The boxes above the surface get
no axis, and a scroller above it gets nothing either — it is painted behind the
surface, and behind is not under the finger. `showModal()` does not do this on
its own: the rest of the document is made inert, but the press still bubbles out
of the (not inert) dialog to a listener that sits above it.

### A navi component that reads the pointer marks ITSELF

`data-no-drag-travel` is written by the component that takes the pointer, never
by whoever puts it in a page. The caller cannot know — a `Table` whose columns
can be dragged, a `Wheel` spun with a thumb, a canvas one draws on all look like
ordinary content from outside — and will not find out until they watch a page
leave under their finger. The component knows, so the component says it.

The rule is the application's too: a component of yours that reads the pointer
by hand, rather than through `interactions`, marks its own element
`data-no-drag-travel`.

### What is contained, and what still leaks

A travel must not take the page with it: a list inside the box that reaches its
end must not scroll the page behind the travel, and the page must not bounce, or
go back in history, under a screen being dragged. navi says so on everything it
knows scrolls inside a travelling box — the box itself, a `Box` that asked for
an `overflow`, and the scrollers a browser makes on its own (a `textarea`, a
`select` showing a list; an empty one too, so on Blink a wheel over it moves
nothing rather than the list around it). It is written once and for all rather
than while a finger is down, because a browser decides what a gesture may do
when the gesture begins; the bounce is refused only while a gesture runs, so a
page that bounces the rest of the time goes on bouncing.

What still leaks, only on Blink (Chrome, Edge), and only under a box pushed aside,
which is not a scroll container: a scroller **nobody declared and no tag names** —
a bare `<div style="overflow: auto">`, a widget from elsewhere. Its leftovers
reach the page. Two ways out, per case: give the scroller a `Box` with an
`overflow` (it is then declared), or contain it by hand
(`overscroll-behavior-x: contain` under a box travelling sideways). The general
fix belongs to Blink.

A row of screens is a scroll container, and contains itself.

## The two rows

|                               | `SlideContainer`                  | `RouteTravel`                               |
| ----------------------------- | --------------------------------- | ------------------------------------------- |
| what the screens are          | `<Slide>`s in one box             | routes                                      |
| what says which is here       | a `signal`, `current` / a command | the URL                                     |
| what a screen not on it shows | itself, built or `mount="near"`   | itself once visited; before that, see below |
| what says the order           | the layout map                    | the `<Route>` children, or `routes`         |
| a travel asked for            | plays in `duration`, one box long | plays in `duration`, one box long           |
| one stroke                    | one screen at most                | one screen at most                          |

A `RouteTravel` page not visited yet can only be built by the address moving, since
a route's actions ask only while it matches. So the address moves once the hand has
really pulled, 16px, and the page fills in under the finger. Before that its pane
is empty and the box's background shows, unless `renderNeighbour` says what stands
there. What the page reads can be asked for before the hand arrives
(`<RouteTravel prefetch>`, or `route.preload(params)`): it is still built under the
finger, but from answers already there, so it shows no wait. See
[navigation.md](./navigation.md#tabs-that-travel-routetravel).

Both tell what follows them how far the row has come. `SlideContainer` writes
`--slide-travel-progress` (where the picture stands against the slide it counts
from, in boxes: 0 on it, +1 a whole box before it, -1 one after) on every
element marked `data-slide-container-follows={id}`, a tab bar above the box, and
on the box itself, for what it draws around its slides (a pseudo-element). It
does not reach into the slides: inherited there, it would restyle all their
content at every frame of a travel. It counts
from the current slide (`data-slide-current`), or once a hand has carried the row
past it from `data-slide-travel-base`, towards `data-slide-travel-toward`. The
current slide changes at rest only: once a hand has let go, the box names the
slide the row is on its way to in `data-slide-heading`, until it lands. When
any of these changes, or the ways out (`data-slide-ways`, `data-slide-held`),
the box and each follower receive a `navi_slide_state` event whose `detail`
holds them all (`current` being the slide on screen: the heading one, if any).
Something painted by hand listens to that event (`SLIDE_STATE_EVENT`) rather
than watching the attributes, which a finger rewrites on every frame with the
same values, and reads the box with `readSlideContainerState(element)`; a
component reads the same facts with `useSlideContainer`.
`RouteTravel` needs nothing: a `<Nav currentIndicator>` draws its bar under the hand
for any row it holds tabs for.
