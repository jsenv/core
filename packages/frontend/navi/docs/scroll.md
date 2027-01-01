# Scroll & layout

Where scrolling happens in a navi app, and how the pieces that live inside a
scrolling area (`Box header/body/footer`, `List`, a popup) are told about it.

Where a navigation LANDS (a push, a `#id`, a back, a row of tabs) is in
[navigation.md](./navigation.md#where-a-navigation-lands-the-scroll).

- [What makes header/body/footer work: the overflow](#what-makes-headerbodyfooter-work-the-overflow)
- [A fade where there is more: `edgeFade`](#a-fade-where-there-is-more-edgefade)
- [1. The document scrolls](#1-the-document-scrolls)
- [2. A part of the document scrolls](#2-a-part-of-the-document-scrolls)
- [3. A popup scrolls](#3-a-popup-scrolls)
- [Many items: `List.Items` and the render window](#many-items-listitems-and-the-render-window)
- [Many sections: `<Box mount="after-paint">`](#many-sections-box-mountafter-paint)
- [A row of columns: `<Box mount="near">`](#a-row-of-columns-box-mountnear)
- [Hover while scrolling](#hover-while-scrolling)
- [The list border](#the-list-border)

## What makes header/body/footer work: the overflow

`header`, `footer` and `body` are roles inside a scrolling area. What turns
them on is an `overflow: auto | scroll` on the box that contains them. There is
no second prop for the same fact.

```jsx
// header/body do NOTHING here: nothing scrolls
<Box flex="y">
  <Box header>…</Box>
  <Box body>…</Box>
</Box>

// here they do
<Box overflow="auto" maxHeight="60vh">
  <Box header>…</Box>   {/* stays put */}
  <Box body>…</Box>     {/* the only thing that scrolls */}
  <Box footer>…</Box>   {/* stays put */}
</Box>
```

`Dialog` and `Popover` ask `Box` for that overflow on themselves, so their
direct children take the same roles.

| what is inside            | behaviour                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `header` / `footer` alone | the container itself scrolls, and they are sticky at its edges: the content scrolls under them                           |
| a `body` as well          | the container becomes a flex column and the **body is the only thing that scrolls**; header and footer sit outside of it |

Before fighting them:

- **The body shrinks, it never grows.** A short body leaves the footer right
  under it. The one body that takes `expandY` holds a list scrolling in its own
  frame (see [A field above the list](#a-field-above-the-list)).
- **The separating line is already drawn**, as a border on the header and the
  footer. Add one of your own and you get two.
- **A sticky header or footer passes over everything the box contains.** What
  that costs is in
  [z_index.md](./z_index.md#a-sticky-part-is-only-in-the-band-while-it-is-stuck).
- **Padding belongs on the parts, not on the scrolling box**: there it sits
  inside the scrollbars.

What the browser scrolls into view lands inside the area with room for its focus
ring; `--navi-scroll-padding` changes that room.

Demos: `src/box/demos/8_scrollable_demo.html`,
`src/box/demos/9_scrollable_z_index_demo.html`.

## A fade where there is more: `edgeFade`

```jsx
<Box overflowX="auto" edgeFade>…</Box>
<List maxHeight="300" edgeFade="2rem">…</List>
```

It says that the content goes on past an edge: each edge fades only while
something is hidden behind it, and a box whose content fits has no fade. What is
scrolled into view stops short of it. Do not write a `mask-image` by hand: one
that stands there for good still says "there is more" at the end.

- **It goes on what scrolls**: the `body` when there is one, and a `List` only
  when it is the scroller (`scroller="self"`).
- **The header and footer of a list stay sharp.** A sticky group label does not:
  it fades with the items.
- A browser without scroll timelines draws sharp edges.

## 1. The document scrolls

The default case: nothing to do. What covers the document (fixed bars, the
notch) is published as `--navi-safe-area-inset-*`, and the container that
scrolls under it says so with `data-navi-safe-area`: see
[safe_area.md](./safe_area.md#something-that-scrolls-under-the-furniture), and
[A document wider than the screen](./safe_area.md#a-document-wider-than-the-screen)
for the one way to turn that container into a scroller by accident.

A `List` in this case takes `scroller="document"`.

## 2. A part of the document scrolls

A `Box` with an `overflow`, the shape at the top of this file. What needs
saying is a `List` inside it.

### `List` and its `scroller`

The default, `"self"` (a scroll box of the list's own), is not the one most call
sites want:

> If the list already lives in a box that scrolls (a dialog's `body`, a panel),
> it is `scroller="parent"`. `"self"` is for the list that IS the scrolling
> area, and it needs a height to scroll in (`maxHeight`, or `expandY` inside a
> bounded parent).

A `"self"` list inside a scrolling box nests a second scroller, and a virtualized
run holds the room of every item it stands for: the popup around it is then
sized on the whole collection.

`"parent"` is found by measuring. When it is not the box you mean, say so with
`"document"` or the element itself.

A `horizontal` list follows its text: under `direction: rtl` it starts at the
right and counts everything from there. The box that scrolls it must run the
same way; a `dir` set on an element between the two is not followed.

### A `BottomSheet` and the list in it

A list in a `BottomSheet` is `scroller="parent"`, open or collapsed: the prop
does not change with the open state, and the collection needs no slicing while
the sheet is collapsed (the run keeps one item built).

- **A scrolling box inside the sheet is a `BottomSheet.Body`**, never an
  `overflow="auto"` (one per slide of a `SlideContainer`, say). To the sheet, a
  plain scrolling box is content like any other: pushed up, it scrolls and the
  sheet never grows. A `<Box body>` right in the sheet is a body too.
- **Collapsing sends the list back to its start**, since the strip shows the
  head. A list held by its caller (`scrolled`) is placed there each time the
  sheet opens.
- **Give both an `id`** and they come back together: the sheet at the height a
  finger left it, the list where it was.
- **`BottomSheet.Head` scrolls away with the list** unless it is a `header`. The
  list pushed up grows the sheet before it scrolls (see
  [drag_to_travel.md](./drag_to_travel.md#who-owns-a-gesture)).

### Where the list opens, and where it is

`defaultScrolled` says where the list opens, `scrolled` holds it there. Both take
what `onScrolledChange` hands out: a NAMED item and an offset. The item is asked
for by name, then measured, so "reopen a thread where I left it" lands right
even if items were inserted before it. Three things to know:

- **Keep the position whole.** Its `visibleCount` sizes the first paint, its
  `index` says where to aim before the item is found.
- **Both are compared by value**, so a place can be written inline. A
  `defaultScrolled` that changes is followed as long as nobody has moved the
  list; a `scrolled` that changes moves it again.
- **The list holds its place until something else moves it**: the user, a
  script, or the list itself (a search's best matches changing, the keyboard
  moving to an item). A `scrolled` naming an item that does not exist falls back
  to `defaultScrolled`.

**A list with an `id` also comes back where it was**, by itself, when its screen
is left and returned to or the page reloaded (its `id` must name
[one list of the app](#a-list-that-comes-back-one-id-one-list)).
`scrollResetOnNavigation` opts out. A push to its screen is an arrival and
opens at `defaultScrolled`; a link that is a return by meaning says `asReturn`
(see [navigation.md](./navigation.md#where-a-navigation-lands-the-scroll)). What
it draws there before its source answers is
[another matter](#what-a-run-knows-when-it-opens).

### Moving the list on a press

A table of contents, a "back to today" button: the press sends the list to a
place with `--navi-scroll`, held the way `scrolled` holds it.

```jsx
<Button command="--navi-scroll:smooth" commandFor="feed" value={{ id: dayId }}>
  Today
</Button>
<List id="feed">…</List>
```

The value is anything `scrolled` takes, or an item's id. The same place can be
asked for again once the list was moved away from it. `:smooth` glides, and is
instant under `prefers-reduced-motion`; it passes over skeletons without
fetching them, and only its destination is fetched.

**Go through the command, never through `scrollTo` on an element of the list's
DOM.** The element wearing the `id` is not the one that scrolls, the list has to
draw its items as it gets there, and the momentum of a trackpad thrown just
before the press would carry it off the place asked for. navi handles the three.

`"start"` puts the first item at the top. `"scroller-start"` goes to the start of
the box that scrolls the list, with the page head standing before it: a "back to
top".

**An item not fetched yet** is found two ways, and a place can carry both:

- **By name.** The run asks its source for it: the range's `around` is its id. A
  source that finds an item by id answers the page holding it. A source read only
  by `start`/`end` cannot.
- **By place.** `index` is where the item stood when the value was written. The
  list goes there at once, and the item takes over where it lands.

```jsx
// my item in a ranking read by start/end: the rank says where it stands
<Button
  command="--navi-scroll:smooth"
  commandFor="ranking"
  value={{ id: me.id, index: myIndex, align: "center" }}
/>
```

So `{ id }` alone reaches an item not fetched yet only through a source that
reads `around`; otherwise the list stays where it is. Without an `id`,
`{ index }` is a place ("the 500th"), whoever stands there by then.

### A row that lands its items on its edge: `snap`

`snap` says where an item lands in the list's own scroll box once the hand lets
go, so that no card rests cut in half:

```jsx
<List horizontal snap="start" paddingX="12px" renderBudget="200%">
  <List.Items items={clubs} renderItem={renderClub} />
</List>
```

It is the browser's scroll snapping. **Never write `scroll-snap-type` on the
list's boxes by hand**: the items would land inside the padding, a fling over
items not drawn would be pulled back to the last one drawn, and the list's own
placements would fight the snap.

What to know:

- **Ask for places with the same alignment.** `align: "center"` on a row that
  snaps to `"start"` is snapped to the nearest item as soon as it is written.
- **It costs one element per item left out** of the render window. It is made
  for rows of tens or hundreds of items, not for a long feed.
- **Chrome shortens a fling it snaps**, about three to five cards against nine.
  Nothing on the list's side changes that.
- **Only on the list's own scroll box.** With `scroller="parent"` or
  `"document"`, whoever owns that box snaps it.

### Another order, another filter: back to the start

A list showing something else is read from its start. `scrollResetKey` says what
that depends on, compared by value:

```jsx
<List id="players_list" scrollResetKey={[listKey, order]}>
  …
</List>
```

When it changes after mount, the list goes back to its start before the paint,
and nothing is fetched at the place it leaves.

- **A list whose start is already in view does not move**, so the picker above
  it stays on screen. Brought back, it stops at its own first item.
- **`defaultScrolled="scroller-start"`** sends it to the start of its scroller
  instead, with what stands above it: a list under a `BottomSheet.Head`.
- **The position kept under its `id` is dropped** for the address shown. When
  the key is also a search param, the address left keeps its own, and a back
  finds it.

### A list that comes back: one `id`, one list

The position is kept under the list's `id` and the page's url, so the `id` names
**one list of the app**, not one list of the page. Two lists mounted at the same
time under one `id` overwrite each other, and lists are mounted together more
often than the screen shows: a list in a popup and one in the page under it, one
in a sidebar and one in a page, and the two pages of a
[route transition](./route_transitions.md#the-page-being-left-stays-until-its-movement-is-over).

- **Name the list for what it lists**: `players_list`, `thread_messages`, never
  `list`, `results` or `items`.
- **A component that draws a list on several pages takes the `id` as a prop.**
- **A list with no use for coming back** says `scrollResetOnNavigation`.

The `id` of a list that stays mounted may change with what it lists (one page
element, `partners_list` then `adversaries_list`): each name keeps its own
position.

### A box that comes back: an `id` too

A `Box` that scrolls what it holds comes back by the same rules once it has an
`id`:

```jsx
<Box id={`club_times_${club.slug}`} flex="x" overflowX="auto">
  {slots.map((slot) => (
    <SlotCard key={slot.id} slot={slot} />
  ))}
</Box>
```

- **The overflow is a prop.** Written in a stylesheet, navi does not know the
  box scrolls, and it opens at its start on every return.
- **It comes back to an offset in pixels, not to an item.** A row that must come
  back on an item is a `<List horizontal id>`.
- **One `id`, one scroller of the app**, lists and boxes together.
- **`scrollResetOnNavigation`** opts out. A `Dialog`, a `Popover` and a `Nav`
  keep nothing of their own scroll; a named box inside a popup does.

### A search moves the list, and gives it back

A search promotes its best matches to the top, so the list has to go there. Give
it **`searchText`**: without it the list sees new children and nothing else.

- **While the search is on**, the list goes back to its first item every time
  the best matches change. A letter that promotes nobody new leaves it where the
  user put it.
- **When the search is emptied**, it goes back to the item it showed as the
  search started, even when another item was selected meanwhile.

Both need to know which item is which: items declared one by one take a stable
`key` and must be the list's **own children** (a component of yours rendering
several of them is one child, and they all take the same place). A
`<List.Items>` reads the [ids of its data](#doing-it-well).

### Loading: two different situations

- `loading` says "I have nothing at all to show yet": placeholders stand in for
  the whole list (`loadingFallback`, `loadingSkeletonCount`, `renderSkeleton`).
- `<List.Items>` over a source draws the items not held yet as skeletons in
  their own place, and asks for them as they enter the render window. Such a
  list has no use for `loading`.

## 3. A popup scrolls

### Structure

A popup is already a scrolling area, so the parts are its direct children:

```jsx
<Dialog id="…" dockedOnSmallTouchScreen>
  <Box header flex="x" alignY="center">
    <Dialog.Title expandX>…</Dialog.Title>
    <Dialog.Close />
  </Box>
  <Box body>
    <List scroller="parent" /> {/* NOT "self" */}
  </Box>
  <Box footer>…</Box>
</Dialog>
```

A dialog is already bounded by the room its container leaves it: a `maxHeight` is
only for making it smaller than that (see
[dialog_shape.md](./dialog_shape.md#the-ceiling-nobody-sets)).

### A field above the list

A field kept in view above a list scrolling in its own frame: the body takes the
height, the list the scrolling.

```jsx
<Dialog id="…" expandY>
  <Box header>…</Box>
  <Box body flex="y" expandY>
    <Input type="search" />
    <List expandY />
  </Box>
</Dialog>
```

When the field may scroll away with the items, it is `scroller="parent"` again.
The field goes in the body, never in the header of a docked sheet: that header
is its swipe grip.

### `scrollCapture`

Keeps the wheel and touch scroll of a popup from reaching the page behind it.
**Without it, reaching the end of the content scrolls the screen underneath**: the
popup stays put while what it covers changes. A dialog docked by
`dockedOnSmallTouchScreen` has it by default; the other shapes, and `Popover`,
take the prop.

### `SlideContainer` inside a popup

All slides live in the same grid cell, so the box is as tall as the **largest** of
them: nothing resizes between slides, and a short slide shows empty room below
it.

**The slide IS the body.** A `<Box body>` around the slides is a scroller whose
content is the tallest slide: a short slide then scrolls through emptiness.

```jsx
// WRONG: the dialog's body scrolls the tallest slide, on every slide
<Dialog maxHeight="min(80vh, 640px)">
  <Box header>tabs</Box>
  <Box body>
    <SlideContainer>
      <Slide padding="l">…</Slide>
    </SlideContainer>
  </Box>
</Dialog>

// RIGHT: the cap stays a constraint, each slide scrolls its own content
<Dialog maxHeight="min(80vh, 640px)">
  <Box header flexShrink="0">tabs</Box>
  <SlideContainer>
    <Slide overflow="auto">
      <Box header padding="m">…</Box>  {/* the slide scrolls: padding on the parts */}
      <Box body padding="l">…</Box>
    </Slide>
  </SlideContainer>
</Dialog>
```

- **Nothing scrollable between the cap and the slides**, a bare
  `overflow="auto"` on a wrapper included.
- **The shared `header` takes `flexShrink="0"`**: it gets it for free only next
  to a `body`.
- **Padding goes on the slide or its parts**, never on the container or above:
  the arriving slide would show in that band before reaching the frame.
- **`travelByKeyboard={false}`** when the arrow keys belong to the content (a
  list one walks through).

Demo: "One slide much taller than the others" in
`src/layout/demos/8_slide_container_demo.html`.

## Many items: `List.Items` and the render window

**Items written as `<List.Item>` children are all drawn.** That is right only for
a list the caller knows to be short: a menu, a settings sheet. A collection whose
size the caller does not decide (users, messages, anything read from a resource)
goes to a run:

```jsx
// in memory: the whole collection, in order; the list draws a window of it
<List>
  <List.Items items={users} renderItem={renderUser} />
</List>

// read a slice at a time: the run asks its source for what it is about to draw
<List>
  <List.Items itemsAction={USER.GET_RANGE.bindParams({ q })} renderItem={renderUser} />
</List>
```

The run draws the items inside the **render window** and holds the room of the
others, so the scrollbar says how long the collection is. A run that fits its
window costs what the same items would as children: there is no reason to hold
back from it for a list that might grow.

`renderBudget` sizes the window. The default is the screen at the first paint,
half a screen more once it is painted. To change it:

- **Prefer a size (`"300%"` of the scroller's viewport) to a count.** With items of
  different heights, a count right for the small ones draws screens of the big
  ones, and a count right for the big ones leaves blanks in a fling. A count also
  builds that many items before the first paint: keep it for a run known to be
  short, or whose items must all be in the DOM.
- **It must exceed the screen**, with room for the lookahead kept in the
  direction of the scroll. How much is measured, not computed: fling the list on
  the slowest device it runs on.

An item outside the window keeps its selection (`--navi-select` reaches it by
id) and its named controls keep their keys in a group
([control_object.md](./control_object.md#a-control-that-is-not-there)).

### What a run knows when it opens

What a run over `itemsAction` draws before its first answer depends on what it
knows when it mounts:

| When it mounts, the run knows                                     | Before the first answer                               |
| ----------------------------------------------------------------- | ----------------------------------------------------- |
| nothing                                                           | skeletons where the list opens, the scrollbar a guess |
| how many items there are (`count`)                                | skeletons where the list opens, the scrollbar right   |
| the composition it left (Back; a reload under `keepPageOnScreen`) | the items from before, `refreshing`                   |

Give `count` when the app already has it (a total shown elsewhere). It is not
worth a request of its own: the first answer gives it. Without it, a list opening
near the end of its collection may ask twice.

A reload is a new document: the list gets its position back, not its items,
unless the page is kept
([list_refresh.md](./list_refresh.md#leaving-the-screen-and-coming-back)).

### A scroll faster than its pages

A scroll one reads at is asked for at once. One that leaves its pages as soon as
they are asked for (a fling, the scrollbar dragged) shows skeletons, and the run
asks once, 150 ms after the list stands still: one request instead of forty for a
"back to the top".

### What the list knows, and what it guesses

What is drawn, the list measures, and an item that leaves the window is held at
the room it took. What was never drawn, it guesses, and a wrong guess moves the
screen. Three things to give it, in order of usefulness:

- **Skeletons at the size of their item** (`renderSkeleton`). When a page lands,
  what is below a skeleton of the wrong size moves by the difference, and a
  screen of skeletons has no real item for the list to hold still. Items that
  cannot be told apart before they arrive are better drawn at one height.
- **`virtualItemSize`: the smallest an item can be**, not the average. An item
  guessed too small builds one more; an item guessed too big leaves a blank. It is
  a **room**, gap or separator included: a 116 px card under an 8 px `spacing`
  is a room of 124. Left out, it is the average of what was measured.
- **`itemSize(index)`: the exact room of each item**, when the data tells it
  before the item arrives (the server says which games have a score). Nothing
  moves then. It is the only way the screen holds still during a fling on iOS,
  where correcting the scroll would stop the fling. The cost: a model to keep in
  step with the markup. In development, a drawn item that differs from it is
  reported.

Anything that changes size once drawn (an image without its dimensions, a block
that expands above the screen) moves the screen too, and the list does not put
it back. Reserve its room.

### The first paint of a list that opens in a click

A popup's content is built in the click that opens it, and a page coming back in
a route transition is built before its movement starts: items below the fold
delay both. That is what the `initial` of `renderBudget={{ initial, after }}` is
for, and the default has one (`"100%"`). A budget given as one value
(`renderBudget="300%"`) has none: the whole window is built before the first
paint.

Do not rebuild it with a `useEffect` that widens a slice: preact runs pending
effects early when the component renders again, and something always re-renders
before a popup has painted.

### Cmd/Ctrl + F: `findText`

The browser's find in page searches the DOM, so it misses the items outside the
render window, in a short run too. Give the run the text of its items:

```jsx
<List.Items
  items={users}
  renderItem={renderUser}
  findText={(user) => user.name}
/>
```

- **It costs one `findText` call per item outside the window at every render of
  the run**, and their text in the DOM. Give it to a list people search with the
  browser, not to every run. For a short collection held in memory, a count budget
  (`renderBudget={100}`) that draws all of it does the job too.
- **One line per item**: what a user would type, not everything the item shows.
- **Only the items the client holds**: a page not loaded yet has no text.
- **Chrome 102, Firefox 148, Safari 26.2.** Elsewhere, find stops at the window.
- **A CSS reset forcing `[hidden] { display: none }` must leave
  `[hidden="until-found"]` out**, or nothing is ever revealed. navi's own does.

Demo: `src/control/demos/19_list_find_in_page_demo.html`.

### Images in a run

Without `loading="lazy"`, every item of the window loads its images, lookahead
included: images are ready when a fling arrives, at the cost of a window of
downloads. With it, the browser waits until the image is near the screen, and
each engine has its own distance (measured in October 2026):

| engine                        | distance below the screen |
| ----------------------------- | ------------------------- |
| Chromium                      | ~3000 px                  |
| WebKit (every browser on iOS) | ~1 viewport height        |
| Firefox                       | ~600 px                   |

The nearer of the window and the browser decides. Choose by flinging on the
slowest device and connection the list serves, and give each image its
dimensions either way.

`loading` only holds if it is set before `src`. `Image` does it whatever the
order of its props; a plain `<img>` in JSX must put `loading` first, or WebKit
ignores it.

### Doing it well

- **An id for every item of a run: required**, read on the data (`item.id`, what
  `itemId` answers, or the resource's `idKey`). The `id` on the `<List.Item>`
  returned by `renderItem` names the element and does not stand in for it.
  Without one, an item is called by its place: once the collection changes,
  whatever stands there takes over its state and its measured size. Dev warns.

  ```jsx
  <List.Items
    items={routes}
    itemId={(route) => route.properties.route_id}
    renderItem={renderRoute}
  />
  ```

- **A stable `renderItem`**, defined outside the component or in a `useCallback`.
  Written inline in a component that re-renders, every item is redrawn each time.

- **Never a `key` to refresh a run** (see
  [list_refresh.md](./list_refresh.md#a-paginated-list-stays-on-screen-too)).

Demos: `src/control/demos/17_virtual_scroll_and_filter_demo.html` (in memory,
searched), `src/control/demos/integration/1_list_loaded_by_scroll_demo.html` (a
slice at a time).

## Many sections: `<Box mount="after-paint">`

The browser paints nothing until the render that builds a page has ended, and the
sections below the first screen weigh in it as much as those on it. Put them in a
box built right after the first frame:

```jsx
<Box flex="y" spacing="l">
  <ProfileHeader user={user} />
  <UpcomingGames user={user} />
  <Box flex="y" spacing="l" mount="after-paint">
    <Searches user={user} />
    <Badges user={user} />
    <LinkedAccounts />
  </Box>
</Box>
```

No need to guess what lies below the screen: navi measures each box before that
frame, and builds before the paint one that the frame would show. Marking too
much costs a second render, never a section popping in. A page put back where it
was left has the boxes it shows built too.

The box is only for content nothing reaches during that first frame:

- **Named controls** inside are not there until built (see
  [control_object.md](./control_object.md#a-control-that-is-not-there)).
- **Ids**: a `commandFor`, a popup `anchor` or a `triggerNaviCommand` aimed
  inside finds nothing. A link to a `#fragment` inside does work: the boxes are
  built until the element is there.
- **Size**: the box has no height until it is built. A `minHeight` reserves one.

## A row of columns: `<Box mount="near">`

The same need inside a box that scrolls: the columns of a grid scrolling
sideways, the cards of a long row. A phone shows three columns of twelve; the
other nine are built only when a scroll brings them near.

```jsx
<Box overflow="auto">
  <div className="agenda_grid">
    {courts.map((court) => (
      <div key={court.key} className="agenda_column" data-droppable="">
        <Box mount="near" style={{ position: "absolute", inset: 0 }}>
          <CourtCases court={court} />
        </Box>
        <PosedSlot court={court} />
      </div>
    ))}
  </div>
</Box>
```

What the scroller shows is built before the first frame, what lies within half
its size past an edge right after, then each box as the scroll brings it that
close. Built once, a box stays. A long fling may show one empty for a frame or
two: a background on the column makes it read as on its way.

The box is judged by its own scroller, not by the screen: a grid on the slide next
door builds the columns its own offset shows, and arrives drawn.

What `mount="after-paint"` leaves out of reach (ids, named controls) is out of
reach here too, plus:

- **Room**: the box is laid out before its content. It needs a size of its own
  (a grid track, a `width`), or what follows moves when the content arrives.
- **What must be there unbuilt** goes beside the box, as the drop target and the
  pinned slot above.
- **The keyboard and screen readers** only meet what is built: Tab goes from the
  last built column to the next built one. A grid meant to be walked through with
  the keyboard stays `mount="always"`.

Demo: `src/box/demos/10_mount_near_demo.html`.

## Hover while scrolling

A scroll moves the content under a motionless pointer, and the browser reports
hover on **every element crossing it**. Once hover triggers real work (a
prefetch, a map redrawing a layer), that work lands mid-scroll and the scroll
stutters.

`List` items ignore the pointer while anything scrolls them;
`hoverWhileScrolling` opts back in. The default costs one thing: right after a
scroll, the item under the pointer lights up only once the pointer moves.

### The fact is in the DOM: `navi-scrolling`

For your own items: an element carries `navi-scrolling` while it scrolls, and
`document.scrollingElement` carries it for the page.

```css
[navi-scrolling] .my_item {
  pointer-events: none;
}
```

End the selector on what it styles. A rule ending on `*` (`[navi-scrolling] *`)
makes Chrome restyle every element under the scroller as each scroll starts and
stops. In JS the same fact is `isScrolling()`, `isScrolling(element)` and
`scrollActivitySignal`.

## The list border

A `<List>` frames itself: a 1px border and a radius. Inside a card, that frame is
already the container's, and `borderWidth="0"` removes it. A list that is a
direct child of a `[popover]`/`<dialog>` drops it on its own.

### Without a border, no corner

A list whose border is removed by its props (`border="none"`, `border="0"`,
`borderWidth="0"`) drops its radius too, unless given a `borderRadius`. A border
removed from CSS keeps it.

The rounded frame clips nothing: an item painting a background at a corner shows
square over the curve, and rounds its own corners if it must follow it. This is
deliberate: a rounded clip around a scroll box makes every touch scroll wait for
the main thread
([mobile_touch.md](./mobile_touch.md#a-rounded-clip-makes-the-scroll-wait-for-the-main-thread)).
The scroll box itself clips square: `overflow="visible"` is the only way to let a
badge out.
