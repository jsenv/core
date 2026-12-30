/**
 * Route is the single primitive for URL-based rendering.
 *
 * ## Layout pattern
 * Use this when multiple routes share a common layout but have no shared URL prefix,
 * making it impossible to set a guard route on the parent container.
 * For example, `/profile` and `/settings` both live inside `AuthLayout` but there
 * is no `/auth/` prefix to match on. A container Route wraps them: the active
 * child's element is injected as `children` into the layout element.
 * If a page needs state owned by the layout, the layout must expose it via context.
 *
 * ```jsx
 * const PROFILE_ROUTE = route("/profile");
 * const SETTINGS_ROUTE = route("/settings");
 *
 * <Route element={AuthLayout}>
 *   <Route route={PROFILE_ROUTE} element={ProfilePage} />
 *   <Route route={SETTINGS_ROUTE} element={SettingsPage} />
 * </Route>
 * ```
 *
 * Such a container holds no fallback, and cannot: what makes this one the right
 * layout is a child matching, and having no prefix is the very reason it was
 * reached for — so there is no address that belongs to it and to none of its
 * children. An address nothing claims is the router's to answer; write the
 * fallback there.
 *
 * ## Self-contained section pattern
 * Use this when routes share a common URL prefix (e.g. `/dashboard/`).
 * A single leaf Route in the top-level router matches the prefix; the component
 * it renders owns its sub-router and all related routes internally.
 * Everything about the section — routes, structure, sub-pages — is co-located.
 * The component is not a reusable layout; it is the section.
 *
 * Compared to the layout pattern, a dedicated section component is more powerful:
 * - Wrapper elements (chrome, nav, containers) are part of the component's render,
 *   not injected via `children`, so a layout is not needed.
 * - Local state can be passed directly via `elementProps` to sub-pages. With the
 *   layout pattern, sub-pages receive state only through `children` or context.
 *
 * The layout pattern remains necessary when a shared prefix does not exist
 * (see "Layout pattern" above).
 *
 * ```jsx
 * const DASHBOARD_SECTION_ROUTE = route("/dashboard/");
 * const DASHBOARD_HOME_ROUTE = route("/dashboard");
 * const DASHBOARD_POSTS_ROUTE = route("/dashboard/posts");
 *
 * // top-level router — only knows about the prefix
 * <Route route={DASHBOARD_SECTION_ROUTE} element={DashboardSection} />
 *
 * // Dashboard owns the rest
 * const DashboardSection = () => {
 *  const [sidebarOpen, setSidebarOpen] = useState(false);
 *
 *   return <div
 *     style="background: lightblue; padding: 10px;"
 *     onClick={() => setSidebarOpen(o => !o)}
 *   >
 *     <Route>
 *       <Route route={DASHBOARD_HOME_ROUTE} element={DashboardHomePage} elementProps={{ sidebarOpen}} />
 *       <Route route={DASHBOARD_POSTS_ROUTE} element={DashboardPostsPage} elementProps={{ sidebarOpen }} />
 *       <Route fallback element={DashboardNotFound} />
 *     </Route>
 *   </div>;
 * }
 * ```
 */

import { computed, signal, untracked } from "@preact/signals";
import {
  cloneElement,
  Component,
  createContext,
  createRef,
  h,
  isValidElement,
} from "preact";
import {
  useCallback,
  useContext,
  useLayoutEffect,
  useReducer,
  useRef,
} from "preact/hooks";

import { writeFixedBarSpaceNow } from "../layout/fixed_bar/fixed_bar_space.js";
import { useUITransitionContentId } from "../transition/ui_transition.jsx";
import { markOutOfReach } from "../utils/focus/focus_hand_over.js";
import { markAutofocusRestore } from "../utils/focus/focus_transfer.js";
import { forgetContainer, reportContainerShows } from "./rendered_page.js";
import { dropRendersAskedIn } from "./rendering_hold.js";
import { assertRoute } from "./route.js";
import { unwireRouteFallback, wireRouteFallback } from "./route_fallback.js";
import { observeRouteRender, publishRouteRender } from "./route_render.js";
import { reportRouteArrival } from "./route_focus.js";
import { RoutePageContext } from "./route_page_context.js";

export { observeRouteRender };

/**
 * Keep the page a container leaves, hidden, until its route transition is over.
 *
 * The browser photographs the page being left before the change, and the page
 * arriving inside the transition's update callback — where everything done
 * delays the movement. Taking the page being left down is most of that: every
 * hook of every component in it is cleaned up, and a page of thirty cards
 * takes longer to take down than the page arriving takes to build. Its picture
 * is already taken, so it only has to stay out of the second one: a container
 * that changes page while this is held keeps the page it was showing, hidden,
 * and drops it once the movement is over (see route_transition.jsx).
 *
 * Kept only where Preact would have unmounted it: a page rendered by the same
 * element on both sides is the same component instance carried over, exactly
 * as without a movement.
 */
