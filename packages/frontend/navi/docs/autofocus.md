# Where the keyboard goes, and when a ring shows

When a dialog, a popover, a slide or a page arrives, something in it has to hold the keyboard.
`autoFocus` is how each element takes part in that decision. navi also decides whether what
receives the focus shows a ring.

- [What we want](#what-we-want)
- [The ladder](#the-ladder)
- [A popup that is read before it is filled](#a-popup-that-is-read-before-it-is-filled)
- [On a touch device: the surface is what one arrives on](#on-a-touch-device-the-surface-is-what-one-arrives-on)
- [A popup opening beside a field being typed in](#a-popup-opening-beside-a-field-being-typed-in)
- [What a field says about itself](#what-a-field-says-about-itself)
- [A page arriving, and a return](#a-page-arriving-and-a-return)
- [The ring is decided too](#the-ring-is-decided-too)
- [When a popup closes](#when-a-popup-closes)
- [Moving the focus yourself](#moving-the-focus-yourself)

## What we want

On a phone, focusing a field raises the keyboard, which takes a third of the height, and the
popup scrolls to the field: the title and the sentence saying why the field is asked for are gone
before anyone read them. Hence the rule: **the surface is read, then touched.** The keyboard rises
when the user asks for it, or when a field says it is what the user came for.

## The ladder

Whoever hands out the focus tries these in order, and stops at the first that leads somewhere
focusable:

1. the element that held the focus when this container was last closed;
2. the first `autoFocus`, the container's own tried last: a field that says it wins over the
   surface around it;
3. the first focusable element (skipped [on a touch device](#on-a-touch-device-the-surface-is-what-one-arrives-on));
4. an `autoFocus="last-resort"`, the deepest first, the container's own last;
5. what held the focus before the opening.

Content that arrives a moment after the opening still takes it when nothing else did.

## A popup that is read before it is filled

`autoFocus` on the `Dialog`/`Popover` itself:

```jsx
<Dialog autoFocus>
  <Title>Almost there</Title>
  <Text>We need a first name so the others know who joined.</Text>
  <Input name="first_name" />
</Dialog>
```

The focus lands on the surface: no keyboard, no scroll, and Tab starts from the top. It is not the
default, `"last-resort"`, which means the opposite: "anything in here before me".

## On a touch device: the surface is what one arrives on

Where the keyboard is a virtual one (`pointer: coarse`), an arrival skips step 3 of the ladder: the
focus goes where something asked for it, otherwise to the surface. This holds for every arrival,
slides included, whatever brought it.

### When the pointer is not the device

Some platforms draw what is focused whatever the pointer, such as an iPhone app running on an
Apple-silicon Mac. The app knows, and says so once, before the first render:

```js
import { setTouchScreen } from "@jsenv/navi";

if (isNativeIosApp) {
  setTouchScreen(true);
}
```

It also decides, with the screen's shape, whether a dialog docks as a sheet. CSS
`@media (pointer: coarse)` rules keep following the real pointer.

### Opting a field back in

A popup really opened to type in says so on the field, touch device included:

```jsx
<Dialog>
  <Title>Leave a comment</Title>
  <Textarea name="comment" autoFocus />
</Dialog>
```

A popup holding one field is not necessarily opened to fill it: it is often opened to read what the
field holds.

## A popup opening beside a field being typed in

Suggestions under a search box, a menu beside a message field, a toast: the user goes on typing.
`autoFocus={false}` on the `Popover` leaves the keyboard with whoever has it:

- neither the opening, nor a press on the wall, nor a press on the popover's own surface takes it;
- a control pressed inside does take it, and it goes back to the field when the popover closes. A
  phone may not raise the keyboard again for that. When it must stay up through the choice, hold
  the entries in a `Box` that cancels its `mousedown`;
- **the popover hears no key**: Escape and the arrows go to the field. So on a computer, a menu
  wants the focus.

On a `Dialog`, `autoFocus={false}` does not do this: a modal makes the page behind it inert, so the
field cannot keep the keyboard, and the opening hands out the focus.

The browser also focuses the button pressed to open it. A `Button` with a `command` needs
`onMouseDown={(e) => e.preventDefault()}`. A `Picker`'s trigger needs nothing, and its popup's
`autoFocus` is named `popupAutoFocus`:

```jsx
import { Picker, touchScreenSignal } from "@jsenv/navi";

<Picker
  picksNothing
  mode="popover"
  popupAutoFocus={touchScreenSignal.value ? false : undefined}
  aria-label="Attach"
  ui={<PlusIcon />}
>
  …
</Picker>;
```

`mode="popover"` is not optional: on a narrow screen the picker would open a modal dialog, which
takes the focus from the field whatever `popupAutoFocus` says.

## What a field says about itself

- `autoFocus`: "I am what the user came for".
- `autoFocus="restore"`: "never on a fresh open, but bring me back". Reopening returns to it.
- `autoFocus="last-resort"`: "anything else in here before me". For a close button, a chevron. A
  `Dialog`/`Popover` says it about itself by default.

## A page arriving, and a return

A page is an arrival like the others. When the router puts something new on screen and the focus was
in what left, or on nothing, the keyboard goes to the page once it has rendered, through the ladder.
A page still waiting for its data is asked again once it is there. Holding nothing focusable, it
leaves the focus on `<body>`: a heading with `tabIndex={-1}` and `navi-autofocus="last-resort"` makes
a page its own surface, and a screen reader then says where one arrived.

- A focus held anywhere that stays (a tab above the routes, a bottom bar) is left where it is, and so
  is one the reader moved meanwhile.
- A load places nothing beyond what asks for it. An address with a `#hash` is answered by that element
  ([navigation.md](./navigation.md)).
- **A return** goes to the link that leads to the address just left, when the page draws one, and
  through the ladder otherwise.

navi marks where a page starts and ends with two empty `<template>` elements: a `:first-child` or
`:last-child` rule aimed at a page's root sees them first.

## The ring is decided too

The browser cannot tell a focus that came from code after a click from one after a key. navi answers
with the **modality of what asked**:

- the keyboard: a ring;
- a finger or a mouse: no ring;
- the element is **editable**: a ring anyway, since someone about to type has to see where.

### In your CSS

Use `[data-focus-visible]` rather than `:focus-visible`. navi writes it on its own controls, and on a
`Box` whose `style` holds a `":focus-visible"` key. It also covers an element whose controlling element
holds the focus (a listbox, while its combobox input does).

```css
.my_row[data-focus-visible] {
  outline: 2px solid var(--navi-focus-outline-color);
}
```

## When a popup closes

The focus goes back to what held it when the popup opened, the trigger most of the time. A popup that
closes because it is unmounted gives it back too, unless that element is gone or something else took the
focus meanwhile, such as the page arriving.

## Moving the focus yourself

Prefer `autoFocus`: navi then picks the moment, the ring, and does not scroll. When you have to move it,
use `moveFocusTo`, never `element.focus()`, which lets the browser decide the ring and scroll:

```js
import { moveFocusTo } from "@jsenv/navi";

moveFocusTo(searchInputElement);
```

`focusVisible` forces the ring, and `preventScroll: false` brings the element into view.
