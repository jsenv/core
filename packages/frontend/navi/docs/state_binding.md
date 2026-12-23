# Bound, not wired

Every piece of state navi shows already has a way in and a way out: the value in
a control, the slide a `SlideContainer` stands on, whether a popup is open. A
callback that copies that state into a variable of your own makes two owners for
one truth.

- [The three shapes](#the-three-shapes)
- [The callback that only remembers](#the-callback-that-only-remembers)
- [Why it is not merely shorter](#why-it-is-not-merely-shorter)
- [What is left for the callback](#what-is-left-for-the-callback)
- [The callback also fires for the state's own changes](#the-callback-also-fires-for-the-states-own-changes)
- [What binds itself](#what-binds-itself)
- [A control that shows part of a bigger answer](#a-control-that-shows-part-of-a-bigger-answer)
- [When there is no binding](#when-there-is-no-binding)

## The three shapes

| what the code has to say                      | how it is said                             |
| --------------------------------------------- | ------------------------------------------ |
| this state is the app's, both ways            | `signal`                                   |
| something HAPPENS when it changes             | `action` (`uiAction` for what cannot fail) |
| a press asks something of a component near it | `command` + `commandFor`                   |

A handler that is none of the three — an `onClick`, an `onCurrentChange`, a
`uiAction` writing a signal — is the sign that one of them was missed.

## The callback that only remembers

```jsx
// ✗ the app is told where the slides went, and writes it back down
<SlideContainer
  current={step}
  onCurrentChange={(area) => {
    stepSignal.value = area;
  }}
/>
// ✓
<SlideContainer signal={stepSignal} />

// ✗
<Dialog
  open={isOpen}
  onOpen={() => (openSignal.value = true)}
  onClose={() => (openSignal.value = false)}
/>
// ✓
<Dialog signal={openSignal} />

// ✗
<Button aria-pressed={editing} uiAction={() => (editingSignal.value = !editing)}>
  Edit
</Button>
// ✓ a button that stays pressed is a checkbox
<Input type="checkbox" variant="button" boolean signal={editingSignal}>
  Edit
</Input>
```

The same pair for a control's value, and for a button proposing one, is in
[control_value.md](./control_value.md).

## Why it is not merely shorter

A binding is written by **everything that moves the state**, not only by the
gesture you thought of. A `SlideContainer`'s signal is written by a drag, an
arrow key, a `--navi-right` command, the address. A control's is written by
typing, by a group, by a picker putting back what it held on Escape. A
hand-written callback misses some of them, and it only shows on the screen where
a second gesture was added.

It also reads in the other direction: writing the signal MOVES the component. That
replaces the `key` or the `value` prop pushed down to force a state.

## What is left for the callback

- **`onCurrentChange` with a `signal` bound still fires.** Its `cause` says
  whether the slide was pressed, dragged or asked for by the state, and returning
  `false` REFUSES the travel.
- **`uiAction`** is for what moves with the value without being it: logging,
  something else on screen following along.
- **`action`** is for what can fail or take time
  ([actions.md](./actions.md#action-or-uiaction)).
- **`onClick`** is for imperative work with nothing to send, open or propose.

## The callback also fires for the state's own changes

A bound container walks to whatever its signal holds, and tells the callback about
that walk with `cause: "state"`. The trap is a callback that saves, when the
answer flows back INTO the signal:

```jsx
// ✗ the answer of the write feeds the signal the write came from
const styleSignal = useSignalSync(user.share_image_style);
<SlideContainer
  signal={styleSignal}
  onCurrentChange={(style) => USER.ME.PUT({ share_image_style: style })}
/>;
```

With one write at a time nothing shows. With two in flight, each answer is to a
request the user has moved past: the container walks to it, the callback saves
it, and the loop never closes. Decide what the signal IS:

- **The signal is the choice, the server only confirms it.** Seed it once with
  `useSignal(model)` and never sync it. A failed write is then not undone on
  screen unless the callback does it. Right for a setting saved on the gesture. A
  control says it with `defaultValue={model}` and an `action`
  ([control_value.md](./control_value.md#a-defaultvalue-follows-what-it-was-read-from)).
- **The model is the truth, the control only proposes.** Keep `useSignalSync` and
  ignore `cause: "state"`. Right when another client may change the row while it
  is on screen.
- **Never two writes in flight for one field.** Debounce the write, or make it the
  control's `action` with `optimistic`: a newer value then waits for the running
  write to settle. Right when the write is the expensive part.

## What binds itself

| the state                         | how it binds                                                | see                                                                                                                  |
| --------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| a control's value                 | `signal` (every control, every group)                       | [control_value.md](./control_value.md)                                                                               |
| the area a `SlideContainer` is on | `signal` (a route's search param signal puts it in the URL) | its JSDoc, [navigation.md](./navigation.md#a-slidecontainer-in-the-url-a-position-that-is-not-a-place-one-came-from) |
| a popup being open                | `signal`, `open`, `navState`                                | [popup_open.md](./popup_open.md)                                                                                     |
| where the user is                 | route + search-param signals                                | [navigation.md](./navigation.md)                                                                                     |
| a value proposed to a control     | `command="--navi-update"`                                   | [control_value.md](./control_value.md#a-button-that-proposes-a-value-is---navi-update)                               |
| the state of an async run         | an `action`, read by `useAsyncData`                         | [actions.md](./actions.md)                                                                                           |

## A control that shows part of a bigger answer

"Who writes the score" has three answers — a player of the game, the organizer
alone, nobody — and only two of them are rows: "nobody" is a switch under the
list. Bound to the state holding all three, the list shows nothing whenever the
switch is on. **A state holding more than a control can show is more than one
question.** Each control binds its own, and the answer is computed:

```jsx
const scorerSignal = signal("player"); // what the list asks: one of ITS rows
const nobodySignal = signal(false); // what the switch asks
const whoWritesSignal = computed(() =>
  nobodySignal.value ? "nobody" : scorerSignal.value,
);

<List selectable signal={scorerSignal}>…</List>
<Input type="checkbox" boolean signal={nobodySignal} />
```

The row chosen before the switch went on is still chosen when it goes off.

The opposite case is ONE answer drawn by two controls nested in each other: a
column of tournament levels, a row of titles in each. The level is read from the
title, so both containers bind the SAME signal:

```jsx
const cupSignal = stateSignal(undefined, { id: "cup" });

<SlideContainer layout="column" signal={cupSignal}>
  {levels.map((level) => (
    <Slide area={level.name}>
      <SlideContainer signal={cupSignal} defaultCurrent={level.entryKey}>
        {level.titles.map((title) => (
          <Slide area={title.key}>…</Slide>
        ))}
      </SlideContainer>
    </Slide>
  ))}
</SlideContainer>;
```

The column shows the level holding the title the state names, a row off screen
keeps the title it was left on, and changing level writes that title.

## When there is no binding

Do not wire it by hand yet: it is one of two findings.

- The state is already held somewhere (the URL, the control, an action's own
  state) and the app keeps a parallel copy. Read it where it lives.
- navi is missing a binding, and should gain one.

Say which: a hand-wired callback left behind is the version the next screen
copies.

## See also

- [control_value.md](./control_value.md) — who holds a control's value
- [popup_open.md](./popup_open.md) — who owns the fact that a popup is open
- [interactions.md](./interactions.md) — a gesture is named, not read by hand