let leavingPagesHold = null;
export const keepLeavingPages = () => {
  const hold = { released: false, containers: new Set() };
  leavingPagesHold = hold;
  return () => {
    if (hold.released) {
      return;
    }
    hold.released = true;
    if (leavingPagesHold === hold) {
      leavingPagesHold = null;
    }
    for (const rerender of hold.containers) {
      rerender();
    }
    hold.containers.clear();
  };
};

const LEAVING_ATTRIBUTE = "data-navi-route-leaving";
const css = /* css */ `
  [data-navi-route-leaving] {
    display: none !important;
  }
`;

const DEBUG = false;
const debug = (...args) => {
  if (!DEBUG) {
    return;
  }
  console.debug(...args);
};

/**
 * Dispatches on its props:
 * - children → RouteContainer (traverses children statically, renders active branch)
 * - route    → RouteLeafRoute (rendered by parent container when URL matches)
 * - fallback → RouteActive (rendered by parent container when no sibling matches)
 *
 * @param {object} props
 * @param {object} [props.route] - the route this branch is for, from `route()`
 * @param {object} [props.routeParams] - selects a branch on a param of that route
 * @param {boolean|object} [props.fallback] - the branch taken when no sibling
 *   matches. `routeFallback()` gives that page a name, which is what lets a
 *   movement be written about it and its `matchingSignal` be read from outside
 *   the tree (see route_fallback.js).
 * @param {Function|import("preact").VNode} [props.element] - what the branch renders
 * @param {object} [props.elementProps] - props given to `element`
 *
 * A branch says what it renders, not what happens when it cannot: loading and
 * error states are delegated to `<Loading>` and `<ErrorBoundary>` ancestors,
 * which may be written between routes (a container reads through them, see
 * collectBranches).
 */
export const Route = (props) => {
  const inRow = useContext(RouteRowContext);
  if (props.children) {
    return inRow ? (
      <RouteRowContainer {...props} />
    ) : (
      <RouteContainer {...props} />
    );
  }
  return <RouteLeaf {...props} />;
};
/**
 * The pages a tree of <Route> children is made of, in the order they are
 * written. Reading them is what turns a router into a row one can walk: "one
 * step that way" is a fact about the order the branches were declared in, and
 * nothing in a URL says it.
 *
 * A page is `{ route, params }`, never the route alone: a section of a page is
 * as often a PARAM as it is a route of its own — `<Route route={PAGE}
 * routeParams={{ section: "done" }}>` is how this very file selects a branch on
 * one — and three branches of the same route are then the same object three
 * times. Told apart by their params, they are three pages one walks between;
 * told apart by identity, they are one page and there is nowhere to walk.
 * `params` is undefined for a branch that is a route on its own.
 *
 * The same walk the container does to find the active branch (collectBranches),
 * except that it keeps every leaf rather than the one that matches — and reads
 * no signal, so asking does not subscribe the asker to anything.
 *
 * The leaves of the row's container are its pages, and its panes
 * (RouteRowContainer): one pane per leaf, read by the same walk through what is
 * written between routes. A <Route> holding routes of its own has no place in
 * it — it would be one pane for several pages, so a page with no pane — and is
 * refused here, where the row reads its pages.
 */
export const collectRoutePages = (children) => {
  const pages = [];
  const visit = (child, inRow) => {
    if (!child || child === true || child === false) {
      return;
    }
    if (Array.isArray(child)) {
      for (const item of child) {
        visit(item, inRow);
      }
      return;
    }
    if (child.type !== Route) {
      // Something written between routes — <Loading>, <ErrorBoundary>, a box of
      // the app's own. The pages are inside it (see collectBranches).
      visit(child.props && child.props.children, inRow);
      return;
    }
    const { children: nodeChildren, route, routeParams } = child.props;
    if (nodeChildren) {
      if (inRow) {
        throw new Error(
          `${describeContainer(child)} holds routes of its own inside a row of <RouteTravel>, which has one pane per page: its pages would have none. Write them in the row as pages of their own (the section's layout as their element), or give the section a <Route> tree of its own inside one page of the row.`,
        );
      }
      visit(nodeChildren, true);
      return;
    }
    if (route) {
      pages.push({ route, params: routeParams });
    }
  };
  visit(children, false);
  return pages;
};

/**
 * Whether the next container down is a row a hand scrolls: every page has a
 * place on it from the start, and the browser moves between them (see
 * RouteTravel). Told to one container, not to the pages it holds.
 * False, or `{ renderNeighbour }`.
 */
export const RouteRowContext = createContext(false);

