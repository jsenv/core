/*
 * A RouteTravel row, pressed through its bar: where the live page stands once
 * the row rests (step 07).
 *
 * Reported twice from an application: a press on › then ‹ inside one glide
 * left the live page one column off the pane its address names, and the frame
 * was blank. The column is the row's at rest (`--navi-route-row-column`) and a
 * movement only overrides it while it travels (`--navi-route-row-travel-column`):
 * at rest nothing of the movement is left — no override, no pictures, no
 * attribute saying the row travels or holds a pane — and the live page stands
 * in the column of the pane its address names, in the frame.
 *
 * Each walk ends on a press made after the row rested: it must move the row,
 * or something of the movement is still standing.
 *
 * A press over a row a finger has flung, while it still snaps: Chrome plays
 * that snap on its compositor and overwrites a travel written meanwhile, so the
 * row is taken from the hand first (takeRowFromHand, snap_left_running.js). It
 * rests on the page pressed, and nothing of the taking is left. Each case says
 * whether the row was taken and still moving at the press: a press landing
 * after the snap tests nothing of it. On a phone, through DevTools' touch
 * emulation: Chromium only.
 */

"jsenv:allocate 120s";

import { snapshotTests } from "@jsenv/snapshot";

import {
  configureBrowserSnapshots,
  createEngineTests,
  openPage,
  startNaviDevServer,
  whenPageAtRest,
} from "../browser_harness.mjs";

const clientHtmlFileUrl = import.meta.resolve("./client/main.html");
// Every /item/:id is served the app's html, as a single page application's
// server does.
const jsenvPluginRouteFallback = () => ({
  name: "route_travel_fallback",
  redirectReference: (reference) => {
    if (reference.isInline || !reference.url.startsWith("file:")) {
      return null;
    }
    const { pathname, search } = new URL(reference.url);
    if (!pathname.includes("/tests/route_travel/client/item/")) {
      return null;
    }
    return `${clientHtmlFileUrl}${search}`;
  },
});

const devServer = await startNaviDevServer({
  plugins: [jsenvPluginRouteFallback()],
});
configureBrowserSnapshots();
const { testInEngines, closeBrowsers } = createEngineTests();

/* eslint-disable no-undef */
const readRow = () => {
  const row = document.querySelector("[data-route-travel-row]");
  const live = row.querySelector(":scope > [data-route-row-live]");
  const panes = [...row.querySelectorAll(":scope > [data-route-row-pane]")];
  const addressId = window.location.pathname.split("/item/")[1];
  const liveColumn = Number(getComputedStyle(live).gridColumnStart);
  // The window is the five pages around the address, clamped at the first:
  // the address's pane is the third, or the first or second near the start.
  const addressPane = panes[Math.min(Number(addressId), 2)];
  const addressPaneColumn = Number(
    getComputedStyle(addressPane).gridColumnStart,
  );
  const rowRect = row.getBoundingClientRect();
  const liveRect = live.getBoundingClientRect();
  const overridden = [
    ...row.querySelectorAll("[style*='--navi-route-row-travel-column']"),
  ].length;
  const movementAttributes = [
    "data-route-row-travelling",
    "data-route-row-held",
    "data-route-row-holding",
    "navi-taken-from-snap",
  ].filter(
    (name) => row.hasAttribute(name) || row.querySelector(`[${name}]`) !== null,
  );
  return {
    address: `/item/${addressId}`,
    counter: document.querySelector("#counter").textContent,
    live_shows: live.textContent.slice(0, "Item 10".length).trim(),
    live_in_the_frame: Math.abs(liveRect.left - rowRect.left) < 1,
    panes: panes.length,
    live_column_is_the_address_pane: liveColumn === addressPaneColumn,
    travel_overrides_left: overridden,
    pictures_left: row.querySelector("[data-route-row-pictures]").children
      .length,
    movement_attributes_left: movementAttributes,
  };
};
/* eslint-enable no-undef */

// The row at rest: the address settled, the page at rest, and nothing of the
// movement left on the row — bounded, so a movement that never ends shows in
// the snapshot instead of hanging the run.
const rowAtRest = async (page) => {
  await whenPageAtRest(page);
  await page
    .waitForFunction(
      () =>
        // eslint-disable-next-line no-undef
        !document.querySelector(
          "[data-route-row-travelling], [navi-taken-from-snap]",
        ),
      null,
      { timeout: 4000 },
    )
    .catch(() => {});
  await page.waitForTimeout(100);
};

