# The safe area: where the app is, and what covers it

A bar is pinned over the app, the device eats a corner, the app itself is a phone-shaped column in a
desktop window. navi publishes what is left, as CSS variables on `<html>`: whoever must avoid what
covers the screen reads the sum, and never learns what covers it.

## The two levels

```
┌────────────────────── window ───────────────────────┐
│      │                                     │        │
│ band │ ┌───────── FixedBar top ─────────┐  │  band  │  ← --navi-app-inset-*
│      │ ├────────────────────────────────┤  │        │
│      │ │                                │  │        │
│      │ │       the safe area            │  │        │  ← --navi-safe-area-inset-*
│      │ │                                │  │        │
│      │ └──────── FixedBar bottom ───────┘  │        │
└─────────────────────────────────────────────────────┘
```

- **`--navi-app-inset-{top,right,bottom,left}`**: from the window's edges to the app's rectangle. What is
  _pinned to an edge_ is pinned to this.
- **`--navi-safe-area-inset-{top,right,bottom,left}`**: from the window's edges to the band left free
  _inside_ that rectangle: the app's inset, plus the larger of the notch and the fixed bars. What _flows,
  scrolls or gets painted_ keeps to this.

Two, because a fixed bar placed against the band it reduces would push itself off its own edge.

Note that every device inset is 0 unless the page asks for it:
`<meta name="viewport" content="…, viewport-fit=cover">`.

## Using it

### An app that is narrower than the window

An app that is a phone-shaped column in a wide window states its own screen once:

```css
:root {
  --navi-app-max-width: 600px;
  /* --navi-app-max-height too, for an app that also caps its height */
}
```

`FixedBar` pins itself to the column's edges, and every popup is sized and placed against that screen. For
uneven bands, write `--navi-app-inset-left` / `-right` directly.

