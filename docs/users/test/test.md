<!-- TITLE: Test -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../plugins/plugins.md">&lt; Plugins</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Test
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../test_in_node/test_in_node.md">&gt; Test in Node.js</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This page documents how jsenv can be used to write and execute tests in a web browser. For Node.js testing, refer to [Test in Node.js](../test_in_node/test_in_node.md).

Key features of jsenv tests:

- [debugging a test file is identical to debugging a source file](#executing-a-single-test).
- Test execution is standard making it easy to switch between source and test files.
- [Isolated environment](#isolated-environment); each test file runs in a dedicated runtime.
- Test files can be executed in [Chromium, Firefox and WebKit](#execute-on-more-browsers)
- [Smart parallelism](#parallelism)
- [Human friendly logs](../../../packages/related/test/tests/test_plan_execution/logs/browser/output/console.spec.html.gif): Dynamic, colorful and easy to read.

<!-- PLACEHOLDER_START:TOC_INLINE -->

# Table of contents

<ol>
  <li>
    <a href="#usage">
      Usage
    </a>
      <ul>
        <li>
          <a href="#project-file-structure">
            Project file structure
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
      </ul>
  </li>
  <li>
    <a href="#assertions">
      Assertions
    </a>
  </li>
  <li>
    <a href="#features">
      Features
    </a>
      <ul>
        <li>
          <a href="#web-server-autostart">
            Web server autostart
          </a>
        </li>
        <li>
          <a href="#execute-on-more-browsers">
            Execute on more browsers
          </a>
        </li>
        <li>
          <a href="#isolated-environment">
            Isolated environment
          </a>
        </li>
        <li>
          <a href="#parallelism">
            Parallelism
          </a>
        </li>
        <li>
          <a href="#allocated-time-per-test">
            Allocated time per test
          </a>
        </li>
        <li>
          <a href="#code-coverage">
            Code coverage
          </a>
        </li>
        <li>
          <a href="#keep-browser-opened">
            Keep browser opened
          </a>
        </li>
        <li>
          <a href="#configuring-runtime">
            Configuring runtime
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#scheduling">
      Scheduling
    </a>
      <ul>
        <li>
          <a href="#locking-a-shared-resource">
            Locking a shared resource
          </a>
        </li>
        <li>
          <a href="#parallelmaxheavy">
            parallel.maxHeavy
          </a>
        </li>
        <li>
          <a href="#parallelmaxahead">
            parallel.maxAhead
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#javascript-api">
      JavaScript API
    </a>
      <ul>
        <li>
          <a href="#testplanresult">
            testPlanResult
          </a>
        </li>
      </ul>
  </li>
</ol>

<!-- PLACEHOLDER_END -->

# Usage

This section demonstrates how to write and execute tests for a source file using jsenv.

## Project file structure

<pre>
project/
  src/
    <strong>sum.js</strong>
    index.html
  package.json
</pre>

Let's write a test for _sum.js_:

```js
export const sum = (a, b) => a + b;
```

To test sum.js, the following files are needed:

```diff
project/
+ scripts/
+   dev.mjs
+   test.mjs
  src/
    sum.js
+   sum.test.html
    index.html
  package.json
```

## Writing test

_src/sum.test.html_

```html
<!doctype html>
<html>
  <head>
    <title>Title</title>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
  </head>

  <body>
    <script type="module">
      import { sum } from "./sum.js";

      const actual = sum(1, 2);
      const expect = 3;
      if (actual !== expect) {
        throw new Error(`sum(1,2) should return 3, got ${actual}`);
      }
    </script>
  </body>
</html>
```

## Executing tests

_scripts/dev.mjs_: Start a web server, will be used to execute _sum.test.html_ in a browser.

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  port: 3456,
});
```

_scripts/test.mjs_: Execute test file(s).

```js
import { executeTestPlan, chromium } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
});
```

Before executing test, install dependencies:

```console
npm i --save-dev @jsenv/core
npm i --save-dev @jsenv/test
npm i --save-dev @playwright/browser-chromium
```

☝️ [playwright](https://github.com/microsoft/playwright)<sup>↗</sup> is used by `@jsenv/test` to start a web browser (Chromium).

Run the tests with the following command:

```console
node ./scripts/test.mjs
```

The terminal will display the following output:

![test](./test_terminal.svg)

## Executing a single test

In a real project there may be many test files:

```
project/
  src/
    sum.test.html
    foo.test.html
    bar.test.html
    ... and so on ...
