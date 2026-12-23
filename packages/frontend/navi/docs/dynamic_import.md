# Code loaded on demand

A module fetched on demand is a request like any other: it takes time, and it
fails when the network is gone or a deploy happened in between. So navi has
nothing lazy-shaped: **the import is an action**, started by what asks for it and
read by the hook a screen already reads its data with. One wait, one failure, one
place that shows both.

## A page: its code is a route action

The address asks for the page's code the way it asks for its data, and the two
are in flight together from the url change:

```jsx
// after setupRoutes(): a route's paramsSignal is null until then
const GAME_PAGE_ACTION = routeAction(GAME_ROUTE, GAME.GET, () => ({
  gameId: GAME_ROUTE.paramsSignal.value.gameId,
}));
const GAME_PAGE_CODE = routeAction(GAME_ROUTE, () =>
  import("./game_page.jsx").then((m) => m.GamePage),
);

const GamePage = () => {
  const [Page, loading, error] = useAsyncData(GAME_PAGE_CODE, {
    loading: true,
    error: true,
  });
  if (loading) {
    return <GameScreenPending />;
  }
  if (error) {
    return <GameScreenUnavailable />;
  }
  return <Page />;
};

<Route route={GAME_ROUTE} element={GamePage} />;
```

`loading: true` never suspends, so the pending screen has the page's own shape
and stands where the page will. The page's data, read inside `game_page.jsx` with
`useAsyncData(GAME_PAGE_ACTION)`, still waits in the `<Loading>` written between
the routes ([navigation.md](./navigation.md#loading-data)). That module importing
the routes module back is no load-order cycle: the import is dynamic.

- **It runs once.** An answer that is code is held for the life of the document,
  and neither `reload()` nor a refresh asks it again. Code is told by the answer:
  a component, a module namespace, or a plain object or array holding one
  (`{ Page, maplibre }`).
- **It is fetched ahead**, on intent ([below](#ahead-of-the-render-intent)).
- **A reload lands where the reader was**: the scroll position waits for the code
  ([navigation.md](./navigation.md#a-page-that-is-not-whole-yet)).
- **A route transition photographs what is there**: the pending screen, when the
  code has not arrived. navi does not hold a navigation for a chunk; prefetching
  is the answer.

## A component inside a page that stays: who asks for its code

It draws its wait and its failure where its frame is, as a page does. What
differs is who starts the import, in this order of preference:

1. **The address asks** → `routeAction`, above. A section with an address
   (`/places/:id/plan`) is a page.
2. **A state asks** → `actionRunEffect`, at module scope. A mode entered, a tab
   chosen, a popup opened: the signal that says so starts the import, once.

   ```jsx
   const PLAN_CODE = actionRunEffect(
     () => import("./plan.jsx").then((m) => m.Plan),
     () => planShownSignal.value,
   );

   const PlanSection = () => {
     const [Plan, loading, error] = useAsyncData(PLAN_CODE, {
       loading: true,
       error: true,
     });
     return (
       <PlanFrame>
         {loading ? <Text>…</Text> : null}
         {error ? (
           <Button action={() => window.location.reload()}>Recharger</Button>
         ) : null}
         {Plan ? <Plan /> : null}
       </PlanFrame>
     );
   };
   ```

   While the state says no, that binding has nothing to ask, and a reader on it
   waits forever. When something else asks too, let the effect run the action and
   the readers read `bindParams(true)`, which is the same instance:

   ```jsx
   const PALMARES_CODE_ACTION = createAction(() =>
     import("./palmares.jsx").then((m) => m.Palmares),
   );
   actionRunEffect(PALMARES_CODE_ACTION, () => myCupsSignal.value.length > 0);
   const PALMARES_CODE = PALMARES_CODE_ACTION.bindParams(true);
   // useAsyncData(PALMARES_CODE, { run: hasPalmares, loading: true })
   ```

3. **Nothing above the component asks** → `useAsyncData` with a function, the
   fallback. It starts one render late, and per instance:

   ```jsx
   const [Plan, loading, error] = useAsyncData(
     () => import("./plan.jsx").then((m) => m.Plan),
     { loading: true, error: true },
   );
   ```

When delegating instead (no `loading: true`), **the `<Loading>` goes where the
fallback should land**: around the whole router, it takes the top bar and the
tabs away while a page loads.

## Ahead of the render: intent

**A link preloads where it leads when the pointer or the focus reaches it.**
`<Link>`, and `<Button>` with an `href` or a `route`, do it by default
(`prefetch={false}` opts one out). Every route the url matches preruns **its route
actions declared without a params function**: a page's code, a read without
params. One with a params function, even `() => true`, waits for the arrival.
`routeAction(route, action, undefined, { prefetch: false })` keeps a read that is
not worth a hover out of it.

A page only some readers may download says it with `when`, a condition on app
state, never on the address:

```js
const VIDEO_PAGE_CODE = routeAction(
  VIDEO_ROUTE,
  () => import("./video_page.jsx").then((m) => m.VideoPage),
  undefined,
  { when: () => meIsAdminSignal.value },
);
```

A prefetch that fails is not reported, and whatever asks next runs it again.

From code: `route.preload()` for a route about to be navigated to,
`route.preload(params)` to also ask the reads its params decide,
`preloadUrl(url)` for an address.

## `import.meta.css` on the far side of a split

A module's stylesheet ships inside its chunk and is adopted when the assignment
runs ([css_architecture.md](./css_architecture.md)). Two consequences:

- **The pending screen cannot use a class the lazy module defines.** The frame —
  background, border, aspect ratio — belongs to the eager module, the lazy one
  owning only the inside.
- **Between unlayered sheets, the last adopted wins at equal specificity**, and
  the build does not fix which of two chunks comes last. Make a rule that depends
  on it more specific.

## When the code does not come

Someone has the app open, a deploy moves the chunks, and the next `import()` is a
404; or the network is gone. The browser says both the same way, a `TypeError`
with no status.

**Asking again never fetches.** The document remembers a failed module as failed,
so neither `rerun()` nor navi's own `reload()` can succeed. The one way out is a
fresh document, **`window.location.reload()`**, which the screen offers in words
the reader understands. navi does not reload on its own: that would be a loop
waiting to happen.

A boundary that shows only network failures and rethrows the rest recognises an
import by its action, not by the browser's message:
`error.action.callback === GAME_PAGE_CODE.callback`.

## Preact's `lazy()` is not this

`preact/compat`'s `lazy()` suspends without telling `<Loading>` what it waits
for: the boundary draws nothing while the module loads (dev warns), and no
`rerun` brings a failure back. Read the import through an action.

## The build

`import()` becomes a chunk of its own under `js/`, unless the module is also
imported statically somewhere. What it imports from `node_modules` goes to the
shared vendor chunk.

Reference: `src/nav/demos/code_splitting/code_splitting_demo.html`.
