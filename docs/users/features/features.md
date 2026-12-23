<!-- TITLE: Features -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../referencing_files/referencing_files.md">&lt; Referencing files</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Features
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../plugins/plugins.md">&gt; Plugins</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This page describes what jsenv adds to source files, during dev and in the build.

<!-- PLACEHOLDER_START:TOC_INLINE -->

# Table of contents

<ol>
  <li>
    <a href="#node-esm-resolution">
      Node ESM resolution
    </a>
      <ul>
        <li>
          <a href="#node-module-files-during-dev">
            Node module files during dev
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#importmetadev-and-importmetabuild">
      import.meta.dev and import.meta.build
    </a>
  </li>
  <li>
    <a href="#importmetacss">
      import.meta.css
    </a>
  </li>
  <li>
    <a href="#injections">
      Injections
    </a>
  </li>
  <li>
    <a href="#patches">
      Patches
    </a>
  </li>
  <li>
    <a href="#inlining">
      Inlining
    </a>
  </li>
  <li>
    <a href="#importing-umd">
      Importing UMD
    </a>
  </li>
  <li>
    <a href="#importing-commonjs">
      Importing CommonJs
    </a>
  </li>
  <li>
    <a href="#loading-js-module-with-script">
      Loading js module with &lt;script&gt;
    </a>
  </li>
  <li>
    <a href="#magic-extensions">
      Magic extensions
    </a>
  </li>
</ol>

<!-- PLACEHOLDER_END -->

# Node ESM resolution

Jsenv implements Node.js ESM resolution for JavaScript imports, enabling compatibility with Node.js module resolution in the browser.

**Example:**

```js
import "amazing-package";
```

This is transformed into:

```js
import "/node_modules/amazing-package/index.js";
```

See some of the features provided by Node ESM resolution:

- [Self referencing a package using its name](https://nodejs.org/docs/latest-v18.x/api/packages.html#self-referencing-a-package-using-its-name)<sup>↗</sup>
- [Subpath exports](https://nodejs.org/docs/latest-v18.x/api/packages.html#subpath-exports)<sup>↗</sup>
- [Subpath imports](https://nodejs.org/docs/latest-v18.x/api/packages.html#subpath-imports)<sup>↗</sup>

## Node module files during dev

During development, imports from `node_modules` are versioned using the package's version field from `package.json`.

**Example:**

```js
import "/node_modules/amazing-package/index.js?v=1.0.0";
```

☝️ Here _amazing-package/package.json_ contains `"version": "1.0.0"`

This allows node module files to stay in the browser cache for up to **1 year**.  
A nice bonus: the version of the package is easily identifiable.

<!--
It is possible to control in which files node esm resolution applies, code below would enable it inside HTML and CSS:

```diff
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
+ nodeEsmResolution: {
+    html: true,
+    css: true,
+    js_module: true,
+ },
});

import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: new URL("../dist/", import.meta.url),
  entryPoints: {
    "./main.html": {
+     nodeEsmResolution: {
+       html: true,
+       css: true,
+       js_module: true,
+     },
    },
  },
});
```
-->

# import.meta.dev and import.meta.build

Use `import.meta.dev` and `import.meta.build` to run code only during dev, or only after the build.

```js
if (import.meta.dev) {
  console.log("during dev"); // removed from the build
}
if (import.meta.build) {
  console.log("after build"); // import.meta.build is undefined during dev
}
```

A package can publish a build keeping its dev code, see [Build a package](../build_a_package/build_a_package.md#keeping-dev-code).

# import.meta.css

Assign css to `import.meta.css` to write the style of a JavaScript module next to its code:

```js
import.meta.css = /* css */ `
  .card {
    padding: 16px;
    background: url("./card.png");
  }
`;

export const createCard = () => {
  const card = document.createElement("div");
  card.className = "card";
  return card;
};
```

The stylesheet is added to the document when the assignment runs, and replaced in place when the file changes during dev. It is treated like a CSS file: urls are resolved, the syntax is converted for the [supported browsers](../build/build.md#browser-support), and the build minifies it.

> **Warning**
> A `${}` in the template must take the place of a css value, as in `color: ${color};`. Anywhere else, the css cannot be read: it is shipped exactly as written, and the build displays a warning. Prefer a CSS variable set from JavaScript.

# Injections

Jsenv allows injecting variables into file content during development and build.

**Example:**

```js
// eslint-disable-next-line no-undef
window.__ENV__ = __ENV__;
console.log(window.__ENV__);
```

**Development configuration:**

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  injections: {
    "./main.js": () => {
      return { __ENV__: "dev" };
    },
  },
});
```

The browser will see the following file content:

```diff
// eslint-disable-next-line no-undef
- window.__ENV__ = __ENV__;
+ window.__ENV__ = "dev";
console.log(window.__ENV__);
```

**Build configuration:**

```js
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./main.html": {
      injections: {
        "./main.js": () => {
          return { __ENV__: "build" };
        },
      },
    },
  },
});
```

The build file content:

```diff
// eslint-disable-next-line no-undef
- window.__ENV__ = __ENV__;
+ window.__ENV__ = "build";
console.log(window.__ENV__);
```

It's possible to put injection logic into a single function:

```js
// inside utils.mjs
export const getInjections = () => {
  return {
    "./main.js": (urlInfo) => {
      return {
        __ENV__: urlInfo.context.dev ? "dev" : "build",
      };
    },
  };
};

