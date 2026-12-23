<!-- TITLE: Plugins -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../features/features.md">&lt; Features</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Plugins
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../test/test.md">&gt; Test</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

Plugins adapt jsenv to a framework such as React, or add behaviours that are not standard.

<!-- PLACEHOLDER_START:TOC_INLINE -->

# Table of contents

<ol>
  <li>
    <a href="#how-to-add-a-plugin">
      How to add a plugin
    </a>
  </li>
  <li>
    <a href="#ecosystem-plugins">
      Ecosystem plugins
    </a>
      <ul>
        <li>
          <a href="#react">
            React
          </a>
        </li>
        <li>
          <a href="#preact">
            Preact
          </a>
        </li>
        <li>
          <a href="#commonjs">
            CommonJs
          </a>
        </li>
        <li>
          <a href="#asjsclassic">
            asJsClassic
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#development-plugins">
      Development plugins
    </a>
      <ul>
        <li>
          <a href="#explorer">
            Explorer
          </a>
        </li>
        <li>
          <a href="#toolbar">
            Toolbar
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#writing-a-plugin">
      Writing a plugin
    </a>
  </li>
</ol>

<!-- PLACEHOLDER_END -->

# How to add a plugin

Adding a plugin is straightforward: import it and include it in the `plugins` array of `startDevServer`, and of each entry point given to `build`.

**Example**

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginReact } from "@jsenv/plugin-react";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [
    jsenvPluginReact(),
    // Add other plugins here
  ],
});
```

In this example, we import jsenv’s core alongside the React plugin, then add it to the `plugins` array.

# Ecosystem plugins

Ecosystem plugins enhance jsenv's fundamental capabilities. These plugins provide support for specific features or frameworks.

## React

Adds compatibility with React JSX, allowing seamless integration of React components in your project.

**Installation**

```console
npm i --save-dev @jsenv/plugin-react
```

**Usage**

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginReact } from "@jsenv/plugin-react";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [jsenvPluginReact()],
});
```

```js
import { build } from "@jsenv/core";
import { jsenvPluginReact } from "@jsenv/plugin-react";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      plugins: [jsenvPluginReact()],
    },
  },
});
```

## Preact

The Preact plugin facilitates easy integration with Preact projects, offering a lightweight alternative to React.

**Installation**

```console
npm i --save-dev @jsenv/plugin-preact
```

**Usage**

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginPreact } from "@jsenv/plugin-preact";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [jsenvPluginPreact()],
});
```

```js
import { build } from "@jsenv/core";
import { jsenvPluginPreact } from "@jsenv/plugin-preact";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      plugins: [jsenvPluginPreact()],
    },
  },
});
```

## CommonJs

The CommonJs plugin enables compatibility with CommonJS modules, ensuring your project can work with libraries or code not yet using ES modules.

**Example**

```diff
- require("./file.js");
- module.exports.answer = 42;
- console.log(process.env.NODE_ENV);

+ import "./file.js";
+ export const answer = 42;
+ console.log("development"); // would be "production" after build
```

**Installation**:

```console
npm i --save-dev @jsenv/plugin-commonjs
```

**Usage**

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginCommonJs } from "@jsenv/plugin-commonjs";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [
    jsenvPluginCommonJs({
      include: {
        "./main.js": true,
      },
    }),
  ],
});
```

Usually it's a package (a node module) that is written in commonjs format.
In that case configure `include` like this:

```js
jsenvPluginCommonJs({
  include: {
    "file:///**/node_modules/react/": true,
  },
});
```

## asJsClassic

The asJsClassic plugin allows loading files written as ES modules using a classic script tag. YES YOU CAN!

**Example**

The following HTML file uses a script to load a js file:

```html
<!doctype html>
<html>
  <body>
    <script src="./main.js?as_js_classic"></script>
  </body>
</html>
```

This plugin applies to js files loaded with the `?as_js_classic` query parameter. It would transform a theoretical `main.js` file content as follows:

```diff
- import { foo } from "./foo.js";
- console.log(import.meta.url);
- console.log(foo);

+ const foo = 42;
+ console.log(document.currentScript.src);
+ console.log(foo);
```

**Installation**

```console
npm i --save-dev @jsenv/plugin-as-js-classic
```