/**
 * What stands in the pane of a neighbour until its page does. A component of its
 * own: what the application calls in there (a hook, a signal) answers to it, however
 * many neighbours the row has at that moment.
 */
export const RouteRowNeighbour = ({ renderNeighbour, page }) => (
  <div data-route-row-neighbour="">{renderNeighbour(page)}</div>
);

// A container as a row: one pane per leaf, in the order they are written. A page
// still builds when its route first matches, since a route's actions only ask
// while it does: before that its pane is empty. Once built it stays, with what
// it holds and where it was scrolled to, so a hand brings back the page itself
// and the address coming back to it finds it there.
//
// A page not on screen is treated as one kept while leaving, except that this
// can be undone: it does not re-render for what it reads (isShown), and it steps
// out of whatever it fills outside its pane (leavingSignal).
const RouteRowContainer = ({ branchId, children }) => {
  const { renderNeighbour } = useContext(RouteRowContext);
  const { activeBranch, leaves } = collectBranches(children, branchId);
  const readShownBranch = useReadShownBranch(children, branchId);
  const parentPage = useContext(RoutePageContext);
  const pagesRef = useRef(new Map());
  const pageOf = (branch) => {
    let page = pagesRef.current.get(branch.id);
    if (!page) {
      page = createRoutePage(readShownBranch, parentPage);
      pagesRef.current.set(branch.id, page);
    }
    page.branchId = branch.id;
    // Never answering for another pane: two leaves rendering the same element
    // are two pages here, each in its pane, where a container carries one over.
    page.mounting = null;
    return page;
  };
  const shownPage = activeBranch ? pageOf(activeBranch) : null;
  const containerKey = useRef({}).current;
  useLayoutEffect(() => {
    publishRouteRender();
    reportContainerShows(containerKey, {
      parentPage,
      page: shownPage,
      branchType: activeBranch ? activeBranch.type : null,
      routePage: branchRoutePage(activeBranch),
    });
  });
  useContainerForgottenOnUnmount(containerKey);
  // The pane of each leaf, and the one on screen at the last commit.
  const paneRefsRef = useRef(new Map());
  const paneRefOf = (id) => {
    let paneRef = paneRefsRef.current.get(id);
    if (!paneRef) {
      paneRef = createRef();
      paneRefsRef.current.set(id, paneRef);
    }
    return paneRef;
  };
  const shownPaneRef = useRef(null);
  const isFallback = Boolean(activeBranch && activeBranch.type === "fallback");
  // Out of reach is a step of the row, not something a pane renders: the pane
  // left is made inert in the commit that moves the address, and a browser takes
  // the focus off an element the moment it becomes inert — a field one was
  // typing in, a link one pressed, dropped on document.body. So the row hands
  // the keyboard over first, the way a SlideContainer does (see
  // focus_hand_over.js): what the pane left holds is written down on it, it
  // stays within reach until the landing (see route_focus.js), and only then
  // are the other panes put out of reach.
  useLayoutEffect(() => {
    const readPanes = () => {
      const panes = [];
      for (const [id, paneRef] of paneRefsRef.current) {
        const pane = paneRef.current;
        if (pane && pane.isConnected) {
          panes.push(pane);
        } else if (!pane) {
          paneRefsRef.current.delete(id);
        }
      }
      return panes;
    };
    const shownId = isFallback
      ? "fallback"
      : activeBranch
        ? activeBranch.id
        : null;
    const shownPane =
      shownId === null ? null : paneRefOf(shownId).current || null;
    const leftPane = shownPaneRef.current;
    shownPaneRef.current = shownPane;
    const putOutOfReach = () => {
      markOutOfReach(readPanes(), shownPaneRef.current);
    };
    if (
      !shownPane ||
      !leftPane ||
      leftPane === shownPane ||
      !leftPane.isConnected
    ) {
      putOutOfReach();
      return;
    }
    if (leftPane.contains(document.activeElement)) {
      markAutofocusRestore(leftPane, document.activeElement);
    }
    shownPane.removeAttribute("inert");
    reportRouteArrival({
      kind: "pane",
      readRoots: () => (shownPane.isConnected ? [shownPane] : []),
      leaving: leftPane,
      afterLanding: putOutOfReach,
    });
  });
  if (isFallback) {
    // An address the row has no place for: nothing to scroll between.
    return (
      <RouteRowPane
        key="fallback"
        branch={activeBranch}
        page={shownPage}
        paneRef={paneRefOf("fallback")}
        shown
      />
    );
  }
  const shownIndex = activeBranch
    ? leaves.findIndex((leaf) => leaf.id === activeBranch.id)
    : -1;
  return leaves.map((leaf, index) => (
    <RouteRowPane
      key={leaf.id}
      branch={leaf}
      page={pageOf(leaf)}
      paneRef={paneRefOf(leaf.id)}
      shown={index === shownIndex}
      renderNeighbour={
        shownIndex !== -1 &&
        (index === shownIndex - 1 || index === shownIndex + 1)
          ? renderNeighbour
          : undefined
      }
    />
  ));
};
const RouteRowPane = ({ branch, page, paneRef, shown, renderNeighbour }) => {
  const builtRef = useRef(false);
  if (shown) {
    builtRef.current = true;
    // Back on screen before what it holds renders: built here, or mounted again
    // under it, that content runs its layout effects before this component's, and
    // would otherwise read its page as leaving.
    page.ownLeavingSignal.value = false;
  }
  useLayoutEffect(() => {
    if (!shown) {
      page.ownLeavingSignal.value = true;
    }
  }, [shown]);
  return (
    <div
      ref={paneRef}
      data-route-row-pane=""
      data-built={builtRef.current ? "" : undefined}
    >
      {builtRef.current ? (
        <RouteRowPaneContent branch={branch} page={page} shown={shown} />
      ) : (
        renderNeighbour && (
          <RouteRowNeighbour
            renderNeighbour={renderNeighbour}
            page={branchRoutePage(branch)}
          />
        )
      )}
    </div>
  );
};
// Left as it was while not on screen: a page nobody can see costs nothing when the
// address moves. By refusing to update rather than by rendering the same vnode
// again, for the reason said in RouteCopy.
class RouteRowPaneContent extends Component {
  shouldComponentUpdate({ shown }) {
    return shown;
  }
  render({ branch, page }) {
    return (
      <RouteRowContext.Provider value={false}>
        <RoutePageContext.Provider value={page}>
          {renderBranch(branch)}
        </RoutePageContext.Provider>
      </RouteRowContext.Provider>
    );
  }
}

