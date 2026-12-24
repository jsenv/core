<!-- TITLE: Dev -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../getting_started/getting_started.md">&lt; Getting started</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Dev
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../dev_on_a_phone/dev_on_a_phone.md">&gt; Dev on a phone</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This page explains how to use jsenv to start a development server for your source files.

Best parts of the jsenv dev server:

- **Standard web server**: Complies with web standards, ensuring transparency and predictability.
- **Auto-reload on save**: Automatically refreshes the browser when files are saved.
- **Error resilient**: Remains functional even with syntax errors, allowing uninterrupted work.
- **Large browser support**: Serves code compatible with major browsers, including older versions.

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
          <a href="#starting-the-server">
            Starting the server
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#features">
      Features
    </a>
      <ul>
        <li>
          <a href="#browser-support">
            Browser support
          </a>
        </li>
        <li>
          <a href="#autoreload">
            Autoreload
          </a>
        </li>
        <li>
          <a href="#error-overlay">
            Error overlay
          </a>
        </li>
        <li>
          <a href="#root-url-equivalence">
            Root url equivalence
          </a>
        </li>
        <li>
          <a href="#single-page-application">
            Single page application
          </a>
        </li>
        <li>
          <a href="#going-from-page-to-page">
            Going from page to page
          </a>
        </li>
        <li>
          <a href="#ribbon">
            Ribbon
          </a>
        </li>
        <li>
          <a href="#outdated-dependencies">
            Outdated dependencies
          </a>
        </li>
        <li>
          <a href="#compatibility-with-frameworks">
            Compatibility with frameworks
          </a>
        </li>
        <li>
          <a href="#sourcemaps">
            Sourcemaps
          </a>
        </li>
        <li>
          <a href="#port">
            Port
          </a>
        </li>
        <li>
          <a href="#access-from-another-device">
            Access from another device
          </a>
        </li>
        <li>
          <a href="#https">
            HTTPS
          </a>
        </li>
      </ul>
  </li>
</ol>

<!-- PLACEHOLDER_END -->

# Usage

This section explains how to serve project source files using jsenv.

## Project file structure

<pre>
project/
  src/
    index.html
  package.json
</pre>

_src/index.html_:

```html
<!doctype html>
<html>
  <head>
    <title>Title</title>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
  </head>

  <body>
    Hello world
  </body>
</html>
```

Add a `dev.mjs` file:

```diff
project/
+ scripts/
+    dev.mjs
  src/
    index.html
  package.json
```

_scripts/dev.mjs_:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
});
```

## Starting the server

a. Install dependencies:

```console
npm i --save-dev @jsenv/core
```

b. Start the server

```console
node ./scripts/dev.mjs
```

Expected output:

```console
✔ start dev server for ./src/ (done in 0.009 second)

- http://localhost:3456
- http://127.0.0.1:3456
```

![Title 2023-05-22 15-49-52](https://github.com/jsenv/core/assets/443639/7db147c2-2529-451b-8459-4d9326014a0c)

_Figure: The development server in action, showing the served files and URLs_

# Features

## Browser support

The dev server serves the most compatible version of your code for the browser
being used.

Which runtimes that means is decided exactly as the build decides it — the same
default, the same `browserslist`, the same `runtimeCompat` — so a page cannot
work here and break once built. The list, and how to aim lower or higher, are in
[browser support](../build/build.md#browser-support); the dev server takes
`runtimeCompat` as its own parameter too:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  runtimeCompat: { chrome: "100", firefox: "115", safari: "16.4" },
});
```

## Autoreload

The dev server watches source files and tells the browser to apply changes when a file is saved. There are two ways a change can be applied:

- **Partial reload**: only the files that changed are replaced; the page is not reloaded and its state is preserved.
- **Full reload**: the page is reloaded, as if pressing the reload button.

When a file changes, the dev server looks for a file willing to handle the update: the changed file itself, or one of the files referencing it. Such a file is called a _boundary_. When a boundary is found the update is applied partially; when the search reaches a file with nothing to handle the update, the page is fully reloaded.

### Partial reload

Files referenced by HTML are partially reloaded according to the element referencing them:

| Element                                        | Applied with   |
| ---------------------------------------------- | -------------- |
| `<link rel="stylesheet">`                      | Partial reload |
| `<link rel="icon">`                            | Partial reload |
| `<img>`, `<source>`, `<image>`, `<use>`, `<a>` | Partial reload |
| `<iframe>`                                     | Partial reload |
| `<script>`                                     | Full reload    |

This is why editing a CSS file updates the page without reloading it: the stylesheet is replaced in place. Each partial reload is logged in the browser console, mentioning the file that was replaced and the change that caused it.

The default can be overridden per element with the `hot-accept` and `hot-decline` attributes:

