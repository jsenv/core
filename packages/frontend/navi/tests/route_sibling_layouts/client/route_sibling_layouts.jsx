/*
 * Two groups of routes side by side, each a container of its own whose pages
 * are written at the same places: one way of writing them per `?case=`. The map
 * page reads a route action while it runs, and must draw its answer.
 */

import {
  Link,
  Route,
  route,
  routeAction,
  setupRoutes,
  useAsyncData,
  whenPageAtRest,
} from "@jsenv/navi";
import { render } from "preact";

const HOME_ROUTE = route("");
const LOGIN_ROUTE = route("/login");
const MAP_ROUTE = route("/map");
setupRoutes([HOME_ROUTE, LOGIN_ROUTE, MAP_ROUTE]);

const GET_ZONE = routeAction(MAP_ROUTE, async () => {
  await new Promise((resolve) => setTimeout(resolve, 100));
  return "bordeaux";
});
const Zone = () => {
  const [zone, loading] = useAsyncData(GET_ZONE, { loading: true });
  return <span data-zone="">{loading ? "zone loading" : `zone ${zone}`}</span>;
};

const Outside = ({ children }) => <div data-layout="outside">{children}</div>;
const Inside = ({ children }) => <div data-layout="inside">{children}</div>;
const HomePage = () => (
  <main>
    home <Link route={MAP_ROUTE}>map</Link>
  </main>
);
const LoginPage = () => (
  <main>
    login <Link route={MAP_ROUTE}>map</Link>
  </main>
);
const MapPage = () => (
  <main>
    map <Zone />
    <input name="place" />
  </main>
);
// One component for the pages of both groups.
const AnyPage = () => (
  <main>
    <Link route={MAP_ROUTE}>map</Link> <Zone />
  </main>
);
// Written between the routes, with a router of its own beside them.
const WithAside = ({ children }) => (
  <>
    <aside>
      <Route>
        <Route fallback element={Zone} />
      </Route>
    </aside>
    {children}
  </>
);

const CASES = {
  "two layouts": () => (
    <Route>
      <Route element={Outside}>
        <Route route={HOME_ROUTE} element={HomePage} />
        <Route route={LOGIN_ROUTE} element={LoginPage} />
      </Route>
      <Route element={Inside}>
        <Route route={MAP_ROUTE} element={MapPage} />
      </Route>
    </Route>
  ),
  "two layouts, one page component": () => (
    <Route>
      <Route element={Outside}>
        <Route route={HOME_ROUTE} element={AnyPage} />
      </Route>
      <Route element={Inside}>
        <Route route={MAP_ROUTE} element={AnyPage} />
      </Route>
    </Route>
  ),
  "one layout twice": () => (
    <Route>
      <Route element={Outside}>
        <Route route={HOME_ROUTE} element={HomePage} />
        <Route route={LOGIN_ROUTE} element={LoginPage} />
      </Route>
      <Route element={Outside}>
        <Route route={MAP_ROUTE} element={MapPage} />
      </Route>
    </Route>
  ),
  "a router beside the pages": () => (
    <Route>
      <WithAside>
        <Route route={HOME_ROUTE} element={HomePage} />
        <Route route={MAP_ROUTE} element={MapPage} />
      </WithAside>
    </Route>
  ),
};
const caseName = new URLSearchParams(window.location.search).get("case");
const App = CASES[caseName];

// What the suite waits on before reading the page (see browser_harness.mjs).
window.whenPageAtRest = whenPageAtRest;

render(<App />, document.querySelector("#app"));
