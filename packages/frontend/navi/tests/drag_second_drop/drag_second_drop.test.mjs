"jsenv:allocate 120s";

/*
 * A second thing dropped while the answer of the first is still out.
 *
 * Reported from an application whose rows are dragged into order, each drop
 * written on the server: the second drop, made before the first write was in,
 * was lost. The copy of the first row stays in the list for as long as its
 * answer is out, and it was taken for one of the rows: the drop was measured
 * against it, and either nothing was asked or a place without a name was.
 *
 * What it holds, for a `reorder` as for a `land`:
 * - a second drop is asked against the rows alone, once the first answer is in
 *   — accepted or refused — on the order it left. Its copy waits where it came
 *   down,
 * - an `optimistic` one is asked at once, the first write still out,
 * - a waiting copy can be taken back in hand: it is the one on top that is
 *   taken, from where it stands, and only its last drop is asked,
 * - a row that goes away while its copy waits asks nothing.
 *
 * The writes are settled by hand (see client/main.jsx), so nothing here races a
 * delay. A press during a view transition is the browser's, which covers the
 * page with its pictures: each drop waits for the previous one to be drawn.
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

// Past the ends of the three rows of 80px: the copy stops at the first or at
// the last place.
const TOP = 10;
const BOTTOM = 230;

const withRows = async (browser, query, fn) => {
  const { page, errors } = await openPage(
    browser,
    `${devServer.origin}/tests/drag_second_drop/client/main.html?${query}`,
    { viewport: { width: 375, height: 800 } },
  );
  try {
    await page.waitForSelector(".row");
    const report = await fn(page);
    return { ...report, errors };
  } finally {
    await page.close();
  }
};

/* eslint-disable no-undef */
const readRowCenter = (page, id) =>
  page.evaluate((rowId) => window.readRowCenter(rowId), id);

const carry = async (page, { x, y }, toY) => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, toY, { steps: 15 });
  await waitFrames(page, 2);
};

const dragRow = async (page, id, toY) => {
  await carry(page, await readRowCenter(page, id), toY);
  await page.mouse.up();
};

const whenAsked = (page, count) =>
  page.waitForFunction((n) => window.answers.length >= n, count, {
    timeout: 10000,
  });

const whenDrawn = async (page, count) => {
  await page.waitForFunction(
    (n) => window.answers.filter(({ drawn }) => drawn).length >= n,
    count,
    { timeout: 10000 },
  );
  await waitFrames(page, 3);
};

const whenCopiesGone = async (page) => {
  await page.waitForFunction(() => window.readRows().copies === "", null, {
    timeout: 10000,
  });
  await waitFrames(page, 3);
};

const settleAnswer = (page, index, outcome) =>
  page.evaluate(([i, o]) => window.settleAnswer(i, o), [index, outcome]);

const read = (page) =>
  page.evaluate(() => {
    const { seen, copies } = window.readRows();
    return {
      order: window.order.join(" "),
      seen,
      copies,
      asked: window.answers.map(
        ({ from, to, on }) => `${from} to ${to} on ${on}`,
      ),
    };
  });
/* eslint-enable no-undef */

// Nothing says that a drop will not be asked: frames, well past the one it
// would be asked on.
const readOnceDropped = async (page) => {
  await waitFrames(page, 20);
  return read(page);
};