```

Each test file can be executed in isolation, directly in the browser:

![Title 2023-05-10 14-21-49](https://github.com/jsenv/core/assets/443639/81e27d23-4c82-482b-8124-6e63a9e08dfb)

The page is blank because _sum.test.html_ execution completed without error and without rendering anything. Some tests may render UI, but that's not the case here.

Debugging test execution can be done using browser dev tools:

![Title 2023-05-10 14-18-33](https://github.com/jsenv/core/assets/443639/6be90afb-9092-452a-87b3-fc9eba240bfd)

# Assertions

The example above compares actual and expect without an assertion library. In practice, tests often use assertion libraries. Below is an example using [@jsenv/assert](../../../packages/tooling/assert). Note that any assertion library can be used.

```diff
+ import { assert } from "@jsenv/assert";
import { sum } from "./sum.js";

const actual = sum(1, 2);
const expect = 3;
- if (actual !== expect) {
-   throw new Error(`sum(1,2) should return 3, got ${actual}`);
- }
+ assert({ actual, expect });
```

# Features

## Web server autostart

Your web server is automatically started if needed. This is done using the `webServer` parameter.

If a server is already running at `webServer.origin`, tests are executed using that server.

If no server is running at `webServer.origin`:

1. `webServer.moduleUrl` or `webServer.command` is executed in a separate process.
2. The code waits for the server to start. If it doesn't start within 5 seconds, an error is thrown.
3. Tests are executed using the server started in step 1.
4. After tests complete, the server is stopped by killing the process.

## Execute on more browsers

```js
import { executeTestPlan, chromium, firefox, webkit } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium(),
      },
      firefox: {
        runtime: firefox(),
      },
      webkit: {
        runtime: webkit(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
});
```

Before executing tests, install Firefox and Webkit dependencies:

```console
npm i --save-dev @playwright/browser-firefox
npm i --save-dev @playwright/browser-webkit
```

The terminal output:

![test_more](./test_many_browser_terminal.svg)

## Isolated environment

Each test is executed in a browser tab using one instance of the browser.

For further isolation, you can dedicate a browser instance per test by using `chromiumIsolatedTab` instead of `chromium`. The same applies to Firefox and WebKit with `firefoxIsolatedTab` and `webkitIsolatedTab`.

```js
import { executeTestPlan, chromiumIsolatedTab } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromiumIsolatedTab(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
});
```

## Parallelism

Executions are started one after another without waiting for the previous one to finish. Parallelism can be configured using the `parallel` parameter.

```js
import { executeTestPlan, chromium } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  parallel: {
    max: "50%",
    maxCpu: "50%",
    maxMemory: "50%",
  },
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
});
```

### parallel.max

Controls the maximum number of parallel executions.

| max | Max executions in parallel            |
| --- | ------------------------------------- |
| 1   | Only one (disable parallelism)        |
| 5   | 5                                     |
| 80% | 80% of cores available on the machine |

The default value is 80%: For a machine with 10 processors, up to 8 executions can run in parallel.

Parallelism can also be disabled with `parallel: false` which is equivalent to `parallel: { max: 1 }`.

### parallel.maxCpu

Prevents new executions from starting if CPU usage is too high

The default value is 80%. New executions will start as long as CPU usage is below 80% of the total available CPU.

### parallel.maxMemory

Prevents new executions from starting if memory usage is too high.

The default value is 50%. New executions will start as long as memory usage is below 50% of the total available memory.

In a project with many test files, or with test files that cannot run at the same time, see also [Scheduling](#scheduling).

## Allocated time per test

Each test file is given 30s to execute.
If this duration is exceeded, the browser tab is closed, and the execution is marked as failed.

A file needing more than that says so itself:

```js
"jsenv:allocate 90s";
```

Durations are written as `500ms`, `90s` or `2m`. The declaration is a **directive**: it belongs to the directive prologue, at the top of the file, before the imports — comments may precede it. A `jsenv:` directive jsenv cannot read makes the run fail immediately, naming the file: nothing else would report a typo, and the file would silently fall back to the default duration.

A file allocated more time than the default is also treated as a heavy execution: it is counted against [parallel.maxHeavy](#parallelmaxheavy). What a file allocates is a budget, not a duration; it says nothing about when it is worth starting it, which is measured instead (see [parallel.maxAhead](#parallelmaxahead)).

When the duration is computed rather than fixed, ask for it from the file instead:

```js
import { requestAllocatedMs } from "@jsenv/test";

