/*
 * Going from a page of one group of routes to a page of the group beside it,
 * with no route transition: the page arriving draws the answer of the action it
 * reads and is handed the keyboard, wherever it and the page being left are
 * written in their groups.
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
    return { from, to: await readPage(page), errors };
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
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
