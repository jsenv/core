<!-- TITLE: Build -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../dev_on_a_phone/dev_on_a_phone.md">&lt; Dev on a phone</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Build
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../referencing_files/referencing_files.md">&gt; Referencing files</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This page explains how to generate an optimized version of a web application, ready to be deployed. To build a package consumed by other projects, see [Build a package](../build_a_package/build_a_package.md).

Best parts of jsenv build:

- Large browser support.
- **Precise cache invalidation**: versioning invalidates only what has changed.
- Support for `<script type="importmap">` with fallback if necessary.
- **top level await** support.
- `import.meta.url` and `import.meta.resolve` support.
- Support for module scripts: `<script type="module" src="./file.js">`.
- Support for inline module scripts: `<script type="module">console.log("hello");</script>`.
- Support for classic scripts: `<script src="./file.js">`.
- Support for inline classic script: `<script>console.log("hello");</script>`.
- Support for inline style: `<style>body { color: orange; }</style>`.
- Support for module workers: `new Worker("./file.js", { type: "module"});`.

And many more features...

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
          <a href="#generating-a-build">
            Generating a build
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
          <a href="#build-directory-structure">
            Build directory structure
          </a>
        </li>
        <li>
          <a href="#bundling">
            Bundling
          </a>
        </li>
        <li>
          <a href="#minification">
            Minification
          </a>
        </li>
        <li>
          <a href="#build-urls">
            Build urls
          </a>
        </li>
        <li>
          <a href="#precise-cache-invalidation">
            Precise cache invalidation
          </a>
        </li>
        <li>
          <a href="#resource-hints">
            Resource hints
          </a>
        </li>
        <li>
          <a href="#plugins">
            Plugins
          </a>
        </li>
        <li>
          <a href="#symbiosis-with-service-worker">
            Symbiosis with service worker
          </a>
        </li>
        <li>
          <a href="#ribbon">
            Ribbon
          </a>
        </li>
        <li>
          <a href="#sourcemaps">
            Sourcemaps
          </a>
        </li>
        <li>
          <a href="#skipping-a-build-that-is-up-to-date">
            Skipping a build that is up to date
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#how-to-serve-build-files">
      How to serve build files
    </a>
      <ul>
        <li>
          <a href="#builddirectoryurl">
            buildDirectoryUrl
          </a>
        </li>
        <li>
          <a href="#port">
            Port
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

This section shows how to build your project source files using jsenv.

## Project file structure

Initially, the project structure looks like this:

<pre>
project/
  src/
    index.html
  package.json
</pre>

After running a build, the structure changes to:

```diff
project/
+ dist/
+   index.html
+ scripts/
+    build.mjs
  src/
    index.html
  package.json
```

_scripts/build.mjs_:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {},
  },
});
```

## Generating a build

To generate a build, first install the necessary dependencies:

```console
npm i --save-dev @jsenv/core
```

Once ready, you can generate the build by running the following command:

```console
node ./scripts/build.mjs
```

You should see the following output in the terminal:

![build](./build_terminal.svg)

# Features

## Browser support

Declaring nothing, the build targets:

- Chrome 125+
- Edge 125+
- Firefox 126+
- Safari 17.5+
- Safari on IOS 17.5+
- Opera 110+
- Samsung Internet 25+

That floor is recent on purpose: it is the point where the CSS modern code
writes — nesting, `light-dark()` — is native, so a stylesheet reaches the
browser as it was authored instead of being rewritten into an older form of
itself. Safari 17.5 sets the line, being where `light-dark()` landed; the other
runtimes are their releases of that same moment.

**The dev server reads the same value.** `startDevServer` and `build` resolve
their target identically, so a page cannot work in development and break once
built — the two never disagree about what they are aiming at.

**Declaring your own target.**

Two ways, and both are read by the build **and** by the dev server.

`browserslist` in `package.json` is the usual one, and is shared with the rest
of the ecosystem:

```json
{
  "browserslist": ["chrome >= 100", "firefox >= 115", "safari >= 16.4"]
}
```

`runtimeCompat` on an entry point is the explicit one, and wins over
`browserslist`:

```diff
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
+     runtimeCompat: {
+       chrome: "100",
+       edge: "100",
+       firefox: "115",
+       safari: "16.4",
+     },
    },
  },
});
```

The build then performs exactly the transformations that target needs, and no
others. If `<script type="module">` can be preserved, it is.

**Supporting older browsers.**

Nothing in the source has to change: jsenv lowers what it must, including the
CSS of the packages you depend on. What a lower target costs is output size and
a few guarantees, as it crosses each of these lines:

| below                                  | what stops being native                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| Chrome 123 / Safari 17.5 / Firefox 120 | `light-dark()`                                                                                |
| Chrome 112 / Safari 16.5 / Firefox 117 | CSS nesting                                                                                   |
| Chrome 89 / Safari 16.4 / Firefox 108  | `<script type="importmap">`                                                                   |
| Chrome 89 / Safari 15 / Firefox 89     | top-level `await`                                                                             |
| Chrome 63 / Safari 11.3 / Firefox 67   | `<script type="module">` with dynamic `import()` — below this the page falls back to SystemJS |

**Targeting more recent browsers.**

Raising the floor is the same declaration, pointing higher — `"chrome >= 140"`,
or a `runtimeCompat` naming only the runtimes you actually ship to (an internal
tool, an Electron app, a Chrome extension). Nothing is transpiled that the
target already understands, so a higher floor means smaller output and code that
reads in devtools like the code you wrote.

### Maximal browser support

The build can go as far as browsers without `<script type="module">`, converting to the syntax they understand. What the code needs beyond syntax is up to you, see [polyfills](#polyfills).

### Same build for all browsers

When runtimeCompat includes browsers that do not support `<script type="module">`, it might seem logical to generate two builds and use the [`<script nomodule>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script#attr-nomodule)<sup>↗</sup>. However, based on tests with large codebases and user data, we found there is no significant performance impact. Generating a second set of files also introduces extra costs, such as:

- Manual and automated testing on older browsers
- Increased build time

For these reasons jsenv generates a single `<script>` tag:

```html
<script src="/js/main.nomodule.js"></script>
```

If you prefer, you can generate multiple sets of files by calling build multiple times with different `runtimeCompat` settings and `buildDirectoryUrl`.

### Polyfills

Jsenv does not inject polyfills. If code relies on features like _Promise_ that are not supported in certain browsers, you must add the relevant polyfills, for example from [core-js](https://github.com/zloirock/core-js)<sup>↗</sup>. Install them as dependencies rather than loading them from a third-party CDN.

## Build directory structure

A typical build results in the following file structure:

```
dist/
  js/
    main.js
    app.js
  css/
    main.css
  index.html
```

### Entry points

The `entryPoints` object defines which source files to include in the build.
These can be HTML, CSS, JS, etc. Each entry point value is an object configuring the build.
For example `buildRelativeUrl` configures the file name in the build directory:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      buildRelativeUrl: "./index_after_build.html",
    },
    "./about.html": {
      buildRelativeUrl: "./about_after_build.html",
    },
  },
});
```

```
dist/
  js/
    main.js
    app.js
  css/
    main.css
  index_after_build.html
  about_after_build.html
```

### Assets directory

You can organize assets into a dedicated directory by using `assetsDirectory`:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      assetsDirectory: "assets/",
    },
  },
});
```

This will produce the following structure:

```
dist/
  assets/
    js/
      main.js
      app.js
    css/
      main.css
  index.html
```

## Bundling

Bundling combines multiple files into fewer files, improving performance. Bundling is enabled by default.

The bundlers used are:

| File type | bundler used                                                               |
| --------- | -------------------------------------------------------------------------- |
| js module | [rollup](https://github.com/rollup/rollup)<sup>↗</sup>                     |
| css       | [lightningcss](https://github.com/parcel-bundler/lightningcss)<sup>↗</sup> |

You can configure which files to bundle:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      bundling: {
        js_module: false,
        css: true,
      },
    },
  },
});
```

Or completely disable bundling by setting `bundling: false`.

### Js module chunks

Use the `chunks` parameter to assign source files to specific build files. For instance, node module files and `a.js` can be grouped into `vendors.js`:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      bundling: {
        js_module: {
          chunks: {
            vendors: {
              "file:///**/node_modules/": true,
              "./a.js": true,
            },
          },
        },
      },
    },
  },
});
```

The source files not assigned by `chunks` are distributed optimally into build files.

## Minification

Minification reduces file size and is enabled by default.

The minifiers used are:

| File type                | Minifier used                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------- |
| js module and js classic | [oxc-minify](https://oxc.rs/docs/guide/usage/minifier)<sup>↗</sup>                 |
| html and svg             | [html-minifier-terser](https://github.com/terser/html-minifier-terser)<sup>↗</sup> |
| css                      | [lightningcss](https://github.com/parcel-bundler/lightningcss)<sup>↗</sup>         |
| json                     | White spaces are removed using JSON.stringify                                      |

You can configure which files to minify:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      minification: {
        html: false,
        css: true,
        js_classic: true,
        js_module: true,
        json: false,
        svg: false,
      },
    },
  },
});
```

To disable minification, use `minification: false`.

### Html comments

HTML is minified with comments removed. Some comments are meaningful after the
build though: a marker a server looks for to inject content, a server side
include, a legal banner. These are preserved:

```html
<!--! kept: starts with "!" -->
<!--# kept: server side include -->
<!-- removed -->
```

Use `keepComments` to change which comments survive; the comment text, without
`<!--` and `-->`, is tested against each regexp:

```js
minification: {
  html: {
    // keep "<!-- INJECT_HERE -->" on top of the default ones
    keepComments: [/^!/, /^\s*#/, /INJECT/],
  },
},
```

Use `html: { removeComments: false }` to keep every comment.

## Build urls

By default, URLs in the build are absolute and versioned:

_src/index.html_:

```html
<script type="module" src="./main.js"></script>
```

Becomes _dist/index.html_:

```html
<script type="module" src="/js/main.js?v=16e5f70d"></script>
```

### Versioning

By default, versioning is added as a URL search parameter:

```html
<script type="module" src="/js/main.js?v=16e5f70d"></script>
```

You can switch to filename versioning:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      versioningMethod: "filename",
    },
  },
});
```

Example of a build url when versioning via filename:

```diff
- <script type="module" src="/js/main.js?v=16e5f70d"></script>
+ <script type="module" src="/js/main-16e5f70d.js"></script>
```

Or disable versioning entirely:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      versioning: false,
    },
  },
});
```

Example of a build url when versioning is disabled:

```diff
- <script type="module" src="/js/main.js?v=16e5f70d"></script>
+ <script type="module" src="/js/main.js"></script>
```

### Base

You can configure the base URL for all files in the build:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      base: "https://cdn.example.com",
    },
  },
});
```

Example of a build url with `base: "https://cdn.example.com"`:

```diff
- <script type="module" src="/js/main.js?v=16e5f70d"></script>
+ <script type="module" src="https://cdn.example.com/js/main.js?v=16e5f70d"></script>
```

### Urls answered by a server

The build follows every url of an html file (`href`, `src`, …) to the file it leads to, and fails when there is none (`no entry on filesystem`). A url answered by a server rather than by a file, a route of your backend for instance, gets the `jsenv-ignore` attribute:

```html
<a jsenv-ignore href="/logout">Log out</a>
```

jsenv then leaves the element alone, in dev and in the build, and the build removes the attribute from its output. It applies to the whole element: no other url on it is followed either.

## Precise cache invalidation

