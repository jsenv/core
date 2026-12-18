/*
 * Going from a page to the one beside it, with no route transition, wherever
 * the two are written: the page arriving draws the answer of the action it
 * reads, is handed the keyboard, and keeps nothing of the page being left.
 */

"jsenv:allocate 90s";

import { snapshotTests } from "@jsenv/snapshot";

import {
  configureBrowserSnapshots,
  createEngineTests,
  openPage as openHarnessPage,
  startNaviDevServer,
  whenPageAtRest,
} from "../browser_harness.mjs";

const clientHtmlFileUrl = import.meta
  .resolve("./client/route_sibling_layouts.html");
// The app's html for every url it routes to, as a server of a single page
// application answers.
const jsenvPluginRouteFallback = () => {
  return {
    name: "route_sibling_layouts_fallback",
    redirectReference: (reference) => {
      if (reference.isInline || !reference.url.startsWith("file:")) {
        return null;
      }
      const { pathname, search } = new URL(reference.url);
      if (!/\/route_sibling_layouts\/client\/(?:login|map)$/.test(pathname)) {
        return null;
      }
      return `${clientHtmlFileUrl}${search}`;
    },
  };
};

const devServer = await startNaviDevServer({
  plugins: [jsenvPluginRouteFallback()],
});
const clientUrl = `${devServer.origin}/tests/route_sibling_layouts/client`;

const readPage = (page) =>
  page.evaluate(() => {
    /* eslint-disable no-undef */
    const { activeElement } = document;
    return {
      text: document.querySelector("#app").innerText.trim(),
      focus: activeElement.name || activeElement.tagName.toLowerCase(),
    };
    /* eslint-enable no-undef */
  });

const goToMapFrom = async (browser, path, caseName) => {
  const { page, errors } = await openHarnessPage(
    browser,
    `${clientUrl}/${path}?case=${encodeURIComponent(caseName)}`,
  );
  try {
    await whenPageAtRest(page);
    const from = await readPage(page);
    await page.click(`main a`, { timeout: 2000 });
    await whenPageAtRest(page);
    return {
      from,
      to: await readPage(page),
      // The stack holds the url of the server, another one at every run.
      errors: errors.map((error) => error.split("\n")[0]),
    };
  } finally {
    await page.close();
  }
};

configureBrowserSnapshots();
const { testInEngines, closeBrowsers } = createEngineTests();

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    const testGoingToMap = (name, path, caseName) => {
      testInEngines(test, name, ({ browser }) =>
        goToMapFrom(browser, path, caseName),
      );
    };
    const home = "route_sibling_layouts.html";
    testGoingToMap(
      "first page of a layout to first page of the next",
      home,
      "two layouts",
    );
    testGoingToMap(
      "second page of a layout to first page of the next",
      "login",
      "two layouts",
    );
    testGoingToMap(
      "one component for the pages of both layouts",
      home,
      "two layouts, one page component",
    );
    testGoingToMap("one layout for both groups", home, "one layout twice");
    testGoingToMap(
      "a router written beside the pages",
      home,
      "a router beside the pages",
    );
    testGoingToMap(
      "one page component, in a <Loading> then outside of it",
      home,
      "one page component, in a <Loading> or not",
    );
    testGoingToMap(
      "one page component, a key per route",
      home,
      "one page component, a key per route",
    );
    testGoingToMap(
      "a boundary around the pages holding the error of the one left",
      home,
      "a boundary around the pages",
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
