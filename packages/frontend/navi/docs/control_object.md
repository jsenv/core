# A value made of several controls

One question answered by more than one control: a day and two wheels that make
"mardi 19h", three fields that make an address. Navi has one mechanism for that:
a group aggregates what its children hold into a single value, and hands it back
the same way. This file says which group to reach for, and what a picker whose
value is an object needs in its popup.

- [`<ControlGroup>`: the shape](#controlgroup-the-shape)
- [`<Form>`: the shape, plus a send](#form-the-shape-plus-a-send)
- [Naming, and what a nameless group does](#naming-and-what-a-nameless-group-does)
- [A picker whose value is an object](#a-picker-whose-value-is-an-object)
- [A group holds what it was given](#a-group-holds-what-it-was-given)
- [Children placed all at once](#children-placed-all-at-once)
- [A control that is not there](#a-control-that-is-not-there)
- [One line, one key](#one-line-one-key)
- [A settings sheet](#a-settings-sheet)

## `<ControlGroup>`: the shape

It aggregates its named children into an object and distributes an object back
down to them. It takes a `value`/`signal` like any other control.

```jsx
<ControlGroup name="address">
  <Input name="street" />
  <Input name="city" />
  <Input name="zip" />
</ControlGroup>
// worth { street, city, zip }
```

With `aggregateChildStates` / `distributeChildUIState` (see its JSDoc), its value
can be anything: two wheels that are one number of minutes, three fields that are
one date.

`<ControlGroup>` is about the value and draws nothing. Several controls sharing
one frame is `<Group>` ([group.md](./group.md)); the two compose.

## `<Form>`: the shape, plus a send

A `<Form>` aggregates the same way, and adds everything about **sending**: it
sends nothing when nothing changed, and says what follows a send
([form_changed.md](./form_changed.md)).

- a shape inside a bigger whole → `ControlGroup`;
- something the user sends → `Form`.

**A `<Form>` inside a `<Form>` is a second question, not a sub-object.** The outer
form never sees what it holds: not in the value it sends, not in its "nothing
changed", not in the constraints it checks before sending. Fields that belong to
the outer answer go in a `ControlGroup`.

## Naming, and what a nameless group does

A group's `name` is the key its value lands under in the group above. A nameless
group adds no key: its children answer as if they were written in the group
above.

```jsx
<ControlGroup name="when">
  <DaySpin name="day" />
  <WheelGroup>
    <Wheel name="hours" />
    <Wheel name="minutes" />
  </WheelGroup>
</ControlGroup>
// worth { day, hours, minutes }
```

A nameless **leaf** has nowhere to put its value, and is warned about in dev,
unless it says with `standalone` that it is not answering this group's question
([form_changed.md](./form_changed.md#a-control-that-answers-for-itself)).

## A picker whose value is an object

`type="object"` is the picker whose value is what the group in its popup
aggregates (`type="array"` is the one whose value is a selection):

```jsx
<Picker name="when" type="object" signal={whenSignal}>
  <ControlGroup>
    <DaySpin name="day" />
    <WheelGroup>
      <Wheel name="hours" />
      <Wheel name="minutes" />
    </WheelGroup>
  </ControlGroup>
</Picker>
// whenSignal holds { day, hours, minutes }
```

- **One control in the popup, and it must be the group.** A picker syncs with the
  first control only; a second one beside it is neither filled nor collected, and
  navi says so in dev. A `Form` works as that group too, but not when the picker
  is itself inside a form: a form inside a form answers for itself.
- **Never a scalar type** (`"text"`, `"date"`…) for such a picker: the whole
  object lands on one text value, which is how `"[object Object]"` ends up in a
  url.
- **A control that helps FIND the answer is `standalone`**: a search box above a
  long list, a "select all". The picker walks past it to the list. Never put
  `standalone` on the control that IS the value: the popup would open blank.

```jsx
<Picker name="place_ids" type="array">
  <Input standalone placeholder="chercher" navi-list="places" />
  <List id="places" selectable multiple>
    …
  </List>
</Picker>
```

When every control in the popup acts on each touch and the picker has nothing to
read back on close, mark them all `standalone`.

## A group holds what it was given

- A group **told** a value holds it whole, before its children have registered:
  items still loading or a popup not built yet do not make the value smaller.
- **A child mounting or unmounting is not somebody answering.** A child arriving
  after the value is placed from what the group holds, a child bound to a
  `signal` included: the placement writes the signal.
- A child with a `value`/`checked` prop of its own is left alone: its owner
  decides.

## Children placed all at once

Some children cannot be placed one at a time: four seats and the list of who
plays, where who sits down decides who moves. They are views of ONE answer, and
`distributeChildStates(groupValue, children) => Map` places them all together
each time one of them speaks.

```jsx
// the seats are found by name, never as "everything that is not the list"
const seatChildren = (children) =>
  SEAT_NAMES.map((name) => children.find((child) => child.name === name));

// the value IS the seating; the list is a view of it
<ControlGroup
  aggregateChildStates={(children) => {…}} // seats, minus who the list dropped, plus who it added
  distributeChildStates={(slots, children) =>
    new Map([
      ...seatChildren(children).map((seat, i) => [seat, slots[i]]),
      [children.find((child) => child.name === "list"), slots.filter(Boolean)],
    ])
  }
>
```

- **The value is the view that carries the most.** Seats say who plays and where;
  the list says half of that. Make the seating the value and derive the list.
- **The Map names every child**: one it does not name is left where it is ("the
  list never fills").
- **A gesture that moves two children is one write of the group's value.** The
  group aggregates on each child's change, so a drag from seat to seat written as
  two signals has an instant where the person is in no seat, and drops them. A
  signal `batch()` does not help.

  ```js
  const moveTo = (from, to) => {
    const slots = [...rowSignal.value];
    slots[to] = slots[from];
    slots[from] = undefined;
    rowSignal.value = slots;
  };
  ```

- **For an in-between you cannot avoid** (two people swapping), return what the
  group already holds: nothing is published until the next assembly. Returning
  `undefined` says "no answer" and wipes the row.
- **A child that left is still part of the answer.** The aggregate is asked again
  when a child unmounts; read that child's part from its third argument,
  `stateNow`, or it is dropped.

## A control that is not there

The answer lives in the group and the controls are views of it. A view can be
missing while the answer still matters: a slide not built yet
(`SlideContainer mount="near"`), a popup not opened, an item outside a list's
render window.

- **The group keeps the key** of a control that is not there, and places the
  control from it when it arrives.
- **A value put ON the group reaches every key**: its `signal` or `value`, a
  cancel, a `--navi-update` aimed at it. It replaces the whole object, so leaving
  a key out drops it when its control is not there. A control that is there
  keeps what it shows, and is emptied by its key written empty (see
  [control_value.md](./control_value.md#empty-keeps-the-shape-of-the-question)).
- **A control's own `signal` reaches that control only.** Written while the
  control is not there, nobody hears it. So the answer is ONE signal, on the group
  or on the picker, never one per control.
- **Only a control that is there checks itself**: a `required` field not built
  yet is not validated.
- **A field hidden on purpose keeps its key too.** Empty it before hiding it, or
  put the value without it on the group.

So what several controls share, not all of them on screen, is written as one
value through the group:

```jsx
// the week, keyed by day: what the tabs, the summary and the save read
const weekSignal = useSignal({ 1: [], 2: [18, 19], 3: [], … });

<Picker type="object" signal={weekSignal} action={saveWeek} ui={<WeekSummary />}>
  <ControlGroup id="week">
    <SlideContainer mount="near" signal={daySignal}>
      {DAYS.map((day) => (
        <Slide key={day} area={day}>
          <List selectable multiple name={day}>…</List>
        </Slide>
      ))}
    </SlideContainer>
    {/* every day, the ones not built included, and a cancel takes it back */}
    <Button
      command="--navi-update"
      commandFor="week"
      value={sameEveryDay(weekSignal.value[daySignal.value])}
    >
      Same hours every day
    </Button>
  </ControlGroup>
</Picker>
```

## One line, one key

A row that opens a popup is one control, so its answer arrives under its one
name. A row answering two questions hands back a sub-object:

```jsx
<Picker name="hours" type="object">   // { hours: { from_minute, to_minute } }
```

Flattening it into what is sent is the caller's business (`{ ...value.hours }`).
A picker without a name could not be collected at all.

## A settings sheet

A popup holding a handful of settings (tabs, a select, a field) and ONE answer,
which must reach the app only when the popup closes, is the object picker above:
its `action` runs on close, and Escape leaves things as they were found.

```jsx
<Picker
  type="object"
  mode="dialog"
  value={zone}
  ui={<ZoneSummary zone={zone} />}
  action={save}
>
  <ControlGroup>
    <Nav slideContainer="zone_slides" currentIndicator>
      <Link slide="city">Ville</Link>…
    </Nav>
    <Input type="hidden" name="origin" signal={originSignal} />
    <SlideContainer id="zone_slides" signal={originSignal}>
      <Slide area="city">
        <Input name="city" />
      </Slide>
      …
    </SlideContainer>
  </ControlGroup>
</Picker>
// `save` receives, on close and once:
// { origin: "city", city: "Antibes", radius: "30", department: "" }
```

- **Which tab is showing is part of the answer.** A tab bar is a navigation, not
  a field, so the area reaches the value through an `<Input type="hidden">` bound
  to the container's signal. The sheet then reopens on the tab of the answer.
- **Every field answers**, those on another tab included: whoever receives the
  object reads `origin` to know which count.
- **A button inside is not a field.** What a "use my position" button answers goes
  into a control that is one (a read-only field showing the place found).
- The `ui` is rendered from the app's own state (`zone`) while the picker holds
  the draft, so the summary behind the open dialog shows the answer, not the
  attempt.

Demo: `src/control/demos/picker/9_picker_settings_sheet_demo.html`.

## See also

- [form_changed.md](./form_changed.md): what a form sends, and what it measures
  against
- [control_value.md](./control_value.md): who holds a single control's value
- [group.md](./group.md): the visual `<Group>`