```html
<!-- Partially reloaded despite being a script -->
<script src="./file.js" hot-accept></script>

<!-- Fully reloaded despite being an image -->
<img src="./image.png" hot-decline />
```

### Full reload

The page is fully reloaded when the update cannot be handled partially:

- A JavaScript file changed and neither it nor any file importing it calls `import.meta.hot.accept()`
- A file calls `import.meta.hot.decline()`
- The HTML file currently displayed changed
- A file referenced by `<script>` changed, unless it has the `hot-accept` attribute

### import.meta.hot

`import.meta.hot` lets a JavaScript file handle its own updates, unlocking partial reload for JavaScript.

```js
export const count = 0;

import.meta.hot.accept();
```

`accept()` can be called in several ways:

```js
// Re-execute this file when it changes
import.meta.hot.accept();

// Re-execute this file and receive its new namespace
import.meta.hot.accept((namespace) => {
  console.log(namespace);
});

// Re-execute this file when a specific dependency changes
// and receive the new namespace of this file
import.meta.hot.accept("./dependency.js", (namespace) => {
  console.log(namespace);
});

// Same with several dependencies
import.meta.hot.accept(["./a.js", "./b.js"], (namespace) => {
  console.log(namespace);
});
```

Use `dispose` to clean up what the file created, such as timers or event listeners; it runs before the file is re-executed. The callback receives `import.meta.hot.data`, an object where values can be stored for that cleanup.

```js
const interval = setInterval(() => {
  console.log("tick");
}, 1000);

import.meta.hot.dispose(() => {
  clearInterval(interval);
});
import.meta.hot.accept();
```

The remaining methods give up on partial reload:

- `import.meta.hot.decline()`: this file can never be partially reloaded, any change fully reloads the page
- `import.meta.hot.invalidate()`: fully reload the page, to be called when the update cannot be handled after all

During build `import.meta.hot` becomes `undefined`, so code kept out of production can be wrapped in a condition:

```js
if (import.meta.hot) {
  import.meta.hot.accept();
}
```

### Configure autoreload

By default the following files can trigger a reload:

```js
{
  "**/*": true, // All files inside the source directory
  "**/.*": false, // Exclude files starting with a dot
  "**/.*/": false, // Exclude directories starting with a dot
  "**/node_modules/": false, // Exclude node_modules
}
```

The following would change the files being watched:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  sourceFilesConfig: {
    "./**/*.js": true,
    "./**/*.css": false,
  },
});
```

### Disable autoreload

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  clientAutoreload: false,
});
```

## Error overlay

The dev server displays an error overlay when issues occur, complementing the browser’s dev tools:

![image](https://github.com/jsenv/core/assets/443639/3ecd51ac-7851-4201-93dd-30892e23f11c)

_Figure: The error overlay showing an error in the code._

**Example HTML causing an error**:

```html
<!doctype html>
<html>
  <head>
    <title>Title</title>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
  </head>

  <body>
    Hello world
    <script type="module" src="./main.js"></script>
  </body>
</html>
```

Many more examples are available in [the error overlay screenshots directory](../../../tests/dev_server/errors/_dev_errors_snapshots.test.mjs/0_chromium/output/screenshots/).

The error overlay can be disabled as follows:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  supervisor: {
    errorOverlay: false, // Disables the error overlay
  },
});
```

With the overlay disabled, the browser devtools must be opened to see the error:

![image](https://github.com/jsenv/core/assets/443639/f2d9463c-b576-417b-8389-e0650df953f7)

## Root url equivalence

The root URL `/` is equivalent to `/index.html`:

<table>
  <tr>
    <th width="50%">
      http://localhost:3456
    </th>
    <th>
      http://localhost:3456/index.html
    </th>
  </tr>
  <tr>
    <td>
      <img alt="title" src="https://github.com/jsenv/core/assets/443639/dc8438c9-5fa6-48be-a9aa-f9a51ddd21fc" />
    </td>
    <td>
      <img alt="title" src="https://github.com/jsenv/core/assets/443639/b96f5db4-1f54-4932-b467-a28b71128988" />
    </td>
  </tr>
</table>

The main file can be configured with `sourceMainFilePath`:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  sourceMainFilePath: "./main.html",
});
```

## Single page application

A url matching no file is answered with the closest HTML file, so that the routes of a single page application work on reload. For `/admin/users/12` the dev server looks for `index.html` or a file named after the directory (`admin/admin.html`) from the closest directory up to the root, and ends with the main file.

A url with an extension (`/logo.png`) or a trailing slash (`/admin/`) designates a file or a directory: when it does not exist, the response is a 404.