Two ways NOT to get this: empty `FixedBar area="left"/"right"`, which leave popups sizing themselves on the
whole window; and `--dialog-max-width` set from the app, which every dialog resets on itself (see
[css_architecture.md](./css_architecture.md#--navi--vs---component--where-the-override-has-to-go)).

### Something that scrolls under the furniture

Mark it:

```html
<div id="main" data-navi-safe-area>…</div>
```

It gets the `padding` that keeps the last screenful reachable, and the `scroll-padding` that keeps what the
browser scrolls _to_ (an anchor, a focused field) from landing behind the bar. Writing only the first by hand
is the classic bug. Which element scrolls is the app's business, so navi never picks one; `:root` gets the
`scroll-padding` in any case.

Beware of making that container a scroller by accident: see
[A document wider than the screen](#a-document-wider-than-the-screen).

### A page that fits the free band

A screen that must fit (a wizard, a head over a part that scrolls):

```css
.wizard {
  height: calc(
    var(--navi-vvh) - var(--navi-safe-area-inset-top) -
      var(--navi-safe-area-inset-bottom) -
      var(--navi-transition-cover-top, 0px) -
      var(--navi-transition-cover-bottom, 0px)
  );
}
```

`--navi-vvh` and not `100dvh`: it follows the keyboard. The last two are the
[strips under a bar](#a-strip-under-a-bar). Never read `--navi-fixed-bar-space-*`: it misses the notch, the app's
bands and the keyboard.

### A strip under a bar

An "offline" line that stays under the top bar is not a second `FixedBar`: an edge holds one, and a second sits
on the first. It belongs to the flow:

```jsx
const bannerRef = useRef();
useTransitionCover(bannerRef);

<Box
  ref={bannerRef}
  style={{ position: "sticky", top: "var(--navi-safe-area-inset-top)" }}
>
  Offline
</Box>;
```

`useTransitionCover` publishes its height, so route movements are cut under it and a page fitting the free band
leaves room for it. Only outside the area the pages live in: a strip inside it moves with them, and dev warns.

### Something docked over the page, clear of the bars

A top-layer popup covers the bars, which is right for a sheet or a menu. A toast leaves them in use:

```jsx
<Popover
  signal={toastSignal}
  positionArea="bottom"
  container="safe-area"
  marginWithContainer={12}
>
```

It sits 12px above the bottom bar, or above the device's band without one, and follows a bar coming or going. Do
not build it from a fixed box carrying the insets: any sheet open at the time hides that.

#### Pushed away by hand

`closeByDrag` pushes it back behind the bar. A list of sides lets it be thrown sideways too:

```jsx
<Popover
  signal={toastSignal}
  positionArea="bottom"
  container="safe-area"
  marginWithContainer={12}
  animation="slide-from-bottom"
  closeByDrag={["bottom", "left", "right"]}
>
```

A button in it keeps its tap. The push writes the signal like any close, so a toast hidden by a timer must check,
when the timer runs out, that the signal still holds _that_ toast. The rest is in
[popup_open.md](./popup_open.md#pushed-out-by-hand).

#### Over a modal

A modal leaves everything outside it inert, a toast above it included (see
[z_index.md](./z_index.md#over-a-modal-painted-is-not-alive)). `aboveModals` keeps the toast in the topmost modal
while one is open.

**Inside a modal `Dialog` the safe area leaves the bars out**, since they are behind its wall:
`--navi-safe-area-inset-*` only holds the app's and the device's bands there. The toast moves accordingly as the
sheet opens and closes.

### Reading it yourself

`var(--navi-safe-area-inset-bottom)` in any rule: it is always declared. From JS,
`getComputedStyle(document.documentElement).getPropertyValue("--navi-safe-area-inset-bottom")` gives pixels.

### Putting something new into it

Something else taking an edge, such as a native banner, is drawn as a `FixedBar`. Do not write
`--navi-fixed-bar-space-*` by hand: the first bar on that edge replaces it.

## The trap: which viewport

| what                             | shrinks when the keyboard opens                 |
| -------------------------------- | ----------------------------------------------- |
| `window.innerHeight` / `100dvh`  | no                                              |
| `visualViewport.height`          | yes, except where the keyboard overlays (below) |
| `--navi-vvh` (tracks the visual) | same as `visualViewport.height`                 |

- **By default the keyboard shrinks the visual viewport**, and a bottom `FixedBar`, laid out against the layout
  viewport, ends up _behind_ it.
- **`enableVirtualKeyboardOverlay()`** (Chromium only, a no-op elsewhere) makes the keyboard overlay the page
  instead. No viewport shrinks, the keyboard counts in `--navi-app-inset-bottom`, the bottom bar sits above it,
  and navi scrolls the focused field into view.

Either way `--navi-app-height` and the popups fit what is visible. `getBoundingClientRect` is in layout-viewport
coordinates: compare it to `100dvh`, never to `--navi-app-*`, or a drift appears that only shows with a keyboard
open. `src/layout/demos/fixed_bar/keyboard.html` shows all of these, on a phone.

## A document wider than the screen

On Chrome Android, **anything that makes the document overflow horizontally inflates the layout viewport** to the
size of the content. The document grows a large empty area, and a centered `<dialog>` lands out of sight.

So the document never overflows in x. Wrap the app in a box that clips, and clip `html` and `body` as a net:

```html
<body>
  <div style="overflow-x: clip">
    <!-- all app content goes here -->
  </div>
</body>
```

```css
html,
body {
  overflow-x: clip;
}
```

Content wider than the screen is then cut off: a wide table or a carousel gets its own `overflow-x: auto`.

**`clip`, never `auto`, `hidden` or `scroll`**: those make the wrapper a scroll container, and every
`position: sticky` in the app then sticks to it, that is, scrolls away with the content.

**The wrapper is a net, not a fix**: it hides which element is too wide. In dev, ask:

```js
import { detectHorizontalOverflow } from "@jsenv/navi";

if (import.meta.dev) {
  detectHorizontalOverflow();
}
```

It outlines the outermost culprits and names them in the console, at load and on layout changes. It ignores what
scrolls or clips on its own, and what is fixed. A wrapper that stands beside other boxes is not found: pass it as
`root`.
