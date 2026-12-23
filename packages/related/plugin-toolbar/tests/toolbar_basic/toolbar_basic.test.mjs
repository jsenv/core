/*
 * The goal of this file is to:
 * - See the effect of using jsenv dev server on source files
 */

"jsenv:allocate 90s";

import { startDevServer } from "@jsenv/core";
import { launchBrowserPage } from "@jsenv/core/tests/launch_browser_page.js";
import { ensureEmptyDirectory, writeFileSync } from "@jsenv/filesystem";
import { jsenvPluginToolbar } from "@jsenv/plugin-toolbar";
import { takeDirectorySnapshot } from "@jsenv/snapshot";
import { chromium } from "playwright";

const debug = false;
const outputDirectoryUrl = new URL("./output/", import.meta.url);
await ensureEmptyDirectory(new URL("./.jsenv/", import.meta.url));
const devServer = await startDevServer({
  sourcemaps: "none",
  logLevel: "warn",
  serverLogLevel: "warn",
  sourceDirectoryUrl: import.meta.resolve("./client/"),
  outDirectoryUrl: import.meta.resolve("./.jsenv/"),
  keepProcessAlive: false,
  port: 0,
  plugins: [jsenvPluginToolbar()],
});

const browser = await chromium.launch({
  headless: !debug,
  devtools: debug,
  // a screenshot must not depend on paint history: see "Screenshots" in .agents/skills/testing/SKILL.md
  args: ["--disable-partial-raster"],
});
const page = await launchBrowserPage(browser, { pageErrorEffect: "log" });
await page.setViewportSize({ width: 600, height: 300 }); // set a relatively small and predicatble size
const takeScreenshot = async (scenario) => {
  const sceenshotBuffer = await page.screenshot({ animations: "disabled" });
  writeFileSync(
    new URL(`./${scenario}.png`, outputDirectoryUrl),
    sceenshotBuffer,
  );
};

try {
  const directorySnapshot = takeDirectorySnapshot(outputDirectoryUrl);
  await page.goto(`${devServer.origin}/main.html`);
  await page.locator("#jsenv_toolbar_trigger").waitFor();
  await takeScreenshot("0_at_start");
  await page.locator("#jsenv_toolbar_trigger").click();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await takeScreenshot("1_after_click_to_open_toolbar");
  await page
    .frameLocator(`[name="jsenv toolbar"]`)
    .locator("#settings_open_button")
    .click();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await takeScreenshot("2_after_click_to_open_toolbar_settings");
  await page
    .frameLocator(`[name="jsenv toolbar"]`)
    .locator("#settings_close_button")
    .click();
  await takeScreenshot("3_after_click_to_close_toolbar_settings");
  await page
    .frameLocator(`[name="jsenv toolbar"]`)
    .locator("#toolbar_close_button")
    .click();
  await new Promise((resolve) => setTimeout(resolve, 500));
  await takeScreenshot("4_after_click_to_close_toolbar");
  directorySnapshot.compare();
} finally {
  if (!debug) {
    await browser.close();
    devServer.stop(); // required because for some reason the rooms are kept alive
  }
}
