# A surface under the hand: `pan` and `zoom`

A plan, a map, a floor: one box the hand drags to look elsewhere, pinches or
rolls a wheel over to look closer. What is carried across it is
[drag_interactions.md](./drag_interactions.md); the prop itself is
[interactions.md](./interactions.md).

- [The two streams](#the-two-streams)
  - [A surface that scrolls past: `data-pan-after-hold`](#a-surface-that-scrolls-past-data-pan-after-hold)
  - [A wheel that does not steal the page's scroll](#a-wheel-that-does-not-steal-the-pages-scroll)
  - [When the surface has the hand: `grab`, `release`, `[data-grabbed]`](#when-the-surface-has-the-hand-grab-release-data-grabbed)
- [Reference](#reference)

## The two streams

```jsx
<Box
  interactions={{
    pan: (event) => moveCenterBy(event.detail), // { dx, dy } since the last one
    zoom: (event) => zoomBy(event.detail), // { factor, x, y }
  }}
>
  {markers.map((marker) => (
    <Marker interactions={{ move: (event) => place(marker, event.detail) }} />
  ))}
</Box>
```

Both are told on every frame. `pan` says how far the hand has moved **since the
previous `pan`**, in px. `zoom` says by what factor (above 1 is in) and around
which point of the surface. What a pixel means in your coordinates is yours. Where
the hand is, is on `event.detail.event`.

The rest is settled for you: the pan steps back for what is carried across the
surface and for fields and popups inside it, two fingers pan and zoom at once, and
the click left by the gesture is swallowed. A pointer pans after 5px
(`data-drag-threshold`), so a tap, a `longpress` and a `double_click` declared
beside `pan` still work.

`zoom` alone leaves one finger to the page and to whatever else reads it. `pan`
alone leaves the wheel to the page.

### A surface that scrolls past: `data-pan-after-hold`

A surface takes every touch that lands on it. That is right for a map filling the
screen, and wrong for a thumbnail on a page: nobody can scroll past it.

```jsx
<Box data-pan-after-hold interactions={{ pan, zoom }} />
```

The finger then has to stand still before it pans; until then the page keeps its
scroll. Two fingers still zoom at once, and a mouse is unaffected. It is read off
the element or any ancestor, and opt-in because navi cannot see whether something
behind scrolls. It uses up the hold: a `longpress` beside it is not answered.

```jsx
<Box data-pan-after-hold="kept" interactions={{ pan, zoom }} />
```

`"kept"` asks for the wait once: the surface then pans on contact until a press
lands away from it. It wears `[data-hand-kept]` meanwhile, so the state can be
drawn:

```css
.plan[data-hand-kept] {
  box-shadow: 0 0 0 100vmax rgb(9 12 20 / 22%);
}
```

### A wheel that does not steal the page's scroll

Nothing to declare: navi looks up whether something around the surface scrolls.

| wheel over the surface | in a page that scrolls | where nothing scrolls |
| ---------------------- | ---------------------- | --------------------- |
| bare                   | the page scrolls       | zooms                 |
| `ctrl` / `meta` held   | zooms                  | zooms                 |
| trackpad pinch         | zooms                  | zooms                 |

When the wheel goes to the page, a callout says which key zooms. Its text is
`interaction.zoom.needs_modifier` in `naviI18n` (see [i18n.md](./i18n.md)).

`data-zoom-on-contact`, on the element or an ancestor, makes a bare wheel zoom
everywhere, for an editor where the wheel is a tool.

### When the surface has the hand: `grab`, `release`, `[data-grabbed]`

`[data-grabbed]` is on the element while a hand is on the surface (on one that only
zooms, from the second finger). Draw with it: without a sign, the hand moves too
early and scrolls the page.

```css
.plan[data-grabbed] {
  border-color: var(--accent);
}
```

`grab` and `release`, declared beside `pan`/`zoom`, are for what a stylesheet
cannot do: a vibration, a state kept elsewhere. Their detail has a `pointerType`.
Do not read `gotpointercapture` instead: it comes with the NEXT pointer event, so
too late.

## Reference

- `src/control/interaction/interaction_surface.js`, on `installPanZoom` from
  `@jsenv/dom` (`src/interaction/drag/pan_zoom.js`).
- `src/control/demos/38_interactions_demo.html` — a surface panned and zoomed,
  after a hold, and kept.
