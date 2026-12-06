"jsenv:allocate 60s";

/*
 * The page is not at rest before a `<Box mount="after-paint">` has built what
 * it holds, nor before a list in there has been answered (whenPageAtRest).
 *
 * A box below the first screen is built once the first frame is painted: the
 * list it holds is mounted then, and asks for its items then. A wait for the
 * page at rest asked for before the box was rendered — the one started when a
 * route action answers, the page rendering right after — checked the page in
 * that same frame, before the box: it found nothing reading and called back,
 * the list not there yet. A box on screen was never missed: it is built before
 * the paint.
 *
 * What it holds: on screen or below it, the page says it is at rest with the
 * list's rows drawn, its range asked for and answered.
 */

import { snapshotTests } from "@jsenv/snapshot";

import {
  configureBrowserSnapshots,
  createEngineTests,
  openPage,
  startNaviDevServer,
} from "../browser_harness.mjs";

const devServer = await startNaviDevServer();
configureBrowserSnapshots();
const { testInEngines, closeBrowsers } = createEngineTests();

const readAtRest = async (browser, where) => {
  const { page, errors } = await openPage(
    browser,
    `${devServer.origin}/tests/list_in_after_paint_box/client/main.html?where=${where}`,
  );
  try {
    // What the page held when it said it was at rest, kept by the page itself.
    const atRest = await page.evaluate(() =>
      Promise.race([
        window.atRest, // eslint-disable-line no-undef
        new Promise((resolve, reject) => {
          setTimeout(() => reject(new Error("never at rest")), 10000);
        }),
      ]),
    );
    return { ...atRest, errors };
  } finally {
    await page.close();
  }
};

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    testInEngines(
      test,
      "a list in an after-paint box, on screen and below it",
      async ({ browser }) => ({
        on_screen: await readAtRest(browser, "on_screen"),
        below_the_screen: await readAtRest(browser, "below"),
      }),
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
