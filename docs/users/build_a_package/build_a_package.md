<!-- TITLE: Build a package -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../test_in_node/test_in_node.md">&lt; Test in Node.js</a>
    </td>
    <td width="2000px" align="right" nowrap>
      Build a package
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

This page explains how to use jsenv to build **packages** (libraries, utilities, etc.) rather than complete applications. Unlike building web applications covered in [Build](../build/build.md), package builds are designed to create reusable modules that can be consumed by other projects.

## Package Mode

When building packages, jsenv provides a special `mode: "package"` configuration that automatically sets appropriate defaults for package builds:

- **No minification** - Keeps code readable for debugging and inspection
- **No versioning** - Packages don't need cache-busting URLs
- **Preserves comments** - Maintains JSDoc and other important comments
- **Relative base URLs** - Uses `"./"` instead of `"/"` for better portability
- **Sourcemap files** - Writes sourcemaps as separate files (`sourcemaps: "file"`)

## Package Build Types

When building a package, you need to consider your target runtime environment:

1. **Node.js packages** - For server-side, CLI tools, build scripts
2. **Browser packages** - For client-side libraries, web components
3. **Universal packages** - For libraries that work in both environments

## Common Package Build Configuration

These settings apply to all package types:

### Dependency Management

With `mode: "package"`, the `dependencies` and `optionalDependencies` of your _package.json_ are not put in the build: the import is kept, and the dependency is installed along with your package.

Everything else is bundled, including `peerDependencies` and `devDependencies`. Peer dependencies have to stay out of the build, otherwise the project using your package ends up with two copies of them. Exclude them with `ignore`:

```js
// build.mjs
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./src/index.js": {
      buildRelativeUrl: "./my-package.js",
      mode: "package",
      runtimeCompat: { chrome: "125", firefox: "126", safari: "17.5" },
      ignore: {
        "file:///**/node_modules/react/": true,
        "file:///**/node_modules/react-dom/": true,
      },
    },
  },
});
```

Use `"file:///**/node_modules/": true` to exclude every package, and `packageDependencies: "include"` to bundle your dependencies too.

### Keeping dev code

Code inside `if (import.meta.dev)` is removed from a build. A package can publish a second build that keeps it, for example to display warnings while the project using the package is being developed. Set `dev: true` for that second build:

```js
// build.mjs
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../"),
  buildDirectoryUrl: import.meta.resolve("../dist/prod/"),
  entryPoints: {
    "./src/index.js": { buildRelativeUrl: "./index.js", mode: "package" },
  },
});

await build({
  sourceDirectoryUrl: import.meta.resolve("../"),
  buildDirectoryUrl: import.meta.resolve("../dist/dev/"),
  entryPoints: {
    "./src/index.js": {
      buildRelativeUrl: "./index.js",
      mode: "package",
      dev: true,
    },
  },
});
```

And expose it with the `"development"` condition in _package.json_, which the jsenv dev server and other dev servers follow:

```json
{
  "exports": {
    ".": {
      "development": "./dist/dev/index.js",
      "default": "./dist/prod/index.js"
    }
  }
}
```

## Building for Node.js

Building packages for Node.js reduces the number of files, which improves performance. Fewer files means faster startup times and reduced I/O overhead. For example, @jsenv/core itself uses this approach, transforming thousands of source files into a few dozen optimized files with intelligent code splitting.

### Basic Node.js Package Build

```js
// build.mjs
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./src/index.js": {
      buildRelativeUrl: "./index.js",
      mode: "package",
      runtimeCompat: {
        node: "22.0.0", // Target minimum Node.js version
      },
    },
  },
});
```

## Building for Browser

A package's target is not a floor imposed on the apps that consume it. Whatever
it is built with, the consuming app reads the published files and lowers them to
the target IT declares — so a package built for recent browsers is still usable
by an app supporting older ones, and pays nothing for browsers it never meets.
Aim it at what the package's own code needs, not at the widest audience you can
imagine. See [browser support](../build/build.md#browser-support).

The one exception is css written in JavaScript with `import.meta.css` that the
build cannot parse: a template holding a `${}` anywhere but in place of a css
value. It ships as written, and the consuming app cannot lower it either.

### Basic Browser Package Build

```js
// build.mjs
import { build } from "@jsenv/core";

await build({
  sourceDirectoryUrl: import.meta.resolve("../"),
  buildDirectoryUrl: import.meta.resolve("../dist/"),
  entryPoints: {
    "./src/index.js": {
      buildRelativeUrl: "./browser.js",
      mode: "package",
      runtimeCompat: {
        chrome: "125",
        edge: "125",
        firefox: "126",
        safari: "17.5",
      },
    },
  },
});
```

## Building Universal Packages

Universal packages work in both Node.js and browser environments. This requires careful consideration of:

- Runtime-specific APIs
- Module formats
- Dependency management

### Dual Build Strategy

Create separate builds for each environment. A given entry point can only appear once per `entryPoints` object, so building the same file for two environments means calling `build` twice, each with its own build directory:

```js
// build.mjs
import { build } from "@jsenv/core";

// Node.js build
await build({
  sourceDirectoryUrl: import.meta.resolve("../"),
  buildDirectoryUrl: import.meta.resolve("../dist/node/"),
  entryPoints: {
    "./src/index.js": {
      buildRelativeUrl: "./index.js",
      mode: "package",
      runtimeCompat: {
        node: "22.0.0",
      },
    },
  },
});

// Browser build
await build({
  sourceDirectoryUrl: import.meta.resolve("../"),
  buildDirectoryUrl: import.meta.resolve("../dist/browser/"),
  entryPoints: {
    "./src/index.js": {
      buildRelativeUrl: "./index.js",
      mode: "package",
      runtimeCompat: {
        chrome: "125",
        edge: "125",
        firefox: "126",
        safari: "17.5",
      },
    },
  },
});
```

### Package.json Configuration

Configure your package.json to support both environments:

```json
{
  "name": "my-universal-package",
  "type": "module",
  "exports": {
    ".": {
      "node": "./dist/node/index.js",
      "browser": "./dist/browser/index.js",
      "default": "./dist/browser/index.js"
    }
  },
  "main": "./dist/node/index.js",
  "browser": "./dist/browser/index.js"
}
```

## Advanced Package Configuration

### Conditional Builds

Build different versions based on conditions:

```js
const isProduction = process.env.NODE_ENV === "production";

entryPoints: {
  "./src/index.js": {
    buildRelativeUrl: "./index.js",
    mode: "package", // Sets package-appropriate defaults
    // Override defaults when needed
    minification: isProduction,
    sourcemaps: isProduction ? "none" : "file",
  },
},
```

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      <a href="../test_in_node/test_in_node.md">&lt; Test in Node.js</a>
    </td>
    <td width="2000px" align="right" nowrap>
      Build a package
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