// RouteContainer: traverses children statically per render, finds the active branch,
// and renders only that branch — or the fallback if nothing matches.
// No contexts, no state of its own: it reads the route signals directly, and
// its effects only tell the outside what it has just done.
const RouteContainer = ({ id, branchId, element, elementProps, children }) => {
  const { activeBranch, fallbackBranch, pages } = collectBranches(
    children,
    branchId,
  );
  const fallbackPage = fallbackBranch ? fallbackBranch.page : null;

  const branch = activeBranch;
  const readShownBranch = useReadShownBranch(children, branchId);
  const parentPage = useContext(RoutePageContext);
  const { content, page } = useContentKeepingLeavingPages(
    branch,
    readShownBranch,
    parentPage,
  );

  // The things this component knows that nobody outside can find out: the
  // pages a named fallback is the absence of — the children it was written
  // with —, that the branch it chose is in the DOM, and which page that is
  // (see rendered_page.js).
  const containerKey = useRef({}).current;
  useLayoutEffect(() => {
    if (fallbackPage) {
      wireRouteFallback(fallbackPage, pages);
    }
    publishRouteRender();
    reportContainerShows(containerKey, {
      parentPage,
      page,
      branchType: branch ? branch.type : null,
      routePage: branchRoutePage(branch),
    });
  });
  useContainerForgottenOnUnmount(containerKey);
  useFallbackUnwiredOnUnmount(fallbackPage);

  debug(`[container "${id}"] RENDER, active=${branch ? branch.type : "none"}`);

  if (!content) {
    return null;
  }
  if (element) {
    return h(element, elementProps, content);
  }
  return content;
};

// What a container keeps from one render to the next — a reader handed to its
// pages, effects whose deps do not move — is created in the hooks below, each
// taking only what it reads, and never in the container itself: every closure
// created in a function holds the same context (see useRenderScope in
// control/ui_state_controller.js), and one written there would keep the branch
// and the page of the render that created it.

// What the container would show if it rendered now, by the same rule as its
// render — asked from outside any render (see isShown in createRoutePage).
const useReadShownBranch = (children, branchId) => {
  const childrenRef = useRef(null);
  childrenRef.current = children;
  const branchIdRef = useRef(null);
  branchIdRef.current = branchId;
  return useCallback(
    () =>
      collectBranches(childrenRef.current, branchIdRef.current).activeBranch,
    [],
  );
};
const useContainerForgottenOnUnmount = (containerKey) => {
  useLayoutEffect(() => {
    return () => {
      forgetContainer(containerKey);
    };
  }, []);
};
// Being wired means the container holding it is on screen: a router taken out
// of the document leaves no fallback behind still claiming an address.
const useFallbackUnwiredOnUnmount = (fallbackPage) => {
  useLayoutEffect(() => {
    if (!fallbackPage) {
      return undefined;
    }
    return () => {
      unwireRouteFallback(fallbackPage);
    };
  }, [fallbackPage]);
};
// Also run when a Suspense boundary above parks the container — a page
// arriving that suspends to a `<Loading>` around both pages: every hook of
// the pages kept while leaving has then been cleaned up, which is all that
// keeping them saved. Dropped, so the render resuming the container takes
// them down, rather than re-running every effect of a hidden page.
const useLeavingPagesDroppedOnUnmount = (leavingRef, rerender) => {
  useLayoutEffect(() => {
    return () => {
      for (const entry of leavingRef.current) {
        entry.hold.containers.delete(rerender);
      }
      leavingRef.current = [];
    };
  }, []);
};