Build [avoids cascading hash changes](https://bundlers.tooling.report/hashing/avoid-cascade/)<sup>↗</sup> by using [`<script type="importmap">`](https://github.com/WICG/import-maps)<sup>↗</sup> element.

The following browsers are supporting importmap:

- Chrome 89+
- Safari 16.4+
- Edge 89+
- Firefox 108+
- Opera 76+
- Safari on IOS 16.4+
- Samsung Internet 15+

If the `runtimeCompat` doesn't support importmap, jsenv converts js modules to the [systemjs format](https://github.com/systemjs/systemjs). This keeps versioning without introducing cascading hash changes.

## Resource hints

During the build, resource hints (`<link rel="modulepreload">`, `<link rel="preload">` and friends) written in the source files are updated to designate the built files. The build also injects hints for the files it generates, and removes hints that no longer designate anything.

### Resource hint injection

Bundling creates files the source never had: the chunk holding the code shared with dynamic imports, the `<package>_node_modules.js` chunk holding the dependencies (see [Bundling](#bundling)). A module script runs only once its whole static graph is fetched, and the browser discovers that graph one level at a time: the entry point is downloaded, then its `import` of the generated chunk is found, then the chunk is downloaded. Two transfers in series, and nothing runs before both are done.

**Write a `modulepreload` for every module entry point.** It costs one line and removes the second wait: the browser fetches the generated chunk together with the entry point instead of after it. On a mobile connection that is a full round trip before the first line of your app runs.

```html
<link rel="modulepreload" href="./main.js" />
<script type="module" src="./main.js"></script>
```

The build updates the hint to the built file and, for each generated chunk the entry point imports statically, adds a twin hint right after it, with the same `rel`, `as`, `type` and `crossorigin`:

```html
<link rel="modulepreload" href="/js/main.js?v=ff6c0e32" />
<link rel="modulepreload" href="/frontend_node_modules.js?v=71d13c5d" />
<script type="module" src="/js/main.js?v=ff6c0e32"></script>
```

The hint you write is the switch: the build never invents one, so a page without a hint is left as is, and removing yours removes the generated ones with it. That keeps what is preloaded visible in your source and under your control. `modulepreload` is the `rel` for a `<script type="module">` entry point; `rel="preload" as="script"` is for classic scripts. Chunks reached only by a dynamic import get no hint: the browser does not wait for them, and it may never need them.

### Resource hint removal

```html
<link rel="preload" href="./main.js" as="script" crossorigin="" />
```

☝️ If “main.js” is not referenced elsewhere in the code, the following warning will appear during the build:

```console
⚠ remove resource hint because cannot find "file:///demo/main.js" in the graph
```

To remove this warning, simply delete the resource hint from the HTML file.

Similarly, when a file is no longer needed after build (such as when it is bundled into another file), a different warning is shown:

```console
⚠ remove resource hint on "file:///demo/main.js" because it was bundled
```

In this case, you can also remove the resource hint from the HTML file as it is no longer necessary after the build.

## Plugins

An array of custom jsenv plugins that will be used during the build process, given per entry point.
For more information, refer to [Plugins](../plugins/plugins.md).

## Symbiosis with service worker

Here’s what happens during the build when code registers a service worker:

_index.html_:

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
    <script>
      window.navigator.serviceWorker.register("./sw.js");
    </script>
  </body>
</html>
```

_sw.js_:

```js
const urls = ["/"];

const addUrlsToCache = async (urls) => {
  const cache = await caches.open("v1");
  await cache.addAll(urls);
};

self.addEventListener("install", (event) => {
  event.waitUntil(addUrlsToCache(urls));
});
```

1. The build detects `navigator.serviceWorker.register` and considers _sw.js_ as the service worker entry file.
2. The build injects the following code at the top of _sw.js_:

```diff
+ self.resourcesFromJsenvBuild = {
+  "/index.html": {
+    "version": "a3b3b305",
+    "contentVersion": "5d41402a"
+  },
+  "/js/main.js": {
+    "version": "54f517a9",
+    "versionedUrl": "/js/main.js?v=54f517a9"
+  },
+ };
```

Thanks to this, the service worker becomes aware of all the files generated during the build and can cache all URLs to make the page available offline.

To accomplish this, the code inside sw.js needs to be adjusted as follows:

```diff
  const urls = ["/"];

+ const resourcesFromJsenvBuild = self.resourcesFromJsenvBuild;
+ if (resourcesFromJsenvBuild) {
+   Object.keys(resourcesFromJsenvBuild).forEach((key) => {
+     const resource = resourcesFromJsenvBuild[key]
+     if (resource.versionedUrl) {
+       urls.push(resource.versionedUrl);
+     }
+   });
+ }
```

If you don’t have your own service worker, you can use [@jsenv/service-worker](../../../packages/frontend/service-worker)

## Ribbon

A build meant for a preview can carry the [ribbon](../dev/dev.md#ribbon) of the dev server, with the same options:

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      ribbon: {
        text: "preview",
        href: "https://github.com/org/repo/pull/42",
      },
    },
  },
});
```

The ribbon is written into the build files: do not use it for the production build. `startBuildServer` also has a `ribbon` parameter, which marks the pages it serves and leaves the files untouched.

## Sourcemaps

Same as the `sourcemaps` options in [Dev](../dev/dev.md#sourcemaps), but default value is `"none"`.

## Skipping a build that is up to date

End-to-end tests, a lighthouse report or a local preview need the build directory to be right, not a build to happen. With `skipWhenUpToDate`, `build()` does nothing when the directory already contains what it would write, and returns what the last build returned:

```js
import { build } from "@jsenv/core";

const BACKEND_URL = process.env.BACKEND_URL || "https://api.example.com";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  skipWhenUpToDate: {
    files: [import.meta.url],
    values: { BACKEND_URL },
  },
  entryPoints: {
    "./index.html": {
      injections: {
        "./index.html": () => ({ __BACKEND_URL__: BACKEND_URL }),
      },
    },
  },
});
```

jsenv compares the params, the files the last build read and the files it wrote. It compares contents, not dates, so changing git branch and coming back does not cause a build.

It cannot see inside functions and plugins. When there are some, `files` is required:

- `files`: the files where this code is, usually the build script, and the files this code reads.
- `values`: the values this code uses, like environment variables. **A value missing here can change without causing a build**, and the build directory then looks up to date when it is not.

Without functions or plugins, `skipWhenUpToDate: true` is enough.

Good to know:

- A file you add to the build directory after the build is ignored. A real build would remove it.
- Installing or updating a package causes a build.
- A build containing files fetched over http is never skipped.
- With `logs: { level: "debug" }`, jsenv says why a build was needed.

# How to serve build files

You can serve build files using any regular web server like Nginx, Apache, or other static file servers.

If you don't already have a server set up, jsenv provides a simple server to help you get started quickly:

```js
import { startBuildServer } from "@jsenv/core";

const buildServer = await startBuildServer({
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  port: 8000,
});
```

This is particularly useful for local testing. For production environments, you might prefer using specialized servers optimized for static content delivery.

## buildDirectoryUrl

This is a required parameter. It should be a string or URL pointing to the directory where the build files are stored.

## Port

This specifies the port the build server will listen on (default is `9779`). If you pass `0`, it will automatically use a random available port.

## HTTPS

Same as the `https` option in [Dev](../dev/dev.md#https)

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../dev_on_a_phone/dev_on_a_phone.md">&lt; Dev on a phone</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Build
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../referencing_files/referencing_files.md">&gt; Referencing files</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
