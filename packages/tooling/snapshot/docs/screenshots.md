# Screenshots in snapshots

A screenshot kept in a snapshot is worth something if two things hold: the same
page always gives the same pixels, and a page that changed is reported. The
first depends on how the screenshot is taken, the second on how much difference
the comparison accepts.

## Taking a screenshot that does not change on its own

**Launch Chromium with `--disable-partial-raster`.** Without it a repaint only
redraws the tiles around what changed and keeps the pixels of earlier frames.
Anti-aliasing at the edge of a repainted region then depends on which transient
states got painted, so on timing: the same DOM gives screenshots a few pixels
apart from one run to the next.

```js
import { snapshotTests } from "@jsenv/snapshot";
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";

await snapshotTests(import.meta.url, ({ test }) => {
  test("home page", async () => {
    const browser = await chromium.launch({
      args: ["--disable-partial-raster"],
    });
    try {
      const page = await browser.newPage();
      await page.goto("http://localhost:3000");
      writeFileSync(
        new URL("./home.png", import.meta.url),
        await page.screenshot({ animations: "disabled" }),
      );
    } finally {
      await browser.close();
    }
  });
});
```

The flag is Chromium's alone: when a launch is shared by several engines, pass
it to chromium only.

It does not cover the rest of what makes a page differ:

- **The page is not at rest**: wait for what it loads (data, images,
  `document.fonts.ready`) rather than for a time.
- **Something moves**: `animations: "disabled"` stops css animations and
  transitions, not what a script animates.
- **An other machine**: fonts and their rendering depend on the operating
  system, no flag makes macOS and Linux agree. Generate the screenshots on one
  system, or compare only their presence on the others:
  `filesystemActions: { "**/*.png": process.env.CI ? "compare_presence_only" : "compare" }`.

## What the comparison accepts

Two png are compared pixel by pixel, not byte by byte. Those considered the same
leave no trace: **the previous file is written back**, so `git diff` stays empty.
That is what keeps a few pixels of noise out of a diff, and it also means that a
change below the tolerance is seen by nobody.

The tolerance is set with `png`, accepted by `snapshotTests`,
`snapshotSideEffects`, `takeFileSnapshot` and `takeDirectorySnapshot`. Its
options are documented on `comparePngFilesDetailed` in
[compare_png_files.js](../src/compare_png_files.js).

**`maxDiffRatio` is a ratio of the whole image**, so the larger the screenshot,
the larger the change it lets through. Measured on a 1280x720 page holding a
title, a paragraph and a button:

| Change                  | Pixels | Ratio  | With the default (`0.001`) |
| ----------------------- | ------ | ------ | -------------------------- |
| Button label            | 139    | 0.015% | accepted                   |
| Title text              | 1066   | 0.116% | reported                   |
| Paragraph text          | 1412   | 0.153% | reported                   |
| Button from blue to red | 2084   | 0.226% | reported                   |
| Button removed          | 2092   | 0.227% | reported                   |

Screenshots taken as described above differ by a handful of pixels (15 at worst
over 114 screenshots of this repository, a ratio of `0.000025`). The default leaves room
for more than that; a test where a word matters should lower it:

```js
await snapshotTests(import.meta.url, fnRegisteringTests, {
  png: { maxDiffRatio: 0.0001 },
});
```

Taking a screenshot of the element under test (`locator.screenshot()`) rather
than of the page has the same effect: what changes is a larger part of the image.

With `"compare_presence_only"` nothing is compared, so nothing is written back
either: the file on disk is rewritten by every run, noise included.