// What a container renders: the page it shows and, while a route transition
// keeps them (see keepLeavingPages), the pages it has left — each the very
// vnode rendered last time, which Preact does not look into. Always an array,
// even of one page: the page being left must stay the child it was when a page
// is added beside it, or Preact takes it down and builds it again.
let leavingKeyCount = 0;
const useContentKeepingLeavingPages = (branch, readShownBranch, parentPage) => {
  const [, rerender] = useReducer(countRenders, 0);
  const shownRef = useRef(null);
  const leavingRef = useRef([]);
  const shown = shownRef.current;
  let page = null;
  if (shown && isPageOfBranch(shown.page, branch)) {
    page = shown.page;
  } else if (shown && leavingPagesHold && !document.querySelector(":modal")) {
    // Never while a modal dialog is open: it keeps everything but itself out
    // of reach — the page arriving could not even take the focus — for as long
    // as it is open, and one in a page kept while leaving stays open for the
    // whole movement. The page is then taken down at once, as without one.
    shown.page.left = true;
    const entry = {
      vnode: shown.vnode,
      page: shown.page,
      key: `navi-route-leaving-${++leavingKeyCount}`,
      hold: leavingPagesHold,
      hideRef: null,
      observer: null,
    };
    entry.hideRef = (marker) => {
      hideLeavingPage(entry, marker);
    };
    leavingRef.current.push(entry);
    leavingPagesHold.containers.add(rerender);
  }
  let vnode = null;
  if (branch) {
    if (!page) {
      page = createRoutePage(readShownBranch, parentPage);
    }
    // A page carried over follows the branch it is now the page of.
    page.branchId = branch.id;
    page.mounting = branchMounting(branch);
    // Between two markers: a page has no element of its own, and where it
    // starts and ends in the DOM is what the keyboard is handed to when it
    // arrives (see readRoots).
    vnode = h(
      RoutePageContext.Provider,
      { key: page.key, value: page },
      h("template", { ref: page.startMarkerRef }),
      renderBranch(branch),
      h("template", { ref: page.endMarkerRef }),
    );
  }
  shownRef.current = branch ? { vnode, page } : null;
  // A kept page is never shown again (see createRoutePage), and the address
  // can come back to it while it is kept: a movement turned round, or one
  // taking over from the movement that kept it. The copy goes in the render
  // mounting the new page, and Preact takes it down before building that one:
  // kept beside it, both would be mounted at once under the same names.
  const leaving = leavingRef.current.filter(
    (entry) => !entry.hold.released && !isPageOfBranch(entry.page, branch),
  );
  leavingRef.current = leaving;

  // A page this container did not show at its last commit is on screen: the
  // keyboard may have to be handed to it (see route_focus.js). Its first page
  // too, which is how a container mounting with the page around it is found
  // inside that page, and left to it.
  const arrivedPageRef = useRef(null);
  useLayoutEffect(() => {
    if (!page || page === arrivedPageRef.current) {
      return;
    }
    arrivedPageRef.current = page;
    reportRouteArrival({
      kind: "page",
      readRoots: page.readRoots,
      isShown: page.isShown,
    });
  });
  useLeavingPagesDroppedOnUnmount(leavingRef, rerender);

  if (leaving.length === 0) {
    return { content: vnode ? [vnode] : null, page };
  }
  import.meta.css = css;
  // The markers come before the page arriving, so that their refs run before
  // any of its own (see hideLeavingPage).
  const children = [];
  for (const entry of leaving) {
    children.push(h("template", { key: entry.key, ref: entry.hideRef }));
  }
  if (vnode) {
    children.push(vnode);
  }
  for (const entry of leaving) {
    children.push(entry.vnode);
  }
  return { content: children, page };
};
const countRenders = (count) => count + 1;
// From the ref of a marker standing before the page arriving: Preact applies
// refs once the whole commit is in the document, in the order of the elements,
// then runs the layout effects. The page arriving measures the document in its
// refs and its layout effects: with the page being left still laid out below
// it, the first measure lays out both pages, the next one lays them out again,
// and the browser anchors the scroll to what the reader was looking at down
// there, moving the document by the height of the page arriving. It also runs
// in the update callback's render, before the second picture is taken.
const hideLeavingPage = (entry, marker) => {
  if (!marker) {
    entry.observer.disconnect();
    entry.observer = null;
    return;
  }
  // The page's own markers, there since it mounted: its vnode is not looked
  // into, so its refs stay as they are.
  const start = entry.page.startMarkerRef.current;
  const end = entry.page.endMarkerRef.current;
  // The page renders on its own while kept (a component reading a signal that
  // changes during the movement), never through this container: a top node it
  // replaces lands between the markers unmarked, a text it writes shows again.
  // Both are heard before the next frame.
  const observer = new MutationObserver(() => {
    hideNodesBetween(start, end, observer);
  });
  hideNodesBetween(start, end, observer);
  observer.observe(start.parentNode, { childList: true });
  entry.observer = observer;
  dropRendersAskedIn(entry.page.readRoots());
  writeFixedBarSpaceNow();
  // Said once hidden: what listens measures nothing of it any more.
  entry.page.ownLeavingSignal.value = true;
};
const hideNodesBetween = (start, end, observer) => {
  const focusedElement = document.activeElement;
  let node = start.nextSibling;
  while (node && node !== end) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (!node.hasAttribute(LEAVING_ATTRIBUTE)) {
        node.setAttribute(LEAVING_ATTRIBUTE, "");
        // What the keyboard held in it goes where the page's removal would
        // have sent it: a hidden element keeps the focus, and would go on
        // receiving the keys pressed during the movement.
        if (node.contains(focusedElement)) {
          focusedElement.blur();
        }
      }
    } else if (node.nodeType === Node.TEXT_NODE && node.data !== "") {
      // No CSS reaches a text node, and it stays where it is: Preact inserts
      // next to it. Emptied for good, since the page is taken down without
      // being shown again, and Preact only writes it when its text changes.
      node.data = "";
      observer.observe(node, { characterData: true });
    }
    node = node.nextSibling;
  }
};
// The page a container renders, as RoutePageContext hands it over (see
// route_page_context.js). Shown while the container would pick its branch, or
// one the page is carried over to (see isPageOfBranch), and while the page it
// sits in is shown itself. Never again once kept while leaving: coming back to
// its route mounts the page anew.
//
// One page is one mount: the key is the page's for its whole life, so Preact
// takes down what is in it when the container moves to another page. Nothing
// in a page ever finds itself in another one, and can hold on to the page it
// was mounted in: a container as the parent of its own pages, a list as the one
// it holds its scroller for.
let pageCount = 0;
const createRoutePage = (readShownBranch, parentPage) => {
  const ownLeavingSignal = signal(false);
  const page = {
    key: `navi-route-${++pageCount}`,
    branchId: null,
    // See branchMounting.
    mounting: null,
    left: false,
    ownLeavingSignal,
    // Where a page of a route container starts and ends in the DOM (see
    // useContentKeepingLeavingPages); a pane of a row is an element of its own.
    startMarkerRef: createRef(),
    endMarkerRef: createRef(),
    // The elements the page renders, in the order they stand.
    readRoots: () => {
      const start = page.startMarkerRef.current;
      const end = page.endMarkerRef.current;
      const roots = [];
      if (!start || !end || !start.isConnected) {
        return roots;
      }
      let node = start.nextSibling;
      while (node && node !== end) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          roots.push(node);
        }
        node = node.nextSibling;
      }
      return roots;
    },
    // A page nested in one that left is hidden with it, even while its own
    // container goes on picking it (a route matching on both sides).
    leavingSignal: parentPage
      ? computed(() => ownLeavingSignal.value || parentPage.leavingSignal.value)
      : ownLeavingSignal,
    hasLeft: () => {
      if (page.left) {
        return true;
      }
      return parentPage ? parentPage.hasLeft() : false;
    },
    isShown: () => {
      if (page.left) {
        return false;
      }
      if (parentPage && !parentPage.isShown()) {
        return false;
      }
      return isPageOfBranch(page, untracked(readShownBranch));
    },
  };
  return page;
};
// Whether `branch` shows `page`: the branch it is on, or one Preact can carry
// it over to. By its place first: an element written inline is another one at
// every render, and the page is still the same.
const isPageOfBranch = (page, branch) => {
  if (!branch) {
    return false;
  }
  if (page.branchId === branch.id) {
    return true;
  }
  if (!page.mounting) {
    return false;
  }
  const mounting = branchMounting(branch);
  return (
    mounting.length === page.mounting.length &&
    mounting.every((part, index) => part === page.mounting[index])
  );
};
// What Preact compares from the container down to the element a branch renders
// (a layout, for a container branch): the same from one branch to another, the
// page is the same instance carried over. One difference on the way — a
// <Loading> around one of the two, a key of the application's — and all of it
// would be mounted again.
const branchMounting = (branch) => {
  const mounting = [];
  for (const wrapper of branch.wrappers) {
    mounting.push(wrapper.type, wrapper.key);
  }
  const { element } = branch.node.props;
  mounting.push(
    branch.type,
    branch.node.key,
    element === undefined || typeof element === "function"
      ? element
      : element.type,
  );
  return mounting;
};
// The page a leaf or a fallback branch is, as rendered_page.js publishes it. A
// container branch is a page only through the container it renders.
const branchRoutePage = (branch) => {
  if (!branch || branch.type === "container") {
    return null;
  }
  if (branch.type === "fallback") {
    return { route: branch.page, params: undefined };
  }
  const { route, routeParams } = branch.node.props;
  return { route, params: routeParams };
};

