<!-- TITLE: Referencing files -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../build/build.md">&lt; Build</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Referencing files
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../features/features.md">&gt; Features</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This page explains how to reference files within different types of files (e.g., referencing a CSS file from a JavaScript module).
Jsenv relies on web standards for file referencing, so this guide focuses on standard practices.

<!-- PLACEHOLDER_START:TOC_INLINE -->

# Table of contents

<ol>
  <li>
    <a href="#general-notes">
      General notes
    </a>
      <ul>
        <li>
          <a href="#leading-slash">
            Leading slash
          </a>
        </li>
        <li>
          <a href="#external-urls">
            External urls
          </a>
        </li>
        <li>
          <a href="#browser-compatibility">
            Browser compatibility
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#html">
      HTML
    </a>
      <ul>
        <li>
          <a href="#inline-script-and-style">
            Inline &lt;script&gt; and &lt;style&gt;
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#css">
      CSS
    </a>
  </li>
  <li>
    <a href="#javascript-modules">
      JavaScript modules
    </a>
      <ul>
        <li>
          <a href="#css-import">
            CSS import
          </a>
        </li>
        <li>
          <a href="#urls">
            Urls
          </a>
        </li>
        <li>
          <a href="#worker-urls">
            Worker URLs
          </a>
        </li>
        <li>
          <a href="#json-import">
            JSON import
          </a>
        </li>
        <li>
          <a href="#text-import">
            Text import
          </a>
        </li>
      </ul>
  </li>
  <li>
    <a href="#classic-javascript">
      Classic JavaScript
    </a>
  </li>
</ol>

<!-- PLACEHOLDER_END -->

# General notes

## Leading slash

Prefer using a leading slash (/) over relative paths (../) for file references. This ensures consistency and avoids complex path structures.

```css
/* Avoid */
background-image: url("../../logo.png");

/* Prefer */
background-image: url("/logo.png");
```

You can also reference files using the package name by adding the following to your package.json:

```json
{
  "exports": {
    "./*": "./*"
  }
}
```

This configuration enables referencing any file within your package using the package name as a prefix. For example:

```css
/* Reference assets directly from your package */
background-image: url("package-name/src/logo.png");
```

This approach has several benefits:

- Works consistently regardless of the file's location in your project
- Simplifies refactoring since paths don't need to be updated when files move
- Matches Node.js path resolution patterns, avoiding the need to configure tools like VSCode or ESLint to understand where your root directory is (which is necessary when using leading slashes)

## External urls

External URLs (e.g., `https://fonts.googleapis.com/css2?family=Roboto`) are preserved during development and in build outputs.

## Browser compatibility

Jsenv transforms modern features (e.g., `import`, `import.meta`, `document.adoptedStyleSheets`) to ensure compatibility with older browsers.

# HTML

In HTML, file references are recognized in elements like `<link>`, `<script>`, `<img>`, and `<a>`. Inline `<script>` and `<style>` tags are also detected.

**Example:**

```html
<!doctype html>
<html>
  <head>
    <title>Title</title>
    <meta charset="utf-8" />
    <link rel="preload" href="./image.jpg" />
    <link rel="preload" href="./script.js" as="script" />
    <link rel="modulepreload" href="./module.js" />
    <link
      rel="stylesheet"
      href="https://fonts.googleapis.com/css2?family=Roboto"
      crossorigin="anonymous"
    />
  </head>

  <body>
    Hello world
    <iframe src="./iframe.html"></iframe>
    <a href="./page.html">page</a>
    <picture>
      <source srcset="image_320.jpg 320w, image_640.jpg 640w" />
      <img src="image.jpg" alt="logo" />
    </picture>
    <script src="script.js"></script>
    <script type="module" src="module.js"></script>
  </body>
</html>
```

## Inline `<script>` and `<style>`

Inline `<script>` and `<style>` tags are supported.

**Example:**

