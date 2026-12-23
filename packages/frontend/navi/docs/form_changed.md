# What a form sends, and what it measures against

A form answers a question. Asked again with the same answer, it has nothing to
say, so by default **a `<Form>` sends nothing when nothing changed**.

- [Sending nothing is the default](#sending-nothing-is-the-default)
- [What follows a send](#what-follows-a-send)
- [What the form is measured against](#what-the-form-is-measured-against)
- [What counts as already held](#what-counts-as-already-held)
- [A screen filled after it opened: `pristineKey`](#a-screen-filled-after-it-opened-pristinekey)
- [A submit that says it is waiting](#a-submit-that-says-it-is-waiting)
- [A control that answers for itself](#a-control-that-answers-for-itself)

## Sending nothing is the default

Submitting a form nobody touched runs **no action**. Everything around the
action still happens: the constraints are checked, and what follows the send
follows it (the popup closes, the slide moves on).

Two forms send all the same:

- one with a field still showing its `defaultValue`: confirming a suggestion is an
  answer, sent once (see
  [What counts as already held](#what-counts-as-already-held));
- one holding no field at all (a "Continue", an "Accept"): the press is its whole
  answer.

`canSendWhileUnchanged` turns the default off, for a form whose send is the act
itself: a request that exists even empty (join, raise a hand), a creation whose
screen opens already filled (from the url, from last time's answers), a send
whose duplicates are the point.

```jsx
<Form action={notify} canSendWhileUnchanged>
```

## What follows a send

`command` on the form says what the screen does once it is sent:
`--navi-close`, `--navi-left`…, `--navi-nav-to:/games/42`,
`--navi-nav-back:/games` (back to the page the reader came from), `--navi-reset`
(empty itself and stay), `--navi-void` (stay as it is). Left out, the surface the
form sits in decides: a popup closes, a slide goes on, a form on a page does
nothing. A submit button says its own with `formCommand`, which wins: "save"
stays, "delete" goes back to the list.

It runs **whether or not there was anything to send**. Nothing runs when the send
fails or a constraint refuses it.

### A popup that stays open

A popup closes once a form inside it is sent. When it is a place one keeps
working in (a side panel with several forms, an answer drawn where the form was),
the form says it stays:

```jsx
<SidePanel signal={openUserSignal} value={user.id}>
  <Form action={sendPush} command="--navi-void">
    …
  </Form>
</SidePanel>
```

When the popup's `signal` is bound to a search param, closing it takes the param
out of the url. A form that forgot `--navi-void` then looks like a screen that
reloaded.

`--navi-reset` is for a form one comes back to, an entry created then the next
one: the fields go back to their `defaultValue`. The emptied form reads as
changed, so the fields' own constraints are what keep it from being sent empty.

```jsx
<Form action={createPlaceGroup} command="--navi-reset">
```

### When only the response knows where to go

A creation lands on the page the server just made, and its id comes back with
the response, too late for a prop. Navigate in the action. If the form may open
already filled, it needs `canSendWhileUnchanged`, or the press does nothing at
all:

```jsx
<Form
  canSendWhileUnchanged
  action={async (value) => {
    const game = await createGame(value);
    navTo(`/games/${game.id}`);
  }}
>
```

To run a command instead, write it in the form's `data-after-send` attribute from
the action; it is read once the send has succeeded:

```js
formRef.current.setAttribute("data-after-send", `--navi-nav-to:/games/${id}`);
```

## What the form is measured against

**What the form held the last time it had nothing to say**: once its fields have
registered, then after every **successful** send, what that send carried. What was
typed while the send was out is still to send, and a send that failed changes
nothing: the same value can be sent again.

The form does not notice that its fields were filled from the outside: see
[`pristineKey`](#a-screen-filled-after-it-opened-pristinekey) below, or `record`.

Fields holding nothing are left out of the comparison: an empty text, an
unchecked yes/no, an empty list, a group whose every field holds nothing.

## What counts as already held

A field can be **named, filled, and still not counted as held**:

| what the field was given                      | held? |
| --------------------------------------------- | ----- |
| its key of the form's `record`                | yes   |
| `value`                                       | yes   |
| `signal` carrying something                   | yes   |
| `signal` that is empty                        | no    |
| `defaultValue` (and the field still shows it) | no    |
| `defaultValue`, moved away from it            | yes   |
| nothing                                       | no    |

**A value is an answer, a default is a suggestion.** For an age that is usually
18, the form holds nothing, and confirming the suggestion ("yes, 18") must be
sendable. A `stateSignal` that declares a default is never empty, so its field is
held from the start.

## A screen filled after it opened: `pristineKey`

On a screen that modifies something, the resource arrives a request later and
fills the fields, so the form opens **already changed**: pressing its submit sends
back the resource untouched. `pristineKey` takes the measure again. Pass whatever
says the filling is done:

```jsx
<Form pristineKey={game && players && places ? "loaded" : undefined}>
```

Change it **once**, when the screen is ready: taken again after someone started
typing, it would count what they wrote as already sent.

- A form editing one record in place takes `record` instead, which needs no
  `pristineKey`
  ([create_and_edit.md](./create_and_edit.md#a-screen-that-stays-open-after-save)).
- Don't use a `key` on the `<Form>`: it remounts every control and popup inside,
  and anything half-typed goes with them.

## A submit that says it is waiting

In a form that goes nowhere on its own, a press that sends nothing visibly does
nothing. `readOnlyWhileFormUnchanged` holds the button back and says why:

```jsx
<Button type="submit" readOnlyWhileFormUnchanged>
  Save
</Button>
```

## A control that answers for itself

A control inside a form is expected to carry a value under its name, and a
nameless one is warned about. One that is not answering the form's question (a
picker that commits on its own, a door that only opens something) says
`standalone`:

```jsx
<Picker standalone ui={…} action={commit} />
```

It does not register with the group around it: its value is not collected, and
the form's reset and validation do not reach it. Every control takes the prop,
groups included.

- **`disabled`, `readOnly` and `loading` still reach it**: a door can write into
  the form through its popup, and a read-only form must shut it. An affordance
  that writes nowhere says so with `whenSelfInteractionsBlocked="ignore"` (see
  [interactions.md](./interactions.md#the-third-question-whose-value-is-it)).
- **Enter still sends the group around it.** In a text field, `standalone` or not,
  Enter submits the form, or sends the picker whose popup holds the field and
  closes it. A field with an `action` of its own commits that action instead, and
  one driving a list with `navi-list` picks the row under the arrows.
  `enterSendsNothing` is for a field whose Enter must send nothing (a street typed
  before its suggestion filled the city).
- **A button in a picker's popup needs nothing**: the picker hands its value to no
  button (see [actions.md](./actions.md#the-instance-a-control-runs)).

## See also

- [control_value.md](./control_value.md): who holds a control's value
- [control_object.md](./control_object.md): one value made of several controls
- [create_and_edit.md](./create_and_edit.md): the create/edit loop: routes, the
  resource, and where each screen goes next
- [actions.md](./actions.md): what an action does around the send itself
