# Stacking (z-index)

What we want: **an element that paints in front of another, without that decision reaching
anything else on the page.** Reach for the tools in this order.

## 1. DOM order first

Between positioned elements with `z-index: auto`, the last one written paints in front. Moving
a tag never affects anything outside its parent (see
[the card at the end](#a-card-that-stacks-three-layers-with-no-z-index)). Go further only when
the element cannot move, being a slot or written by a consumer.

## 2. A `z-index` without a stacking context is compared against the page

`z-index: 5` does not mean "in front of my siblings" but "in front of everything lower **in the
nearest stacking context**". With no ancestor opening one, that is the document: a small
`z-index` inside a card wins against a bar at the other end of the page.

## 3. If a `z-index` is genuinely needed, isolate

`isolation: isolate` on the common parent makes its descendants' `z-index` values local to it:

```css
.my_card {
  /* z-index values inside the card mean "inside the card" */
  isolation: isolate;
}
```

Without it, a component behaves differently depending on where it is dropped, and competes with
navi's scale (§5).

## 4. What creates a stacking context without you asking

`opacity` below 1, `transform`, `filter`, `backdrop-filter`, `will-change`, `contain: paint`,
`mix-blend-mode`, and a positioned element with a `z-index` other than `auto`. Something you faded
or moved then paints as a block, and a `z-index` deeper inside stops reaching where you expected.
The answer is DOM order, not another `z-index`.

## 5. The values navi plays with

They are tokens (`src/navi_z_indexes.js`), in bands a decade apart:

| band                                                                   | value   |
| ---------------------------------------------------------------------- | ------- |
| a `Group` member hovered, focused, holding a popup open                | 1, 2, 3 |
| sticky parts                                                           | 10      |
| `FixedBar`                                                             | 100     |
| `Dialog`/`Popover` with `layer="local"`, and their backdrops           | 1000    |
| a modal's wall, painted into the page during a route transition        | 10000   |
| the top layer: `Dialog`/`Popover` with `layer="top"`, callouts          | —       |

**The order matters more than the numbers**: a bar is above anything the page scrolls, a popup
above the bar, a hovered control at the bottom.

### Over a modal, painted is not alive

While a `Dialog` with a wall is open (or a `PopupGroup` is engaged), **nothing that is not its DOM
descendant answers**: not a press, not a drag, not the keyboard. That includes a popover in the
top layer, painted above it. No `z-index` reaches past this.

A surface that says what just happened, such as a toast, has to stay usable, and says so:

```jsx
<Popover
  signal={toastSignal}
  aboveModals
  container="safe-area"
  positionArea="bottom"
  marginWithContainer={12}
  autoFocus={false}
>
```

Declared once, next to the router. While a modal is open the popover lives in the topmost one, in
the DOM too: its content stays mounted, and it inherits its css from the modal (see
[css_architecture.md](./css_architecture.md#a-surface-is-a-new-paper-what-reaches-a-popup-from-its-opener)).
Where it is placed there is in [safe_area.md](./safe_area.md#over-a-modal).

### A sticky part is only in the band while it is stuck

A `List` header, footer or group label takes the sticky band only while something scrolls under it
(navi marks it `navi-stuck`), and is `auto` at rest. So a stamp overflowing a card into the label
below gets past it with a literal in the card:

```jsx
// Reaches past a label at rest (auto), loses to one that is stuck (10).
<Stamp style={{ position: "absolute", bottom: "-12px", zIndex: 1 }} />
```

Otherwise, `<List>` takes `--list-header-z-index`, `--list-footer-z-index` and
`--list-group-label-z-index`, each with a `-stuck` counterpart. A negative value goes behind the
nearest opaque background, not just behind the rows.

`Box`'s own sticky `header`/`footer`, and `<Box sticky>`, are in the band **always**: a box cannot
tell what its content positioned. When nothing inside is positioned and a badge is sliced by a
header, `--box-header-z-index: auto` (`--box-footer-z-index`) takes it out of the band, and so does
`zIndex="auto"` on a `<Box sticky>`.

The demos `src/control/demos/12_list_demo.html` ("Sticky parts") and
`src/box/demos/9_scrollable_z_index_demo.html` show both.

### Why a `Group` member is not isolated

`Group` overlaps its members by one border width, so the one the user is on has to paint over its
neighbour, or its focus ring is cut. The group itself is not isolated: a `Picker` in it with
`popupLayer="local"` would have its popup capped inside the group.

## A card that stacks three layers with no `z-index`

A cover link that makes the whole card clickable, content above it, and a stamp above everything:

```jsx
<Box relative isolation="isolate">
  {/* Painted first, fills the card, catches the clicks */}
  <Link href={href} absolute inset aria-label={title} />
  {/* After it, so text and buttons are on top and remain interactive */}
  <Box relative>
    <Text bold>{title}</Text>
    <Text>{description}</Text>
  </Box>
  {/* Last, so it covers the two others */}
  <Stamp />
</Box>
```

The content is `relative` because a positioned element paints above a non-positioned one whatever
the order.
