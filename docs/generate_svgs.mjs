import { replaceFluctuatingValues } from "@jsenv/snapshot";
import { recordCommandToSvg } from "@jsenv/terminal-recorder";
import { writeFileSync } from "node:fs";

const generateTerminalOutputSvg = async (
  scriptRelativeUrl,
  svgRelativeUrl,
  svgOptions,
) => {
  const command = `node ${scriptRelativeUrl}`;
  console.log(`executing ${command}`);
  let svg = await recordCommandToSvg(
    command,
    { cwd: new URL("./", import.meta.url).href },
    svgOptions,
  );
  const svgFileUrl = new URL(svgRelativeUrl, import.meta.url);
  svg = replaceFluctuatingValues(svg, {
    fileUrl: svgFileUrl,
    rootDirectoryUrl: new URL("./", import.meta.url),
  });
  writeFileSync(svgFileUrl, svg);
  console.log(`-> ${svgRelativeUrl}`);
};

await generateTerminalOutputSvg(
  "./users/build/demo/build.mjs",
  "./users/build/build_terminal.svg",
  // as wide as its longest line, which does not fit in the default width
  { width: "auto" },
);
await generateTerminalOutputSvg(
  "./users/test/demo/test.mjs",
  "./users/test/test_terminal.svg",
);
await generateTerminalOutputSvg(
  "./users/test/demo/test_many_browser.mjs",
  "./users/test/test_many_browser_terminal.svg",
);
