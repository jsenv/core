# Naming an element for a test (`data-testid`)

What we want: **a test names what it targets, not how it is drawn.** A test
that finds a button through `.navi_button_content > span:nth-child(2)`, or
through the sentence written in it, breaks the day the component is restyled,
the wording changes, or the app is translated. `data-testid` is an attribute
that exists for no other reason, so nothing but the test can break it.

```jsx
<Button data-testid="save-game" action={save}>
  Save
</Button>
```

```js
await page.getByTestId("save-game").click();
```

Keep that exact spelling: it is Playwright's and Testing Library's default, and
the one navi knows about. A `data-test`, `data-cy` or `data-qa` lands on another
element (see [below](#where-it-lands-in-navi)).

## Prefer the contract the user already sees

When an element has a role and a stable accessible name, target THAT:

```js
await page.getByRole("button", { name: "Save" }).click();
await page.getByLabel("Email").fill("a@b.c");
```

It asserts something the application owes the user, so the test fails when
accessibility regresses, which a `data-testid` never notices. Reach for
`data-testid` when that contract is absent or not usable:

- there is no accessible name, or it is dynamic;
- the app is translated, or the name is copy still being reworded;
- several elements legitimately share role and name (rows of a list): a
  per-item `data-testid={`row-${id}`}` names them by identity instead of by
  index.

The contract can still be checked as an assertion of its own, so a rewording
breaks nothing and a missing name still fails:

```js
const save = page.getByTestId("save-game");
await expect(save).toHaveRole("button");
await expect(save).toHaveAccessibleName(/\S/);
```

## Where it lands in navi

A control is a little tree: a wrapper box, sometimes a label, slots, and inside
it the real `<input>`/`<button>`/`<select>` that holds the value and receives
the clicks, the **host**. **`data-testid` lands on the host**, so
`getByTestId("email")` gives back the element you can `fill()`, `check()`,
`press()`, and assert `toBeDisabled()` / `toHaveValue()` on.

```jsx
<Input name="email" data-testid="email" />
```

```html
<span class="navi_input" navi-control="input">
  <input navi-control-host="input" data-testid="email" />
</span>
```

A prop navi does not know lands on the root box instead, `data-qa` included.

`aria-label` and `aria-labelledby` land where the role is, so that
`getByRole(role, { name })` finds the control. For most controls that is the
host; for a `Wheel` it is the root, which is the `spinbutton` the user focuses.

When the wrapper IS what the test wants (a whole field with its label and its
error, a section, a row), put the testid on the surrounding component:
`<Field data-testid="email-field">`, `<Box data-testid="cart-row">`.

### A `Picker`

Its host is an `<input>` with the role `combobox`: it shows a value the user
does not type, and opens what changes it. Its popup is a `dialog`, found with
`getByRole("dialog", { name })` once open (see
[popup_open.md](./popup_open.md#its-name) for its name). A picker showing the
browser's own picker (a `type` with no children) is a `textbox`.

A picker that picks nothing (`type="confirm"`, `mode="callout"`) is a `button`,
named by what it draws unless you name it yourself. An icon draws no words, so
there `aria-label` is the only name, for the test and for a screen reader alike:

```jsx
<Picker type="confirm" ui="Delete" action={deleteFile} />
<Picker mode="callout" aria-label="Help" ui={<Icon>…</Icon>}>…</Picker>
```

```js
await page.getByRole("button", { name: "Delete" }).click();
await page.getByRole("button", { name: "Help" }).click();
```

### A selectable `List.Item`

It is a control too: its host is the real checkbox or radio, drawn invisible, as
big as the row, under content that lets the pointer through. A `data-testid` on
the item names that input: press it, and read `toBeChecked()` on it. A testid on
the content is only for reading what the row says; Playwright refuses to click
it.

### What navi builds itself

| on                        | prop                             | names                                    |
| ------------------------- | -------------------------------- | ---------------------------------------- |
| `<Picker>`                | `popupTestId`                    | the popup, or the callout                |
| `<Picker type="confirm">` | `confirmTestId` / `cancelTestId` | the yes and no buttons                   |
| `<SplitButton>`           | `menuTestId`                     | the chevron half                         |
| a `Spin`                  | `previousTestId` / `nextTestId`  | the two ways out                         |
| `<ControlSwap.Side>`      | `data-testid`                    | the cap navi draws at the end of the row |
| `openCallout()`           | `testId`                         | the callout                              |

Most tests do not need `popupTestId`: a testid on what the popup holds names the
screen rather than the frame. Reach for it when the frame is what the test looks
at (its position, its size, its backdrop).

## A callout is a role first

A callout (a `readOnlyMessage`, a failing constraint, `openCallout()`) is a live
region, and its role is the contract: `alert` when something went wrong
(`warning`, `error`), `status` otherwise.

```js
await page.getByRole("button", { name: "Publish" }).click();
await expect(page.getByRole("alert")).toHaveText("The place is missing");
```

## What not to target

Navi's own attributes are implementation and change without notice:
`data-header`, `data-body`, `data-variant`, `data-callout-*`, `navi-control*`,
`.navi_*` class names, generated ids, and the ids derived from yours (a picker's
popup id). So are a `view-transition-name` and a CSS variable.

The exception is the state a doc tells an app to read: `navi-refreshing`
([list_refresh.md](./list_refresh.md)), `navi-stuck`
([z_index.md](./z_index.md)), `data-navi-route-transition*`
([route_transitions.md](./route_transitions.md)).

## Naming

The name says what the thing is in the application, never how it looks or where
it sits: `save-game`, `player-row`, `cart-total`, not `blue-button` or
`second-input`.

`data-testid` stays in the production DOM: navi strips nothing.