requestAllocatedMs(process.platform === "win32" ? 120_000 : 60_000);
```

This works in Node.js and in a browser; the sooner it is called, the sooner the runner knows.

The duration can also be set from the test plan, which is the right place when it depends on the plan rather than on the file:

```js
import { executeTestPlan, chromium } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium(),
        allocatedMs: 60_000,
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
});
```

When several of them apply to one execution, the largest duration wins.

## Code coverage

You can generate HTML files showing code coverage for test executions:

![file js](./file.js.png)

The coverage above was generated by the following code:

```js
import { executeTestPlan, chromium, reportCoverageAsHtml } from "@jsenv/test";

const testPlanResult = await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
  coverage: true,
});

reportCoverageAsHtml(testPlanResult, import.meta.resolve("./coverage/"));
```

### Coverage json

Coverage can also be written to a JSON file.

```js
import { executeTestPlan, chromium, reportCoverageAsJson } from "@jsenv/test";

const testPlanResult = await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
  coverage: true,
});

reportCoverageAsJson(testPlanResult, import.meta.resolve("./coverage.json"));
```

This JSON file can be used with other tools, such as https://github.com/codecov/codecov-action.

### Coverage from multiple browsers

Let's say we want to get code coverage for a file where code behaves differently depending on the browser, _many.js_:

```js
if (window.navigator.userAgent.includes("Firefox")) {
  console.log("firefox");
} else if (window.navigator.userAgent.includes("Chrome")) {
  console.log("chrome");
} else if (window.navigator.userAgent.includes("AppleWebKit")) {
  console.log("webkit");
} else {
  console.log("other");
}
```

The file is executed by the following HTML file, _many.test.html_:

```html
<!doctype html>
<html>
  <head>
    <title>Title</title>
  </head>

  <body>
    <script type="module">
      import "./many.js";
    </script>
  </body>
</html>
```

Execute the HTML file in Chromium, Firefox, and WebKit, and generate the coverage:

```js
import {
  executeTestPlan,
  chromium,
  firefox,
  webkit,
  reportCoverageAsHtml,
} from "@jsenv/test";

const testPlanResult = await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./client/**/many.test.html": {
      chromium: {
        runtime: chromium(),
      },
      firefox: {
        runtime: firefox(),
      },
      webkit: {
        runtime: webkit(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../client/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
  coverage: true,
});