[startBuildServer](../build/build.md#how-to-serve-build-files) answers these urls with the main file of the build. The server used in production has to be configured to do the same.

Use `spa: false` to get a 404 for every url matching no file.

## Going from page to page

- **cmd+K** (ctrl+K on Windows and Linux) lists the HTML files of the project on any page; type to filter, Enter to open one.
- **cmd+E** (ctrl+E) opens the file of the current page in your editor.
- The url of a directory without HTML file (`/components/`) displays the files of that directory; so does the 404 page of a missing file. Disable it with `directoryListing: false`.

A page using these shortcuts for itself keeps them, as long as it calls `event.preventDefault()`.

## Ribbon

Without a visual marker it's hard to distinguish source files from build files.

| dev server                                                                                 | build server                                                                               |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| ![title](https://github.com/jsenv/core/assets/443639/2b9c81f8-38be-424c-9fd9-6b64b9c061fe) | ![title](https://github.com/jsenv/core/assets/443639/a53b76db-9124-421f-a942-2d01a00d1d27) |

To differentiate source files from build files, the dev server injects a visual marker (ribbon) into HTML files:

![ribbon screenshot](https://github.com/jsenv/core/assets/443639/25e8cd22-2efb-45a4-9d97-84f96ad1b2f7)

_Figure: The ribbon in action, marking the page as served by the dev server_

Pass an object to configure it:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  ribbon: {
    text: "local", // "DEV" by default
    color: "#7c3aed", // "orange" by default
    position: "bottom-right", // "top-right" by default
  },
});
```

`position` can be any corner, or `"top"` and `"bottom"` for a full width band. With `href` the ribbon becomes a link. A ribbon can also be added to [the build of a preview](../build/build.md#ribbon).

The code below shows how to disable the ribbon:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  ribbon: false, // Disables the ribbon
});
```

## Outdated dependencies

When `node_modules` does not hold the version of a dependency asked by _package.json_, for example after switching branch, an overlay says so on top of the page. It goes away, and the page reloads, once `npm install` is done.

Disable it with `dependencyStatus: false`, which can be needed when an automated test drives the page.

## Compatibility with frameworks

Enhance dev server capabilities with plugins. For example, to use React and JSX:

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginReact } from "@jsenv/plugin-react";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [jsenvPluginReact()],
});
```

See the full list of plugins in [Plugins](../plugins/plugins.md)

## Sourcemaps

The dev server generates source mappings, helping browsers remap compiled code to its original source. The behavior is controlled by the `sourcemaps` parameter:

| Value      | Description                                      |
| ---------- | ------------------------------------------------ |
| `"inline"` | Inline mappings as base64 in sourcemap comments. |
| `"file"`   | Generate separate `.map` files.                  |
| `"none"`   | Disable sourcemap generation.                    |

**Default**: `"inline"`

## Port

The dev server defaults to port 3456. Change it as needed:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  port: 8888,
});
```

## Access from another device

The dev server answers only to the machine it runs on. Use `acceptAnyIp: true` to reach it from a phone or another computer of the network:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  acceptAnyIp: true,
});
```

The terminal then displays the url to use from the other device. See [Dev on a phone](../dev_on_a_phone/dev_on_a_phone.md) to read the logs of that device, and to use https on it.

## HTTPS

The dev server serves https when given a certificate and its private key:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  https: {
    certificate: "-----BEGIN CERTIFICATE-----...-----END CERTIFICATE-----",
    privateKey:
      "-----BEGIN RSA PRIVATE KEY-----...'-----END RSA PRIVATE KEY-----",
  },
});
```

An http request reaching the same port is redirected (301) to https, on the host it was sent to.

### Getting a certificate

[@jsenv/https-local](https://github.com/jsenv/core/tree/main/packages/tooling/https-local) installs a certificate authority on the machine and trusts it in the operating system and the browsers. Once per machine:

```console
npx @jsenv/https-local init
```

Then ask it for a fresh certificate each time the dev server starts:

```js
import { startDevServer } from "@jsenv/core";
import { requestCertificate } from "@jsenv/https-local";

const { certificate, privateKey } = requestCertificate();
await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  https: { certificate, privateKey },
});
```

The certificate is valid for every name of the machine: `localhost`, `127.0.0.1`, the machine name, `<name>.local` and the network ips. A name missing from it fails in the browser (`ERR_CERT_COMMON_NAME_INVALID`) even when the authority is trusted. The network ips are read when the dev server starts: after joining another network, restart it.

For a phone to trust that certificate too, see [Dev on a phone](../dev_on_a_phone/dev_on_a_phone.md#trusting-the-certificate).

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../getting_started/getting_started.md">&lt; Getting started</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Dev
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../dev_on_a_phone/dev_on_a_phone.md">&gt; Dev on a phone</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