// inside dev.mjs
import { startDevServer } from "@jsenv/core";
import { getInjections } from "./utils.mjs";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  injections: getInjections(),
});

// inside build.mjs
import { build } from "@jsenv/core";
import { getInjections } from "./utils.mjs";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./main.html": {
      injections: getInjections(),
    },
  },
});
```

And the function can be async:

```js
export const getInjections = () => {
  return {
    "./main.js": async () => {
      const value = await Promise.resolve("toto");
      return { __ENV__: value };
    },
  };
};
```

# Patches

Jsenv can patch the text of a file as it is served and built, a dependency for instance, while waiting for a fix to be released. The patch stays in the project's configuration, readable and reviewed, and nothing in `node_modules` is modified.

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  patches: {
    "preact/dist/preact.mjs": [
      {
        from: "t&&n.type&&!t.parentNode&&(t=O(n)),",
        to: "t&&n.type&&!t.parentNode&&(t=O(n)),t&&t.parentNode!==r&&(t=w),",
      },
    ],
  },
});
```

The same `patches` parameter exists on each entry point of `build`, so a patch declared once in a shared module applies to both.

A key is either a url pattern relative to `sourceDirectoryUrl` (`"./main.js"`, `"**/*.css"`), or a path inside a package (`"preact/dist/preact.mjs"`), found in `node_modules` by walking up from `sourceDirectoryUrl` the way node does, so it holds wherever the package manager put the package.

Each `from` must be found exactly once in the file. Otherwise the file fails to load during dev, and the build fails, with a message naming the file and the text that was not found: when the dependency is updated and the patched code moves or the fix lands, the patch is looked at rather than silently dropped.

# Inlining

Inlining allows embedding code from separate files directly into HTML or other files.

**Example:**

```html
<!doctype html>
<html>
  <head>
    <title>Title</title>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
  </head>

  <body>
    <script src="./demo.js?inline"></script>
  </body>
</html>
```

This inlines `demo.js` into the HTML:

```html
<script>
  console.log("Hello world");
</script>
```

# Importing UMD

UMD (Universal Module Definition) modules can be imported directly. For packages like `jquery`:

**Example:**

```js
import "jquery";

const jquery = window.$;
```

For packages like `hls.js` that require `this` to be defined, use the `as_js_module` query parameter:

**Example:**

```js
import "hls.js?as_js_module";

window.Hls;
```

# Importing CommonJs

CommonJS modules are not natively supported in browsers.

**Example:**

```js
// main.js
module.exports = 42;
```

**Error:**

```console
Uncaught ReferenceError: module is not defined
```

**Solution**: Use `jsenvPluginCommonJs` documented in [Plugins](../plugins/plugins.md#commonjs).

# Loading js module with `<script>`

To load a JavaScript module with a classic `<script>` tag while retaining module features use `jsenvPluginAsJsClassic`.

**Example**:

```html
<script src="file.js"></script>
```

```js
// file.js
console.log(import.meta.url);
```

**Error:**

```console
Uncaught SyntaxError: Cannot use import statement outside a module
```

**Solution:** Use `jsenvPluginAsJsClassic` documented in [Plugins](../plugins/plugins.md#asjsclassic).

# Magic extensions

> **Warning**
> Magic extensions are becoming less common in the JavaScript ecosystem. Avoid using them when possible.

Jsenv supports magic extensions for resolving file imports without explicit extensions.

**Example:**

```js
import "./file";
```

This is resolved to:

```js
import "./file.js";
```

Disabling Magic Extensions:

```diff
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve('../'),
+  magicExtensions: null,
+  magicDirectoryIndex: false,
});

import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./main.html": {
+      magicExtensions: null,
+      magicDirectoryIndex: false,
    },
  },
});
```

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../referencing_files/referencing_files.md">&lt; Referencing files</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Features
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../plugins/plugins.md">&gt; Plugins</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
