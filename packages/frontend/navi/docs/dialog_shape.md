# The shape of a dialog

Where a `Dialog` sits and how big it gets. What scrolls inside it is
[`scroll.md`](./scroll.md); what opens it is [`popup_open.md`](./popup_open.md).

- [A dialog is sized by its content, never by a `width`](#a-dialog-is-sized-by-its-content-never-by-a-width)
- [The ceiling nobody sets](#the-ceiling-nobody-sets)
- [One dialog, two shapes](#one-dialog-two-shapes)
  - [What makes a dialog a sheet](#what-makes-a-dialog-a-sheet)
- [A sheet that stays in the page is not a dialog: `BottomSheet`](#a-sheet-that-stays-in-the-page-is-not-a-dialog-bottomsheet)
- [Saying the two shapes at once](#saying-the-two-shapes-at-once)
- [`marginWithContainer` decides the gap AND the ceiling](#marginwithcontainer-decides-the-gap-and-the-ceiling)
- [Holding a size while the dialog is open](#holding-a-size-while-the-dialog-is-open)
- [A `layer="local"` dialog answers to its container](#a-layerlocal-dialog-answers-to-its-container)
- [Reaching all of this through a `Picker` or a `SplitButton`](#reaching-all-of-this-through-a-picker-or-a-splitbutton)

## A dialog is sized by its content, never by a `width`

`Dialog` has no `width` prop. What it holds knows how wide it should be, and a caller
states **bounds**:

| what you want to say                    | how                       |
| --------------------------------------- | ------------------------- |
| "not narrower than this"                | `minWidth` / `minHeight`  |
| "not wider than this"                   | `maxWidth` / `maxHeight`  |
| "as wide as the container allows"       | `expandX` / `expandY`     |
| "as wide as the control that opened it" | `sizeFromAnchor` (opt-in) |

`sizeFromAnchor` sets a **floor**, never a width.

## The ceiling nobody sets

Above every bound there is one navi always applies: the container, minus
`marginWithContainer` on both sides. **No combination of props can produce a dialog that
overflows its container**, so do not defend against it.

The container is the app's own screen for `layer="top"` (the visual viewport minus the
app's bands, see [`safe_area.md`](./safe_area.md)) and the positioned ancestor for
`layer="local"`. The ceiling follows the virtual keyboard: a centered dialog reflows as it
opens, with nothing to wire. A modal covered by another modal waits until it is back on
top.

## One dialog, two shapes

`dockedOnSmallTouchScreen` turns the dialog into a sheet, flush against one edge of the
screen, on a phone. Everywhere else nothing changes.

```jsx
<Dialog dockedOnSmallTouchScreen />          // top: the keyboard cannot reach it
<Dialog dockedOnSmallTouchScreen="bottom" /> // no field in here, thumbs first
```

- `true` rests it on the **top** edge: the keyboard rises below it, and the field stays
  where the finger found it.
- `"bottom"` rests it where the thumbs are, for a sheet one reads and taps. A bottom sheet
  one types into is reflowed above the keyboard at every keystroke, which does not show on
  a desktop. Dev warns when one holds a field.

A bottom sheet may hold fields on purpose when it is so tall that they stay above the
keyboard, with its height held (`minHeight`, or `sizing="frozen"`).
`keyboardInBottomSheet="accepted"` says so and silences the warning; it changes nothing
else.

```jsx
<Dialog
  dockedOnSmallTouchScreen="bottom"
  keyboardInBottomSheet="accepted"
  minHeight="85dvh"
>
```

- **The edge is said here, not with `positionArea`**, which places both shapes:
  `positionArea="bottom"` also pins the centered box to the bottom of a desktop window.
- **"Small touch screen" is a finger and a phone's shape** (`smallTouchScreenSignal`): neither a
  tablet nor a narrow desktop window docks.
- **Docking only supplies defaults** (the edge, `marginWithContainer={0}`, `expandX`,
  `scrollCapture`), so each can still be set. `expandX={false}` leaves a floating box against
  the edge; to cap the centered shape, use `maxWidth`.
- **`expandY` (or `expand`) cancels docking**: the dialog already touches both edges.
- **A `Dialog` follows the screen live.** A `Picker` picks popover or dialog again at each
  opening. A `Popup` picks once for its lifetime, and never docks when mounted as a popover.
- **What a flush dialog holds stops at the device's band** (notch, home indicator), while its
  surface reaches the edge. Nothing to add.

### What makes a dialog a sheet

Where it rests: docked, or flush on the top or bottom edge by its own props, on every screen.

```jsx
// A sheet on every screen, pushed down under a mouse too.
<Dialog
  dockedOnSmallTouchScreen="bottom"
  positionArea="bottom"
  marginWithContainer={0}
  expandX
>
  <Dialog.Grip />
</Dialog>
```

A sheet is pushed back out through its edge: see
[popup_open.md](./popup_open.md#pushed-out-by-hand).

A dialog that is no sheet can hold one, such as the bench under a card in a dialog filling the
screen. That part says `data-swipe-to-close="bottom"` (or the edge it rests on), and pushing it
by its grips closes the dialog:

```jsx
<Dialog expand animation="lifting" …>
  <Box data-lift>{court}</Box>
  <Box data-swipe-to-close="bottom">
    <Dialog.Grip />
    {bench}
  </Box>
</Dialog>
```

## A sheet that stays in the page is not a dialog: `BottomSheet`

A docked `Dialog` is a layer over the app, gone once closed. The list under a map is the other
kind: collapsed, it is a strip one goes on reading; pulled up, it rests where it is let go; and
the map stays live at any height. That is `BottomSheet`, and no set of `Dialog` props makes one.

```jsx
<div style={{ position: "relative", height: "100%" }}>
  <Map />
  <BottomSheet id="slots_sheet" signal={listOpenSignal} openHeight="50%">
    <BottomSheet.Head alignX="center">7 slots</BottomSheet.Head>
    <List id="slots_list" scroller="parent">
      …
    </List>
  </BottomSheet>
</div>
```

- **It belongs to its positioned ancestor**, whose height is its full height unless `maxHeight`
  keeps part of it in view.
- **Collapsed, it is its head.** The strip is exactly as tall as `BottomSheet.Head`; what lies
  below is out of reach, keyboard and screen reader included.
- **Open means resting anywhere above its head.** A finger leaves it where it lets go. Anything
  else that opens it takes it to `openHeight`.
- **Given an `id`, it comes back at the height it was left**, by the rules of a list's position
  (see [scroll.md](./scroll.md#a-list-that-comes-back-one-id-one-list)).
- **Its open state is a popup's**: `signal`, `navState`, the same commands (see
  [popup_open.md](./popup_open.md#when-the-app-holds-the-open-state)). With a `signal` whose
  `history` is `"push"`, Back collapses it.

Which press pulls it is in [drag_to_travel.md](./drag_to_travel.md#who-owns-a-gesture), what
scrolls inside it in [scroll.md](./scroll.md#a-bottomsheet-and-the-list-in-it).

## Saying the two shapes at once

State the bounds of the centered shape and the docking together. Each applies where it means
something:

```jsx
<Dialog dockedOnSmallTouchScreen minWidth="12rem" maxWidth="16rem">
```

Docking withdraws `maxWidth`, since a sheet is full width. `minHeight` and `maxHeight` keep
applying.

> **Trap: do not re-derive the docking condition in the app.**
>
> ```jsx
> // WRONG
> maxWidth={smallTouchScreenSignal.value ? undefined : "16rem"}
> ```
>
> Docking also depends on `expandY`, and its rule is navi's to change.

## `marginWithContainer` decides the gap AND the ceiling

The gap a dialog keeps with the edges of its container is also what its ceiling is computed
from. It defaults to 3% of what holds the dialog (`3appw`, or `3cqw` for `layer="local"`) and
accepts:

- a number of pixels, or a spacing word (`"s"`, `"m"`…);
- a viewport length: `appw`/`apph` for the app's own screen, `vvw`/`vvh` for the visual viewport;
- a container length: `cqw`/`cqh`.

A percentage or a `calc()` cannot be resolved here: navi warns and places the dialog flush. Pass
`0` for something meant to sit flush; docking already does.

## Holding a size while the dialog is open

`sizing="frozen"` measures the dialog once and holds it until it closes, for a surface acted upon
while it is open (emptying a queue): the row being aimed at must not move under the finger. The
ceiling keeps winning. A dialog opening on skeletons says
`sizing={loading ? "auto" : "frozen"}`.

## A `layer="local"` dialog answers to its container

`layer="top"` (the default) is placed against the screen. `layer="local"` is confined to its
positioned ancestor and clipped by it, and every bound is measured against that. The ancestor's
scroll is locked while it is open; `scrollCapture` extends the lock to the whole page.

A sheet at the bottom of the screen is `layer="top"`, even when the page behind must stay live:
that is `backdrop={false}` (see
[`popup_backdrop.md`](./popup_backdrop.md#is-there-a-backdrop-at-all)).

## Reaching all of this through a `Picker` or a `SplitButton`

A `Picker` exposes the dialog's bounds under prefixed names (`dialogMinWidth`, `dialogMaxWidth`,
`dialogExpandX`…), next to `dockedOnSmallTouchScreen` and `marginWithContainer`. One differs:
`dialogSizeFromAnchor` makes the trigger's width the ceiling as well as the floor (see
[popup_lift.md](./popup_lift.md#same-width-or-a-wider-box)).

A `SplitButton`'s menu is a popover unless it says `mode="dialog"`, and its `dialog*` props do
nothing until then. It forwards only the popup props its JSDoc lists; any other lands on the
split button's own box.
