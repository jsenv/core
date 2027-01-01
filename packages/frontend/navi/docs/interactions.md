# `interactions` — a component that answers more than a click

- [What we want](#what-we-want)
- [The prop](#the-prop)
  - [The values](#the-values)
  - [The interactions navi detects](#the-interactions-navi-detects)
  - [A hold that follows the finger](#a-hold-that-follows-the-finger)
  - [Keys](#keys)
- [Which interaction asked](#which-interaction-asked)
- [Reaching the control](#reaching-the-control)
- [What a swipe draws, and what it leaves to you](#what-a-swipe-draws-and-what-it-leaves-to-you)
- [Twice, whichever hand it is](#twice-whichever-hand-it-is)
  - [The click on the way there](#the-click-on-the-way-there)
- [An affordance inside somebody else's box: `selfInteractions`](#an-affordance-inside-somebody-elses-box-selfinteractions)
  - [Where the zone blocks: does it write to the control it sits in?](#where-the-zone-blocks-does-it-write-to-the-control-it-sits-in)
  - [The third question: whose value is it?](#the-third-question-whose-value-is-it)
  - [The fourth question: whose wait is it?](#the-fourth-question-whose-wait-is-it)
  - [On something you draw yourself](#on-something-you-draw-yourself)
  - [When the affordance should sit OUTSIDE instead](#when-the-affordance-should-sit-outside-instead)
- [Tuning](#tuning)
- [Registering an interaction navi does not have](#registering-an-interaction-navi-does-not-have)
- [Things worth knowing before guessing](#things-worth-knowing-before-guessing)
- [Reference](#reference)

## What we want

An element answers a gesture (a row swiped aside, a card held down, a shortcut)
and the person writing it only has to **name** the gesture and say what it does.

Detecting a gesture is the easy part. What is hard is around it: which nested box
owns the press, which gesture a press turns out to be, the click the browser fires
afterwards, and whether the element may be interacted with at all. Some of it has
to be settled before the first pixel moves, so a `pointerdown` listener written by
hand gets it wrong.

## The prop

`interactions` is a prop of `Box`, so it works on anything built from one: `Box`,
`List.Item`, `Button`, `Link`, the field components. Its keys are event types, its
values say what the interaction does.

```jsx
<Box
  interactions={{
    "swipe_right": "request_action",
    "swipe_left": (event) => markUnread(event),
    "longpress": (event) => openMenu(event),
    "keyboard:ctrl+backspace": "request_action",
  }}
/>
```

It adds, it does not replace: a control keeps its own wiring for `action`. One
thing moves: a control that asks for its action on the press
(`actionEvent="mousedown"`) waits for the `click` as soon as a gesture that reads
the press is declared.

A plain `Box` does nothing with `action` (dev warns). A click on it is an
interaction like the others: `interactions={{ click: onSelect }}`. The click left
behind by a gesture is swallowed.

### The values

| Value                 | Meaning                                               |
| --------------------- | ----------------------------------------------------- |
| `"request_action"`    | ask the nearest control for its `action` prop         |
| `"request_ui_action"` | ask it for a ui action (what says "the user acted")   |
| a function            | do this, with the interaction event as only argument  |
| `"--navi-…"`          | run this command, aimed by the element's `commandFor` |
| `"refuse"`            | it does not happen, and the hand is told so           |

A falsy value means "not this one": `{ swipe_right: canArchive && archive }`.
`"refuse"` is for the carrying interactions, where an object is locked rather than
deaf (see
[`refuse`](./drag_interactions.md#the-hand-pulls-and-nothing-follows-refuse)).

A value can also be an object, `{ answer, verb, optimistic }`, `answer` being one
of these:

```jsx
<List.Item
  interactions={{
    reorder: { answer: saveOrder, verb: "PUT" },
    toss: { answer: remove, verb: "DELETE" },
    swipe_left: { answer: archive, verb: "PATCH" },
  }}
/>
```

- `verb` says the answer writes. Under a [network policy](./network_policy.md)
  holding writes, the interaction is refused before anything moves, in the
  policy's words.
- `optimistic` is for a `reorder` or a `land` drawn at once and written after
  ([drag_interactions.md](./drag_interactions.md#answered-at-once-optimistic)).

### The interactions navi detects

| Key                                                | Read from                                      |
| -------------------------------------------------- | ---------------------------------------------- |
| `mousedown` `mouseup` `click` `contextmenu`        | the browser's own events                       |
| `swipe_left` `swipe_right` `swipe_up` `swipe_down` | a press that travels                           |
| `longpress`                                        | a press held still                             |
| `longpress_move` `longpress_end`                   | where the held finger goes, and how it leaves  |
| `double_click` `single_click`                      | two presses in a row, or one that stayed alone |
| `move` `reorder` `land` `toss` `leave`             | the element carried, and what letting go means |
| `moving` `carrying`                                | the same carry, told on every frame            |
| `grab` `release` `settle` `refuse`                 | the moments of a carry                         |
| `pan` `zoom`                                       | a surface under the hand, or under a wheel     |
| `"keyboard:<shortcut>"`                            | keys, e.g. `"keyboard:ctrl+backspace"`         |

The carrying family and the surface have a file each:
[drag_interactions.md](./drag_interactions.md) and [pan_zoom.md](./pan_zoom.md).
There is no `dblclick`, see [Twice, whichever hand it is](#twice-whichever-hand-it-is).
A name nothing detects gets a dev warning.

**One hold per press.** Of two nested `longpress`, the inner one answers and the
outer never fires (dev says so). A press on something carried inside the element
is that thing's too. Two things on one card want a hold and a click, not two holds.

### A hold that follows the finger

Hold to record, slide away to cancel, let go to send:

```jsx
<Button
  interactions={{
    longpress: startRecording,
    longpress_move: (event) => showCancelZone(event.detail.dx < -80),
    longpress_end: (event) =>
      event.detail.cancelled || event.detail.dx < -80 ? discard() : send(),
  }}
>
  Hold to record
</Button>
```

Both carry `x`, `y`, and `dx`, `dy` from where the press landed. `cancelled` is
true when the browser took the touch rather than the finger letting go.

- Declare them from the start, not once the hold fired.
- Until the hold fires, a finger that moves scrolls what is around the element, as
  anywhere. Once it has fired, nothing scrolls until the finger leaves. Where a press
  must never scroll, say `touch-action: none` on the element.
- The finger is followed even if the element unmounts meanwhile (a recorder bar
  taking the button's place), so these callbacks may run after an unmount.

### Keys

A declared key takes the key: the browser's default does not happen. On a field
this includes the field's own keys, so a text field can say what its arrows do:

```jsx
const step = (event, seconds) => {
  const input = findEvent(event, "keydown").target;
  const next = secondsToText(textToSeconds(input.value) + seconds);
  dispatchRequestSetUIState(input, next, { event });
};

<Input
  value={secondsToText(start)}
  interactions={{
    "keyboard:arrowup": (event) => step(event, 1),
    "keyboard:arrowdown": (event) => step(event, -1),
    "keyboard:shift+arrowup": (event) => step(event, 60),
    "keyboard:shift+arrowdown": (event) => step(event, -60),
  }}
/>;
```

Modifiers are matched exactly: `shift+arrowup` is another key than `arrowup`. Keys
declared on something around a field (a list item) leave the field every key it
has a use for.

## Which interaction asked

An interaction is **dispatched as an event of its own name**, bubbling, cancelable,
and chained to the event it was read from. So an action reads which one asked from
the event it receives:

```jsx
<Button
  action={(value, { event }) => {
    const swipe = findEvent(event, "swipe_right");
    if (swipe) {
      const { axis, sign, pulled, size, progress } = swipe.detail;
    }
  }}
  interactions={{ swipe_right: "request_action" }}
/>
```

An ancestor can listen for these events, and `preventDefault()` on one means "not
this time".

`click`, `mousedown`, `mouseup` and `contextmenu` **are** the browser's event, so
`event.target` is what was pressed. For every other interaction `event.target` is
the element that declares it, and the event it was read from is `detail.event`:

| Interaction                       | `detail.event`                                                                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `longpress`                       | the `pointerdown`                                                                                                                      |
| `longpress_move`, `longpress_end` | the `pointermove`; the `pointerup` or `pointercancel`                                                                                  |
| a swipe                           | the release                                                                                                                            |
| `double_click`, `single_click`    | the `pointerup` of the tap that settled it, or the `click` for a `single_click` from the keyboard                                      |
| the carrying family               | the `pointerdown`, release included (see [`--navi-grab`](./drag_interactions.md#a-press-made-elsewhere---navi-grab) for the exception) |
| `"keyboard:<shortcut>"`           | the `keydown`                                                                                                                          |
| `pan`                             | the `pointermove`                                                                                                                      |
| `zoom`                            | the `pointermove` of a pinch, or the `wheel`                                                                                           |

To get the press itself whatever the interaction, to open a menu where the finger
was: `findEvent(event, ["pointerdown", "pointerup", "click", "contextmenu"]) || event`.

## Reaching the control

Everything goes through the gate of the **nearest control**: itself, an ancestor,
or the one control it wraps. So a disabled, read-only or busy control answers a
swipe the way it answers a click: it says why, and nothing runs. A gesture is
refused where the hand meets it: a carried thing is not picked up, a swiped row
resists. Without a control around, a callback still runs; only the two requests
have nothing to ask, and dev says so.

A `Box` that lays out **several** controls belongs to none of them, and its
interactions have no gate.

**The gate takes every interaction for a write.** A callback on a read-only
control is refused, even a `longpress` that only reads. Hence a read-only
`<Picker>` opens on a plain press but not with `openOn="longpress"`.

To answer a press on the **blank space** of a box only (a row that folds, a viewer
that closes on its background), ask `isPressOnControl(event, box)`. It is true
when the press was aimed at a control strictly inside the box:

```jsx
<Box
  interactions={{
    click: (event) => {
      if (isPressOnControl(event, event.currentTarget)) {
        return;
      }
      toggleFolded();
    },
  }}
/>
```

For an interaction navi dispatches, it is
`isPressOnControl(event.detail.event, event.target)`.

## What a swipe draws, and what it leaves to you

navi makes the element follow the finger, and says where the gesture is up to:

| Written on the element                   | Meaning                                 |
| ---------------------------------------- | --------------------------------------- |
| `--swipe-pulled`                         | how far it has come, signed, in px      |
| `--swipe-progress`                       | the same as a fraction, signed          |
| `[data-swiping="left\|right\|up\|down"]` | which way, while a finger holds it      |
| `[data-swipe-past-threshold]`            | letting go now would go through with it |

What is revealed behind is yours: usually a child of the swiped element (a sibling
cannot read these values).

```css
.trail {
  position: absolute;
  top: 0;
  right: 100%; /* the strip the row just left */
  bottom: 0;
  width: var(--swipe-pulled);
  opacity: calc(var(--swipe-progress) * 3);
}
[data-swipe-past-threshold] .trail {
  background: var(--ok-color);
}
```

The element stays where the gesture left it while the answer runs, then comes
back to wherever your layout puts it. A failure is said on it once it is back, read
like a refused drag's
([drag_interactions.md](./drag_interactions.md#carrying-something-move-reorder-land-toss-leave)).
navi never makes the row disappear: that is your answer's job. Render before the
answer settles, or the element moves twice.

A scroller inside the element keeps the press while it has room that way.

Nothing of this is drawn by a swipe answered by `--navi-open` that pulls a popup in:
the popup follows the finger, past the element, and the element stays (see
[popup_open.md](./popup_open.md#pulled-in-by-hand)).

### Not on a popup's own element

A popup's `translate` is where it is placed, so a swipe declared on a `Popover`, a
`Dialog` or a `SidePanel` itself moves nothing (dev warns). Pushing a popup away is
a way of closing it: `closeByDrag` (see
[popup_open.md](./popup_open.md#pushed-out-by-hand)). A swipe on something the
popup holds works as usual.

## Twice, whichever hand it is

Two taps in the same place are the browser's zoom gesture, so a finger gets no
`dblclick` and not even a second `click` (see
[mobile_touch.md](./mobile_touch.md#the-click-is-the-browsers-call-as-much-as-ours)).
`double_click` counts presses, and works with both hands:

```jsx
<Box interactions={{ pan, zoom, double_click: (event) => open(event) }} />
```

### The click on the way there

By default both happen, as in a browser: the first press is a `click`, the second
is the `double_click` alone.

`single_click` is for two answers that exclude each other: the tap that stayed
alone, said once the window has closed.

```jsx
<Box
  interactions={{
    single_click: (event) => select(event),
    double_click: (event) => open(event),
  }}
/>
```

It costs that wait (400ms by default), and it takes the element's `click` away: a
control that wants its `action` on a lone click writes
`single_click: "request_action"`. A keyboard activation is said at once.

## An affordance inside somebody else's box: `selfInteractions`

A chip's cross inside a carried piece, an eye on a row that travels:

```jsx
<Badge.Button selfInteractions="click" onClick={() => remove(id)}>
  ×
</Badge.Button>
```

The press is this cross's alone: no navi control above it answers.

The claim names what it takes, because an affordance that claimed everything would
be a hole in the card at the very place one grabs it:

- `"click"` takes the press and leaves the drag: the card is still carried by it;
- `"click drag"` takes both;
- `"*"` takes every gesture, including those navi does not have yet.

It stops navi, not the event: a raw `onClick` on an ancestor still fires.

### Where the zone blocks: does it write to the control it sits in?

`whenSelfInteractionsBlocked` says what becomes of the affordance when the zone
around it is disabled or read-only:

| what it does                                                 | `whenSelfInteractionsBlocked` | on a blocked zone                   |
| ------------------------------------------------------------ | ----------------------------- | ----------------------------------- |
| writes to it (a cross that removes, a stepper)               | `"hide"`, the default         | it goes                             |
| writes to it, and its presence says there is something there | `"refuse"`                    | it stays and refuses with a callout |
| never touches it (a diskette saving into MY address book)    | `"ignore"`                    | still lit, still pressed            |

A button with `--navi-close` or `--navi-cancel` and no action needs no claim (see
[popup_open.md](./popup_open.md#the-close-cross)).

### The third question: whose value is it?

`standalone` keeps a control from registering with the form, picker or group
around it (see
[form_changed.md](./form_changed.md#a-control-that-answers-for-itself)). It is
separate from the claim on the press:

| the element                                      | says                                                  |
| ------------------------------------------------ | ----------------------------------------------------- |
| a chip's cross                                   | `selfInteractions`: it never carried a value          |
| a door opening a sheet that writes into the form | `standalone`, but a read-only form must still shut it |
| a button beside the list in a picker's popup     | nothing                                               |
| the diskette above                               | all three: own press, block not about it, own value   |

### The fourth question: whose wait is it?

A running action makes its control busy, and holds what is around it: the form
does not submit, the popup does not close. `actionStandalone` drops the second.
Use it when closing over the run would lose nothing (a service worker being
activated), never for an answer being sent: the popup is where its failure can be
read. See [popup_open.md](./popup_open.md#the-popup-owns-its-open-state), also for
`actionAbortable`.

### On something you draw yourself

`selfInteractions` is a `Box` prop too:

```jsx
<Box as="button" selfInteractions="click" className="court_side" onClick={explain}>
```

`whenSelfInteractionsBlocked` belongs to controls: put the affordance on a control
when what it does about a blocked zone matters. On an element navi does not
render, write `data-self-interactions` yourself (a typo there is silent).

### When the affordance should sit OUTSIDE instead

An affordance that acts on what it sits in belongs inside. One that swaps what is
being shown belongs outside, at a fixed place, so the pixel that opened the search
closes it: that is `<ControlSwap>`.

Tell the control, or it draws an affordance of its own: `icon={null}` removes the
icon the type would have drawn.

```jsx
<Input type="search" icon={null} /> // the row draws the magnifier
```

## Tuning

Read off the element or any ancestor, so a whole list is tuned in one place.

| Attribute                 | Default | Meaning                                        |
| ------------------------- | ------- | ---------------------------------------------- |
| `data-swipe-threshold`    | `0.33`  | fraction of the element to pull to commit      |
| `data-longpress-delay`    | `450`   | ms the press must be held                      |
| `data-longpress-slop`     | `8`     | px the pointer may drift during the wait       |
| `data-double-click-delay` | `400`   | ms the window stays open, from the first press |
| `data-double-click-slop`  | `30`    | px the second press may land from the first    |

A flick commits a swipe below the threshold, once the finger has covered 25px.
The carry's attributes are in
[drag_interactions.md](./drag_interactions.md#carrying-something-move-reorder-land-toss-leave).

## Registering an interaction navi does not have

`defineInteractionDetector` is the door navi's own detectors go through. Its JSDoc
is the contract, and `38_interactions_demo.html` registers a `triple_click`.

One detector claims a **set** of names, because interactions that share an input
have to be arbitrated together. One that reads the pointer also says
`disputesPress`, and puts `data-no-drag-travel` on the element (undone in the
teardown) so a travelling container above does not take the gesture (see
[drag_to_travel.md](./drag_to_travel.md#a-navi-component-that-reads-the-pointer-marks-itself)).

## Things worth knowing before guessing

- **A drag says its axes to whoever else answers the press.** A list reordered
  vertically inside a row of slides leaves the sideways gesture alone (see
  [drag_to_travel.md](./drag_to_travel.md#who-owns-a-gesture)).
- **A hold does not take the right click.** Declare `contextmenu` beside
  `longpress` to make it do the same.
- **Where the press already means something, text is not selectable**: on an
  element declaring `longpress`, a swipe or a counted tap. Fields, popups and
  `data-drag-ignore` inside it keep their text. A drag source says
  `user-select: none` itself (see
  [drag_interactions.md](./drag_interactions.md#the-text-inside-user-select-none)).
- **What a press moves cannot also be dragged out of the page.** A swipe, a travel
  or a `pan` refuses the browser's own drag of a link or an image under it. Mark an
  element inside `data-no-drag-travel` to keep its drag; not the element declaring
  the swipe, which is `draggable={false}`.
- **A popup is in front of the box it was written in, not part of it.** Its presses
  and keys are not read by the interactions of that box. A plain `onKeyDown` still
  hears them.
- **A popup can open while the finger is still down** (see
  [popup_open.md](./popup_open.md#opening-while-the-finger-is-still-down)).
- **A swipe and a double click have no keyboard equivalent.** Offer the same thing
  another way: a shortcut, a `contextmenu`, the control's own action.

## Reference

- `src/control/interaction/interaction_registry.js` — the prop, its values, the
  registry; one `interaction_*.js` per detector beside it.
- `src/control/demos/38_interactions_demo.html` — every case above, plus a custom
  gesture registered from the page.