```html
<!doctype html>
<html>
  <head>
    <title>Title</title>
    <meta charset="utf-8" />
    <style>
      body {
        background: green;
      }
    </style>
  </head>

  <body>
    <script>
      console.log("hello world");
    </script>
    <script type="module">
      try {
        await import("./main.js");
      } catch (e) {
        console.error(`error while importing "main.js"`);
      }
    </script>
  </body>
</html>
```

# CSS

In CSS, use `@import` to reference other CSS files and `url()` for assets like images.

**Example:**

```css
@import "./file.css";

body {
  background-image: url(./logo.png);
}
```

> **Note**  
> `@import` is not supported in [CSS module scripts](#css-import). This is documented in https://web.dev/css-module-scripts/#@import-rules-not-yet-allowed<sup>↗</sup>

# JavaScript modules

JavaScript modules refers to js executed in a context where it has access to `import` and `import.meta`.  
In these files the following is recognized:

## CSS import

Import CSS files as modules using the `type: "css"` attribute.

**Example:**

```js
import sheetA from "./a.css" with { type: "css" };
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheetA];

// And the dynamic import equivalent
const cssModuleB = await import("./b.css", {
  with: { type: "css" },
});
document.adoptedStyleSheets = [
  ...document.adoptedStyleSheets,
  cssModuleB.default,
];
```

**Tip**: When importing CSS with a side effect import the stylesheet is injected in the document for you.

**Example:**

```js
import "./a.css" with { type: "css" }; // will inject CSS in the document for you
```

## Urls

Use the `URL` constructor or `import.meta.resolve` to reference files.

**Example:**

```js
const imageUrl = new URL("./image.png", import.meta.url);
const textUrl = import.meta.resolve("./file.txt");
```

The way you want to use that url afterwards is up to you; some prevalent use cases:

```js
// inject css in the document
const cssUrl = new URL("./style.css", import.meta.url);
const link = document.createElement("link");
link.rel = "stylesheet";
link.href = cssUrl;
document.head.appendChild(link);

// inject an image in the document
const imageUrl = new URL("./img.png", import.meta.url);
const img = document.createElement("img");
img.src = imageUrl;
document.body.appendChild(img);
```

## Worker URLs

Depending on how the worker file is written, one of the 2 solutions below must be used:

1. Classic worker

```js
const worker = new Worker(new URL("/worker.js", import.meta.url));
```

2. Module worker

```js
const worker = new Worker(new URL("/worker.js", import.meta.url), {
  type: "module",
});
```

Jsenv also recognizes [serviceWorker.register()](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register)<sup>↗</sup> and [new SharedWorker()](https://developer.mozilla.org/en-US/docs/Web/API/SharedWorker)<sup>↗</sup>.

Here again `import.meta.resolve` can be used:

```diff
-   new URL("/worker.js", import.meta.url);
+   import.meta.resolve("/worker.js");
```

## JSON import

Import JSON files using the `type: "json"` attribute.

**Example:**

```js
import data from "./data.json" with { type: "json" };

console.log(data);

// or the dynamic import equivalent
const jsonModule = await import("./data.json", {
  with: { type: "json" },
});

console.log(jsonModule.default);
```

## Text import

Import text files using the `type: "text"` attribute (non-standard, supported by Jsenv).

**Example:**

```js
import text from "./data.txt" with { type: "text" };

console.log(text);
```

# Classic JavaScript

For classic JavaScript (loaded via `<script>` tags), use `document.currentScript.src` or `window.location` to reference files.

**Example:**

```html
<script src="./file.js"></script>
```

_file.js_:

```js
const imageUrl = new URL("./img.png", document.currentScript.src);

const img = document.createElement("img");
img.src = imageUrl;
document.body.appendChild(img);
```

When js is inlined between `<script>` tags inside html `window.location` must be used.

```diff
<script>
-   const jsonUrl = new URL("./data.json", document.currentScript.src);
+   const jsonUrl = new URL('./file.json', window.location);
</script>
```

It is because `document.currentScript.src` is `undefined` for inline JavaScript.

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../build/build.md">&lt; Build</a>
    </td>
    <td width="2000px" align="center" nowrap>
      Referencing files
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../features/features.md">&gt; Features</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
