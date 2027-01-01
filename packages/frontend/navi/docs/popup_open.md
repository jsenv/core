# Opening a popup

What opens a `Dialog` or a `Popover`, who owns the fact that it is open, and
what closing it means.

- [The popup owns its open state](#the-popup-owns-its-open-state)
- [A button opens it: the attributes](#a-button-opens-it-the-attributes)
- [Something else opens it: `triggerNaviCommand`](#something-else-opens-it-triggernavicommand)
- [Which element receives the command](#which-element-receives-the-command)
- [The anchor](#the-anchor)
- [Opening it ON something](#opening-it-on-something)
- [A press that opens a popup and acts on it](#a-press-that-opens-a-popup-and-acts-on-it)
- [Reacting to open and close](#reacting-to-open-and-close)
- [Escape cancels, the other gestures keep](#escape-cancels-the-other-gestures-keep)
- [The close cross](#the-close-cross)
- [Pushed out by hand](#pushed-out-by-hand)
- [Pulled in by hand](#pulled-in-by-hand)
- [Its name](#its-name)
- [When the app holds the open state](#when-the-app-holds-the-open-state)
- [A popup that loads data](#a-popup-that-loads-data)
- [What the popup holds while it is closed](#what-the-popup-holds-while-it-is-closed)

Where the focus goes once it is open: [autofocus.md](./autofocus.md).

## The popup owns its open state

A `Dialog`/`Popover` with no `open` prop keeps its own open state and answers
requests to change it. That is the default way to use one. It buys something a
`useState` in the parent cannot give: **a popup refuses to close while a control
inside it is mid-action**, whatever asks (Escape, the backdrop, a close button).

Two props on the control that runs the action change that:

- `actionStandalone`: the run is nobody else's wait, so no popup around it is
  held (see
  [interactions.md](./interactions.md#the-fourth-question-whose-wait-is-it)).
- `actionAbortable`: the run is waited for but may never end, such as a request
  on a dead network. Closing then goes through and aborts it. Aborting does not
  undo the write (see
  [actions.md](./actions.md#aborting-saves-resources-it-does-not-undo)): use it
  where the screen can be reopened on what is really there. A popup holding
  one abortable run and one that is not still refuses.

```jsx
<Form action={saveScore} actionAbortable>
```

So the question is not "should this popup be controlled?" but "what triggers the
opening?":

| what opens it                      | how                                                    |
| ---------------------------------- | ------------------------------------------------------ |
| a button                           | `command` / `commandFor` props, no `open`              |
| a gesture, an event, a JS decision | `triggerNaviCommand(...)`, still no `open`             |
| a state the app holds              | `signal` — [below](#when-the-app-holds-the-open-state) |
| where the user is                  | `navState`, or a route `stateSignal` given to `signal` |

## A button opens it: the attributes

```jsx
<Button command="--navi-open" commandFor="note-dialog">
  Read the note
</Button>
<Dialog id="note-dialog">…</Dialog>
```

| command            | what it does                                                                           |
| ------------------ | -------------------------------------------------------------------------------------- |
| `--navi-open`      | opens                                                                                  |
| `--navi-toggle`    | opens or closes                                                                        |
| `--navi-close`     | closes and keeps                                                                       |
| `--navi-cancel`    | closes as a "revert", as [Escape does](#escape-cancels-the-other-gestures-keep)        |
| `--navi-confirm`   | says yes, then closes                                                                  |
| `--navi-close:all` | closes every popup above the button, nearest first, stopping at the first that refuses |

A link that leaves is the usual case for the last one:

```jsx
<Link href={PLAYER_ROUTE.buildUrl({ playerId })} command="--navi-close:all">
  Profile
</Link>
```

`command` and `commandFor` are props of navi's controls (`Button`, `Link`…). On a
plain element they are HTML's own invoker commands, which navi popups do not
listen to. `popovertarget`, `showPopover()` and `showModal()` bypass the popup's
open state too: from anything that is not a navi control, use
`triggerNaviCommand`.

## Something else opens it: `triggerNaviCommand`

`triggerNaviCommand` is the last resort, for a decision that is not a press on
the element carrying the attributes: a long press, the end of a drag, a keyboard
shortcut, a server answer, a click on a plain `Box`.

```jsx
import { triggerNaviCommand } from "@jsenv/navi";

const dialogRef = useRef(null);

<Box
  interactions={{
    click: (event) =>
      triggerNaviCommand(dialogRef.current, "--navi-open", event),
  }}
>
  …
</Box>
<Dialog ref={dialogRef}>…</Dialog>
```

It goes through the same door as the attributes, so the popup stays
uncontrolled and keeps its say over closing.

### The event is forwarded, not invented

`event` is mandatory: the popup reads it to give the focus back and to know
which press it belongs to. Pass **the event that is already there**, threaded
through every function between the handler and the call:

```js
// ✗ the handler drops the event and the command is told a story
const openMenu = () => {
  triggerNaviCommand(
    popoverRef.current,
    "--navi-open",
    new CustomEvent("open"),
  );
};

// ✓
const openMenu = (event) => {
  triggerNaviCommand(popoverRef.current, "--navi-open", event);
};
```

Only a sequence that started on its own (a timer, an action settling, a signal
changing) builds one, as the `triggerNaviCommand` JSDoc shows.

### Opening while the finger is still down

A menu opened by a `longpress` appears during the press. The release of that
press does not dismiss it, and there is nothing to do for that:

```jsx
<Row
  commandFor="row_menu"
  interactions={{
    longpress: (event) =>
      triggerNaviCommand(event.target, "--navi-open", event),
  }}
/>
```

## Which element receives the command

The first argument is the command's **source**, the element it is triggered
_from_. The target is resolved from it, in this order:

1. `commandFor="someId"` on the source;
2. `navi-command-target="parent-control" | "child-control"`;
3. for the popup commands, the closest popup around the source, itself included.

So passing the popup element as the source targets that popup, as above. From
any other element, give it a `commandFor`.

## The anchor

Where a popup opens, first answer wins:

1. **the `anchor` option of `triggerNaviCommand`**: a statement about that one
   opening, such as the point a menu was pressed at;
2. **the `anchor` prop**;
3. **who asked**: a button opens the popup on itself. When the source is bigger
   than what the popup comes out of (a whole row pressed, a crest inside it),
   `navi-command-proxy-for="<id>"` on the button names the element to use
   instead. The press, the value and the focus stay the button's.

A `Popover` is positioned against its anchor. A `Dialog` only reads it for
`sizeFromAnchor` and `animation="lifting"` (see [popup_lift.md](./popup_lift.md)).
`anchorCustomEventDetail="ignore"` leaves only the `anchor` prop, for a popup
that must open in the same place whoever opened it.

## Opening it ON something

One dialog is often "new radar" from the top of a list and "edit this radar" from
a row. The press is the only thing that knows which, so it says it with its own
value:

```jsx
<Button command="--navi-open" commandFor="radar-dialog">New radar</Button>
<Button value={radar.id} command="--navi-open" commandFor="radar-dialog" />

<Dialog
  id="radar-dialog"
  mount="while-opened"
  onOpen={(e) => {
    editedRadarIdSignal.value = e.detail.value; // undefined = creation
  }}
>
```

It is the command's **value**, never an argument after a colon
(`--navi-open:radar-42`): an argument says what the command does
(`--navi-go-to-slide:edit`), the value says what it is about. From JS:

```js
triggerNaviCommand(dialogRef.current, "--navi-open", event, {
  value: radar.id,
});
```

### `onOpen` runs before the popup has built anything

On a `Dialog`/`Popover`, `onOpen` runs first, then the children mount, then the
popup is placed and shown. Content seeded once (a `defaultValue`, a form keyed on
what it edits) therefore reads the right subject on its first render.

- Only `mount="while-opened"` makes it true at every opening: content kept from an
  earlier opening, or [built ahead](#what-the-popup-holds-while-it-is-closed), is
  already there when `onOpen` runs.
- A `Picker`'s `onOpen` runs **after** its popup is built and shown. Seed what its
  popup reads before the opening, not there.
- An `onnavi_command` listener on the popup runs after the opening: too late.

## A press that opens a popup and acts on it

A press that opens something and then acts on what came of it is a `Picker`: a
trigger and a popup, written where the press is. Here, "save this guest" on a
row, which replaces the guest once the profile exists:

```jsx
<Picker variant="icon" rightSlotIcon={<DisketteSvg />}>
  <Form
    action={async (fields) => {
      const created = await USERS.POST(fields);
      replaceGuest(guest, created); // the row is right here
    }}
  >
    …
  </Form>
</Picker>
```

What the popup needs travels as props, and what it does has the row in scope. A
shared dialog written far away has to be told what it is about and has to answer
somebody. "The prompt exists once" is a question about components, not about the
DOM.

**What a row costs.** A closed picker costs one element. The exception is a picker
told no value (no `value`, `defaultValue` or `signal`) whose value is read
before it opens, by the trigger navi draws, a `ui` using `usePickerState()`, the
clear cross, or a form collecting it: its popup is built at once, since the value
lives in it. For a hundred heavy rows, give the picker its value, or say
`mount="from-first-open"` and accept that nothing can read the value before the
first opening.

### Composing a value, or doing work

- **A popup that composes a value**: the picker mirrors one control of its popup,
  the first that is not a button, a link or `standalone`. In
  `<Picker><List selectable/></Picker>` the picker's value is the list's, and the
  picker's `action` runs on it when the popup closes.
- **A popup that does work** (creates a profile, uploads a file): the work is
  written in the popup, as above, and the picker needs no `action`.

**Do not mix the two.** A `<Form>` at the root of a picker's popup is the mirrored
control: handing the picker something else, such as the created profile, pushes it
back into the form's named fields.

### The trigger wears the wait

The picker's `action` runs on the trigger, once a close that keeps has closed the
popup. What is still on screen answers for the write: `aria-busy` and the loading
outline while it is out, the error callout if the server refuses, and the value
rolled back to the last accepted one (`resetOnError`, on by default for a picker).

```jsx
<Picker
  variant="bare"
  type="object"
  mode="dialog"
  ui={<MatchCard match={match} />}
  value={match}
  action={(next) => MATCH.PATCH({ id: match.id, ...next })}
>
  <ControlGroup>
    <MatchCard match={match} editable />
    <Button command="--navi-cancel">Cancel</Button>
    <Button command="--navi-send">Save</Button>
  </ControlGroup>
</Picker>
```

- **Pending or saved?** A `ui` reading the picker (`ui={MatchCard}`, handed `value`,
  `loading`, `interactive`; or `usePickerState()`) shows the answer as soon as the
  sheet leaves, and takes it back on a refusal. A `ui` drawn from the app's own
  state shows the saved answer until that state moves. See
  [control_value.md](./control_value.md#drawing-what-a-control-holds).
- **"Changed since open" is what the mirrored group holds.** State living outside
  the controls, such as a seating rearranged by drag, must be held by a named
  control in the group, or the close reads as unchanged and nothing runs.
- **A gesture that is an answer is a named button**, not a button with its own
  action, which the close would take away. The action receives
  `{ …fields, op: "cancel" }`:

  ```jsx
  <Button name="op" value="cancel" command="--navi-send">
    Cancel the game
  </Button>
  ```

- **A card in a list** opens on `openOn="longpress"`, so a tap on it stays a tap.
  Two pickers on one card share one wait: `12_picker_card_demo.html` shows how.
- **`optimistic` is something else**: it draws no wait at all.

With nothing to write, the same shape is a **door**: a drawing that grows to be
looked at and comes back.

```jsx
<Picker
  picksNothing
  variant="bare"
  mode="dialog"
  ui={scene}
  aria-label="Zoom"
  animation="lifting"
  popupBackgroundColor="transparent"
  popupBoxShadow="none"
>
  <Box data-lift>{scene}</Box>
</Picker>
```

### A picker's `command` waits for its action

What the answer leads to is the picker's `command`, beside its `action`:

```jsx
<Popover id="row_menu">
  <Picker
    mode="dialog"
    ui="Mute"
    action={(duration) => CONVERSATION.mute({ id, duration })}
    command="--navi-close"
  >
    <List selectable command="--navi-send">
      …
    </List>
  </Picker>
</Popover>
```

The pick closes the sheet, the action runs on the trigger, and once it succeeded
the command closes the menu. A refusal, a failure or an abort runs no command: the
menu stays, with the error on the trigger. Closing the menu from inside the action
cannot work, the picker being busy then.

A change made on the closed trigger (the clear cross, a paste) follows the same
order. A close that sends nothing, a cancel or an unchanged value, runs no command
(`canSendWhileUnchanged` makes the same pick an answer). Without an `action`, the
command goes with the change.

### A trigger that draws nothing, pressed from elsewhere

An object that owns its press, such as one dragged on a map by its own `move`,
opens the picker itself from its `click`
(`triggerNaviCommand(pickerRef.current, "--navi-open", event, { anchor, value })`).
That picker is `variant="headless"`. It stretches to the nearest positioned
element, so give it a small element of its own: dropped straight into the map
frame, it would cover the map and take every press.

### When a shared popup is still the right answer

Three cases:

- **the press can come from anywhere**: a shortcut, a menu, a button, all opening
  the same thing;
- **the popup has to outlive its trigger**: a row that may leave while its dialog
  is open;
- **the popup is about more than what was pressed**: a viewer one walks through
  (see [popup_lift.md](./popup_lift.md#a-row-of-cards-one-popup-that-walks)).

None of them is "one popup per row of a list": that is a picker.

## Reacting to open and close

`onOpen` is called on every open, `onClose` on every real close. `onClose` cannot
veto. Its `event.detail` says what the close meant: `isCancel` for "revert",
`isConfirm` for a `--navi-confirm`, `requester` for the button that asked.

What refuses a close is navi's: a control mid-action, a `Picker` whose value does
not validate, and the popup's
[`closeQuestion`](#asking-before-a-close-that-keeps-closequestion).

### Awaiting the answer: `askPopup`

A gesture whose outcome is a question waits for the answer where the gesture is.
`askPopup` opens the popup as `--navi-open` does and settles once it has closed:

```js
import { askPopup } from "@jsenv/navi";

toss: async (event) => {
  const { confirmed } = await askPopup(deleteDialogRef.current, event, {
    value: alert.id,
  });
  if (!confirmed) {
    throw undefined; // the card goes home, nothing said
  }
},
```

`confirmed` is true for a `--navi-confirm` or a send, false for every other way
out. It settles after `onClose` and after the action of the yes. When nothing
opened it rejects with `undefined`, which a gesture reads as a silent refusal.

### Asking before a close that keeps: `closeQuestion`

A sheet holding a draft that only its footer writes would drop it when closed any
other way. `closeQuestion` names a popup asked first, on a close that keeps (the
cross, a press outside, a push through its edge):

```jsx
<Dialog
  id="filters"
  closeQuestion={() => (draftChanged() ? "filters_question" : undefined)}
  onClose={(e) => {
    if (e.detail.isConfirm) {
      applyDraft(); // the footer's yes, or the question's
    }
  }}
>
  …
  <Button command="--navi-confirm">Show the games</Button>
</Dialog>
<Dialog id="filters_question">
  Apply these filters?
  <Button command="--navi-cancel">No</Button>
  <Button command="--navi-confirm">Yes</Button>
</Dialog>
```

The sheet stays on screen behind the question. A yes closes it with `isConfirm`, a
`--navi-cancel` with `isCancel`, and any other way out of the question returns to
the sheet. A close that already says what it means (Escape, Back, a confirm, a
send, a link's press) is never asked about.

With `backdrop={false}` a press outside belongs to the page, so it cannot be held
for a question: while there is one to ask, that press leaves the popup open.

### Closing when a button also runs an action

A button that carries both runs the action first, and the command once it
succeeded (see
[actions.md](./actions.md#a-press-that-opens-something-and-waits-for-the-answer)):

```jsx
// Open while save() runs, closed when it resolves. If it throws, still open,
// with what was typed and the error on the button.
<Button command="--navi-close" commandFor="note-dialog" action={save}>
  Save
</Button>
```

- **Closing from inside the action does not close**: the button is busy then, and
  a busy control is what a popup refuses to close over. Use `command`.
- **The action runs while the popup is still open.** If it opens a pushed sheet or
  navigates, Back finds the popup open. A press that ends the popup and _then_
  leads somewhere is a picker's answer
  ([below](#a-picker-that-holds-nothing-and-shows-nothing)).

When what opened the popup is still on screen and should answer for the write, use
a [picker](#the-trigger-wears-the-wait). For a popup nobody stands in for, closing
on the press while the save runs behind is said on the control:

```jsx
<Form command="--navi-close" action={saveScore} optimistic resetOnError>
```

Its cost: **a save that fails does so behind a closed popup**. `resetOnError` puts
the control back and the error callout is drawn on what surrounds the closed popup.
Under `mount="while-opened"` the control is gone, and the failure is only reported.
Never for a write whose refusal changes what the person does next.

## Escape cancels, the other gestures keep

| gesture                           | means       | who decides                                                                      |
| --------------------------------- | ----------- | -------------------------------------------------------------------------------- |
| Escape                            | cancel      | always on a `Dialog`/`Popover`; a `Picker`'s `escapeEffect="cancel"` (default)   |
| a press outside                   | close, keep | `pressOutside="close"`, default of `Dialog` and `Picker` (`Popover`: `"ignore"`) |
| a close cross (`--navi-close`)    | close, keep | [the cross](#the-close-cross)                                                    |
| `--navi-cancel` on a button       | cancel      | the button                                                                       |
| [pushed out](#pushed-out-by-hand) | close, keep | `dragEffect="close"`, default (`"cancel"` puts back)                             |

Escape says "forget it", as it does everywhere. **A popup that must offer a way out
that keeps offers a close cross, or lets a press outside close**, rather than
teaching Escape to say something else. One Escape closes one popup, the one it was
pressed in.

### What "cancel" actually undoes

- `Dialog` and `Popover` hold nothing, so they undo nothing: `onClose` receives
  `detail.isCancel`, and reverting is the caller's business.
- `Picker` holds a value, and puts back **the value it held when it opened**. What
  the outside moved while it was open stays moved (see
  [control_value.md](./control_value.md#a-defaultvalue-follows-what-it-was-read-from)).

### A picker that holds nothing and shows nothing

A picker sitting on a `defaultValue` shows something, so closing on it untouched is
an answer ("yes, 1h30") and the action runs. A picker used as a **menu**, with no
`value`, `defaultValue` or `signal`, shows nothing: closing it without choosing
runs no action.

```jsx
// A press outside closes this and sends nothing.
<Picker id="pause" mode="popover" variant="icon" action={pauseAction}>
  <List selectable command="--navi-send">
    <List.Item selectable id="24h" value="24h">
      …
    </List.Item>
  </List>
</Picker>
```

- `value={undefined}` is not "no value": the prop is held whatever is in it, and the
  items seem to do nothing. Drop the prop.
- **An item that opens something** (a sheet, a page) says which, and the picker's
  `action` opens it. That action starts once the menu is closed, so Back comes to
  the screen without the menu. With `<Button action command="--navi-close">` in the
  item, Back finds the menu.

### `escapeEffect="close"`, and why it is a last resort

This `Picker` prop makes Escape keep. It takes away the only key that undoes: reach
for a close cross first.

A cancel can undo the address too. Under a pushed history entry (a dialog picker
with an `id`, a `navState={{ type: "push" }}`) it goes back in history, taking with
it what was written to the url while the popup was open.

## The close cross

`<Dialog.Close />`, `<Popover.Close />` and `<Popup.Close />` are one component. The
caller places it; it brings a translated `aria-label` (`label` overrides it) and a
thumb-sized target.

```jsx
<Dialog id="duration">
  <Box header flex="x" alignY="center" padding="s">
    <Dialog.Title expandX>Duration</Dialog.Title>
    <Dialog.Close />
  </Box>
  …
</Dialog>
```

### It is the way out, so the state around it does not reach it

A button or a link saying `--navi-close` or `--navi-cancel`, with no `action` of its
own, stays pressable in a read-only, disabled or busy zone, whether it is this cross
or one written by hand. A read-only `Picker` still opens, to be read, and must still
close.

### It asks, it does not force

The cross sends the same close request as a press outside, with the same refusals: a
control mid-action refuses it, and a `Picker` validates its value on the way out. Do
not hide or disable the cross to hold a popup open.

## Pushed out by hand

A popup resting on an edge leaves through it, under a finger or a mouse. It follows
the hand and, let go, finishes leaving or comes back.

| popup                                                                                                        | pushed                       | through                                                                   | held by                                               |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------- |
| a `Dialog` that is [a sheet](./dialog_shape.md#what-makes-a-dialog-a-sheet)                                  | unless `closeByDrag={false}` | the top or bottom edge it rests on                                        | its `header`, and anything carrying `data-swipe-grip` |
| a `SidePanel`                                                                                                | unless `closeByDrag={false}` | its `side`                                                                | its whole surface                                     |
| a `Popover` placed in its container ([a toast](./safe_area.md#pushed-away-by-hand)), never against an anchor | only with `closeByDrag`      | the edge it rests on, or the sides listed (`["bottom", "left", "right"]`) | its whole surface                                     |

A sheet with neither a header nor a grip is not pushed at all: what it holds (a
board, a map, a list) keeps its own gestures.

The push asks, like [the cross](#the-close-cross), and means "close, keep". A refused
close springs back. `dragEffect="cancel"` makes it undo, for a sheet whose own button
is the only way out that keeps.

### The bar that says so: `Dialog.Grip`

Nothing in a sheet tells a mouse it can be pushed. `<Dialog.Grip />` does
(`<Popover.Grip />`, `<Popup.Grip />` are the same component):

```jsx
<Dialog id="filters" dockedOnSmallTouchScreen="bottom">
  <Box header>
    <Dialog.Grip />
    <Box flex="x" alignY="center" padding="s">
      <Dialog.Title expandX>Filters</Dialog.Title>
      <Dialog.Close />
    </Box>
  </Box>
  <Box body>…</Box>
</Dialog>
```

- **It is drawn only while its popup can be pushed**: the dialog above has no bar when
  centered on a large screen. Do not draw one from the screen size or from docking.
- **It goes on the side away from the edge**: first in a bottom sheet, last in a top
  one, and in the `header` so it does not scroll away.
- **It is a `Box`**: `color` is the bar's, `height` the room around it (20px). A sheet
  held by the bar alone wants `height="40px"`.
- **It is not a way out for everyone**: no keyboard reaches it, no screen reader
  announces it. Keep a cross or a closing button.

A `BottomSheet` is not a popup, and its head draws its own bar.

## Pulled in by hand

A popup that is pushed out through an edge is pulled in from it, by a swipe on
whatever stands there. The swipe opens it, and it follows the finger all the way:

```jsx
<Box
  className="top_bar"
  commandFor="settings"
  interactions={{ swipe_down: "--navi-open" }}
/>
<SidePanel id="settings" side="top" expandY animation>…</SidePanel>
```

- The swipe has to go the way the popup comes in: `swipe_down` for one resting at the
  top, `swipe_right` for one on the left. Any other way, or for a popup that is not
  pushed out (`closeByDrag={false}`, a centered dialog), it is an ordinary swipe: the
  element moves, and the popup opens once let go.
- What is asked at the release is `data-swipe-threshold` of the **element**, not of the
  popup: a short stroke on a bar opens a panel filling the screen.
- `onOpen` runs as the swipe forms. The `signal` (and so the address) or the `navState`
  is written once the popup is in to stay; taken back, nothing was written.
- The popup is built as the finger lands, so that it is there when the finger moves.
- The other interactions of the element are still told apart: a `longpress`, a
  `swipe_up`.

## Its name

A screen reader announces a popup by its name, and `getByRole("dialog", { name })`
finds it by it. The first of these names it:

1. `aria-label` / `aria-labelledby` on the popup. On a `Picker` those name the
   trigger: the popup's are `popupAriaLabel` / `popupAriaLabelledBy`.
2. its title, `<Popup.Title>` (`<Dialog.Title>`, `<Popover.Title>`): a heading (`h2`
   unless `as` says otherwise) drawn as the bold text of a header row, with no id to
   wire. Plain text in its place names nothing.
3. for a `Picker`'s popup, the trigger's name.

```jsx
<Picker
  id="report_book"
  picksNothing
  standalone
  ui="Report this book"
  popupAriaDescribedBy="report_target"
>
  <Popup.Title>Report</Popup.Title>
  <p id="report_target">“Title”, chapter 3</p>
  <ReportForm />
</Picker>
```

A named `Popover` gets the role `dialog`, unless given another `role`. A title inside a
`mode="callout"` picker names nothing: a callout is read as its message. A `<label>`
wrapping a picker does not name its popup: use `<Label>`, or `<label for>`.

## When the app holds the open state

A sheet an address can be reloaded into, or an error the app decides to show, needs
somewhere to keep that it is open. Three props say it. All go through the same close
request, so a busy control still refuses; what changes is whether anyone hears the
refusal.

### `signal` — the app holds it, both ways

```jsx
<Dialog signal={groupSheetOpenSignal} />
```

The popup follows the signal, and writes into it whenever it opens or closes on its
own, including after a close a busy control denied (see
[state_binding.md](./state_binding.md)). A signal already `true` at mount plays no
entrance. Nor does an opening that comes with a page change
([navigation.md](./navigation.md#a-link-inside-the-layer-leads-to-a-page)).

**Several popups, one signal**: `value` says which one is open. Opening writes it,
closing writes `undefined`.

```jsx
// one sheet per card in a feed, a single ?seat=<gameId> for all of them
<Dialog signal={seatSheetSignal} value={game.id} />
```

**One popup, open on an id**: no `value`, and the press carries the id.

```jsx
<Button value={place.id} command="--navi-open" commandFor="place-sheet" />

<Dialog id="place-sheet" signal={placeSheetSignal}>
  <PlaceSheetContent />
</Dialog>
```

Anything but `false`, `null` and `undefined` reads as open. The popup writes the value
the press carries, unless `onOpen` wrote the signal itself or the signal holds a
boolean. The content reads the id with `usePopupValue()`, **not from the signal**: the
signal is emptied as soon as the close starts, while the exit still draws the content.

**`history: "push"` on the signal** makes the opening a history entry, and closing goes
back to the page behind. A popup opened by a url opened cold closes in place.

**A `Picker`** says the same with `openSignal` and `openValue`, its own `signal` and
`value` being its answer:

```jsx
<Picker openSignal={editedIdSignal} openValue={item.id} action={save}>
  …
</Picker>
```

### `navState` — the history entry holds it

```jsx
<Dialog id="group-sheet" navState={{ type: "push" }} />
```

A screen left and come back to, or reloaded, finds the popup as it was. With
`type: "push"` the opening is an entry of its own: Back closes the popup rather than
leaving the screen. A `Picker` needs only an `id` for this, and pushes in dialog mode.
Without an `id`, its state is lost with the mount: give one to any picker whose popup
holds a link.

**What a new entry inherits.** A push to another path starts empty: the popup belongs
to the page being left. A push that keeps the path (a
[layer](./navigation.md#a-layer-over-the-screen-what-its-address-may-say), other search
params) keeps the page mounted, and keeps its open popups with it.

**A link inside the popup** that ends it says so with `command="--navi-close"`. The
popup is closed on the entry the link leads to and still open on the one it leaves, so
Back finds it as the reader left it.

**Landing on a page with a popup open**: the link names it, the way its `navState` does.

```jsx
<Link
  route={PROFILE}
  routeParams={{ id }}
  open={{ id: "results", type: "push" }}
>
  See the details
</Link>
// or navTo(PROFILE.buildUrl({ id }), { open: { id: "results", type: "push" } })
```

A popup whose open state is a url param needs none of this: `buildUrl` says it.

### State that belongs to the popup: `ownSignals`

What was chosen inside the popup, or what it was opened on beside its `value`, often
lives in the address too, and means nothing once it is closed:

```jsx
<Dialog
  signal={gameShareSignal}
  value={game.id}
  ownSignals={[gameShareSlotSignal]}
>
```

Every close empties them (writes `undefined`), whatever closes the popup. A signal two
popups share is emptied by whichever closes. A `Picker` has no `ownSignals`: it writes
its own in `onClose`.

### `open`, and what it costs

`open` is the one-way half of `signal`. When a busy control denies the close
`open={false}` asked for, the parent says closed while the popup is open. Only a
_change_ of `open` is read, so nothing closes it until the prop moves again. Prefer
`signal`.

`defaultOpen` is mount-only. `defaultOpen="interaction"` plays the entrance (the mount
_is_ the opening); any other truthy value does not.

### One panel, fed by a slot

A board with a detail pane wants one panel that stays open while its content changes
from card to card. `createSlot(Renderer)` keeps the renderer, here the panel, mounted
whether or not anything fills it:

```jsx
const Panel = ({ children }) => (
  <SidePanel id="error_panel" signal={openCardIdSignal} closeByPressOutside>
    {children}
  </SidePanel>
);
const [PanelSlot, PanelSlotFill] = createSlot(Panel);

const openCardId = openCardIdSignal.value;
return (
  <Box>
    {cards.map((card) => (
      <Card key={card.id} card={card} />
    ))}
    {openCardId && (
      <PanelSlotFill>
        <CardDetail key={openCardId} id={openCardId} />
      </PanelSlotFill>
    )}
    <PanelSlot />
  </Box>
);
```

- **One `SlotFill`, rendered where the choice is made**, not one per card: two cards
  crossing are two renders, and the slot is empty between them.
- **The panel is bound to the app's state, not to `isFilled`**: that empty frame would
  close it.

For a press on another card not to close the panel first, the cards say
`data-navi-popup-inside` (see
[popup_backdrop.md](./popup_backdrop.md#a-box-of-the-page-that-is-not-outside)). Full
example: `src/layout/demos/7_slot_demo.html`.

## A popup that loads data

What a popup draws belongs to the screen, like a page's own data. So bind its open state
(above), and ask for its data with a `routeAction` whose params are `false` while it is
closed. The content reads the question itself, without the "is it open" part:

```js
const seatSheetSignal = stateSignal(undefined, {
  id: "seat",
  type: "string",
  weak: true,
});
const ANY_PAGE = route("/", { searchParams: { seat: seatSheetSignal } });

const seatableUsersOf = (gameId) => ({ game: gameId });
// asked while a sheet is open
export const SEATABLE_USERS = routeAction(ANY_PAGE, USER.GET_MANY, () => {
  const gameId = seatSheetSignal.value;
  return gameId ? seatableUsersOf(gameId) : false;
});
```

```jsx
<Dialog signal={seatSheetSignal} value={game.id}>
  <Loading fallback={<SeatableUsersSkeleton />}>
    <SeatableUsers gameId={game.id} />
  </Loading>
</Dialog>;

const SeatableUsers = ({ gameId }) => {
  // reads, never runs
  const [users] = useAsyncData(
    USER.GET_MANY.bindParams(seatableUsersOf(gameId)),
  );
  …
};
```

- **The content reads its question, never the route action.** The route action's `false`
  says when to ask; read by the content, it says there is nothing to show, and the list
  empties as the popup closes. Equal params share one instance, so nothing is asked
  twice.
- **A popup that waits holds its own `<Loading>`**, or its component draws its own wait
  (`useAsyncData(action, { loading: true })`). With neither, the boundary around the
  popup catches the wait and the opening is lost; dev warns.
- **A read inside a popup takes `error: true`** and says the failure where it stands.
  Otherwise the nearest `<ErrorBoundary>`, the page's, replaces the page.

The request leaves at the press that opens the popup, in parallel with the rest of the
screen, and follows the page's rules: reruns, aborts, reload. Both ways of drawing the
wait are in `src/layout/demos/13_popup_loading_demo.html`.

`useAsyncData(action, { run: true })` inside the popup is the fallback, for a parameter
chosen inside it and dying with it.

## What the popup holds while it is closed

A closed popup costs one bare element until something asks for it. An item of a list may
therefore hold the popups of its own actions. The exceptions are built from the start:
a popup open at mount, with a `navState`, or with a `mount` other than the default, and
[a picker whose value is read](#a-press-that-opens-a-popup-and-acts-on-it).

Once opened, the content stays by default: a reopened popup finds its scroll position and
its half-typed form. `mount` moves both lines:

| `mount`                       | before the first open       | after a close |
| ----------------------------- | --------------------------- | ------------- |
| `"always"`                    | mounted                     | mounted       |
| `"idle"`                      | mounted once the page idles | mounted       |
| `"from-first-open"` (default) | not mounted                 | mounted       |
| `"while-opened"`              | not mounted                 | not mounted   |

- `"always"`: something depends on the content before any opening, such as fields a form
  around it must validate, or a size measured from outside. A form keeps the keys of
  fields not built yet
  ([control_object.md](./control_object.md#a-control-that-is-not-there)).
- `"while-opened"`: content whose fresh state is its initial state. It throws away an edit
  left unsent. An untouched field does not need it: it follows a new `defaultValue` (see
  [control_value.md](./control_value.md#a-defaultvalue-follows-what-it-was-read-from)).

**Content is built ahead of the click**, by a press on what opens the popup, or by a
pointer over its `anchor` (a picker's trigger) or focus landing there. So a component in a popup may
mount without the popup ever opening. Under `"while-opened"` only the press does it, and
never when the popup has an `onOpen` or the press carries the value it opens on: the
content is then always built after `onOpen`.
