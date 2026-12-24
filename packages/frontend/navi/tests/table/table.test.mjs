"jsenv:allocate 120s";

/*
 * The table as it is used: seen, scrolled, pressed and typed in.
 *
 * What it holds:
 * - <Tbody rows> has only the rows around the screen in the page, and shows,
 *   numbers and measures them as if they were all there,
 * - the selection and the keyboard reach the rows that are not in the page, a
 *   row holding the focus or an edition stays in it,
 * - a row has the index of its place, whatever comes in, leaves or moves, and a
 *   row after a <Tbody rows> counts the rows left out,
 * - a column is dropped where it is let go of, beside a column that cannot move,
 * - the focus goes where the selection does.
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

const withTable = async (browser, query, fn) => {
  const { page, errors, warnings } = await openPage(
    browser,
    `${devServer.origin}/tests/table/client/main.html?${query}`,
    { viewport: { width: 900, height: 600 } },
  );
  try {
    await page.waitForSelector(".navi_tr");
    await waitFrames(page);
    const report = await fn(page);
    return { ...report, errors, warnings };
  } finally {
    await page.close();
  }
};

const cellOf = (page, name) => page.locator(`[data-value="cell:${name}"]`);

/* eslint-disable no-undef */
const scrollTo = async (page, scrollTop) => {
  await page.evaluate((top) => {
    document.querySelector(".navi_table_root").scrollTop = top;
  }, scrollTop);
  await waitFrames(page);
};

// The row in the middle of the screen, in the page or not before that.
const scrollToRow = async (page, rowNumber) => {
  await page.evaluate((number) => {
    const root = document.querySelector(".navi_table_root");
    const rowHeight = document
      .querySelector("tbody .navi_tr")
      .getBoundingClientRect().height;
    root.scrollTop = number * rowHeight - root.clientHeight / 2;
  }, rowNumber);
  await waitFrames(page);
};

const setRowIds = async (page, rowIds) => {
  await page.evaluate((ids) => window.setRowIds(ids), rowIds);
  await waitFrames(page);
};

const press = async (page, key) => {
  await page.keyboard.press(key);
  await waitFrames(page, 4);
};

// The first and the last row on screen, and the height of the screen with no row
// drawn on it.
const readScreen = (page) =>
  page.evaluate(() => {
    const screen = document
      .querySelector(".navi_table_root")
      .getBoundingClientRect();
    const seen = [];
    for (const row of document.querySelectorAll("tbody .navi_tr")) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom > screen.top + 1 && top < screen.bottom - 1) {
        seen.push(row);
      }
    }
    let blank = 0;
    for (const filler of document.querySelectorAll(".navi_table_filler")) {
      const { top, bottom } = filler.getBoundingClientRect();
      const visibleTop = top > screen.top ? top : screen.top;
      const visibleBottom = bottom < screen.bottom ? bottom : screen.bottom;
      if (visibleBottom - visibleTop > 1) {
        blank += visibleBottom - visibleTop;
      }
    }
    const first = seen[0];
    const last = seen[seen.length - 1];
    return {
      rows: `${first.dataset.rowId} to ${last.dataset.rowId}`,
      blank,
    };
  });

// "id=number", the number being the one drawn in the first column.
const readRowNumbers = (page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll("tbody .navi_tr"), (row) => {
      return `${row.dataset.rowId}=${row.cells[0].innerText.trim()}`;
    }).join(" "),
  );

const readFocus = (page) =>
  page.evaluate(() => {
    const { activeElement } = document;
    const cell = activeElement.closest("[data-value]");
    const screen = document
      .querySelector(".navi_table_root")
      .getBoundingClientRect();
    const { top, bottom } = activeElement.getBoundingClientRect();
    const onScreen = top >= screen.top - 1 && bottom <= screen.bottom + 1;
    return `${activeElement.tagName} ${cell ? cell.dataset.value : ""} ${onScreen ? "on screen" : "off screen"}`;
  });

const readSelection = (page) =>
  page.evaluate(() => {
    const { selection } = window;
    if (selection.length < 5) {
      return selection.join(" ");
    }
    return `${selection.length} cells`;
  });

const readCalls = (page) => page.evaluate(() => window.calls.join(", "));

const readColumns = (page) => page.evaluate(() => window.columnIds.join(" "));
/* eslint-enable no-undef */

const readFocusAndSelection = async (page) => {
  return {
    focus: await readFocus(page),
    selection: await readSelection(page),
  };
};