reportCoverageAsHtml(testPlanResult, import.meta.resolve("./coverage/"));
```

The resulting coverage:

![many js](./many.js.png)

And the following warnings in the console:

```console
Coverage conflict on "./client/many.js", found two coverage that cannot be merged together: v8 and istanbul. The istanbul coverage will be ignored.
--- details ---
This happens when a file is executed on a runtime using v8 coverage (node or chromium) and on runtime using istanbul coverage (firefox or webkit)
--- suggestion ---
disable this warning with coverage.v8ConflictWarning: false
--- suggestion 2 ---
force coverage using istanbul with coverage.methodForBrowsers: "istanbul"
```

At this point, either disable the warning with `coverage: { v8ConflictWarning: false }` or force Chromium coverage to be collected using "istanbul":

```js
coverage: {
  methodForBrowsers: "istanbul";
}
```

![many_istanbul js](./many_istanbul.js.png)

## Keep browser opened

During test executions browsers are opened in headless mode, and once all tests are executed all browsers are closed.  
It's possible to display browsers and keep them open using `keepRunning: true`:

```diff
import { executeTestPlan, chromium } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium(),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
+ keepRunning: true,
});
```

In that case execution timeouts are disabled.

## Configuring runtime

The following code forwards custom launch options to playwright

```js
import { executeTestPlan, chromium } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.html": {
      chromium: {
        runtime: chromium({
          playwrightLaunchOptions: {
            ignoreDefaultArgs: ["--mute-audio"],
          },
        }),
      },
    },
  },
  webServer: {
    origin: "http://localhost:3456",
    rootDirectoryUrl: import.meta.resolve("../src/"),
    moduleUrl: import.meta.resolve("./dev.mjs"),
  },
});
```

See https://playwright.dev/docs/api/class-browsertype#browser-type-launch

# Scheduling

This section is about projects with many test files: which one starts when, and which ones must not run together.

## Locking a shared resource

Two test files sometimes cannot run at the same time: they bind the same port, drive the same daemon, write the same directory. The file declares what it takes:

```js
"jsenv:lock server-port";
```

Executions locking the same resource run one after another; the rest of the plan keeps running in parallel around them. One directive per resource.

This is a **directive**, not a function call: jsenv reads it without executing the file. It has to be, because a lock must be known before the execution starts — a file that had to run to say what it takes would already be holding it.

The same can be declared from the test plan, for files that cannot be edited. Both are merged.

```js
import { executeTestPlan, nodeWorkerThread } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  testPlan: {
    "./src/**/*.test.mjs": {
      node: {
        runtime: nodeWorkerThread(),
        locks: ["server-port"],
      },
    },
  },
});
```

## parallel.maxHeavy

An execution allocated more time than the others is a heavy one; `maxHeavy` limits how many of them run at the same time.

| maxHeavy | Max heavy executions in parallel |
| -------- | -------------------------------- |
| 1        | Only one                         |
| 3        | 3                                |
| 75%      | 75% of `parallel.max`            |

The default value is 75%: on a machine running 8 executions in parallel, up to 6 of them can be heavy ones, and the 2 remaining slots stay available for short executions. Heavy executions are the ones that launch browsers, build projects or start servers; letting them take every slot makes them compete for cpu and memory, and `maxCpu`/`maxMemory` then pause the whole plan.

When only heavy executions remain, they run as `parallel.max` allows.

## parallel.maxAhead

Executions start in the order the filesystem gives them, which is also the order they are reported in: the run progresses where it is read.

One departure from that order pays for itself: an execution still running once everything after it is done decides alone when the run ends, so the time it spends waiting for its turn is time the whole run waits at the end. `maxAhead` is the number of slots that can be given to such an execution, started ahead of its turn.

| maxAhead | Slots given to an execution started ahead of its turn |
| -------- | ----------------------------------------------------- |
| 0        | None: every execution starts at its turn              |
| 1        | One                                                   |
| 2        | Two                                                   |

The default value is 0. The remaining slots keep the natural order on purpose: starting the heaviest executions of the plan all at once makes them fight for cpu and memory, [maxCpu](#parallelmaxcpu)/[maxMemory](#parallelmaxmemory) then pause the whole plan, and the logs stop moving because nothing near the beginning of the plan is running.

An execution is started ahead of its turn only when it is longer than the average of what remains **and** longer than what remains after it divided by `parallel.max`, which is what makes it the one still running at the end. An execution that would be reached soon anyway, or one that has plenty of work behind it, gains nothing and is left where it is.

This needs to know how long executions take, which is what `executionTimings` remembers:

```js
import { executeTestPlan, nodeWorkerThread } from "@jsenv/test";

await executeTestPlan({
  rootDirectoryUrl: import.meta.resolve("../"),
  executionTimings: true,
  parallel: {
    maxAhead: 1,
  },
  testPlan: {
    "./src/**/*.test.mjs": {
      node: {
        runtime: nodeWorkerThread(),
      },
    },
  },
});
```

Durations are written to `.jsenv/jsenv_tests_timings.json`, which can be added to `.gitignore`.

Only the order in which executions **start** changes: they keep the index they got from the filesystem and are still reported in that order. An execution never seen before is assumed to last as long as the median one, so a new test file is not mistaken for a short one.

`executionTimings` is off by default: it makes the start order depend on a file written by a previous run, which a test plan snapshotting its own execution order cannot afford.

# JavaScript API

## testPlanResult

The value returned by `executeTestPlan` is an object called `testPlanResult`.

```js
import { executeTestPlan } from "@jsenv/test";

const testPlanResult = await executeTestPlan({
  // ...
});
```

It contains the result of every file execution along with additional info: os, runtime, timings, memory usage, cpu usage, coverage, and counters summarizing execution statuses.

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../plugins/plugins.md">&lt; Plugins</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Test
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../test_in_node/test_in_node.md">&gt; Test in Node.js</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
