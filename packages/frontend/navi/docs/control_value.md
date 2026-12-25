# Who holds a control's value

Nobody, a signal, or you. Which one it is decides what happens when the value
moves, from a gesture or from somewhere else in the app.

- [The three answers](#the-three-answers)
- [A bound signal works in both directions](#a-bound-signal-works-in-both-directions)
- [When a picker sends](#when-a-picker-sends)
- [A picker fills its popup: the control inside already knows](#a-picker-fills-its-popup-the-control-inside-already-knows)
- [A button that proposes a value is `--navi-update`](#a-button-that-proposes-a-value-is---navi-update)
- [`signal` + `defaultValue`: the answer and where it starts](#signal--defaultvalue-the-answer-and-where-it-starts)
- [A `defaultValue` follows what it was read from](#a-defaultvalue-follows-what-it-was-read-from)
- [Drawing what a control holds](#drawing-what-a-control-holds)
- [What a signal holds, control by control](#what-a-signal-holds-control-by-control)
- [Empty keeps the shape of the question](#empty-keeps-the-shape-of-the-question)
- [What a checkbox is worth](#what-a-checkbox-is-worth)
- [Which controls take a `signal`](#which-controls-take-a-signal)
- [The PROP is what controls, not its value](#the-prop-is-what-controls-not-its-value)
- [A yes/no shown as two rows](#a-yesno-shown-as-two-rows)
- [A choice that can be given back](#a-choice-that-can-be-given-back)
- [Clearing, resetting, and what is shown meanwhile](#clearing-resetting-and-what-is-shown-meanwhile)
- [A `stateSignal` brings more than a value](#a-statesignal-brings-more-than-a-value)
- [What a `stateSignal` keeps between visits](#what-a-statesignal-keeps-between-visits)
- [A time of day: typed, or turned](#a-time-of-day-typed-or-turned)

## The three answers

| what you pass          | who holds the value | when the user acts                                                                         |
| ---------------------- | ------------------- | ------------------------------------------------------------------------------------------ |
| nothing                | the control         | it keeps it; `uiAction` tells you                                                          |
| `defaultValue`         | the control         | same: the default is where it starts, and a new one is taken while nothing is edited       |
| `signal`               | the signal          | the control writes it back, both ways                                                      |
| `value` (or `checked`) | you                 | it holds what you hand down: the press shows its change, a failed `action` puts yours back |

A control given `value` with nothing listening to it (no `uiAction`, `action`,
`signal` or `command`, no form or group collecting it) is read-only, and says so
in dev.

`value` and `signal` exclude each other. Given both, the signal wins, the other
prop is ignored, and navi says so in dev.

## A bound signal works in both directions

The control writes every change into its `signal`, **and follows it when
something else writes it**:

```jsx
const minutesSignal = useSignal(0);

<Wheel type="integer" signal={minutesSignal}>
  {MINUTES.map((m) => (
    <Wheel.Item key={m} value={m}>
      {pad2(m)}
    </Wheel.Item>
  ))}
</Wheel>;

// elsewhere: the wheel rolls to 30, no re-render of your own needed
minutesSignal.value = 30;
```

So there is no `uiAction` copying the value into a signal:

```jsx
// ✗
<Picker value={side} uiAction={(value) => (sideSignal.value = value)} />
// ✓
<Picker signal={sideSignal} />
```

The signal always says where the control is, including when a group places its
children, a picker fills its popup, or Escape puts the previous value back. A
bound control inside a group also carries the write up: the group re-aggregates
and the form above sees the new value.

**A control moved by a gesture writes each value it passes through.** A wheel
dragged, flung or turned writes every row it crosses, and whatever reads the
signal re-renders at that rate. Read it in the smallest component that shows it,
or through a `computed`. The wheel's `action` runs once, on the row it settles
on, or at once on a value proposed to it
([below](#the-proposal-is-sent-like-a-choice-made-in-the-control)).

## When a picker sends

A picker's `signal` and `uiAction` follow its popup gesture by gesture. Its
`action` waits for the close, and its `command` for that action's success
([popup_open.md](./popup_open.md#a-pickers-command-waits-for-its-action)).

A change made while the popup is **closed** has no close to wait for, so it is
sent at once: the clear cross, a `Picker.Chip`'s cross, a paste or a cut on the
trigger, a file chosen, a `--navi-update` aimed at it. A picker whose every
gesture saves therefore needs no "Save" button around it.

Four things send nothing:

- a value written from elsewhere (its signal, a rollback): nobody acted;
- a value the picker already holds, proposed or pasted again, or a clear with
  nothing to take out: only its `command` runs;
- a button with an `action` of its own whose command clears or updates the
  picker: that action already made the request;
- a picker that picks nothing (`type="confirm"`): its `action` is the yes of its
  question.

## A picker fills its popup: the control inside already knows

At open, the picker fills the control in its popup with the value it holds,
before anything is shown:

```jsx
// the row matching the picker's value is already selected and announced
<Picker id="channel" signal={channelSignal}>
  <List selectable>
    {CHANNELS.map((channel) => (
      <List.Item key={channel.id} value={channel.id}>
        {channel.label}
      </List.Item>
    ))}
  </List>
</Picker>
```

Don't add a `current`, a `selected` per row, or a `value` computed from what the
picker holds: it is a second answer, and it goes stale as soon as the picker
moves by another way (a cancel, a `--navi-update`, a write to its signal). To
draw the selected row differently, style its `data-selected` in CSS.

## A button that proposes a value is `--navi-update`

A shortcut beside a control ("1h30" next to a pair of wheels, a suggestion under
a field) offers a value to that control:

```jsx
<WheelGroup id="duration" signal={durationSignal}>
  <Wheel name="hours">…</Wheel>
  <Wheel name="minutes">…</Wheel>
</WheelGroup>

<Button
  command="--navi-update"
  commandFor="duration"
  value={{ hours: 1, minutes: 30 }}
>
  1h30
</Button>
```

The button's `value` is what is proposed, whatever its shape. `commandFor` names
the control's id; left out, it is the nearest control around the button. The id
goes on the control or the group (`ControlGroup`, `Form`, `WheelGroup`,
`List selectable`), not on a layout box around it: navi warns in dev.

**Don't write the signal from an `onClick` instead.** The command goes through
the control's gate, so a read-only, disabled or busy control refuses it and says
why. A hand-written write rewrites a value nobody is allowed to change:

```jsx
// ✗ fires on a read-only sheet too
<Button onClick={() => (durationSignal.value = { hours: 1, minutes: 30 })}>
  1h30
</Button>
```

### The proposal is sent, like a choice made in the control

Aimed at a control with an `action`, `--navi-update` and `--navi-clear` run it.
The control's `command` follows, once that action succeeded:

```jsx
<List id="seat" selectable action={putSeat} command="--navi-close">…</List>

// picks, sends, then closes
<Button command="--navi-update" commandFor="seat" value="left">Left</Button>
```

So don't give the button an `action` repeating the control's.

- A value already held is not sent again: only the `command` runs, as when the
  selected row of a list is pressed.
- A button with an `action` of its own has made the request: the list, group or
  wheels it updates or clears don't send theirs.
- A `ControlGroup` and a `Form` take the value and send it when they are sent
  ([form_changed.md](./form_changed.md)).
- A picker has its own rules: [When a picker sends](#when-a-picker-sends).

### The shortcut matching what the control holds is drawn applied

While the control holds the button's value, the button wears
`aria-pressed="true"` and `[data-applied]`. Nothing is painted by default; the
app says how it shows, with `:-navi-applied` in `style` or the
`--button-*-applied` variables:

```jsx
<Button
  command="--navi-update"
  commandFor="date"
  value={today}
  style={{ ":-navi-applied": { backgroundColor: "var(--my-tint)" } }}
>
  aujourd'hui
</Button>
```

### `--navi-update:toggle`: a preset over a multiple list

`:toggle` takes the value back out when it is already there. Over a multiple
list, the button's items join it when they are not all held, and all leave it
when they are. On a single control it writes the value, or empties the control.

```jsx
<Button command="--navi-update:toggle" commandFor="days" value={WEEK_DAYS}>
  En semaine
</Button>
```

It combines with `:smooth` (`--navi-update:toggle:smooth`).

### `--navi-update:smooth`: the control is seen answering

On a phone the thumb covers the shortcut while the eye is on the control.
`:smooth` moves the control to the value the way a finger would: a wheel glides
to the row, a spin plays one travel. Controls that have no movement (an
`editable` spin, a field) take the value at once, as does everything under
`prefers-reduced-motion`.

- A wheel holds the value from the press on; a spin holds it when its travel
  lands (`duration`, 250 ms by default).
- A wheel being dragged or flung is not interrupted: it goes to the value once
  that movement is over.

From JS, for what is not a button:
`dispatchRequestSetUIState(el, value, { behavior: "smooth" })`.

## `signal` + `defaultValue`: the answer and where it starts

The **signal** is the answer, when it holds one. `defaultValue` is where the
control starts, and where a reset goes back to.

```jsx
// what my account usually answers, unless this game says otherwise
<List selectable multiple signal={gameLevelsSignal} defaultValue={me.levels}>
```

Emptying the signal (`signal.value = undefined`) puts the control back on its
default. Without a `defaultValue`, it empties the control.

## A `defaultValue` follows what it was read from

A field editing a record starts on it, `defaultValue={user.first_name}`, and the
record may move after mount: the save comes back normalized, another device
changed it, a refresh arrived. The control takes the new default **while it holds
no edit**. An edit is never undone: the default lands once the edit is accepted
(or being sent), or taken back. A `ControlGroup` or a `Form` takes a new default
key by key, so a field being edited keeps its edit while its neighbours follow.

So never put a `key` on the control or its popup to follow a record: it destroys
what is being typed when the answer to another field arrives.

Which prop takes the record depends on who sends it:

- **a control that saves itself** (its own `action`): `defaultValue`, or
  `defaultChecked`;
- **a picker whose `action` sends what its popup holds**: the picker's own
  `value`, the controls inside carrying only their `name`. A default is a
  suggestion, and closing on an untouched suggestion confirms it: with defaults
  in the popup, opening and closing it would send the record back;
- **a form editing a record**: `<Form record>`
  ([create_and_edit.md](./create_and_edit.md#a-screen-that-stays-open-after-save)).

The same rule holds part by part: a popup with one part still on its suggestion
(a day nobody chose, beside a chosen hour) sends on a close that keeps.

## Drawing what a control holds

A picker's trigger usually shows the choice (a label for a code, a summary of an
object). Read it from the picker:

```jsx
// a `ui` component is handed `value`, `loading` and `interactive`;
// a `ui` element reads the same with usePickerState()
const VisibilityLabel = ({ value }) => <Text>{labelOf(value)}</Text>;

<Picker name="visibility" defaultValue={user.visibility} ui={VisibilityLabel}>
  …
</Picker>;
```

Don't bind a `useSignal(defaultValue)` just to have something to read.
`useSignal` reads its argument once, and a bound signal wins over
`defaultValue`, so the field stays stuck on its first value. A signal is for a
value the app owns and writes itself.

## What a signal holds, control by control

| control                                                       | what the signal holds            |
| ------------------------------------------------------------- | -------------------------------- |
| text/number/date `Input`, `Wheel`, `Spin`, `Picker`, `Select` | the value itself                 |
| checkbox, radio                                               | a boolean: whether it is checked |
| `List selectable`                                             | the selected value               |
| `List selectable multiple`, checkbox group                    | the array of selected values     |
| `Form`, `ControlGroup`                                        | the object of its named children |

One signal on the form is enough for a screen whose values arrive together and
where no field needs a url of its own: the fields then take only their `name`
(see [create_and_edit.md](./create_and_edit.md#two-screens-two-states)).

## Empty keeps the shape of the question

A control holding nothing is worth an empty of the same type as its value:

| control                                                            | empty is    |
| ------------------------------------------------------------------ | ----------- |
| `Picker type="array"`, `List selectable multiple`, `CheckboxGroup` | `[]`        |
| `Picker type="object"`                                             | `{}`        |
| text/number/date `Input`, `Select`                                 | `""`        |
| `Input type="checkbox" boolean`                                    | `false`     |
| radio, `List selectable`, any other checkbox                       | `undefined` |

So `value.days || []` is not needed.

**A value written for a group writes its empties too.** To a group, a missing key
means "not mine to touch": the control of that name keeps what it shows and
writes it back into the object. Only `{}` as a whole empties every control.

```js
// ✗ with no reason, the list keeps the one it showed
recordSignal.value = { ...(declared ? { reason } : null), until };
// ✓ the key is there, holding nothing: the list empties
recordSignal.value = { reason: declared ? reason : undefined, until };
```

## What a checkbox is worth

A checkbox answers the way HTML's does: checked it carries its `value`,
unchecked it carries nothing. `boolean` makes it a yes/no instead:

| checkbox       | checked  | unchecked   |
| -------------- | -------- | ----------- |
| no `value`     | `"on"`   | `undefined` |
| `value="toto"` | `"toto"` | `undefined` |
| `value={true}` | `true`   | `undefined` |
| `boolean`      | `true`   | `false`     |

That is what its `action`, its `uiAction` and the form around it receive. A bound
`signal` always holds a boolean.

- **A yes/no** (a setting, a consent, a favourite) is `boolean`. Otherwise
  unchecked is `{ favourite: undefined }`, sent as `{}`: the server changes
  nothing, and the box shows a "no" nobody accepted.
- **A member of a set** (several checkboxes sharing a `name`) takes its own
  `value`, and the group gathers the checked ones into an array.

**A button that stays pressed is a checkbox too** (a mode, show/hide, a
setting), drawn as a button:

```jsx
// ✗ a button wired to remember a state
<Button aria-pressed={editing} uiAction={() => (editingSignal.value = !editing)}>
  {editing ? "Done" : "Edit"}
</Button>
// ✓
<Input type="checkbox" variant="button" boolean signal={editingSignal}>
  {editingSignal.value ? "Done" : "Edit"}
</Input>
```

## Which controls take a `signal`

All of them, groups included. `SlideContainer` takes one too, for the area it
shows (see
[navigation.md](./navigation.md#a-slidecontainer-in-the-url-a-position-that-is-not-a-place-one-came-from)).

Inside a `List selectable`, bind the list or give each `List.Item` its own
`selected`, never both: an item that declares `selected` answers for itself, and
clicking the list then does nothing. navi says it in dev.

## The PROP is what controls, not its value

`value` (and `checked`, and a row's `selected`) controls by being **there**.
`value={undefined}` says "I hold this one, and it holds nothing": the control
shows nothing, and the group above can never fill it. The trap is the shorthand
for an optional prop:

```jsx
// ✗ the key is always there, so the control is always controlled
<Input checked={bound ? undefined : checked} />

// ✓ the prop is there only when you are the one answering
<Input {...(bound ? {} : { checked })} />
```

## A yes/no shown as two rows

A yes/no can be asked with two rows to compare, and the row holds the boolean:

```jsx
<Picker name="visibility" signal={isPublicSignal}>
  <List selectable>
    <List.Item value={true}>Publique …</List.Item>
    <List.Item value={false}>Privée …</List.Item>
  </List>
</Picker>
```

No row can be worth `undefined`: that is what unchecked means, so such a row can
never be ticked. "Nothing chosen" is the absence of a row.

## A choice that can be given back

A single choice that may also be no choice at all is
`<List selectable deselectable>`: the selected row, pressed again, lets go.
Without `deselectable` it is a radio group, where a choice moves but never goes
away.

An answer that is the others together ("both") is an item of its own, not two
items held at once.

## Clearing, resetting, and what is shown meanwhile

| gesture / prop                                                          | what it does                                                                              |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `--navi-clear`, the cross                                               | the control holds its own empty (see above)                                               |
| `--navi-reset`                                                          | the control goes back to its `defaultValue` (a bound `stateSignal`'s default), else empty |
| a run refused or called off (`resetOnError`), Escape cancelling an edit | the control goes back to the last value the outside accepted                              |
| `defaultValue`                                                          | where it starts: a real value, sent like any other                                        |
| `placeholder`                                                           | what is SHOWN while it holds nothing, and never a value                                   |

So a row whose cross means "back to the one from my profile" clears, and writes
that sentence in its `placeholder`. The app reads the empty value as "use the
usual answer":

```jsx
<Picker clearable placeholder="Celui de mon profil" signal={sideSignal} />
```

A pair of wheels has no blank row to land on: `TimeWheel` takes its `placeholder`
as a position, shown without being an answer.

## A `stateSignal` brings more than a value

A plain signal is enough to bind a control. A `stateSignal` also carries
`options` the control reads, so they are not said twice: `type` (which decides
the input type and the validation messages), `min`, `max`, `step`, and its
**default**, which seeds `defaultValue`/`defaultChecked`.

## What a `stateSignal` keeps between visits

`persists: true` keeps the value in localStorage under the state's `id`, which
it then needs. What is kept depends on the default:

- **A static default** is never kept: writing it back removes the copy, so a
  default changed in the code reaches everyone who had not chosen.
- **A default read from another signal** (`stateSignal(profileSignal, …)`) is
  followed while the state holds nothing of its own. Any value written is kept
  and stops the following, even one equal to the default of the moment: a picker
  confirmed as it was is such a write. Writing `undefined` gives the state back
  to its default.

`version` names the copy: a new version ignores and removes the old ones.
`owner` (a signal, such as the signed-in user's id) keeps one copy per owner;
`forgetOwner(owner)` removes the copies of an owner gone for good.

For a value kept on the device under a key the app builds (a choice per place, a
flag kept across a redirect), use `localStorageSignal(key, { type })`.

## A time of day: typed, or turned

`TimeSpin`/`TimeRangeSpin` are typed in, `TimeWheel`/`TimeRangeWheel` are turned.
Both carry a single `"HH:MM"` (or `{ start, end }`), so a form holds one field
either way. Prefer the wheels whenever a half-written value would be nonsense: a
time typed digit by digit goes through states that are not times, a wheel only
shows values that exist.

## See also

- [state_binding.md](./state_binding.md): the same rule beyond controls, and
  what is left for a `uiAction`
- [form_changed.md](./form_changed.md): what a form counts as already answered,
  and when it sends nothing
- [control_object.md](./control_object.md): several controls answering one
  object
- [group.md](./group.md): several controls drawn as one frame
- [actions.md](./actions.md#action-or-uiaction): `action` or `uiAction`
