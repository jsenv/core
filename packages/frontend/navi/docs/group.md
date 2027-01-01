# Grouping controls (`<Group>`)

`<Group>` makes **several controls read as one object**: one border along each
seam instead of two side by side, and a radius only on the four outer corners.
Reach for it whenever you place controls against each other and any of them has a
border or a radius.

Never hand-write negative margins, `border-radius: 0` overrides, or a
`borderRadius` of `0` on the middle members. They break on the next case: a
member added at the end, a member hidden by a condition, a switch from row to
column.

```jsx
<Group>
  <Input name="search" placeholder="Search…" />
  <Button>Go</Button>
</Group>
```

Stacked, one setting per row:

```jsx
<Group row>
  <Picker name="side" ui={…} expandX />
  <Picker name="level" ui={…} expandX />
  <Picker name="city" ui={…} expandX />
</Group>
```

`row` (or `vertical`, the same prop) stacks the members, each one a row. Say it
rather than `flex="y"`: the seams follow `row`, not the layout.

Live examples: `src/control/demos/15_group_demo.html`.

## What Group does to its members

- **Seams**: the two borders along a seam become one line. Members that draw no
  border have no line to share: `seamColor` (and `seamWidth`, 1px by default)
  paints one between them. In css, `--group-seam-color` and `--group-seam-width`,
  set on the group or around it. That is the divided card of a settings screen,
  rows of `Link` or `Box` in one frame:
  `<Group row seamColor={line} border={`1px solid ${line}`} borderRadius="s">`.
- **Corners**: a member loses the radius on each side where it faces another
  member. A single member keeps its own radius.
- **Members only**: a `Dialog`, `Popover` or callout written next to the button
  that opens it is out of the flow (`navi-out-of-flow`) and is not a member.
- **Overlap order**: the member hovered, focused or holding something open paints
  above its neighbours, so its border and ring are not sliced. The group is
  deliberately not isolated, see
  [z_index.md](./z_index.md#why-a-group-member-is-not-isolated).

Nothing else: a group does not restyle its members, does not impose a size,
and takes any `Box` prop for its own layout.

## Writing a control that belongs in a group

The controls shipped by navi all follow this. For one of your own: a group cannot
reach inside a member, so it asks for a square corner in two forms, and a control
answers with whichever fits. A control that declares its radius only on an inner
element keeps round corners in the middle of the row: fix the control, not the
group.

**The property, on the member itself.** Declare the radius on the control's root,
and let the inner element that paints the frame inherit it:

```css
.my_thing {
  border-radius: var(--thing-border-radius);

  .my_thing_box {
    border: ...;
    border-radius: inherit;
  }
}
```

**The custom property, which travels.** A control can arrive wrapped in a tooltip
or a link. The group also sets `--x-corner-top-left-radius` and its three siblings
on the member, which a control that can arrive wrapped reads as an override:

```css
.my_thing {
  border-top-left-radius: var(
    --x-corner-top-left-radius,
    var(--thing-border-radius)
  );
  /* …and the three others */
}
```

Such a control sets the four back to `initial` on the first element inside it,
otherwise a button in one of its slots reads a corner meant for the control.
`Popover`, `Dialog`, and a `Box` that draws a frame (a background, a border, a
padding) already stop them.

## When it is not a Group

- Controls separated by space, each with its own frame: a `Box` with `spacing`.
- A label and its control: `Field`.
- Several controls making ONE value (an address out of three fields):
  `ControlGroup`, which is about the value and draws nothing. Both at once is fine.
  See [control_object.md](./control_object.md).
- Radio buttons or checkboxes sharing a name and a validation: `RadioGroup` /
  `CheckboxGroup`. Put them inside a `Group` if they also share a frame.
- One question among a few positions, the checked one on a surface that glides:
  `<RadioGroup segmented>`, which draws its own frame.
- Controls that are ONE value with words written inside the frame (the hours and
  the minutes of "07h30"): `SpinGroup`, which drops the members' frames.