// Two presses, the second while the row is still gliding to the first.
const pressTwice = async (browser, first, second) => {
  const { page, errors } = await openPage(
    browser,
    `${devServer.origin}/tests/route_travel/client/item/5`,
    { viewport: { width: 400, height: 700 } },
  );
  try {
    await page.waitForSelector("[data-route-row-live]", { timeout: 0 });
    await rowAtRest(page);
    const at_start = await page.evaluate(readRow);
    await page.click(first);
    await page.waitForTimeout(80);
    await page.click(second);
    await rowAtRest(page);
    const at_rest = await page.evaluate(readRow);
    await page.click("#next");
    await rowAtRest(page);
    const after_one_more_press = await page.evaluate(readRow);
    return { at_start, at_rest, after_one_more_press, errors };
  } finally {
    await page.close();
  }
};

// A finger thrown across the row towards the next page, the way DevTools' touch
// emulation turns a mouse drag into one (as in list_fillers_hold_measured_items):
// pressed, moved faster and faster for nine frames, lifted, and the row flings on
// into its snap. Not awaited: under the emulation, the events are acknowledged
// once the gesture is over.
const flingRowToNext = async (cdp, y) => {
  let x = 340;
  const send = (params) => {
    cdp
      .send("Input.dispatchMouseEvent", { y, button: "left", ...params })
      .catch(() => {});
  };
  send({ type: "mousePressed", x, buttons: 1, clickCount: 1 });
  let move = 0;
  while (move < 9) {
    await wait(16);
    x -= 6 + move * 3;
    send({ type: "mouseMoved", x, buttons: 1 });
    move++;
  }
  await wait(16);
  send({ type: "mouseReleased", x, buttons: 0, clickCount: 1 });
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A fling to the next page, then a press on a link of the bar while the row
// still snaps there. The press is a click dispatched in the page: under the
// emulation, a tap waits for the fling's gesture to be acknowledged, which comes
// as the snap ends, and the press would land on a row at rest. Whether the row
// still moves is read on the frame before the click.
const pressWhileSnapping = async (browser, link) => {
  const { page, errors } = await openPage(
    browser,
    `${devServer.origin}/tests/route_travel/client/item/5`,
    {
      viewport: { width: 400, height: 700 },
      isMobile: true,
      hasTouch: true,
    },
  );
  try {
    await page.waitForSelector("[data-route-row-live]", { timeout: 0 });
    await rowAtRest(page);
    const at_start = await page.evaluate(readRow);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmitTouchEventsForMouse", {
      enabled: true,
      configuration: "mobile",
    });
    /* eslint-disable no-undef */
    await page.evaluate(() => {
      const row = document.querySelector("[data-route-travel-row]");
      window.rowTaken = false;
      new MutationObserver(() => {
        if (row.hasAttribute("navi-taken-from-snap")) {
          window.rowTaken = true;
        }
      }).observe(row, {
        attributes: true,
        attributeFilter: ["navi-taken-from-snap"],
      });
    });
    await flingRowToNext(cdp, 400);
    await wait(100);
    const movingAtThePress = await page.evaluate(
      (selector) =>
        new Promise((resolve) => {
          const row = document.querySelector("[data-route-travel-row]");
          const before = row.scrollLeft;
          requestAnimationFrame(() => {
            const moving = row.scrollLeft !== before;
            document.querySelector(selector).click();
            resolve(moving);
          });
        }),
      link,
    );
    // The press reaches the row through the address, a commit later.
    await page
      .waitForFunction(() => window.rowTaken, null, { timeout: 2000 })
      .catch(() => {});
    await rowAtRest(page);
    const at_rest = await page.evaluate(readRow);
    const taken = await page.evaluate(() => window.rowTaken);
    /* eslint-enable no-undef */
    return {
      at_start,
      row_still_moving_at_the_press: movingAtThePress,
      row_taken_from_the_hand: taken,
      at_rest,
      errors,
    };
  } finally {
    await page.close();
  }
};

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    testInEngines(test, "› then ‹ inside one glide", ({ browser }) =>
      pressTwice(browser, "#next", "#previous"),
    );
    testInEngines(test, "› then › inside one glide", ({ browser }) =>
      pressTwice(browser, "#next", "#next"),
    );
    // The bar already counts the page the snap goes to: ‹ is the page the fling
    // left, and the row turns back to it.
    testInEngines(
      test,
      "‹ pressed while a fling to the next page still snaps",
      ({ browser }) => pressWhileSnapping(browser, "#previous"),
      { engines: ["chromium"] },
    );
    // One page past the one the snap goes to: the row goes on.
    testInEngines(
      test,
      "› pressed while a fling to the next page still snaps",
      ({ browser }) => pressWhileSnapping(browser, "#next"),
      { engines: ["chromium"] },
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
