# Field validation

What a control refuses, who decides it, and what is left for a server to say.

## The split

**What only a browser can answer** is navi's: a keystroke blocked before the
value exists, a callout placed next to the field, `required` on a radio group,
[the moment a message appears](#when-a-message-appears).

**"Is this value acceptable"** is not a DOM question, and a server asks the same
one about the same value: a length, a set of allowed characters, a business rule.
It lives in `@jsenv/validity`, and navi consumes it.

So **do not write a constraint for something a rule already answers**. If the
sentence of your `check()` would make sense in a server's response, the knowledge
belongs in a validity rule, and the constraint is only its browser-side caller.

## Constraints

A constraint is `{ name, check(field) }` — a bare `check` function is accepted
too. `check` returns `null` when the value passes, or the message to show — a
string, or `{ message, target }` when the callout belongs on another element
than the control itself.

Navi's own constraints are switched on by props, in camelCase. Each lands on the
control as the attribute in the table, which is what a test or the devtools see;
the attribute form is accepted too.

| prop                            | attribute                                   | refuses                                                                         |
| ------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------- |
| `required`, `pattern`           | same                                        | what the platform's attributes mean                                             |
| `minLength`, `maxLength`        | same                                        | a string too short or too long                                                  |
| `min`, `max`, `step`            | same                                        | a number, date, time or duration out of range, or off its step                  |
| `singleSpace`                   | `data-single-space`                         | a leading or trailing space, two in a row                                       |
| `displayable`                   | `data-displayable`                          | zalgo, a value showing nothing, blank lines in series, a joiner joining nothing |
| `maxStackedMarks`               | `data-max-stacked-marks`                    | (parameter of `displayable`)                                                    |
| `noEmoji`                       | `data-no-emoji`                             | an emoji, where a name, an identifier or a title does not want one              |
| `maxLineBreaks`                 | `data-max-line-breaks`                      | a value holding more line breaks than that                                      |
| `oneOf`                         | `data-one-of`                               | a value outside the option list its CSS selector points at                      |
| `sameAs`                        | `data-same-as`                              | a value differing from the field its CSS selector points at                     |
| `minDigit`, `minUpperLetter`, … | `data-min-digit`, …                         | a password missing a kind of character                                          |
| `minDuration`                   | `data-time-after`, `data-time-min-duration` | a `TimeRangeSpin`/`TimeRangeWheel` span ending before it starts, or too short   |

```jsx
<Input required singleSpace noEmoji maxLength={80} />
<Textarea displayable singleSpace maxLineBreaks={4} />
```

A boolean switch (`displayable`, `singleSpace`, `noEmoji`) passed as `false` is
off, so `noEmoji={settings.strictNames}` says what it looks like it says. The
others carry a value — a count, a selector — and are off by being absent.

**`singleSpace="autoFix"` corrects the value instead of refusing it.** A text
field often ends with a space nobody meant (a mobile keyboard after a suggestion,
a paste), and a refusal asks the person to delete a character they cannot see:

```jsx
<Input name="title" singleSpace="autoFix" />
```

- **At commit, never while typing**: when the field is left, and before an action
  reads the value. An action run from typing (a search) reads the value as typed.
- It lands in the field and its bound `signal`, except in a `disabled` or
  `readOnly` field.
- No other constraint offers it: a `maxLength` silently cutting a text would
  change what the person meant.

Most constraints take a `<name>Message` prop to replace their sentence for one
field (`requiredMessage`, `singleSpaceMessage`, `oneOfMessage`…; `step` and the
time span constraints have none). To change it everywhere, override the i18n
key instead — see [Messages](#messages).

Two props act before there is a value to validate, and show what they refused in
a callout:

- `charGuard` blocks a keystroke outside its character class, or outside one of
  validity's preset names (`"tel"`, `"slug"`, `"noEmoji"`). It also sets an
  `Input`'s `pattern` from its class, unless one is given.
- `maxLengthGuard` blocks the keystroke that would overflow and truncates a
  paste. It is checked at submit as `maxLength`, which alone is the submit-only
  half.

**A guard answers for the gesture, never for what the field already holds.** A
`defaultValue` or a signal can bring a value already too long: the guard refuses
only a change that makes it worse, so the person can still delete. What is
already there is refused at submit.

## When a message appears

Every constraint runs at every change of the value, silently. A message is drawn
when the value is about to be sent and is refused: a form's send, the field's own
`action`. Leaving a field draws nothing; `cancelOnBlurInvalid` lets the field
answer for being left invalid.

What closes the message depends on what it is about:

- **A field's** closes at the next keystroke: the person is already correcting it.
  The next send shows it again if the value is still refused. A field whose
  `action` runs at every keystroke sends at every keystroke, so its message
  follows what is typed.
- **A group's** (`required` on a radio or checkbox group) stays until the group is
  valid.
- **A server's refusal** (an `error`) stays until it is closed, with its button or
  Escape, or until the next send.

## Reading the validity without submitting

`useConstraintValidityState(ref)` gives the control's validity as it stands (see
its JSDoc). When several constraints fail at once, only one sentence is shown,
and `reported` names it, so a summary drawn beside the field says the same thing
as the callout. The order: an `error` status, then `required`, then the
platform's constraints, then navi's and the app's.

Demo: `src/control/demos/validation/text_rules_demo.html`.

## Messages

Every sentence navi says is a key in `naviI18n`, and the validation ones are
`constraint.*`. An app changes one for its whole app by registering over it:
`naviI18n.add("constraint.single_space.consecutive", { fr: "…" })`.

A key owned by validity is validity's own prefixed with `constraint.`:
`single_space.start` is `constraint.single_space.start`. The server's sentence and
the field's are looked up under one name, so making them agree is registering one
key. See [i18n.md](./i18n.md) for how the registry works.

## An app's own rules

An app puts its rules in the package its server reads too, and decides per rule
who runs it. How to write one is in the README of `@jsenv/validity` ("Rules of
your own", "Front and back"). The navi side:

**Both sides.** The rule is a validity rule; navi wears it as a constraint,
built once:

```js
// front — once, at module level: a constraint rebuilt on every render is a new
// object on every check
import { constraintFromValidityRule } from "@jsenv/navi";

const MAX_WORDS_CONSTRAINT = constraintFromValidityRule(MAX_WORDS_RULE, {
  maxWords: 40,
});

<Textarea constraints={[MAX_WORDS_CONSTRAINT]} />;
```

The rule's key is looked up in `naviI18n` under `constraint.<key>`
(`constraint.max_words`), so register it there — or pass `formatMessage` beside
the parameters to say it through the app's own i18n instead.

**The server alone.** A rule needing the database, another user's data or a
secret stays in `createValidity({ rules })` and never reaches the front; its
refusal arrives with the response like any other error.

**The browser alone.** A rule about the gesture rather than the value — what a
keystroke may insert, a warning shown while typing — is a plain navi constraint,
written inline and never sent anywhere:

```js
<Input
  constraints={[(field) => (field.uiState === "admin" ? "Reserved" : null)]}
/>
```

`registerGlobalConstraint(constraint)` is the same thing for every control at
once, for a rule that genuinely holds everywhere in the app.

Never write the same rule twice, once per side: the copies drift, and the field
ends up accepting a value the server refuses, or refusing one it accepts.