// Walk JSX children vnodes (without rendering) to build a branch list and
// find the active one in the same pass. Anything that is not a <Route> is read
// through and kept around the branch it holds (see below).
// Returns { matchingBranch, fallbackBranch, activeBranch, pages, leaves }.
//
// Each branch is given an id from where it is written among the children,
// which is what tells a container it changed page: the vnodes themselves are
// new at every render of the parent. The id starts with the one of what holds
// the children (`holderId`, undefined for a container that is nobody's branch):
// two containers of one layout are one container to Preact, where the same
// place among the children is another page. It holds the application's key
// too: another key at the same place is mounted again. `node` is the <Route>
// as written, `wrappers` what is written between it and the container (see
// renderBranch).
const collectBranches = (children, holderId) => {
  let matchingBranch = null;
  let childIndex = 0;
  let fallbackBranch = null;
  // Every page a branch can be on, at any depth: what a named fallback is the
  // ABSENCE of (see route_fallback.js). A container with a guard route counts
  // as a page of its own AND contributes the pages inside it — either its guard
  // matching or a leaf matching under it is enough to select it, and the
  // fallback then stands down.
  const pages = [];
  // Every leaf, wrappers kept, whichever matches: what a row has a pane for.
  const leaves = [];

  const visit = (child) => {
    if (!child || child === true || child === false) {
      return;
    }
    if (Array.isArray(child)) {
      for (const item of child) {
        visit(item);
      }
      return;
    }
    const rank = childIndex++;
    const place =
      child.key === undefined || child.key === null
        ? `${rank}`
        : `${rank}#${child.key}`;
    const id = holderId === undefined ? place : `${holderId}.${place}`;
    if (child.type !== Route) {
      // Anything else is a wrapper around branches, and the two that matter are
      // navi's own: a page says what it renders and delegates what it cannot —
      // loading to <Loading>, failing to <ErrorBoundary> — so those are written
      // BETWEEN the container and its routes. Reading through them is what lets
      // a subtree of pages share one, instead of the router demanding that its
      // children be routes and pushing every boundary outside of it.
      //
      // The wrapper is kept around whatever it holds: the container renders the
      // active branch alone, so the branch has to carry the wrapper with it, or
      // being selected would mean losing what was written around it. It is part
      // of the page, mounted with each: a wait or a failure is the page's it
      // happened in. What stays from a page to the next is a layout.
      const wrapperChildren = child.props && child.props.children;
      if (!wrapperChildren) {
        throw new Error(
          `A <Route> child must be a <Route>, or hold some: ${String(child.type?.name ?? child.type)} holds nothing.`,
        );
      }
      const {
        matchingBranch: matchingInside,
        fallbackBranch: fallbackInside,
        pages: pagesInside,
        leaves: leavesInside,
      } = collectBranches(wrapperChildren, id);
      for (const pageInside of pagesInside) {
        pages.push(pageInside);
      }
      for (const leafInside of leavesInside) {
        leaves.push(wrapBranch(leafInside, child));
      }
      if (matchingInside && !matchingBranch) {
        matchingBranch = wrapBranch(matchingInside, child);
      }
      if (fallbackInside && !fallbackBranch) {
        fallbackBranch = wrapBranch(fallbackInside, child);
      }
      return;
    }
    const {
      children: nodeChildren,
      fallback,
      route,
      routeParams,
    } = child.props;
    if (import.meta.dev && route) {
      // A route setupRoutes() was not given never matches, and its <Route>
      // would render nothing without a word.
      assertRoute(route);
    }
    if (nodeChildren) {
      const {
        matchingBranch: matchingChild,
        fallbackBranch: fallbackChild,
        pages: pagesChild,
      } = collectBranches(nodeChildren, id);
      if (fallbackChild && !route) {
        // A fallback is the branch taken for an address none of its siblings
        // claim — so something has to make that address BELONG to this
        // container, and only a route of its own does. Without one the
        // container is selected by a child matching, which is the one case
        // where its fallback is not wanted: the branch could never render, and
        // an unmatched address is the router's to answer, not a layout's.
        throw new Error(
          `${describeContainer(child)} has no route of its own, so its fallback could never render: it is selected by one of its children matching, and an address none of them claim belongs to the router around it. Give it a route to be the fallback of (<Route route={SECTION}>), or write the fallback in that router.`,
        );
      }
      if (route) {
        // Params are left out on purpose: a guard selects its container on
        // matching alone (see guardMatching below), so the fallback stands
        // down for the whole route, not for one of its cases.
        pages.push({ route, params: undefined });
      }
      for (const pageChild of pagesChild) {
        pages.push(pageChild);
      }
      const branch = { type: "container", id, node: child, wrappers: [] };
      const guardMatching = route ? route.matchingSignal.value : false;
      if (!matchingBranch) {
        if (matchingChild) {
          // Real leaf match inside — always select this container
          matchingBranch = branch;
        } else if (guardMatching) {
          // No leaf match but an explicit route guard matches — select this
          // container so it can render its own fallback inside its layout
          matchingBranch = branch;
        }
      }
    } else if (fallback) {
      if (!fallbackBranch) {
        fallbackBranch = {
          type: "fallback",
          id,
          node: child,
          wrappers: [],
          page: fallback.isRouteFallback ? fallback : null,
        };
      }
    } else {
      const branch = { type: "leaf", id, node: child, wrappers: [] };
      leaves.push(branch);
      pages.push({ route, params: routeParams });
      // every signal is read even once a match is found: reading is what
      // subscribes the container to it, and a branch that is skipped today is
      // the one that must wake the container up tomorrow
      const matching = route.matchingSignal.value;
      const paramsMatching = routeParams
        ? route.matchesParams(routeParams)
        : true;
      if (!matchingBranch && matching && paramsMatching) {
        matchingBranch = branch;
        if (!routeParams) {
          // The params are part of the page this branch shows: /games/a and
          // /games/b are two pages on one branch, and the container renders
          // between them so the second is announced like any other (see
          // publishRouteRender) — a movement between the two waits on it.
          // eslint-disable-next-line no-unused-expressions
          route.paramsSignal.value;
        }
      }
    }
  };

  visit(children);
  const activeBranch = matchingBranch || fallbackBranch || null;
  return { matchingBranch, fallbackBranch, activeBranch, pages, leaves };
};
const describeContainer = ({ props }) => {
  const { element } = props;
  const name = typeof element === "function" ? element.name : null;
  return name ? `<Route element={${name}}>` : `<Route>`;
};
const wrapBranch = (branch, wrapper) => {
  return { ...branch, wrappers: [...branch.wrappers, wrapper] };
};
// The route of a branch inside what is written around it, the innermost first.
const renderBranch = (branch) => {
  let node = <RouteCopy routeNode={branch.node} branchId={branch.id} />;
  for (const wrapper of branch.wrappers) {
    node = cloneElement(wrapper, null, node);
  }
  return node;
};
/**
 * Mounts a copy of the <Route> the application wrote, told which branch it is
 * (what the ids of its own branches start with), never that one. Preact
 * leaves on a vnode what it mounted there — the vnodes of the whole page with
 * their props, and up to 11.2 their DOM. Routes written by a component that
 * renders once are there for good: they would keep every page visited.
 *
 * A component that refuses to update, so that Preact does not look into a page
 * whose <Route> is the same vnode, rather than a copy held by the container and
 * rendered again. A vnode held from one render to the next leads to the render
 * that first mounted it (up to 11.2, its parent), hence to the page that was
 * leaving in that render, and from there to every page visited.
 */
class RouteCopy extends Component {
  shouldComponentUpdate({ routeNode, branchId }) {
    return (
      routeNode !== this.props.routeNode || branchId !== this.props.branchId
    );
  }
  render({ routeNode, branchId }) {
    return cloneElement(routeNode, { branchId });
  }
}
const RouteLeaf = (props) => {
  if (props.route) {
    return <RouteLeafRoute {...props} />;
  }
  if (props.fallback) {
    return <RouteLeafFallback {...props} />;
  }
  // not supposed to happen?
  return <RouteUI {...props} />;
};
const RouteLeafRoute = (props) => {
  useUITransitionContentId(props.route?.urlPattern);
  return <RouteUI {...props} />;
};
const RouteLeafFallback = (props) => {
  return <RouteUI {...props} />;
};
// An element given as a vnode is the application's like the <Route> it is on:
// mounted as a copy, and left alone while it is the same (see RouteCopy).
class RouteUI extends Component {
  shouldComponentUpdate({ element }) {
    return typeof element === "function" || element !== this.props.element;
  }
  render({ element, elementProps }) {
    if (typeof element === "function") {
      return h(element, elementProps);
    }
    return isValidElement(element) ? cloneElement(element) : element;
  }
}
