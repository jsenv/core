# A list that acts on what it holds

Two different screens are written with the same components: a list that answers
one question (which seat, which side, which city) and a list that is a place to
act, row by row (invite this person, archive that row). They wait very
differently, and one thing decides it:

**Where the action lives decides who waits.**

- [On the list: one answer, and the list waits](#on-the-list-one-answer-and-the-list-waits)
- [On a row's control: that row waits alone](#on-a-rows-control-that-row-waits-alone)
- [Who draws the wait, and who answers a press](#who-draws-the-wait-and-who-answers-a-press)
- [Read-only, not loading](#read-only-not-loading)
- [Hold the rows, not the list](#hold-the-rows-not-the-list)
- [How many at once: `parallelGuard`](#how-many-at-once-parallelguard)

Live examples: the **Button** section of
`src/control/demos/13_list_selectable_demo.html` shows both, side by side, over
a backend answered by hand.

## On the list: one answer, and the list waits

`action` on the `<List>` is the selection being sent. The list holds one value,
so there is one run, and the whole list is busy until it comes back: every row
refuses in the meantime, which is what you want when the rows are alternatives.

```jsx
<List selectable action={(seat) => putSeat(seat)}>
```

## On a row's control: that row waits alone

`action` on the button inside the row is a call about that row. The list is not
part of it: it holds no action, nothing about it is busy, and the other rows
stay live. Two rows can be in flight at once.

```jsx
<List id="the_list" selectable multiple>
  <List.Item
    id={rowId}
    selectable
    value={person}
    readOnly={pending}
    selectableArea="manual"
  >
    <Text expandX>{person}</Text>
    <Button
      action={() => invite(person)}
      command="--navi-select"
      commandFor="the_list"
      command-value={rowId}
    >
      Invite
    </Button>
  </List.Item>
</List>
```

The command is what marks the row, and it runs **only if the action succeeded**
(see [actions.md](./actions.md#a-press-that-opens-something-and-waits-for-the-answer)),
so a refused invitation leaves the row unmarked without anything to undo.
`selectableArea="manual"` keeps the row from selecting under a press that lands
beside the button.

## Who draws the wait, and who answers a press

**Whatever control is on the row carries the wait and the refusal**: a button, a
checkbox, a picker. It has a place to draw a spinner and to hang a callout on, and
it is what the user pressed. A row holding nothing but text is the fallback: it
draws a loading outline and answers the press itself.

A busy or read-only row hands its state down: the navi controls it holds are
read-only too, for the pointer and the keyboard, and answer in the row's sentence
(`readOnlyMessage` / `busyMessage`). Markup of your own (a plain `<a>`, a
`<button>`) is held for the pointer only.

The sentence appears **where the press landed**: on the button when the button was
pressed, on the row when its own surface was. A row that would rather always take
it says `<List.Item data-callout-anchor="item" />`.

## Read-only, not loading

A row whose button is working is **not loading**: the button is. The row is in
use, and what says that is `readOnly`:

```jsx
<List.Item readOnly={pending} readOnlyMessage="Invitation en cours." />
```

`loading` on a row means the ROW is waiting on something: being added to the
list, removed from it, saved where it is. For a control's run, it would draw a
second wait next to the button's.

Give the row a `readOnlyMessage` when it is held for a reason that will pass:
the default sentence is about availability ("this option is not available"),
which is the wrong thing to say about a wait.

## Hold the rows, not the list

`<List readOnly={pending}>` looks like the way to keep a second row from being
pressed, and it can fail silently: the command the button fires on success
(`--navi-select`) is aimed at the list, and a list still read-only at that moment
refuses it. The call went through and the row is never marked.

Hold the rows instead:

```jsx
<List.Item readOnly={pending !== null} />   // all of them: one at a time
<List.Item readOnly={pending.includes(name)} />  // this one: each on its own
```

One at a time also needs no state of the app's: `<List parallelGuard={1}>`
holds every control that would start a run while one is out (below).

## How many at once: `parallelGuard`

A list allows **four runs at once by default**. While that many are out, every
control in it that would start another run goes read-only and says how many it is
waiting on.

```jsx
<List parallelGuard={2}>      // stricter
<List parallelGuard={Infinity}>  // lifted, without taking it out of the tree
```

It counts runs, not values: `maxLengthGuard` is the one that says how many things
the selection may hold. A control with nothing to run never waits its turn.
