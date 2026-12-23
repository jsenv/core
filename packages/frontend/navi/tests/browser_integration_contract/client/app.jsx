/*
 * One app, driven the same way under both browser integrations: history/ runs
 * it as is, navigation/ calls enableNavigationApi() first (in a module of its
 * own, imported before this one). What each navigation leaves in the history —
 * the address, the entries, navi's depth — and whether it was announced.
 *
 * Pages: home (""), /a, /b, and /to_home, which redirects to home. A popup-like
 * sheet keeps its open state in the entry (useNavState, push). A link to /b is
 * wrapped in an element that cancels every click in the bubble phase. Home has
 * a search param at its default (`view`), and a plain link names that default:
 * `?view=list` is home, spelled another way. /long_a and /long_b are tall
 * enough to scroll, and /to_long_b redirects to /long_b: where a navigation
 * leaves the document.
 */

import {
  Link,
  navBack,
  navBackTo,
  navForward,
  navIntegratedVia,
  reload,
  Route,
  route,
  setupRoutes,
  stateSignal,
  useNavState,
  whenPageAtRest,
} from "@jsenv/navi";
import { render } from "preact";

import {
  observeAfterRouting,
  observeBeforeRouting,
} from "../../../src/nav/browser_integration/before_routing.js";
import { getNavDepth } from "../../../src/nav/browser_integration/document_back_and_forward.js";

// A search typed into the home page: the address follows it late
// (debounceUrl), as a field the reader types into.
const searchSignal = stateSignal("", {
  id: "contract_search",
  debounceUrl: 300,
});
window.typeSearch = (value) => {
  searchSignal.value = value;
};
const viewSignal = stateSignal("list", { id: "contract_view" });
const HOME_ROUTE = route("", {
  searchParams: { q: searchSignal, view: viewSignal },
});
const A_ROUTE = route("/a");
const B_ROUTE = route("/b");
const TO_HOME_ROUTE = route("/to_home", { redirectRoute: HOME_ROUTE });
const LONG_A_ROUTE = route("/long_a");
const LONG_B_ROUTE = route("/long_b");
const TO_LONG_B_ROUTE = route("/to_long_b", { redirectRoute: LONG_B_ROUTE });
setupRoutes([
  HOME_ROUTE,
  A_ROUTE,
  B_ROUTE,
  TO_HOME_ROUTE,
  LONG_A_ROUTE,
  LONG_B_ROUTE,
  TO_LONG_B_ROUTE,
]);

window.announced = { before: 0, after: 0 };
observeBeforeRouting(() => {
  window.announced.before++;
});
observeAfterRouting(() => {
  window.announced.after++;
});
window.whenPageAtRest = whenPageAtRest;
window.reloadRoutes = () => reload();
window.navBack = (options) => navBack(options);
window.navBackTo = (target) => navBackTo(target);
window.navForward = () => navForward();
window.integration = navIntegratedVia();
// navi's depth, whichever integration keeps it (history.state is the history
// integration's own place for it).
window.readNavDepth = getNavDepth;

const Sheet = () => {
  const [open, enter, leave] = useNavState("contract_sheet", {
    type: "push",
  });
  return (
    <div>
      <button id="open_sheet" onClick={() => enter()}>
        open sheet
      </button>
      {open ? (
        <div id="sheet">
          sheet
          <button id="confirm_sheet" onClick={() => leave()}>
            confirm
          </button>
        </div>
      ) : null}
    </div>
  );
};

// The nav stays in view however far a long page is scrolled: Playwright
// scrolls a link out of view into it before pressing, which would move the
// document the press is about.
const NAV_STYLE = { position: "sticky", top: 0, background: "white" };
const Page = ({ name, children }) => (
  <div id={`page_${name}`}>
    {name}
    <nav style={NAV_STYLE}>
      <Link id="link_home" route={HOME_ROUTE}>
        home
      </Link>
      <Link id="link_a" route={A_ROUTE}>
        a
      </Link>
      <Link id="link_b" route={B_ROUTE}>
        b
      </Link>
      <Link id="link_b_replace" route={B_ROUTE} replace>
        b (replace)
      </Link>
      <Link id="link_to_home" route={TO_HOME_ROUTE}>
        to home
      </Link>
      <Link id="link_long_a" route={LONG_A_ROUTE}>
        long a
      </Link>
      <Link id="link_long_a_replace" route={LONG_A_ROUTE} replace>
        long a (replace)
      </Link>
      <Link id="link_long_b_replace" route={LONG_B_ROUTE} replace>
        long b (replace)
      </Link>
      <Link id="link_to_long_b" route={TO_LONG_B_ROUTE}>
        to long b
      </Link>
      <a id="link_fragment" href="#section">
        section
      </a>
      <a id="link_home_default_named" href="./?view=list">
        home, its default named
      </a>
      <span
        onClick={(event) => {
          event.preventDefault();
        }}
      >
        <Link id="link_b_cancelled" route={B_ROUTE}>
          b (cancelled by its ancestor)
        </Link>
      </span>
    </nav>
    <Sheet />
    <div id="section">section</div>
    {children}
  </div>
);

const HomePage = () => <Page name="home" />;
const APage = () => <Page name="a" />;
const BPage = () => <Page name="b" />;
const LongPage = ({ name }) => (
  <Page name={name}>
    <div style={{ height: "4000px" }} />
  </Page>
);
const LongAPage = () => <LongPage name="long_a" />;
const LongBPage = () => <LongPage name="long_b" />;

// The container renders the page the address is at, and that page alone: a
// <Route> outside one renders its element whatever the address.
const App = () => (
  <Route>
    <Route route={HOME_ROUTE} element={HomePage} />
    <Route route={A_ROUTE} element={APage} />
    <Route route={B_ROUTE} element={BPage} />
    <Route route={LONG_A_ROUTE} element={LongAPage} />
    <Route route={LONG_B_ROUTE} element={LongBPage} />
  </Route>
);

render(<App />, document.getElementById("app"));
