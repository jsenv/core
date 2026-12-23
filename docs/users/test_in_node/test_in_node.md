<!-- TITLE: Test in Node.js -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../test/test.md">&lt; Test</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Test in Node.js
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../build_a_package/build_a_package.md">&gt; Build a package</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This section demonstrates how to write and execute tests in Node.js.  
If you want to execute tests in a browser go to [Test](../test/test.md).

<!-- PLACEHOLDER_START:TOC -->

<details>
  <summary>Table of contents</summary>
  <ul>
    <li>
      <a href="#file-structure">
        File structure
      </a>
    </li>
    <li>
      <a href="#writing-test">
        Writing test
      </a>
    </li>
    <li>
      <a href="#executing-tests">
        Executing tests
      </a>
    </li>
    <li>
      <a href="#executing-a-single-test">
        Executing a single test
      </a>
    </li>
    <li>
      <a href="#features">
        Features
      </a>
        <ul>
          <li>
            <a href="#processenv">
              process.env
            </a>
          </li>
          <li>
            <a href="#command-line-options">
              Command line options
            </a>
          </li>
          <li>
            <a href="#child-process">
              child process
            </a>
          </li>
          <li>
            <a href="#importmap">
              importmap
            </a>
          </li>
          <li>
            <a href="#code-coverage">
              Code coverage
            </a>
          </li>
        </ul>
    </li>
  </ul>
</details>

<!-- PLACEHOLDER_END -->

# File structure

Let's write a test for _sum.mjs_:

```js
export const sum = (a, b) => a + b;
```

_sum.mjs_ is part of the following file structure:

<pre>
project/
  src/
    <strong>sum.mjs</strong>
  package.json
</pre>

In order to test _sum.mjs_ a few files will be needed, the impacts on the file structure are summarized below:

```diff
project/
+ scripts/
+   test.mjs
  src/
    sum.mjs
+   sum.test.mjs
  package.json
```

# Writing test

_sum.test.mjs_:

```js
import { sum } from "./sum.mjs";

const actual = sum(1, 2);
const expect = 3;
if (actual !== expect) {
  throw new Error(`sum(1,2) should return 3, got ${actual}`);
}
```

# Executing tests

_scripts/test.mjs_:

```js
import { executeTestPlan, nodeWorkerThread } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.mjs": {
      node: {
        runtime: nodeWorkerThread(),
      },
    },
  },
});
```

Before executing tests, install dependencies with the following command

```console
npm i --save-dev @jsenv/test
```

Everything is ready, tests can be executed with the following command:

```console
node ./scripts/test.mjs
```

It will display an output similar to the following in the terminal:

```console
------------- 1 execution ready --------------
directory: /Users/you/project/
----------------------------------------------
✔ 1/1 src/sum.test.mjs [64ms]

-------------- 1 execution done --------------
status: all completed
duration: 0.3s (setup: 0.06s, execution: 0.2s, teardown: 0.04s)
----------------------------------------------
```

# Executing a single test

In a real project there would be many test files in the file structure:

```
project/
  src/
    sum.test.mjs
    foo.test.mjs
    bar.test.mjs
    ... and so on ...
```

Each test file can be executed in isolation, independently, directly with the `node` command.

```console
node ./src/sum.test.mjs
```

Each test file can be debugged directly with tools listed in [Node.js debugging guide](https://nodejs.org/en/docs/guides/debugging-getting-started).  
If you don't know which one to choose, VS Code integrated debugger is excellent.

# Features

## process.env

The following code executes test files twice:

- During first execution `process.env.DEMO` is "1"
- During second execution `process.env.DEMO` is "2"

```js
import { executeTestPlan, nodeWorkerThread } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.mjs": {
      node_1: {
        runtime: nodeWorkerThread({
          env: { DEMO: "1" },
        }),
      },
      node_2: {
        runtime: nodeWorkerThread({
          env: { DEMO: "2" },
        }),
      },
    },
  },
});
```

The `env` values are added to the environment of the worker thread (or child process) executing the test file.

If you need to execute a test relying on `process.env` directly with the `node` command, it must be configured accordingly:

```diff
- node ./src/sum.test.mjs
+ DEMO=1 node ./src/sum.test.mjs
```

## Command line options

```js
import { executeTestPlan, nodeWorkerThread } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.mjs": {
      node: {
        runtime: nodeWorkerThread({
          commandLineOptions: ["--no-warnings"],
        }),
      },
    },
  },
});
```

see https://nodejs.org/api/cli.html#options

If you need to execute a test relying on command line options directly with the `node` command, it must be configured accordingly:

```diff
- node ./src/sum.test.mjs
+ node --no-warnings ./src/sum.test.mjs
```

## child process

The examples in this page use `nodeWorkerThread`, which executes each test file in a [worker thread](https://nodejs.org/api/worker_threads.html). There is also `nodeChildProcess`, which has the same API and executes each test file in a child process.

```js
import { executeTestPlan, nodeChildProcess } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.mjs": {
      node: {
        runtime: nodeChildProcess(),
      },
    },
  },
});
```

## importmap

This section demonstrates how to remap imports during test execution. The demo remaps _src/sum.mjs_ to _src/sum_mock.mjs_.

```diff
project/
  scripts/
    test.mjs
  src/
+  sum_mock.mjs
   sum.mjs
   sum.test.mjs
```

_sum_mock.mjs_:

```js
export const sum = () => 42;
```

_scripts/test.mjs_:

```diff
import {
  executeTestPlan,
  nodeWorkerThread,
} from "@jsenv/test"

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.mjs": {
      node: {
-       runtime: nodeWorkerThread(),
+       runtime: nodeWorkerThread({
+         importmap: {
+           imports: {
+              "./src/sum.mjs": "./src/sum_mock.mjs"
+           },
+         },
+       }),
      },
    },
  },
})
```

Executing the code above would output the following

```console
------------- 1 execution ready --------------
directory: /Users/you/project/
----------------------------------------------
✖ 1/1 src/sum.test.mjs [98ms]
--------------- error ----------------
Error: sum(1,2) should return 3, got 42
  at file:///Users/you/project/src/sum.test.mjs:6:9
--------------------------------------

-------------- 1 execution done --------------
status: all failed
duration: 0.4s (setup: 0.06s, execution: 0.3s, teardown: 0.04s)
----------------------------------------------
```

☝️ The test fails because "sum" exported by _sum_mock.mjs_ always returns `42`.

If you need to execute a test relying on importmap directly with the `node` command, it must be configured accordingly:

```diff
- node ./src/sum.test.mjs
+ node --experimental-loader @node-loader/import-maps ./src/sum.test.mjs
```

You'll need to create an importmap file and install [node-loader-importmap](https://github.com/node-loader/node-loader-import-maps)

## Code coverage

Code coverage can be collected while executing test files. The API is the same as for browser tests: pass `coverage: true` to `executeTestPlan`, then use `reportCoverageAsHtml` or `reportCoverageAsJson`; see [code coverage](../test/test.md#code-coverage).

![file js](https://github.com/jsenv/core/assets/443639/2bc5eb1d-c041-4f03-bd19-6a3db1a24883)

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../test/test.md">&lt; Test</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Test in Node.js
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../build_a_package/build_a_package.md">&gt; Build a package</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
