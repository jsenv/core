# The backdrop

What a `Dialog`, a `Popover`, and everything built on them (`Popup`, `SidePanel`, a
`Picker`'s popup) lays between itself and the page.

Three independent questions:

1. **Is there anything between the popup and the page?** `backdrop`.
2. **What does a press outside do?** `pressOutside`: `"close"`, `"cancel"`,
   `"capture"` (absorbed), `"ignore"`.
3. **How far does what is behind withdraw?** The paint: `backdropVariant`,
   `backdropColor`, `backdropFilter`.

How much the page withdraws says nothing about what the press does, and neither says
whether the page is still reachable.

## Is there a backdrop at all

A backdrop is a wall: the element the pointer hits instead of the page. So a popup that
closes on an outside press spends that press, and a second one is needed to do what the
user was pointing at. That is right when the page has withdrawn. It is wrong over a map
or a plan that looks as pressable as a second ago:

```jsx
<Popover pressOutside="close" backdrop={false}>
```

With no wall, the popup closes and the same press is answered by whatever it landed on.

**It is not `backdropVariant="invisible"`.** A wall that is not painted still eats the
press: right for a menu whose dismissing press must not also press what is under it.

**It decides whether a popup is modal.** Only a top-layer `Dialog` with a wall is modal:
everything behind it is inert, the focus is trapped, and the phone's back gesture
dismisses it. A `Popover`, a `layer="local"` dialog, a dialog with `backdrop={false}` or
one in a [`PopupGroup`](#popups-that-hand-over-to-each-other-popupgroup) is not. What a
non-modal dialog outside a group gives up is that back gesture, which no web API offers
to anything but a modal. Without a wall, Tab leaves it too, deliberately: the page is
meant to be reachable.

A sheet at the bottom of a phone's screen, over a map still in use, is therefore:

```jsx
<Popup dockedOnSmallTouchScreen="bottom" layer="top" backdrop={false}>
```

Not `layer="local"`, which would confine the sheet to the box it was declared in.

`pressOutside="capture"` with `backdrop={false}` is a contradiction, and navi warns.

## Where the outside begins

"Outside" is outside the popup's border box. That is wrong for a popup with no surface
of its own (transparent, no padding), where the space between what the children paint
looks like backdrop. Only the caller knows which box is decoration, and says it:

```jsx
<Box data-navi-popup-outside flex justifyContent="center">
  <HourWheel />
</Box>
```

A press on that row, beside the wheel, does what a press on the backdrop does.

- **The marker answers for its element, never for its descendants**: a press on the wheel
  is a press on the popup. A nested see-through box needs its own marker.
- **Mark free space, not the gaps between things.** The margin beside a centred control, or
  the height a slot reserves while it is hidden, is free space. The column that stacks the
  sheet's parts is not: marking it turns every gap into a dismissal, where a thumb lands
  on its way to the next control.
- **Inside a box that travels by drag** (a row of slides, a sheet), the popup closes on the
  click rather than at the press, so a swipe starting there does not close it.

A box that only reserves space gives the marker back when its content returns:

```jsx
<Box data-navi-popup-outside={sunControls ? undefined : ""} height="3em">
  {sunControls}
</Box>
```

### A box of the page that is not outside

`data-navi-popup-inside` is the other direction: a box of the page whose press must not
close that popup. On a board with one panel for all its cards, pressing another card
changes what the panel shows; without the marker the panel would close and reopen.

```jsx
<SidePanel
  id="error_panel"
  signal={openCardIdSignal}
  backdrop={false}
  closeByPressOutside
>
  …
</SidePanel>

<Box data-navi-popup-inside="error_panel" interactions={{ click: openCard }}>
  …
</Box>
```

The value is the popup's `id` (several, separated by spaces). Unlike the outside marker, it
answers for its whole subtree. It only means something when the page hears the press:
`backdrop={false}`, or a box of the popup's `PopupGroup`.

### `pointer-events: none` and `inert` are not this

They take the box out of hit-testing, so the press is answered by an ancestor, which is
still inside the popup. On a marked box they make the marker unreachable. On a decoration
_inside_ a marked box, `pointer-events: none` is useful: the press falls to the marked box.

## Popups that hand over to each other: `PopupGroup`

On a row of score cells, each a picker, a wall costs one press to dismiss and a second to
open the next cell. `backdrop={false}` gives the press back but leaves the whole page live.
`PopupGroup` moves the wall around a box of the page:

```jsx
<PopupGroup backdropColor="rgb(6 10 20 / 60%)">
  <Picker mode="popover">…</Picker>
  <Picker mode="popover">…</Picker>
  <Button action={addSet}>+</Button>
</PopupGroup>
```

While one of its popups is open, what the group holds stays lit and live, and the rest of
the screen is behind the wall. For score cells, a menu bar, a toolbar.

### Inside is the DOM

A popup is a member by being rendered inside the group, with no name to give. Every other
control in it is pressable too. A popup opened from inside a member is in front of it, not
a peer.

**What is not a descendant of the group is behind the wall, wherever it is painted**: the
browser makes it inert, whatever its `z-index`. What is lit is the group's whole box, so
make it the smallest box that holds the peers.

### What a press does while one is open

- On another popup's trigger: the open popup closes and that one opens, in the same press.
- On anything else in the group: the open popup closes, and the press does its thing.
- On the wall: the open popup closes, and nothing else hears the press.
- Inside the open popup, or on a box marked `data-navi-popup-inside` for it: nothing closes.

A popup that refuses to close, on a value that does not validate, keeps the press. A
member's `pressOutside` works as everywhere, except that `"ignore"` closes like `"close"`,
there being no page to reach. Its `backdrop={false}` changes nothing.

### The group is the modal, its popups are not

- **Escape and the back gesture** close the open popup as a cancel, and the keyboard stays
  in the group. A group works inside a sheet.
- **The wall is the group's.** `backdropVariant`, `backdropColor`, `backdropFilter` and
  `themeColor` go on `<PopupGroup>`; a member's backdrop props are not read, and dev warns.
- **The page behind does not scroll** while a `Popover` or a `Dialog` of the group is open.
  A callout lets it scroll, as anywhere.

### While one is open, the group leaves the page

The group is a `<dialog>`, closed at rest and styled as a `<div>` would be. While one of its
popups is open it is shown in the top layer where it stands, and an invisible placeholder,
marked `navi-out-of-flow`, holds its place just before it. A `:first-child` or
`:nth-child` rule around the group counts it (see
[`css_architecture.md`](./css_architecture.md#counting-children-what-navi-puts-in-your-tree)).

## Painting one popup: two props

```jsx
<Dialog backdropColor="rgb(6 10 20 / 88%)" backdropFilter="blur(4px)">
```

`backdropColor` is the wash, `backdropFilter` what it does to the picture underneath. Either
alone is fine. `Popup`, `SidePanel`, `Picker` and `SplitButton` forward both.

## Painting every popup: the theme tokens

The app's own choice goes on `:root`. Each kind has a colour **and** a filter:

| kind                                            | tokens                                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------- |
| the default (`pressOutside` close/cancel)       | `--navi-backdrop-close-background`, `--navi-backdrop-close-backdrop-filter`       |
| `pressOutside="capture"`                        | `--navi-backdrop-capture-background`, `--navi-backdrop-capture-backdrop-filter`   |
| `backdropVariant="discrete"`                    | `--navi-backdrop-discrete-background`, `--navi-backdrop-discrete-backdrop-filter` |
| `animation="lifting"`, `backdropVariant="lift"` | `--navi-backdrop-lift-background`, `--navi-backdrop-lift-backdrop-filter`         |

Under `pressOutside="ignore"`, a top-layer `Dialog` still paints the `close` pair, a
`layer="local"` dialog paints nothing but keeps its wall, and a `Popover` has no backdrop.
`"ignore"` is `SidePanel`'s default.

A prop wins over every token and over `backdropVariant`.

## The one animation that decides its own backdrop

`animation="lifting"` brings an opaque, blurred wall rather than the light wash: what is
lifted is what the eye is on, and anything legible behind competes with it.
`backdropVariant="discrete"` asks for the light wash back. `backdropVariant="lift"` gives
that wall to a popup that does not lift: a picture opened full, a plan.

## Above the screen: the browser's colour

On a phone the browser paints a band above the page (Chrome's address bar, an installed
app's status bar) in the colour of `<meta name="theme-color">`. A backdrop that stops under
a band at full brightness looks broken, so navi computes that colour from what is on screen:

- **The page says its own with `<Head>`**, the last to arrive winning. A meta written in the
  HTML shows when no `<Head>` gives one:

  ```jsx
  <Head>
    <meta name="theme-color" content="#2563a8" />
  </Head>
  ```

- **Each open top-layer popup paints over it**: its backdrop, then its own background when a
  dialog is flush with the top edge.

Nothing is written at the call site. `themeColor` is for what navi cannot read: a colour, for
a surface painted with an image or a gradient; `false`, to leave the colour under the popup as
it is. For the whole app:

```css
:root {
  --navi-popup-theme-color: none; /* auto (default), none, or a colour */
}
```

A `theme-color` meta in the HTML cannot do this: every popup paints over it. The prop wins over
the token.

**Do not put a `<Head>` inside a popup for its colour.** It counts as the page's, under every
popup, and stays after the closing since a popup keeps its content.

## Why props, and not a rule in the app's stylesheet

**The backdrop is not inside the popup**, and which element it is depends on the renderer:

| popup                  | its backdrop                                             |
| ---------------------- | -------------------------------------------------------- |
| `Dialog layer="top"`   | the native `::backdrop` of the `<dialog>`                |
| `Dialog layer="local"` | a sibling element                                        |
| `Popover`              | a sibling element                                        |
| a popup of a group     | the native `::backdrop` of the `PopupGroup`'s `<dialog>` |

A custom property set on the popup reaches the first and silently misses the siblings. The
props reach whichever element paints.