// Let go of just inside the edge of the target the hand is going to.
const dragColumn = async (page, from, to) => {
  const fromBox = await cellOf(page, `${from}/head`).boundingBox();
  const toBox = await cellOf(page, `${to}/head`).boundingBox();
  const y = fromBox.y + fromBox.height / 2;
  const goingRight = toBox.x > fromBox.x;
  await page.mouse.move(fromBox.x + fromBox.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(
    goingRight ? toBox.x + toBox.width - 2 : toBox.x + 2,
    y,
    {
      steps: 15,
    },
  );
  await waitFrames(page, 4);
  await page.mouse.up();
  await waitFrames(page);
  return readColumns(page);
};

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    testInEngines(
      test,
      "a window of rows shows what all the rows would",
      async ({ browser }) => {
        const scrollTops = [0, 500, 5000, 12345, 1000000, 300];
        const readAlong = (query) =>
          withTable(browser, query, async (page) => {
            const screens = {};
            let mostRowsInPage = 0;
            for (const scrollTop of scrollTops) {
              await scrollTo(page, scrollTop);
              screens[scrollTop] = await readScreen(page);
              const rowsInPage = await page.locator("tbody .navi_tr").count();
              if (rowsInPage > mostRowsInPage) {
                mostRowsInPage = rowsInPage;
              }
            }
            const { height } = await page.locator(".navi_table").boundingBox();
            return { screens, height, mostRowsInPage };
          });
        const [windowed, all] = await Promise.all([
          readAlong("rows=1000"),
          readAlong("rows=1000&all"),
        ]);
        return {
          same_screens:
            JSON.stringify(windowed.screens) === JSON.stringify(all.screens),
          same_height: windowed.height === all.height,
          few_rows_in_page: windowed.mostRowsInPage < 60,
          blank: scrollTops.map((top) => windowed.screens[top].blank).join(" "),
          errors: windowed.errors,
          warnings: windowed.warnings,
        };
      },
    );

    testInEngines(
      test,
      "selection and keyboard reach rows out of the page",
      async ({ browser }) =>
        withTable(browser, "rows=1000", async (page) => {
          await cellOf(page, "b/r4").click();
          await scrollTo(page, 15000);
          const scrolled_away = await readFocusAndSelection(page);
          await press(page, "ArrowDown");
          const arrow_down = await readFocusAndSelection(page);
          await press(page, "Meta+Shift+ArrowDown");
          const extended_to_the_end = await readFocusAndSelection(page);
          await scrollTo(page, 0);
          await cellOf(page, "a/r2").click();
          await scrollToRow(page, 300);
          await cellOf(page, "b/r300").click({ modifiers: ["Shift"] });
          const range_from_a_row_left = await readSelection(page);
          await press(page, "Meta+a");
          const all_selected = await readSelection(page);
          return {
            scrolled_away,
            arrow_down,
            extended_to_the_end,
            range_from_a_row_left,
            all_selected,
          };
        }),
    );

    testInEngines(
      test,
      "an edition goes on out of the screen",
      async ({ browser }) =>
        withTable(browser, "rows=1000", async (page) => {
          await cellOf(page, "b/r3").dblclick();
          await page.keyboard.type("new");
          await scrollTo(page, 20000);
          const scrolled_away = await readFocus(page);
          await press(page, "Enter");
          return { scrolled_away, calls: await readCalls(page) };
        }),
    );

    testInEngines(
      test,
      "rows removed leave the selection, in the page or not",
      async ({ browser }) =>
        withTable(browser, "rows=1000", async (page) => {
          await page.evaluate(() =>
            // eslint-disable-next-line no-undef
            window.setSelection(["cell:a/r2", "cell:a/r3", "cell:a/r900"]),
          );
          await waitFrames(page);
          const rowIds = Array.from({ length: 1000 }, (_, i) => `r${i + 1}`);
          await setRowIds(
            page,
            rowIds.filter((id) => id !== "r3" && id !== "r900"),
          );
          return { selection: await readSelection(page) };
        }),
    );

    testInEngines(
      test,
      "rows are numbered by their place",
      async ({ browser }) => {
        const change = (query) =>
          withTable(browser, query, async (page) => {
            const numbers = { at_first: await readRowNumbers(page) };
            await setRowIds(page, ["r1", "r9", "r2", "r3"]);
            numbers.one_inserted = await readRowNumbers(page);
            await setRowIds(page, ["r3", "r2", "r9", "r1"]);
            numbers.reversed = await readRowNumbers(page);
            await setRowIds(page, ["r2", "r9", "r1"]);
            numbers.first_removed = await readRowNumbers(page);
            // One comes in, one leaves and the others change places at once.
            await setRowIds(page, ["r0", "r1", "r2"]);
            numbers.all_at_once = await readRowNumbers(page);
            await setRowIds(page, []);
            numbers.emptied = await readRowNumbers(page);
            return numbers;
          });
        const [all, windowed, all_with_total, windowed_with_total] =
          await Promise.all([
            change("rows=3&all"),
            change("rows=3"),
            change("rows=3&all&total"),
            change("rows=3&total"),
          ]);
        return { all, windowed, all_with_total, windowed_with_total };
      },
    );

    testInEngines(
      test,
      "a row after a window of rows counts those left out",
      async ({ browser }) =>
        withTable(browser, "rows=200&total", async (page) => {
          const read = async () => {
            const total = page.locator('[data-row-id="total"]');
            return {
              number: (await total.locator("td").first().innerText()).trim(),
              ariaRowIndex: await total.getAttribute("aria-rowindex"),
              ariaRowCount: await page.getAttribute(
                ".navi_table",
                "aria-rowcount",
              ),
              first: await page
                .locator('[data-row-id="r1"] td')
                .first()
                .innerText(),
            };
          };
          const at_first = await read();
          await setRowIds(
            page,
            Array.from({ length: 150 }, (_, i) => `r${i + 1}`),
          );
          const some_removed = await read();
          await cellOf(page, "a/r2").click();
          await press(page, "Meta+ArrowDown");
          return { at_first, some_removed, end: await readFocus(page) };
        }),
    );

    testInEngines(
      test,
      "a resize says which row it is about",
      async ({ browser }) =>
        withTable(browser, "rows=200&total", async (page) => {
          const resize = async (rowId) => {
            const cell = page.locator(`[data-row-id="${rowId}"] td`).first();
            await cell.scrollIntoViewIfNeeded();
            await waitFrames(page);
            const box = await cell.boundingBox();
            const x = box.x + box.width / 2;
            const y = box.y + box.height - 2;
            await page.mouse.move(x, y);
            await waitFrames(page, 2);
            await page.mouse.down();
            await page.mouse.move(x, y + 20, { steps: 5 });
            await page.mouse.up();
            await waitFrames(page);
          };
          await resize("r3");
          await scrollTo(page, 1000000);
          await resize("r199");
          await resize("total");
          return { calls: await readCalls(page) };
        }),
    );

    testInEngines(
      test,
      "a column is dropped where it is let go of",
      async ({ browser }) => {
        const drag = (query) =>
          withTable(browser, query, async (page) => {
            return {
              a_after_c: await dragColumn(page, "a", "c"),
              a_before_b: await dragColumn(page, "a", "b"),
              a_after_b: await dragColumn(page, "a", "b"),
            };
          });
        const [all, windowed] = await Promise.all([
          drag("rows=5&all"),
          drag("rows=1000"),
        ]);
        return { all, windowed };
      },
    );

    testInEngines(
      test,
      "the focus stops where the selection does",
      async ({ browser }) =>
        withTable(browser, "rows=5", async (page) => {
          await cellOf(page, "b/r3").click();
          await press(page, "Meta+Shift+ArrowUp");
          const extended_up = await readFocusAndSelection(page);
          await press(page, "Meta+ArrowUp");
          const moved_up = await readFocus(page);
          return { extended_up, moved_up };
        }),
    );

    testInEngines(
      test,
      "sticky rows stay, and do not cover the focus",
      async ({ browser }) =>
        withTable(browser, "rows=1000&top=2", async (page) => {
          await scrollToRow(page, 260);
          const readTops = () =>
            page.evaluate(() => {
              /* eslint-disable no-undef */
              const sticky = document.querySelector('[data-value="cell:a/r2"]');
              const focused = document.activeElement;
              return {
                stickyOnScreen:
                  sticky.getBoundingClientRect().top >=
                  document
                    .querySelector(".navi_table_root")
                    .getBoundingClientRect().top,
                focusBelowSticky:
                  focused.getBoundingClientRect().top >=
                  sticky.getBoundingClientRect().bottom - 1,
              };
              /* eslint-enable no-undef */
            });
          await cellOf(page, "a/r260").click();
          for (let i = 0; i < 20; i++) {
            await page.keyboard.press("ArrowUp");
          }
          await waitFrames(page);
          return { focus: await readFocus(page), ...(await readTops()) };
        }),
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
