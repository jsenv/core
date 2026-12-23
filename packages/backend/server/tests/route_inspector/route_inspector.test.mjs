import { writeFileSync } from "@jsenv/filesystem";
import { takeDirectorySnapshot } from "@jsenv/snapshot";
import { chromium } from "playwright";

if (process.platform === "win32") {
  // disable on windows because it would fails due to line endings (CRLF)
  process.exit(0);
}

const snapshotsDirectoryUrl = new URL("./output/screenshots/", import.meta.url);
const directorySnapshot = takeDirectorySnapshot(snapshotsDirectoryUrl);

let debug = false;
const { server } = await import("./route_inspector_start_server.mjs");
const browser = await chromium.launch({
  headless: !debug,
  // a screenshot must not depend on paint history: see "Screenshots" in .agents/skills/testing/SKILL.md
  args: ["--disable-partial-raster"],
});
const page = await browser.newPage();
try {
  await page.goto(`${server.origin}`);
} catch (e) {
  throw new Error(`error while loading page: ${e.stack}`);
}
await page.setViewportSize({ width: 900, height: 900 }); // generate smaller screenshots

let index = 0;
const takeSnapshotsForScenario = async (scenario) => {
  const sceenshotBuffer = await page.screenshot();
  writeFileSync(
    new URL(`./${index}_${scenario}.png`, snapshotsDirectoryUrl),
    sceenshotBuffer,
  );
  index++;
};

await takeSnapshotsForScenario("no_route_matching");
await page.click('a[href="/.internal/route_inspector"]');
// the route list is rendered by a client side script fetching /.internal/routes.json
// without this the screenshot would be taken while the page is still loading
await page.waitForSelector(".route_list");
await takeSnapshotsForScenario("after_click_route_inspector");

if (!debug) {
  await page.close();
  await browser.close();
  await server.stop();
}
directorySnapshot.compare();
