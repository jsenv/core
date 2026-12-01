/*
 * A SlideContainer a finger has flung, asked for another slide while its row
 * still snaps.
 *
 * Chrome plays that snap on its compositor and overwrites a scroll position
 * written meanwhile, so the row is taken from the hand (no scroller for as long
 * as the travel asked for plays, snap_left_running.js) and given back once it
 * rests. It rests on the slide asked for, in the frame, and nothing of the
 * taking or of the travel is left on the box. Each case says whether the row was
 * taken and still moving at the press: a press landing after the snap tests
 * nothing of it.
 *
 * On a phone, through DevTools' touch emulation: Chromium only. The press is a
 * click dispatched in the page: under the emulation, a tap waits for the fling's
 * gesture to be acknowledged, which comes as the snap ends, and the press would
 * land on a row at rest.
 */

"jsenv:allocate 120s";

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

const MOVEMENT_ATTRIBUTES = [
  "navi-taken-from-snap",
  "data-slide-travelling",
  "data-slide-row-shifted",
];

/* eslint-disable no-undef */
const readSlides = (movementAttributes) => {
  const container = document.querySelector("#slides");
  const slides = [...container.querySelectorAll("[data-slide]")];
  const current = slides.find((slide) => slide.hasAttribute("data-current"));
  const containerRect = container.getBoundingClientRect();
  const currentRect = current.getBoundingClientRect();
  return {
    current: current.id,
    current_in_the_frame:
      Math.abs(currentRect.left - containerRect.left) < 1 &&
      Math.abs(currentRect.top - containerRect.top) < 1,
    row_rests_on_it:
      Math.abs(container.scrollLeft - current.offsetLeft) <= 1 &&
      Math.abs(container.scrollTop - current.offsetTop) <= 1,
    movement_attributes_left: movementAttributes.filter((name) =>
      container.hasAttribute(name),
    ),
  };
};
/* eslint-enable no-undef */

// The box at rest: nothing of a movement left on it — bounded, so a movement
// that never ends shows in the snapshot instead of hanging the run — and the
// frames a travel's end takes to be painted.
const slidesAtRest = async (page) => {
  await page
    .waitForFunction(
      (selector) =>
        // eslint-disable-next-line no-undef
        !document.querySelector("#slides").matches(selector),
      MOVEMENT_ATTRIBUTES.map((name) => `[${name}]`).join(", "),
      { timeout: 4000 },
    )
    .catch(() => {});
  await waitFrames(page, 10);
};

// A finger thrown across the box towards the next slide, the way DevTools' touch
// emulation turns a mouse drag into one (as in list_fillers_hold_measured_items):
// pressed, moved faster and faster for nine frames, lifted, and the row flings on
// into its snap. Not awaited: under the emulation, the events are acknowledged
// once the gesture is over.
const flingToNext = async (cdp, y) => {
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

// A fling from the middle slide to the next one, then a press on the button of
// a slide while the row still snaps there.
const pressWhileSnapping = async (browser, button) => {
  const { page, errors } = await openPage(
    browser,
    `${devServer.origin}/tests/slide_container/client/main.html`,
    {
      viewport: { width: 400, height: 700 },
      isMobile: true,
      hasTouch: true,
    },
  );
  try {
    await page.waitForSelector("#slides [data-slide][data-current]", {
      timeout: 0,
    });
    await slidesAtRest(page);
    const at_start = await page.evaluate(readSlides, MOVEMENT_ATTRIBUTES);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setEmitTouchEventsForMouse", {
      enabled: true,
      configuration: "mobile",
    });
    /* eslint-disable no-undef */
    await page.evaluate(() => {
      const container = document.querySelector("#slides");
      window.rowTaken = false;
      new MutationObserver(() => {
        if (container.hasAttribute("navi-taken-from-snap")) {
          window.rowTaken = true;
        }
      }).observe(container, {
        attributes: true,
        attributeFilter: ["navi-taken-from-snap"],
      });
    });
    await flingToNext(cdp, 150);
    await wait(100);
    const pressed = await page.evaluate(
      (selector) =>
        new Promise((resolve) => {
          const container = document.querySelector("#slides");
          const before = container.scrollLeft;
          requestAnimationFrame(() => {
            const moving = container.scrollLeft !== before;
            const currentThen = container.querySelector(
              "[data-slide][data-current]",
            ).id;
            document.querySelector(selector).click();
            resolve({ moving, currentThen });
          });
        }),
      button,
    );
    await page
      .waitForFunction(() => window.rowTaken, null, { timeout: 2000 })
      .catch(() => {});
    /* eslint-enable no-undef */
    await slidesAtRest(page);
    const at_rest = await page.evaluate(readSlides, MOVEMENT_ATTRIBUTES);
    // eslint-disable-next-line no-undef
    const taken = await page.evaluate(() => window.rowTaken);
    return {
      at_start,
      at_the_press: {
        current: pressed.currentThen,
        row_still_moving: pressed.moving,
      },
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
    // The slide the fling left: the row turns back.
    testInEngines(
      test,
      "the slide the fling left, pressed while it still snaps",
      ({ browser }) => pressWhileSnapping(browser, "#to_slide_2"),
      { engines: ["chromium"] },
    );
    // One slide past the one the snap goes to: the row goes on.
    testInEngines(
      test,
      "a slide past the one the snap goes to, pressed while it still snaps",
      ({ browser }) => pressWhileSnapping(browser, "#to_slide_4"),
      { engines: ["chromium"] },
    );
  });
} finally {
  await closeBrowsers();
  devServer.stop();
}
