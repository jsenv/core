import { chromium } from "playwright";
import { startTestServer } from "./start_test_server.mjs";

export const setupTest = async ({ debug, ...rest }) => {
  const testServer = await startTestServer({
    keepProcessAlive: debug,
    ...rest,
  });
  const browser = await chromium.launch({
    headless: !debug,
    args: [
      // needed because https-localhost fails to trust cert on chrome + linux (ubuntu 20.04)
      "--ignore-certificate-errors",
      // a screenshot must not depend on paint history: see "Screenshots" in .agents/skills/testing/SKILL.md
      "--disable-partial-raster",
      // `--unsafely-treat-insecure-origin-as-secure=https://localhost:3456`,
      // `--user-data-dir=${}`,
    ],
  });
  const page = await launchBrowserPage(browser);

  return { testServer, browser, page };
};

const launchBrowserPage = async (browser) => {
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      console.error(message.text());
    }
  });
  page.on("pageerror", (error) => {
    throw error;
  });
  return page;
};
