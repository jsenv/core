/*
 * A mounted component holds its last render and none of the ones before.
 *
 * Reported from an application whose tab crashed during a long upload: a Box, a
 * Button, a Form kept their FIRST render for as long as they were mounted. V8
 * holds one context per function call, shared by every closure created in it,
 * so a closure that outlives the render (a controller's method, an effect whose
 * deps do not move, a ref callback) keeps the `props` any other closure of that
 * call reads. A vnode points to its parent: what stays is the whole tree of
 * that render (see useRenderScope in control/ui_state_controller.js).
 *
 * Each case renders 41 times, garbage is collected, and what is read is which
 * renders are still alive, and which one its content shows when it has some:
 * 40, the last one, for both. The first case keeps its first render on purpose:
 * it is what a component doing so reads like.
 *
 * A page left is the same question one step further: routes are written once, by
 * a component that renders once, and Preact leaves on a vnode what it mounted
 * there. Reported from the same kind of application, whose route container held
 * the DOM of every page visited (see RouteCopy in nav/route.jsx). Read there is
 * which pages are still alive after three tours, and which are mounted.
 *
 * Chromium only: a WeakRef says what is reachable only where a collection is
 * exact, and JavaScriptCore scans the stack conservatively.
 */

"jsenv:allocate 180s";

import { snapshotTests } from "@jsenv/snapshot";

import {
  configureBrowserSnapshots,
  createEngineTests,
  openPage,
  startNaviDevServer,
  waitFrames,
  whenPageAtRest,
} from "../browser_harness.mjs";

const RERENDER_COUNT = 40;

const devServer = await startNaviDevServer({ preactDevtools: false });
const clientUrl = `${devServer.origin}/tests/past_renders_released/client`;
const pageUrl = `${clientUrl}/past_renders_released.html`;

/* eslint-disable no-undef */
const readRenders = async (page, caseName) => {
  await page.evaluate(
    ([name, rerenderCount]) => window.mountCase(name, rerenderCount),
    [caseName, RERENDER_COUNT],
  );
  await page.requestGC();
  const { alive, onScreen } = await page.evaluate(() => window.readCase());
  await page.evaluate(() => window.unmountCase());
  return onScreen.length === 0
    ? `alive: ${alive.join(", ")}`
    : `alive: ${alive.join(", ")} / on screen: ${onScreen.join(", ")}`;
};

// Each page is rendered again while it is shown, by a param of its route: what is
// left on a vnode is what was mounted there before it was replaced.
const TOUR = [
  ["a", 1],
  ["a", 2],
  ["b", 1],
  ["b", 2],
  ["c", 1],
  ["c", 2],
];
const TOUR_COUNT = 3;
const readPagesAfterTours = async (page) => {
  let toursLeft = TOUR_COUNT;
  while (toursLeft > 0) {
    toursLeft--;
    for (const [name, id] of TOUR) {
      await page.evaluate(([n, i]) => window.visit(n, i), [name, id]);
      await whenPageAtRest(page);
      await page.evaluate(() => window.renderApp());
      await waitFrames(page, 2);
    }
  }
  await page.requestGC();
  const { alive, mounted } = await page.evaluate(() => window.readPages());
  return `alive: ${alive.join(", ")} / mounted: ${mounted.join(", ")}`;
};
/* eslint-enable no-undef */

configureBrowserSnapshots();
const { testInEngines, closeBrowsers } = createEngineTests();

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    const testCases = (name, caseNames) => {
      testInEngines(
        test,
        name,
        async ({ browser }) => {
          const { page, errors, warnings } = await openPage(browser, pageUrl);
          try {
            const renders = {};
            for (const caseName of caseNames) {
              renders[caseName] = await readRenders(page, caseName);
            }
            return { renders, errors, warnings };
          } finally {
            await page.close();
          }
        },
        { engines: ["chromium"] },
      );
    };

    testCases("the components of the report", [
      "component keeping its first render",
      "plain html",
      "Box",
      "Button",
      "Form",
    ]);
    testCases("boxes", [
      "Box with pseudo styles",
      "Text",
      "Link",
      "Details",
      "Expandable",
    ]);
    testCases("controls", [
      "Input text",
      "Input checkbox",
      "Input radio",
      "Input range",
      "InputDuration",
      "NumberSpin",
      "Textarea",
      "Select",
      "ControlGroup",
      "CheckboxGroup",
      "RadioGroup",
    ]);
    testCases("lists and slides", [
      "List",
      "List selectable",
      "List.Items",
      "SlideContainer",
      "StepList",
    ]);
    testCases("popups", [
      "Dialog open",
      "Popover open",
      "SidePanel open",
      "BottomSheet",
      "Picker closed",
      "Picker open",
    ]);

    testInEngines(
      test,
      "pages left by a route container",
      async ({ browser }) => {
        const pages = {};
        const problems = [];
        for (const caseName of [
          "routes",
          "routes inside a <Loading>",
          "routes inside a layout",
          "elements given as vnodes",
          "route transitions",
          "row left for its fallback",
          "row rendered again",
        ]) {
          const { page, errors, warnings } = await openPage(
            browser,
            `${clientUrl}/pages_left.html?case=${encodeURIComponent(caseName)}`,
          );
          try {
            pages[caseName] = await readPagesAfterTours(page);
            problems.push(...errors, ...warnings);
          } finally {
            await page.close();
          }
        }
        return { pages, problems };
      },
      { engines: ["chromium"] },
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