const dropTwice = async (page, { drawnAtOnce, firstOutcome = "accept" }) => {
  await dragRow(page, "C", TOP);
  await whenAsked(page, 1);
  if (drawnAtOnce) {
    await whenDrawn(page, 1);
  }
  const first_out = await read(page);
  await dragRow(page, "B", TOP);
  const both_dropped = await readOnceDropped(page);
  await settleAnswer(page, 0, firstOutcome);
  await whenAsked(page, 2);
  await settleAnswer(page, 1, "accept");
  await whenCopiesGone(page);
  return { first_out, both_dropped, both_settled: await read(page) };
};

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    testInEngines(
      test,
      "a second reorder waits for the first answer",
      async ({ browser }) =>
        withRows(browser, "", (page) => dropTwice(page, { drawnAtOnce: true })),
    );

    testInEngines(
      test,
      "a second reorder, the order drawn once its write is in",
      async ({ browser }) =>
        withRows(browser, "late", (page) =>
          dropTwice(page, { drawnAtOnce: false }),
        ),
    );

    testInEngines(
      test,
      "a second land waits for the first answer",
      async ({ browser }) =>
        withRows(browser, "land", (page) =>
          dropTwice(page, { drawnAtOnce: true }),
        ),
    );

    testInEngines(
      test,
      "a second reorder, the first one refused",
      async ({ browser }) =>
        withRows(browser, "", (page) =>
          dropTwice(page, { drawnAtOnce: true, firstOutcome: "refuse" }),
        ),
    );

    testInEngines(
      test,
      "an optimistic reorder is asked while the first write is out",
      async ({ browser }) =>
        withRows(browser, "optimistic", async (page) => {
          await dragRow(page, "C", TOP);
          await whenDrawn(page, 1);
          await whenCopiesGone(page);
          const first_out = await read(page);
          await dragRow(page, "B", TOP);
          await whenDrawn(page, 2);
          await whenCopiesGone(page);
          const both_out = await read(page);
          await settleAnswer(page, 1, "accept");
          await settleAnswer(page, 0, "accept");
          await waitFrames(page, 3);
          return { first_out, both_out, both_settled: await read(page) };
        }),
    );

    testInEngines(
      test,
      "two copies wait on one place, the one on top is taken back",
      async ({ browser }) =>
        withRows(browser, "", async (page) => {
          const topPlace = await readRowCenter(page, "A");
          await dragRow(page, "C", TOP);
          await whenDrawn(page, 1);
          await dragRow(page, "A", TOP);
          const both_dropped = await readOnceDropped(page);
          await carry(page, topPlace, BOTTOM);
          await page.mouse.up();
          const taken_back_and_dropped = await readOnceDropped(page);
          await settleAnswer(page, 0, "accept");
          await whenAsked(page, 2);
          await settleAnswer(page, 1, "accept");
          await whenCopiesGone(page);
          return {
            both_dropped,
            taken_back_and_dropped,
            both_settled: await read(page),
            // eslint-disable-next-line no-undef
            grabbed: await page.evaluate(() => window.grabs.join(" ")),
          };
        }),
    );

    testInEngines(
      test,
      "a copy taken back goes from one end of the rows to the other",
      async ({ browser }) =>
        withRows(browser, "late", async (page) => {
          const topPlace = await readRowCenter(page, "A");
          const readCopy = () =>
            page.evaluate(() => window.readTopmostCopyRect()); // eslint-disable-line no-undef
          await dragRow(page, "B", TOP);
          await whenAsked(page, 1);
          await waitFrames(page, 20);
          const dropped_at = await readCopy();
          await carry(page, topPlace, BOTTOM + 200);
          const taken_back_to = await readCopy();
          await page.mouse.up();
          await waitFrames(page, 20);
          await settleAnswer(page, 0, "accept");
          await whenAsked(page, 2);
          await settleAnswer(page, 1, "accept");
          await whenCopiesGone(page);
          return { dropped_at, taken_back_to, both_settled: await read(page) };
        }),
    );

    testInEngines(
      test,
      "a row gone while its copy waits asks nothing",
      async ({ browser }) =>
        withRows(browser, "", async (page) => {
          await dragRow(page, "C", TOP);
          await whenDrawn(page, 1);
          await dragRow(page, "B", TOP);
          await waitFrames(page, 20);
          await page.evaluate(() => window.removeRow("B")); // eslint-disable-line no-undef
          await settleAnswer(page, 0, "accept");
          await whenCopiesGone(page);
          const first_settled = await readOnceDropped(page);
          await dragRow(page, "A", TOP);
          await whenAsked(page, 2);
          await settleAnswer(page, 1, "accept");
          await whenCopiesGone(page);
          return { first_settled, next_drop: await read(page) };
        }),
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