**Usage**

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginAsJsClassic } from "@jsenv/plugin-as-js-classic";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [jsenvPluginAsJsClassic()],
});
```

```js
import { build } from "@jsenv/core";
import { jsenvPluginAsJsClassic } from "@jsenv/plugin-as-js-classic";

await build({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./index.html": {
      plugins: [jsenvPluginAsJsClassic()],
    },
  },
});
```

# Development plugins

Development plugins provide tools and features to improve your development experience.

## Explorer

The dev server already lists the pages of a project, see [Going from page to page](../dev/dev.md#going-from-page-to-page). The Explorer plugin is a dedicated page for it, where files can be organized into groups.

**Example**

![screenshot explorer.html](https://github.com/jsenv/core/assets/443639/4efd2fb9-4108-4413-86d0-3300a56e49d8)

**Installation**

```console
npm i --save-dev @jsenv/plugin-explorer
```

**Usage**

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginExplorer } from "@jsenv/plugin-explorer";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [jsenvPluginExplorer()],
});
```

Your main HTML file can be opened by visiting the exact url, like `http://localhost:3456/index.html`:

![Title 2023-05-11 09-10-47](https://github.com/jsenv/core/assets/443639/8af16b6c-7641-4b63-9e15-fbcb42dc59c2)

It's possible to keep `http://localhost:3456` equivalent to `http://localhost:3456/index.html` by configuring a `pathname` where explorer should be served:

```js
jsenvPluginExplorer({
  pathname: "/explore",
});
```

And it's possible to configure the group of files as follow:

```js
jsenvPluginExplorer({
  pathname: "/explore",
  groups: {
    "main files": {
      "./**/*.html": true,
      "./**/*.test.html": false,
    },
    "spec files": {
      "./**/*.test.html": true,
    },
  },
});
```

The page displays "main files" and "spec files":

![Exploring 2023-05-22 16-02-14](https://github.com/jsenv/core/assets/443639/b9d4c7d1-5db7-4cc5-b1b9-fcb3e138b7bb)

## Toolbar

The Toolbar plugin adds an interactive toolbar to your application during development. It allows, for example, temporarily disabling autoreload on change.

**Installation**

```console
npm i --save-dev @jsenv/plugin-toolbar
```

**Usage**

```js
import { startDevServer } from "@jsenv/core";
import { jsenvPluginToolbar } from "@jsenv/plugin-toolbar";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("../src/"),
  plugins: [jsenvPluginToolbar()],
});
```

By default the toolbar is hidden, there is a discrete way to open it at the bottom right of the page.

![Title 2022-12-12 09-42-28](https://user-images.githubusercontent.com/443639/207000431-4948938b-a434-4a19-b80d-af918610382a.png)

When hovering this area, a small strip is displayed

![Title 2022-12-12 09-45-19](https://user-images.githubusercontent.com/443639/207000795-afa7cb84-5e7c-45ae-99e4-8150001db95e.png)

It can be clicked to open the toolbar

![Title 2022-12-12 09-46-14](https://user-images.githubusercontent.com/443639/207001058-3a04a103-8eaf-44ef-bd06-22b4621547dc.png)

The toolbar is composed as follows:

![Title 2022-12-13 14-03-55](https://user-images.githubusercontent.com/443639/207327042-433329a6-3008-44f1-9b36-d976d574be3d.png)

| Component           | Description                                        |
| ------------------- | -------------------------------------------------- |
| Index button        | Link to the explorer/index page                    |
| Execution indicator | Displays state of this HTML page execution         |
| Server indicator    | Displays state of connection with jsenv dev server |
| Settings button     | Button to open toolbar settings                    |
| Close button        | Button to close the toolbar                        |

# Writing a plugin

A plugin is an object whose methods are called for each file served or built:

```js
const pluginReplaceFoo = () => {
  return {
    name: "replace_foo",
    transformUrlContent: {
      js_module: (urlInfo) => {
        return urlInfo.content.replaceAll("foo", "bar");
      },
    },
  };
};
```

Everything a plugin can do is documented in [Jsenv plugins API](../../contributors/b_jsenv_plugins_api.md).

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../features/features.md">&lt; Features</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Plugins
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../test/test.md">&gt; Test</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
