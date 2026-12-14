/*
 * Logs the size of the files in dist/
 *
 * npm run build:file_size
 */

import { generateFileSizeReport, gzip, raw } from "@jsenv/file-size-impact";

const dist = {
  "./dist/**/*.html": true,
  "./dist/**/*.js": true,
  "./dist/**/*.svg": true,
  "./dist/**/*.png": true,
  "./dist/**/*.jpg": true,
  "./dist/**/*.css": true,
};

export const fileSizeReport = await generateFileSizeReport({
  log: process.argv.includes("--log"),
  rootDirectoryUrl: new URL("../../", import.meta.url),
  transformations: { raw, gzip },
  trackingConfig: { dist },
  manifestConfig: {
    "./dist/**/asset-manifest.json": true,
  },
});
