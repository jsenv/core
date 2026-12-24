"jsenv:allocate 120s";

/*
 * A list opening on an item its scroller cannot put where it is asked: near an
 * end of what scrolls, the scroller stops first, and the item stands lower, or
 * higher, than asked. The items that then show on its other side are drawn.
 *
 * Reported from an application: a page of games opening on today's, the last
 * of 55, showed that game at the bottom of the screen and white above it until
 * the first scroll. The window was counted as if the item stood at the top.
 *
 * What it holds:
 * - No frame painted shows a blank, the first one included, at either end.
 * - What stands before and after the list in its scroller counts: with enough
 *   of it the item gets where it is asked, and the list draws nothing more
 *   than what shows there (`items_drawn`).
 */

import { snapshotTests } from "@jsenv/snapshot";

import {
  configureBrowserSnapshots,
  createEngineTests,
  openPage,
  startNaviDevServer,
  waitFrames,
} from "../browser_harness.mjs";

const devServer = await startNaviDevServer();
configureBrowserSnapshots();
const { testInEngines, closeBrowsers } = createEngineTests();

const openList = async (browser, query) => {
  const { page, errors, warnings } = await openPage(
    browser,
    `${devServer.origin}/tests/list_held_at_scroller_ends/client/main.html?${query}`,
    { viewport: { width: 390, height: 844 } },
  );
  try {
    await page.waitForSelector("[navi-list-item-real]", { timeout: 0 });
    await waitFrames(page, 20);
    /* eslint-disable no-undef */
    return await page.evaluate(
      (problems) => {
        const largest = { above: 0, below: 0 };
        for (const { above, below } of window.paintedBlanks) {
          if (above > largest.above) {
            largest.above = above;
          }
          if (below > largest.below) {
            largest.below = below;
          }
        }
        return {
          largest_blank_painted: largest,
          at_rest: window.readScreen(),
          ...problems,
        };
      },
      { errors, warnings },
    );
    /* eslint-enable no-undef */
  } finally {
    await page.close();
  }
};

const openEach = async (browser, queries) => {
  const result = {};
  for (const [name, query] of Object.entries(queries)) {
    result[name] = await openList(browser, query);
  }
  return result;
};

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    testInEngines(test, "opening near the last item", ({ browser }) =>
      openEach(browser, {
        on_the_last_item: "",
        on_the_one_before: "tall=2",
        on_the_last_item_centred: "align=center",
        items_of_unknown_size: "unsized=1",
        in_a_box: "box=1",
      }),
    );
    testInEngines(test, "opening on the first item, centred", ({ browser }) =>
      openEach(browser, {
        nothing_before_the_list: "at=0&align=center",
        room_before_the_list: "at=0&align=center&head=600",
      }),
    );
    testInEngines(
      test,
      "opening on the last item, content after the list",
      ({ browser }) =>
        openEach(browser, {
          shorter_than_the_screen: "foot=300",
          taller_than_the_screen: "foot=2000",
        }),
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
