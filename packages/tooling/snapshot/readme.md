# @jsenv/snapshot

[![npm package](https://img.shields.io/npm/v/@jsenv/snapshot.svg?logo=npm&label=package)](https://www.npmjs.com/package/@jsenv/snapshot)

A powerful snapshot testing tool for JavaScript applications.

📸 Create readable, reliable test snapshots  
🔄 Document code behavior with markdown  
📊 Track changes in code output over time  
🧩 Normalize fluctuating values for stable comparisons

## Table of Contents

- [Introduction to Snapshot Testing](#introduction-to-snapshot-testing)
- [Installation](#installation)
- [How `@jsenv/snapshot` Works](#how-jsenvsnapshot-works)
- [API Reference](#api-reference)
  - [snapshotTests](#snapshottests)
  - [snapshotSideEffects](#snapshotsideeffects)
  - [takeFileSnapshot](#takefilesnapshot)
  - [takeDirectorySnapshot](#takedirectorysnapshot)
  - [comparePngFiles](#comparepngfiles)
- [Screenshots](#screenshots)
- [Stable Snapshots Across Environments](#stable-snapshots-across-environments)
- [Advanced Examples](#advanced-examples)
- [Compatibility](#compatibility)
- [Contributing](#contributing)

## Introduction to Snapshot Testing

Snapshot testing is a technique that:

1. Captures the output of code execution into files (snapshots)
2. Validates future code changes by:
   - Reading the existing snapshot
   - Executing the code
   - Generating a new snapshot
   - Comparing the two snapshots and reporting differences

This approach ensures your code continues to behave as expected by verifying its outputs remain consistent over time.

## Installation

```console
npm install --save-dev @jsenv/snapshot
```

## How `@jsenv/snapshot` Works

When running tests:

- **First run**: If no snapshot exists, one will be generated without comparison
- **Subsequent runs**: Snapshots are compared with the following behavior:
  - In CI environments (`process.env.CI` is set): An error is thrown if differences are detected
  - Locally: No error is thrown, allowing you to review changes with tools like git diff

> **Note**: `throwWhenDiff` forces errors even in local environments. It is an option of `snapshotTests` and `snapshotSideEffects`, and the parameter of `compare()` for `takeFileSnapshot` and `takeDirectorySnapshot`.

## API Reference

### snapshotTests

`snapshotTests(testFileUrl, fnRegisteringTests, options)` creates readable markdown snapshots of test executions.

```js
import { snapshotTests } from "@jsenv/snapshot";

const getCircleArea = (circleRadius) => {
  if (isNaN(circleRadius)) {
    throw new TypeError(
      `circleRadius must be a number, received ${circleRadius}`,
    );
  }
  return circleRadius * circleRadius * Math.PI;
};

await snapshotTests(import.meta.url, ({ test }) => {
  test("when radius is 2", () => {
    return getCircleArea(2);
  });

  test("when radius is 10", () => {
    return getCircleArea(10);
  });

  test("when radius is undefined", () => {
    return getCircleArea(undefined);
  });
});
```

Each test gets its own markdown file: its source code, then what it did. For the last one:

````markdown
# [when radius is undefined](../../circle_area.test.js)

```js
return getCircleArea(undefined);
```

```console
TypeError: circleRadius must be a number, received undefined
  at getCircleArea (base/circle_area.test.js:5:11)
  at base/circle_area.test.js:22:12
  at async base/circle_area.test.js:12:1
```
````

See the generated files, starting from their index: [./docs/\_circle_area.test.js/circle_area.test.js.md](./docs/_circle_area.test.js/circle_area.test.js.md)

The options you are most likely to need:

```js
await snapshotTests(import.meta.url, fnRegisteringTests, {
  throwWhenDiff: true, // throw on differences (default: only when process.env.CI is set)
  logEffects: { level: "warn" }, // or false to ignore logs
  filesystemEffects: { textualFilesInline: true }, // or false to ignore files
  filesystemActions: { "**/*.log": "ignore" }, // what to do with files, by pattern
  executionEffects: { catch: false }, // let errors thrown by a test propagate
  png: { maxDiffRatio: 0.0001 }, // how different two screenshots can be
});
```

All of them are documented on the function itself, your editor shows them. What is captured and how it is rendered is described in [./docs/snapshot_tests_behavior.md](./docs/snapshot_tests_behavior.md).

#### Why Use snapshotTests?

- **Assertion-free testing**: Simply call your functions and let the snapshots document their behavior
- **Self-documenting tests**: Markdown files serve as both test validation and documentation
- **Visual change reviews**: Code changes are reflected in snapshots, making reviews easy
- **Side effect tracking**: Automatically captures and documents:
  - Console logs ([example](./docs/_log.test.js/log.test.js.md))
  - Filesystem operations ([example](./docs/_filesystem.test.js/filesystem.test.js.md))

### snapshotSideEffects

`snapshotSideEffects(sourceFileUrl, fn, options)` does the same for a single function, without scenarios. It is synchronous when `fn` is, and returns the captured side effects.

```js
import { snapshotSideEffects } from "@jsenv/snapshot";

snapshotSideEffects(import.meta.url, () => {
  console.log("Hello world");
});
```

### takeFileSnapshot

`takeFileSnapshot(fileUrl, { png })` captures and compares the state of a specific file.

**The file is removed when the snapshot is taken**, so that a file no longer written by your code is reported. `fileSnapshot.restore()` puts it back.

```js
import { writeFileSync } from "node:fs";
import { takeFileSnapshot } from "@jsenv/snapshot";

const fileTxtUrl = new URL("./file.txt", import.meta.url);
const writeFileTxt = (content) => {
  writeFileSync(fileTxtUrl, content);
};

// take snapshot of "./file.txt"
const fileSnapshot = takeFileSnapshot(fileTxtUrl);
writeFileTxt("Hello world");
// compare the state of "./file.txt" with previous version
fileSnapshot.compare();
```

### takeDirectorySnapshot

`takeDirectorySnapshot(directoryUrl, pattern, { png })` captures and compares the state of an entire directory.

**Files are removed when the snapshot is taken**, except those ignored by `pattern`. By default everything is compared but directories starting with a dot. `directorySnapshot.restore()` puts files back.

```js
import { writeFileSync } from "node:fs";
import { takeDirectorySnapshot } from "@jsenv/snapshot";

const directoryUrl = new URL("./dir/", import.meta.url);
const writeManyFiles = () => {
  writeFileSync(new URL("./a.txt", directoryUrl), "a");
  writeFileSync(new URL("./b.txt", directoryUrl), "b");
};

// take snapshot of "./dir/"
const directorySnapshot = takeDirectorySnapshot(directoryUrl);
writeManyFiles();
// compare the state of "./dir/" with previous version
directorySnapshot.compare();
```

```js
// "compare", "compare_presence_only" or "ignore"
takeDirectorySnapshot(directoryUrl, {
  "**/*": "compare",
  "**/*.log": "ignore",
});
```

### comparePngFiles

`comparePngFiles(actualBuffer, expectBuffer, options)` tells whether two png are visually the same. `comparePngFilesDetailed` also returns why they are not, how many pixels differ and, with `createDiff: true`, an image highlighting them.

```js
import { comparePngFilesDetailed } from "@jsenv/snapshot";
import { readFileSync, writeFileSync } from "node:fs";

const { same, diffPixelCount, diffFileContent } = comparePngFilesDetailed(
  readFileSync(new URL("./actual.png", import.meta.url)),
  readFileSync(new URL("./expect.png", import.meta.url)),
  { maxDiffRatio: 0, createDiff: true },
);
if (!same && diffFileContent) {
  console.log(`${diffPixelCount} pixels are different`);
  writeFileSync(new URL("./diff.png", import.meta.url), diffFileContent);
}
```

## Screenshots

Two things to know before keeping screenshots in snapshots:

- Launch Chromium with `--disable-partial-raster`, otherwise the same page gives screenshots a few pixels apart from one run to the next.
- By default two images are the same while at most 0.1% of their pixels differ. On a full page that is enough to miss a word: lower `png.maxDiffRatio` when it matters.

The reasons, measurements and other sources of differences are in [./docs/screenshots.md](./docs/screenshots.md).

## Stable Snapshots Across Environments

To ensure snapshots remain consistent across different machines and CI environments, `@jsenv/snapshot` automatically normalizes fluctuating values:

| Fluctuating Value | Stabilized As                                                  |
| ----------------- | -------------------------------------------------------------- |
| Time durations    | `<X>s` instead of `2.34s`                                      |
| Filesystem paths  | `base/file.js` instead of `/Users/you/project/file.js`         |
| Local servers     | `http://127.0.0.1` instead of `http://localhost:3456`          |
| Process ids       | `(node:<X>)` instead of `(node:12345)` in Node.js warnings     |
| Machine metrics   | `<X>` for values under keys such as `memoryUsage` or `timings` |

Random ids and dates found in a string are not replaced, your test must not return them.

## Advanced Examples

- Testing complex assertion behavior: [@jsenv/assert/tests/array.test.js.md](../assert/tests/_array.test.js/array.test.js.md)
- Testing server-side builds with browser execution: [@jsenv/core/tests/script_type_module_basic.test.mjs](../../../tests/build/basics/script_type_module_basic/_script_type_module_basic.test.mjs/script_type_module_basic.test.mjs.md)

## Compatibility

- Node.js: `^22.22.0 || >=24.11.0`
- Published as ES modules
- Needs no test runner: a test file is executed with `node`

## Contributing

If you encounter unstable snapshots due to fluctuating values not being properly normalized, please open an issue or submit a pull request.
