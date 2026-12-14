/*
 * One way of writing routes per `?case=`. The component writing them renders
 * once, as at the top of an application: its <Route> vnodes are there for as long
 * as the document, and so is whatever is left on them. Each render of a page
 * makes an object its content holds, itself held by a WeakRef only.
 */

import {
  defineRouteTransition,
  Loading,
  navTo,
  Route,
  route,
  RouteTransitionArea,
  RouteTravel,
  setupRoutes,
  useRouteStatus,
  whenPageAtRest,
} from "@jsenv/navi";
import { signal } from "@preact/signals";
import { render } from "preact";

const ROUTES = {
  a: route("/a/:id"),
  b: route("/b/:id"),
  c: route("/c/:id"),
};
setupRoutes(Object.values(ROUTES));

const payloadRefsByPage = { a: [], b: [], c: [] };
const Page = ({ name }) => {
  const { params } = useRouteStatus(ROUTES[name]);
  const payload = { weight: new Array(1000).fill(0) };
  payloadRefsByPage[name].push(new WeakRef(payload));
  return (
    <div data-page={name} onClick={() => payload}>
      {name} {params.id}
    </div>
  );
};
const PageA = () => <Page name="a" />;
const PageB = () => <Page name="b" />;
const PageC = () => <Page name="c" />;
const Layout = ({ children }) => <section>{children}</section>;

// What makes the application render again, for the case where it does.
const appRenderSignal = signal(0);

const CASES = {
  "routes": () => (
    <Route>
      <Route route={ROUTES.a} element={PageA} />
      <Route route={ROUTES.b} element={PageB} />
      <Route route={ROUTES.c} element={PageC} />
    </Route>
  ),
  "routes inside a <Loading>": () => (
    <Route>
      <Loading>
        <Route route={ROUTES.a} element={PageA} />
        <Route route={ROUTES.b} element={PageB} />
      </Loading>
      <Route route={ROUTES.c} element={PageC} />
    </Route>
  ),
  "routes inside a layout": () => (
    <Route>
      <Route element={Layout}>
        <Route route={ROUTES.a} element={PageA} />
        <Route route={ROUTES.b} element={PageB} />
      </Route>
      <Route route={ROUTES.c} element={PageC} />
    </Route>
  ),
  "elements given as vnodes": () => (
    <Route>
      <Route route={ROUTES.a} element={<PageA />} />
      <Route route={ROUTES.b} element={<PageB />} />
      <Route route={ROUTES.c} element={<PageC />} />
    </Route>
  ),
  "route transitions": () => (
    <RouteTransitionArea>
      <Route>
        <Route route={ROUTES.a} element={PageA} />
        <Route route={ROUTES.b} element={PageB} />
        <Route route={ROUTES.c} element={PageC} />
      </Route>
    </RouteTransitionArea>
  ),
  "row left for its fallback": () => (
    <RouteTravel>
      <Route>
        <Route route={ROUTES.a} element={PageA} />
        <Route route={ROUTES.b} element={PageB} />
        <Route fallback element={PageC} />
      </Route>
    </RouteTravel>
  ),
  // Its pages stay built: one render each, whatever the application renders.
  "row rendered again": () => {
    // eslint-disable-next-line no-unused-expressions
    appRenderSignal.value;
    return (
      <RouteTravel>
        <Route>
          <Route route={ROUTES.a} element={PageA} />
          <Route route={ROUTES.b} element={PageB} />
          <Route route={ROUTES.c} element={PageC} />
        </Route>
      </RouteTravel>
    );
  },
};

const caseName = new URLSearchParams(window.location.search).get("case");
if (caseName === "route transitions") {
  defineRouteTransition(ROUTES.a, ROUTES.b, "slide-x");
  defineRouteTransition(ROUTES.b, ROUTES.c, "slide-x");
  defineRouteTransition(ROUTES.c, ROUTES.a, "slide-x");
}

// What the suite waits on before going further (see browser_harness.mjs).
window.whenPageAtRest = whenPageAtRest;
window.visit = (name, id) => {
  navTo(ROUTES[name].buildUrl({ id }));
};
window.renderApp = () => {
  appRenderSignal.value++;
};
window.readPages = () => {
  const alive = [];
  for (const [name, payloadRefs] of Object.entries(payloadRefsByPage)) {
    const aliveCount = payloadRefs.filter((ref) => ref.deref()).length;
    if (aliveCount > 0) {
      alive.push(aliveCount === 1 ? name : `${name} ×${aliveCount}`);
    }
  }
  const mounted = Array.from(
    document.querySelectorAll("[data-page]"),
    (pageEl) => pageEl.getAttribute("data-page"),
  );
  return { alive, mounted };
};

const App = CASES[caseName];
render(<App />, document.querySelector("#app"));
