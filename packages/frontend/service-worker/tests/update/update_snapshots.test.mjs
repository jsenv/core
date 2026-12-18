"jsenv:allocate 90s";
"jsenv:lock service-worker";

import { fetchUrl } from "@jsenv/fetch";
import { ensureEmptyDirectory, writeFileSync } from "@jsenv/filesystem";
import { createTaskLog } from "@jsenv/humanize";
import { takeDirectorySnapshot } from "@jsenv/snapshot";
import { chromium } from "playwright";

if (process.env.CI) {
  // https certificate not trusted on CI, see https://github.com/jsenv/https-local/issues/9
  process.exit(0);
}

const { buildServer } = await import("./update_build_server.mjs");
const snapshotDirectoryUrl = new URL("./snapshots/html/", import.meta.url);
const screenshotDirectoryUrl = new URL("./snapshots/screen/", import.meta.url);
const debug = false;
const test = async () => {
  const browser = await chromium.launch({
    headless: !debug, // needed because https-localhost fails to trust cert on chrome + linux (ubuntu 20.04)
    args: [
      "--ignore-certificate-errors",
      // with partial raster a repaint keeps pixels of earlier frames around
      // what changed: anti-aliasing then depends on which transient states got
      // painted, and a screenshot can differ by a few pixels between runs
      "--disable-partial-raster",
    ],
  });
  try {
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const openPage = async (url) => {
      const page = await context.newPage();
      await page.setViewportSize({ width: 640, height: 480 }); // set a relatively small and predicatble size
      page.on("console", (message) => {
        if (message.type() === "error") {
          console.error(message.text());
        }
      });
      page.on("pageerror", (error) => {
        throw error;
      });
      await page.goto(url);
      return page;
    };
    const buildStory = async (animalName) => {
      await fetchUrl(`${buildServer.origin}/update_animal_to_${animalName}`, {
        ignoreHttpsError: true,
      });
    };
    let snapshotCount = 0;
    const takeSnapshots = async ([pageA, pageB], name) => {
      name = `${snapshotCount}_${name}`;
      snapshotCount++;
      const task = createTaskLog(`snapshoting "${name}" on chromium`, {
        disabled: process.env.CI || process.env.JSENV,
      });
      await takeSnapshot(pageA, `a/${name}`);
      await takeSnapshot(pageB, `b/${name}`);
      task.done();
    };
    const takeSnapshot = async (page, name) => {
      const uiLocator = await page.locator("#ui");
      if (!process.env.CI) {
        const uiScreenshotBuffer = await uiLocator.screenshot();
        writeFileSync(
          new URL(`${name}.png`, screenshotDirectoryUrl),
          uiScreenshotBuffer,
        );
      }
      const uiHtml = await page.evaluate(
        /* eslint-disable no-undef */
        async () => {
          return document
            .querySelector("#ui")
            .outerHTML.replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, `"`)
            .replace(/&#039;/g, `'`)
            .replace(/src="blob:https.*?"/, `src="blob:replaced_for_snapshot"`);
        },
        /* eslint-enable no-undef */
      );
      writeFileSync(new URL(`${name}.html`, snapshotDirectoryUrl), uiHtml);
    };

    const htmlUrl = `${buildServer.origin}/main.html`;
    const pageA = await openPage(htmlUrl);
    const pageB = await openPage(htmlUrl);

    const waitForPagesReady = async () => {
      const pageAReadyPromise = pageA.evaluate(
        /* eslint-disable no-undef */
        () => window.readyPromise,
        /* eslint-enable no-undef */
      );
      const pageBReadyPromise = pageB.evaluate(
        /* eslint-disable no-undef */
        () => window.readyPromise,
        /* eslint-enable no-undef */
      );
      await Promise.all([pageAReadyPromise, pageBReadyPromise]);
    };
    // sw.js holds "installing" and "activating" until page A resolves them:
    // a step waits for what the pages show, never for a duration, so each
    // snapshot is taken in the state it is named after
    const waitForPages = async (pages, selector) => {
      await Promise.all(pages.map((page) => page.locator(selector).waitFor()));
    };
    const click = async (page, selector) => {
      await page.locator(selector).click();
    };
    const findUpdate = async (name) => {
      await buildStory(name);
      await click(pageA, "#update_check_button");
      await waitForPages([pageA, pageB], "#update_installing");
      await takeSnapshots([pageA, pageB], `${name}_installing`);
      await click(pageA, "#update_resolve_install");
      await waitForPages([pageA, pageB], "#update_installed");
      await takeSnapshots([pageA, pageB], `${name}_found`);
    };
    let hotReplaceCount = 0;
    const hotReplace = async (name) => {
      await click(pageA, "#update_now_button");
      await waitForPages([pageA, pageB], "#update_activating");
      // the activating worker controls the pages from the start of its
      // activation; its name is shown once it answers "inspect"
      await waitForPages([pageA, pageB], `#controller:text-is("${name}")`);
      await takeSnapshots([pageA, pageB], `${name}_activating`);
      await click(pageA, "#update_resolve_activate");
      await waitForPages([pageA, pageB], "#update_activated");
      hotReplaceCount++;
      await waitForPages(
        [pageA, pageB],
        `img[data-hot-replaced="${hotReplaceCount}"]`,
      );
      await takeSnapshots([pageA, pageB], `${name}_after_hot_replace`);
    };

    await waitForPagesReady();
    await takeSnapshots([pageA, pageB], "after_load");
    await click(pageA, "#register");
    // page B knows nothing of the registration until the worker claims it
    await waitForPages([pageA], "#installing");
    await takeSnapshots([pageA, pageB], "dog_installing");
    await click(pageA, "#resolve_install");
    await waitForPages([pageA], "#activating");
    await takeSnapshots([pageA, pageB], "dog_activating");
    await click(pageA, "#resolve_activate");
    await waitForPages([pageA, pageB], "#activated");
    await waitForPages([pageA, pageB], `#controller:text-is("dog")`);
    await takeSnapshots([pageA, pageB], "dog_activated");
    await Promise.all([pageA.reload(), pageB.reload()]);
    await waitForPagesReady();
    await waitForPages([pageA, pageB], "#activated");
    await waitForPages([pageA, pageB], `#controller:text-is("dog")`);
    await takeSnapshots([pageA, pageB], "dog_after_reload");

    await findUpdate("cat");
    await click(pageA, "#update_by_restart_button");
    await waitForPages([pageA, pageB], "#update_activating");
    await waitForPages([pageA, pageB], `#controller:text-is("cat")`);
    await takeSnapshots([pageA, pageB], "cat_activating");
    const pageAReloadPromise = pageA.waitForNavigation();
    const pageBReloadPromise = pageB.waitForNavigation();
    await click(pageA, "#update_resolve_activate");
    await pageAReloadPromise;
    await pageBReloadPromise;
    await waitForPagesReady();
    await waitForPages([pageA, pageB], "#activated");
    await waitForPages([pageA, pageB], `#controller:text-is("cat")`);
    await takeSnapshots([pageA, pageB], "cat_after_reload");

    await click(pageA, "#image_hot_update");
    await click(pageB, "#image_hot_update");
    await findUpdate("horse");
    await hotReplace("horse");
    await findUpdate("bear");
    await hotReplace("bear");
    // ensure going back to horse is possible
    await findUpdate("horse");
    await hotReplace("horse");
  } finally {
    browser.close();
  }
};

try {
  const directorySnapshot = takeDirectorySnapshot(snapshotDirectoryUrl);
  if (!process.env.CI) {
    await ensureEmptyDirectory(screenshotDirectoryUrl);
  }
  await test();
  directorySnapshot.compare();
} finally {
  if (!debug) {
    buildServer.stop();
  }
}
