# Travelling: a hand, a screen, and who owns the gesture

A travel is a hand pushing a whole screen aside to bring in the next one. There
are two families:

- **A row of screens** (`SlideContainer`, `RouteTravel`) is a real scroller with
  one snap point per screen: the browser reads the hand. See
  [The browser scrolls the row](#the-browser-scrolls-the-row).
- **A box pushed aside** (a `Dialog` sheet, a `SidePanel` or a `Popover`
  [pushed out to close it](./popup_open.md#pushed-out-by-hand), a row swiped with
  `interactions`, a `BottomSheet`) has nothing to scroll to: navi reads the press.
  See [A box pushed aside: the press](#a-box-pushed-aside-the-press).

Before putting anything that reads the pointer inside a box that travels, read
[Who owns a gesture](#who-owns-a-gesture).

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

A row answers a hand the way any scroll snap carousel on the web does:

- A finger or a trackpad holds the screen. Let go past half the box, or with
  momentum, it goes; otherwise it comes back.
- One stroke moves the row by one screen at most, however hard the swipe. One notch
  of a wheel is one screen.
- A stroke that turns back ends on the screen it left, also when it lifts a little past
  it: momentum does not take it to the screen opposite, only a hand carrying it past half
  the box does.
- A stroke stays on what it started on: a vertical scroll never changes screen, and
  a stroke that opens sideways does not scroll vertically until the hand lifts.
- A mouse does not drag.

What navi adds:

- **A travel asked for** (a tab, a key, a command, a state) is one box long whatever
  the distance: the pages in between are not crossed. It plays in `duration`, 300ms
  by default. In a `RouteTravel` it replaces the default route transition (see
  [route_transitions.md](./route_transitions.md#route-transitions-and-routetravel--one-pair-one-system)).
- **A press beats a row still moving**: it sets off at once from what is on screen,
  and `onCurrentChange` does not hear about the slide the hand was sending it to. On
  iOS a swipe made during that travel is ignored; the next one works.
- **What says where one is follows the screen**: tabs, steps, chevrons and
  `useSlideContainer` read the page held, then where the row is going once the hand
  lets go. In a `SlideContainer` the bound signal and `onCurrentChange` wait for the
  row to rest.
- **A `RouteTravel`'s address moves with the hand**: at the lift for a page already
  built, and after 16px of pull for a page never visited, since the address is what
  builds it. So a trackpad stroke across several new pages writes one address per
  page.
- **A refused direction is the end of the row**: a `<Slide required>` waiting for its
  answer, a `preventNavNext`. Nothing is walked to and then taken back.
- **`travelByDrag` and `travelByScroll`** (`SlideContainer`) turn a finger, or a wheel
  and a trackpad, off per axis. `RouteTravel` has `travelByDrag` alone, about every
  hand.

Two costs of `RouteTravel`:

- **`position: sticky` does not stick inside a row of two pages or more while the
  document scrolls**, `travelByDrag={false}` or not: the row is a scroller, and it
  never scrolls vertically. A page that scrolls by itself is not concerned.
- **What lies above and before the row must be whole pixels tall and wide.**
  Otherwise the arriving page drops by a device pixel when the row lands (dev warns).

## A box pushed aside: the press

- A press becomes a travel after 10px with a mouse, 6px with a finger or a pen, on
  the axis it leans on then, for good. The reading favors the box's axis, except where
  something under the finger scrolls the other way. A tap that shakes more than 6px
  loses its click; why 6px is in
  [mobile_touch.md](./mobile_touch.md#the-browser-decides-about-8px-in-and-does-not-wait).
- Letting go asks where the hand is about to put things: where the box stands plus
  half a second at the finger's speed, against half the box. So a flick goes, and a
  hand thrown back comes back.
- A `BottomSheet` rests anywhere the hand was about to put it, and at an end when it
  would land within 48px of it.
- Pulling towards nothing resists, and comes back.
- **The box needs no `user-select: none`**: the selection is dropped as the travel
  starts, and text can still be selected by a press that starts no travel.

## Who owns a gesture

A box pushed aside gives the press up to five things inside it, all read at the
press:

1. **What says so itself**: a field, a `contenteditable`, a `select`, a range; a
   `data-drag-handle`; anything carrying `data-no-drag-travel`; an element whose
   [`selfInteractions`](./interactions.md#an-affordance-inside-somebody-elses-box-selfinteractions)
   names `drag` or `"*"`; a popover or a `<dialog>` inside the box.
2. **A scroller with room left that way.** It keeps the whole stroke; one started at
   its end is the box's.
3. **Another travelling box**, see [Boxes inside boxes](#boxes-inside-boxes).
4. **Something picked up and carried**, see
   [Something being carried inside a box](#something-being-carried-inside-a-box).
5. **A surface in the top layer**, see
   [A surface in the top layer](#a-surface-in-the-top-layer).

A button, a link or a checkbox is **not** in the list: a drag from one travels, and
its click is swallowed, so an `onClick` needs no distance check of its own. The
browser's own drag of a link or an image is refused too; `data-no-drag-travel` keeps
it. A field that only opens something (a picker's façade) says `data-press-only`, and
a travel starts there.

A `Dialog` sheet is pushed only from its grip: its header, anything carrying
`data-swipe-grip`, and the [`Dialog.Grip`](./popup_open.md#the-bar-that-says-so-dialoggrip)
bar. With none of them it is not pushed at all. A `SidePanel`, and a `Popover` with
`closeByDrag`, are pushed from their whole surface.

A `BottomSheet` is moved by its head both ways. Elsewhere, content pulled down scrolls
first and shrinks the sheet once at its top; content pushed up grows the sheet first,
and scrolls only once it is at its full height. A box scrolling inside the content
keeps rule 2, except a `BottomSheet.Body` (see
[scroll.md](./scroll.md#a-bottomsheet-and-the-list-in-it)). A wheel never moves the
sheet.

### Boxes inside boxes

The innermost box takes the gesture on the axis it walks; the boxes around it keep the
other axis. It is decided when the stroke starts: an inner row on its last slide leans
on its wall, it does not hand the gesture over.

When the boxes say ONE place between them, they bind one state: see
[state_binding.md](./state_binding.md#a-control-that-shows-part-of-a-bigger-answer).

### Something being carried inside a box

A drag shares a finger with a travel the same way: what is picked up says which axes it
walks (see [drag_interactions.md](./drag_interactions.md)), and the box above keeps what
is left. A list reordered vertically inside a row of slides swiped sideways: both work,
with nothing to declare. When both want the same axes, the press is the piece's.

Something locked with
[`"refuse"`](./drag_interactions.md#the-hand-pulls-and-nothing-follows-refuse) takes no
axis. A dedicated `data-drag-handle` takes the press outright.

### A surface in the top layer

A popover, a modal `<dialog>` or a fullscreen element is written inside what opened it
and painted over the screen. A gesture on it never reaches the boxes and scrollers it
covers.

### A navi component that reads the pointer marks ITSELF

`data-no-drag-travel` is written by the component that takes the pointer, never by
whoever puts it in a page: the caller cannot know that a `Table` drags its columns or a
`Wheel` spins under a thumb. The rule holds for yours: a component that reads the pointer
by hand, rather than through `interactions`, marks its own element.

### What is contained, and what still leaks

A travel does not scroll the page behind it, bounce it, or go back in history. navi says
so on everything it knows scrolls inside the box: a `Box` with an `overflow`, a
`textarea`, a `select` showing a list.

One case leaks, in Chrome and Edge, under a box pushed aside: a scroller navi does not
know about (`<div style="overflow: auto">`, a third-party widget) hands its leftover
scroll to the page. Use a `Box` with an `overflow`, or write
`overscroll-behavior-x: contain` on it (for a box travelling sideways).

## The two rows

|                               | `SlideContainer`                  | `RouteTravel`                               |
| ----------------------------- | --------------------------------- | ------------------------------------------- |
| what the screens are          | `<Slide>`s in one box             | routes                                      |
| what says which is here       | a `signal`, `current` / a command | the URL                                     |
| what a screen not on it shows | itself, built or `mount="near"`   | itself once visited; before that, see below |
| what says the order           | the layout map                    | the `<Route>` children, or `routes`         |

A `RouteTravel` page not visited yet is built under the finger. Before that its pane is
empty, unless `renderNeighbour` says what stands there. `<RouteTravel prefetch>` asks for
its data before the hand arrives. See
[navigation.md](./navigation.md#tabs-that-travel-routetravel).

To draw something that follows the row (a trait under your own tab bar), a
`<Nav currentIndicator>` needs nothing. For a `SlideContainer`, mark the element
`data-slide-container-follows={id}`; the box and each follower then carry:

| On the element                | Meaning                                                                 |
| ----------------------------- | ----------------------------------------------------------------------- |
| `--slide-travel-progress`     | where the picture stands, in boxes: 0 on the slide, +1 before, -1 after |
| `data-slide-current`          | the current slide, changed at rest only                                 |
| `data-slide-heading`          | the slide the row is on its way to, until it lands                      |
| `data-slide-travel-base`      | the slide the progress counts from, when not the current one            |
| `data-slide-travel-toward`    | the slide it moves towards                                              |
| `navi_slide_state` (an event) | one of the facts above changed; its `detail` holds them all             |

A component reads the same with `useSlideContainer`; code that paints by hand listens to
`SLIDE_STATE_EVENT` and reads `readSlideContainerState(element)`, rather than watching
attributes a finger rewrites on every frame.
