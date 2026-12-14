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
} from "../browser_harness.mjs";

const RERENDER_COUNT = 40;

const devServer = await startNaviDevServer({ preactDevtools: false });
const pageUrl = `${devServer.origin}/tests/past_renders_released/client/past_renders_released.html`;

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
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
