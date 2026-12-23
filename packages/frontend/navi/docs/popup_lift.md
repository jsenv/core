# Lifting: a card that comes to the front

`animation="lifting"` on a `Dialog`, or on a `Picker` in `mode="dialog"`, is for one
situation: the thing pressed is the thing the popup shows, brought to the front to be
looked at or written in. A card in a feed becomes its edit sheet. The box leaves its place,
grows, and comes back into its place on close.

A dialog that shows something else than what was pressed (a menu, a confirmation) wants
`"scaling"`, `"sliding"` or `"fading"`.

- [What is lifted is named](#what-is-lifted-is-named)
- [The trigger's box is the card's box](#the-triggers-box-is-the-cards-box)
- [Two kinds: a card, or a scene](#two-kinds-a-card-or-a-scene)
- [The lifted node paints itself](#the-lifted-node-paints-itself)
- [Same width, or a wider box](#same-width-or-a-wider-box)
- [A row of cards: one popup that walks](#a-row-of-cards-one-popup-that-walks)
- [Lifting on the way back only](#lifting-on-the-way-back-only)
- [What it costs, and where the time goes](#what-it-costs-and-where-the-time-goes)
- [Less motion](#less-motion)
- [What the browser does around it](#what-the-browser-does-around-it)

## What is lifted is named

`data-lift` marks the one node that IS the trigger once in front: a node inside the popup, or
the popup itself.

```jsx
<Picker mode="dialog" animation="lifting" ui={<GameCard game={game} />} …>
  <Badge />
  <GameEditCard game={game} data-lift />
  <Buttons />
</Picker>
```

The other end is the anchor: the box the opening came out of, where the closing returns
unless `liftAnchor` names another.

**Render the lifted node at once**, from what the trigger already holds (a read-only copy, a
skeleton with the card's box), and let the fields fill in inside it. The opening waits for
that node, unpainted, for up to a second; past it, the dialog appears with no movement and
dev warns.

## The trigger's box is the card's box

The movement starts from the trigger's box: the `Picker`'s root, or a `Dialog`'s `anchor`. If
it is wider than the card it shows (a bare picker stretched by a column), the movement
starts from a box the card does not fill. Check it once, at rest: the picker root's
`getBoundingClientRect()` equals the card's. The usual shape is `variant="bare"` with a `ui`
that is the card, in a container that does not stretch it (`alignX="start"` on a column).

## Two kinds: a card, or a scene

Choose `lift` by what grows:

- `lift="box"` (default): one object at two sizes. Text and controls keep their scale, and the
  box gains room.
- `lift="scene"`: one drawing through two frames, scaled with the box. For an image, a map, an
  SVG. Dev warns when a drawing is lifted under `box`.

Under `scene`, the thumbnail must be the whole drawing smaller, or a band cut across its full
width. A band is read off an `<img>` or `<video>` that is the anchor's box with
`object-fit: cover`, at its `object-position`; cut any other way, it is taken as cut from the
middle. A thumbnail letterboxed in a frame of another aspect ratio cannot land on the whole:
give the trigger's frame the scene's own ratio.

## The lifted node paints itself

The moving box wears the background of the `data-lift` node, or of its first descendant with
the same box. So a transparent wrapper around the card is fine, but a card whose colour
lives on an element of a different size is not: put the colour on the box that is the card.

A shadow or a halo is cut at the box's edge during the movement, unless the two boxes have
the same size (`box`) or the same ratio (`scene`). Corners go from one box's to the other's.

## Same width, or a wider box

- **Same width**: `dialogSizeFromAnchor` on a `Picker`. On a `Dialog`, `sizeFromAnchor` is only
  the floor: add `maxWidth="var(--anchor-width)"`.
- **Wider**: leave it out, with `dialogExpandX` for all the room there is.

Both read well. What does not is a card whose width changes by a few pixels.

## A row of cards: one popup that walks

A row of small drawings (trophies, photos) where pressing one brings it to the front, and the
next is reached from there: one `Dialog` for the row, holding a `SlideContainer`. Not a picker
per drawing, which would each have to hold the whole row.

```jsx
const currentKeySignal = useSignal(undefined);

<Button
  id={`cup_tile_${cup.key}`}
  command="--navi-open"
  commandFor={ZOOM_ID}
  value={cup.key}
  variant="bare"
>
  <Trophy medal={cup.medal} />
</Button>

<Dialog
  id={ZOOM_ID}
  animation="lifting"
  lift="scene"
  mount="while-opened"
  onOpen={(e) => {
    currentKeySignal.value = e.detail.value;
  }}
  liftAnchor={`cup_tile_${currentKeySignal.value}`}
  expand
  data-slide-container-follows={SLIDES_ID}
>
  <SlideContainer id={SLIDES_ID} signal={currentKeySignal} expandY>
    {cups.map((cup) => (
      <Slide key={cup.key} area={cup.key}>
        <Box data-lift={cup.key === currentKeySignal.value ? "" : undefined}>
          <Trophy medal={cup.medal} size="min(46vw, 180px)" />
        </Box>
        <Circumstances cup={cup} />
      </Slide>
    ))}
  </SlideContainer>
  <SlideContainer.Left commandFor={SLIDES_ID} />
  <SlideContainer.Right commandFor={SLIDES_ID} />
</Dialog>
```

- **`data-lift` moves with the walk** and must be right on the first frame.
  `mount="while-opened"` ensures it: kept content would still carry the mark of the drawing
  the last walk ended on.
- **`liftAnchor` names where it comes back to**, or the silver cup flies home into the gold
  cup's tile. When the signal is the address's (the popup's own `signal`), Back empties it
  before the close: give a function, called with what the popup was open on,
  ``liftAnchor={(key) => `cup_tile_${key}`}``.
- **The button is the drawing and nothing else**: a count or a caption goes outside it. No
  `anchor` prop either, which would win over the button pressed.
- **`data-slide-container-follows` on the `Dialog`** keeps the arrow keys walking when the focus
  is on a chevron, outside the `SlideContainer`.
- **Free space that dismisses** carries `data-navi-popup-outside` (see
  [popup_backdrop.md](./popup_backdrop.md#where-the-outside-begins)).

## Lifting on the way back only

A banner opens a full-screen reveal, and collecting it sends the crest into its place on the
plate that replaces the banner: a box that did not exist when the reveal opened.

```jsx
<Dialog
  animation={{ open: "scaling", close: "lifting" }}
  liftAnchor="profile_level_crest"
  onClose={(e) => {
    if (e.detail.requester?.id === "level_collect") {
      levelRevealedSignal.value = true; // renders the plate, and its crest
    }
  }}
>
  <span data-lift>
    <RankCrest size="220px" />
  </span>
  <Button id="level_collect" command="--navi-close" variant="bare">
    Collect
  </Button>
</Dialog>
```

- **`onClose` is the one place to write the state that renders the landing box.** Before the
  close, the reveal would vanish from the picture; unmounting the dialog instead closes
  nothing and lifts nothing.
- **The landing is waited for 300 ms**, the screen frozen: a render, not a fetch. Past that the
  dialog fades out and dev warns.
- **Tell the collecting close from the others** (Escape, Back, the wall) with
  `e.detail.requester`, as above.
- A **`Popover`** lands the same way (into the anchor it was placed against, without
  `liftAnchor`). It never lifts on opening: a plain `"lifting"` gives it no movement.

## What it costs, and where the time goes

The cost of an opening is mostly building the content of the sheet.

- **Keep it built**: `mount="from-first-open"`, the default, unless it must be fresh every time.
- **Do not rebuild by accident**: a sheet whose code or data hangs on the address
  (`?edit=<id>`) is thrown away when the address clears. Keep the code loaded across closes,
  and seed the sheet from what the trigger holds.

## Less motion

Under `prefers-reduced-motion: reduce` nothing lifts: the popup opens and closes where it stands,
with the same `onClose`. `scaling` and `expand-*` keep their fade, a `slide-from-*` lands at once.

## What the browser does around it

- **The page is frozen and unpressable while the movement plays**, on the closing too: it is a
  view transition (see
  [view_transitions.md](./view_transitions.md#the-top-layer-is-painted-through-the-roots-picture)).
- **One lift at a time**: a document has one view transition, and a second one replaces it.
- **The first frame shows the page untouched**: the wall fades in over the movement. To show the
  tap was taken while the sheet builds, style the trigger: a `Picker`'s wears
  `aria-expanded="true"` from the open on.
