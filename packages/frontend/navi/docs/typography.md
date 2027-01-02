# Typography (`<Text>` and friends)

What we want: **text is a component, not a tag.** Every string an app displays
goes through `Text`, or something built on it (`Title`, `Paragraph`, `Caption`,
`Code`, `Badge`, `Link`, a control's label). A line of text is rarely only text:
it carries an icon, a count, a unit, a loading state, a truncation. `Text` is
where each of those has its one spelling, so screens written months apart break
lines, space icons and truncate the same way.

When a piece of text does something the raw tag cannot express, the answer is a
`Text` prop, not CSS written beside it.

```jsx
<Text>Hello</Text>                      // a span
<Text as="p">A paragraph</Text>         // any tag
<Title>A heading</Title>                // h1..h6, bold, spaced
<Caption>A discreet note</Caption>      // small, dimmed
```

`Text` accepts every `Box` prop (`color`, `size`, `padding`, `expandX`, …), so
there is never a `<div style>` wrapped around it just to place or color it.
`size` takes the typography tokens `xxs | xs | s | m | l | xl | xxl` (or any CSS
length); the spacing props take the spacing tokens of the same name. Two scales,
same names — `size="l"` is a font size, `padding="l"` is a gap.

`color` takes five keywords, and they are how a text says how loud it is:

```jsx
<Text color="primary">the ink of the paper, at full strength</Text>
<Text color="secondary">supporting text, captions, less important labels</Text>
<Text color="emphasis">reinforced, standing out from what surrounds it</Text>
<Text color="discrete">there, not competing for attention</Text>
<Text color="hint">barely there — watermarks, ghost placeholders</Text>
```

Four of the five are formulas on `currentColor`: a dark card sets `color` and
nothing else. Never read the variable behind a keyword with `var()`: an invented
name (`var(--navi-text-color-discrete)`) resolves to nothing and silently
inherits. Ratios and themes:
[css_architecture.md](./css_architecture.md#ink-ratio-paper-the-color-keywords).

Live examples: `src/text/demos/text_*_demo.html` and `icon_demo.html`, one page
per concern.

## Truncating: `maxLines`, and nothing else

**`maxLines` is the only prop to reach for when text must not exceed a given
height**, on one line or on several:

```jsx
<Text maxLines={1}>Truncated on one line, with an ellipsis…</Text>
<Text maxLines={3}>Up to three lines, then an ellipsis…</Text>
```

Do **not** write `lineClamp={1}`. `lineClamp` and `overflowEllipsis` are raw
`Box` style props. `maxLines` also states the `white-space` its line count
needs; a raw clamp under a single-line ancestor (a `Picker`'s value) inherits
`nowrap` and lets the text run past its box.

The prop is the same on a `Picker`'s value (1 by default), a `Spin`'s value,
`Binder`'s tab labels and a [`BadgeList`](#badgelist)'s rows. On a plain `Box` it
is the raw CSS mapping.

### Shorter words before the ellipsis: `shortForm`

```jsx
<Text maxLines={1} shortForm="Quarters">
  Quarter-finals
</Text>
```

The short words are drawn when the long ones do not fit, and the ellipsis comes
only when the short ones do not fit either. Nothing is measured, and what is read
aloud or copied is always the long text. Every form is a string.

A list gives up detail piece by piece, from the longest to the shortest:

```jsx
<Text
  maxLines={1}
  shortForm={["Wednesday, Sep 17 · 8pm", "Wed, 9/17 · 8pm", "9/17 · 8pm"]}
>
  Wednesday, September 17 · 8pm
</Text>
```

What must stay next to the words (the hour above) goes in every form, not in a
sibling: a text showing a short form is still as wide as the room it was given,
and a neighbour would stand away from it.

In a flex row, `minWidth="min-content"` keeps the text from getting narrower
than its short form.

## A row: icon, text, icon

One question decides how the row is built: **when there is not enough room, does
the text truncate or does it wrap?**

### The text truncates — the end icon stays visible

Anything that must survive truncation lives **outside** the truncating `Text`,
as a sibling in a flex row. Inside, it would be eaten by the ellipsis like any
other character.

```jsx
<Box flex spacing="s" alignY="center" width="300">
  <Icon shrink={false}>
    <StarSvg />
  </Icon>
  <Text maxLines={1} expandX>
    A label long enough that it has to be cut before the trailing icon goes
  </Text>
  <Icon shrink={false}>
    <ChevronSvg />
  </Icon>
</Box>
```

Each part is needed: `shrink={false}` on the icons (the fixed part), `expandX`
on the text (the part that gives), `maxLines={1}` (what giving way means). Same
shape for a count or a badge kept to the right of the ellipsis.

A flex or grid item refuses to become narrower than its content unless it is
told it may. `maxLines` sets `min-width: 0` on the `Text` itself, but **every
`Box` between it and the element that actually has a width must say it too**,
or the whole chain grows instead of truncating:

```jsx
<Box flex width="300" spacing="s">
  {/* without minWidth the row just grows */}
  <Box flex expandX minWidth="0">
    <Text maxLines={1}>…</Text>
  </Box>
</Box>
```

### The text wraps — the end icon must not be left alone

The trap is the last child: the browser is free to break the line right before
an icon, which ends up alone under the label, and no character can prevent it.
`attachLastChild` keeps the last child with the **last word** before it:

```jsx
<Text attachLastChild>
  A title long enough to wrap onto several lines
  <Icon>
    <ExternalSvg />
  </Icon>
</Text>
```

`Link` does this on its own whenever it renders an end icon (`endIcon`,
`anchorIcon`, the external-target one). Write `attachLastChild` yourself when
you build such a pair outside `Link`.

Punctuation left alone on a line (French « ? » or « » ») is the text's own, not
`Text`'s: [i18n.md](./i18n.md#spaces-a-line-must-not-break-at).

## Spacing between children

`Text` injects a space between its children whenever one side is an element, so
an icon and a label need no manual `{" "}`; `spacing` changes it. Punctuation
written against an element stays against it (`<Link>…</Link>, and`,
`l'<Link>…</Link>`).

- Something rendered inside a `Text` that takes no room in the line (an overlay,
  an absolutely positioned indicator) would leave a stray gap: wrap its
  component with `markAsOutsideTextFlow(Component)`.
- In a flex or grid box the gap is the spacing. The exception is a `Link` laid
  out by a class: give it the `flex` or `grid` prop, or `spacing="0"`, or the
  space it writes to keep underlines off the gaps becomes a box of its own.

## Faces

navi sets the browser's control face as `font-family` on `:root`, in its layer:
a page that says nothing gets its text and its buttons in one face, and the
app's own `font-family` there wins.

Controls inherit the face of their container. `--navi-control-font-family` gives
them one of their own, `--navi-button-font-family` gives one to what is drawn as
a button; set either on `:root` or on a subtree. A popup keeps the face of what
opened it.

## Emoji

**An emoji is taller than the letters around it.** Under `line-height: normal`,
the line holding one stands taller than its neighbours: rows shift, a
paragraph's lines are unevenly spaced. Under a tight line its top is clipped.

**One number answers both: `--navi-line-height`, 1.25.** 1 cuts the glyph, 1.5
spaces rows out more than reading them asks for. **An app that displays what
people typed cannot go below 1.25.**

The document and the controls are all written on it (controls take it snapped to
the pixel, `--navi-control-line-height`). Change it on `:root` for a whole app.
Do not let a component fall back to `normal`, and do not raise a local
`lineHeight` because of an emoji: a `lineHeight` is a choice for a paragraph that
wants air.

A control's line is a length, inherited as it is: a `<Text size="s">` inside an
18px button still sits on the button's 23px lines. Give the control itself the
`size`, or put `lineHeight="var(--navi-line-height)"` on the box holding the
smaller lines (on an inline `Text` it changes nothing).

Whether a field accepts an emoji is `noEmoji` / `displayable`: see
[field_validation.md](./field_validation.md#constraints).

## Text that must not move when its style changes

A label that becomes bold when its row is selected reflows everything around it.

- `holdSpaceForStyle={{ fontWeight: "bold" }}` reserves the space of any style
  change, on a single line;
- `boldStable` handles weight only, on several lines;
- `shrinkWrap` answers the reverse problem: a wrapped paragraph wider than the
  longest line it renders is pinned to that line.

## Loading

`loading` renders a shimmering skeleton in place of the content; `skeleton` is
the same bar without the animation. The children stay in the DOM (hidden), so
the block keeps the size the real text will have — **pass the eventual text,
not a placeholder**, whenever it is known.

The bar is painted with the text's own ink, so it is seen on any paper.
`--skeleton-color` and `--skeleton-shimmer-color` take it over, on the element or
on any container above it.

## BadgeList

A row of badges that wraps. Once it has something to decide (`max`, `fallback`,
`maxLines`), it draws its badges itself, from their props:

- a `Badge` must be a **direct** child of the list, not wrapped in a `<div>`;
- a badge's own `key` is not used, they are keyed by position: reordering
  recreates the nodes rather than moving them.

Inside a `Picker`, the rows are capped by the picker's `maxLines`. A picker given
a `ui` never draws its `placeholder`, so an empty `BadgeList` there is a blank
picker: pass the placeholder text as `fallback`.

```jsx
<BadgeList fallback="Select skills…">
  {selected.map((skill) => (
    <Badge key={skill}>{skill}</Badge>
  ))}
</BadgeList>
```
