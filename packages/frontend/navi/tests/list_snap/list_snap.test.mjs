/*
 * A list that snaps lands a card on its edge, past its padding, whatever moves
 * it.
 *
 * Asked from an application (2v2's rows of cards), where the app snapped the
 * list with CSS of its own. What only the list can make right:
 * - where a card lands: past the padding, which the list writes on its scroll
 *   box, and where the list itself sends a card;
 * - a fling crossing the items the list does not draw: the browser picks where a
 *   fling ends as the finger lifts, among the places it knows then, and a filler
 *   holds none of its own (the stand-ins in it are what it lands on);
 * - a place asked for while a fling still snaps: Chrome plays that snap on its
 *   compositor and overwrites the position written meanwhile, so the scroll box
 *   is taken from the hand first (snap_left_running.js);
 * - a glide: every step written would be snapped, so snapping is off while it
 *   plays, and back once it has landed.
 *
 * A fling Chrome snaps goes a few cards (three to five here, nine unsnapped),
 * which the window draws ahead already. The cards it crosses without their being
 * drawn are the ones left behind: that is read on the way back.
 *
 * A fling is a finger through DevTools' touch emulation: Chromium only. A press
 * made while the row still snaps is a click dispatched in the page: under the
 * emulation, a tap waits for the fling's gesture to be acknowledged, which comes
 * as the snap ends.
 */

"jsenv:allocate 120s";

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

/* eslint-disable no-undef */
const readRow = (page) => page.evaluate(() => window.readRow());
const whenStill = (page) => page.evaluate(() => window.whenStill());
/* eslint-enable no-undef */

const openRow = async (browser, { phone } = {}) => {
  const { page, errors } = await openPage(
    browser,
    `${devServer.origin}/tests/list_snap/client/main.html`,
    {
      viewport: { width: 400, height: 700 },
      isMobile: phone,
      hasTouch: phone,
    },
  );
  await page.waitForSelector("#row [navi-list-item-real]", { timeout: 0 });
  await whenStill(page);
  let cdp = null;
  if (phone) {
    cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmitTouchEventsForMouse", {
      enabled: true,
      configuration: "mobile",
    });
  }
  return { page, errors, cdp };
};

// A finger thrown along the row, the way DevTools' touch emulation turns a mouse
// drag into one (as in list_fillers_hold_measured_items): pressed, moved faster
// and faster for nine frames (288px), lifted, and the row flings on into its
// snap. Not awaited: under the emulation, the events are acknowledged once the
// gesture is over.
const fling = async (cdp, towards) => {
  const y = 70;
  let x = towards === "end" ? 380 : 20;
  const send = (params) => {
    cdp
      .send("Input.dispatchMouseEvent", { y, button: "left", ...params })
      .catch(() => {});
  };
  send({ type: "mousePressed", x, buttons: 1, clickCount: 1 });
  let move = 0;
  while (move < 9) {
    await wait(16);
    const distance = 6 + move * 6.5;
    x = towards === "end" ? x - distance : x + distance;
    send({ type: "mouseMoved", x, buttons: 1 });
    move++;
  }
  await wait(16);
  send({ type: "mouseReleased", x, buttons: 0, clickCount: 1 });
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Where a fling left the row, against where it stood before.
const flingAndLand = async (page, cdp, towards) => {
  const before = await readRow(page);
  await fling(cdp, towards);
  await wait(100);
  await whenStill(page);
  const after = await readRow(page);
  return {
    landing: {
      moved_that_way:
        towards === "end"
          ? after.scrollLeft > before.scrollLeft
          : after.scrollLeft < before.scrollLeft,
      a_card_at_the_padding: after.edgeAtThePadding,
      attributes_left: after.attributesLeft,
    },
    landedOnACardNotDrawnBefore: !before.drawn.includes(after.edgeIndex),
  };
};

try {
  await snapshotTests(import.meta.url, ({ test }) => {
    testInEngines(
      test,
      "three flings along the row, then one back",
      async ({ browser }) => {
        const { page, errors, cdp } = await openRow(browser, { phone: true });
        try {
          const atStart = await readRow(page);
          const ahead = [];
          let index = 0;
          while (index < 3) {
            const { landing } = await flingAndLand(page, cdp, "end");
            ahead.push(landing);
            index++;
          }
          const back = await flingAndLand(page, cdp, "start");
          return {
            at_start: {
              a_card_at_the_padding: atStart.edgeAtThePadding,
              fillers_hold_stand_ins: atStart.standIns > 0,
            },
            ahead,
            back: {
              ...back.landing,
              landed_on_a_card_not_drawn_before_it:
                back.landedOnACardNotDrawnBefore,
            },
            errors,
          };
        } finally {
          await page.close();
        }
      },
      { engines: ["chromium"] },
    );
    testInEngines(
      test,
      "a card asked for while a fling still snaps",
      async ({ browser }) => {
        const { page, errors, cdp } = await openRow(browser, { phone: true });
        try {
          /* eslint-disable no-undef */
          await page.evaluate(() => window.watchTaken());
          await fling(cdp, "end");
          await wait(100);
          const movingAtThePress = await page.evaluate(() =>
            window.pressOnTheNextFrame("#to_card_30"),
          );
          await page
            .waitForFunction(() => window.rowTaken, null, { timeout: 2000 })
            .catch(() => {});
          await whenStill(page);
          const taken = await page.evaluate(() => window.rowTaken);
          /* eslint-enable no-undef */
          const atRest = await readRow(page);
          return {
            row_still_moving_at_the_press: movingAtThePress,
            row_taken_from_the_hand: taken,
            at_rest: {
              card_at_the_padding: atRest.edgeAtThePadding
                ? atRest.edgeIndex
                : null,
              attributes_left: atRest.attributesLeft,
            },
            errors,
          };
        } finally {
          await page.close();
        }
      },
      { engines: ["chromium"] },
    );
    testInEngines(test, "a glide to a card", async ({ browser }) => {
      const { page, errors } = await openRow(browser);
      try {
        await page.click("#glide_to_card_40");
        await wait(100);
        await whenStill(page);
        const atRest = await readRow(page);
        return {
          card_at_the_padding: atRest.edgeAtThePadding
            ? atRest.edgeIndex
            : null,
          attributes_left: atRest.attributesLeft,
          errors,
        };
      } finally {
        await page.close();
      }
    });
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
