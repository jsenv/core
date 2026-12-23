<!-- TITLE: Getting started -->

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      Getting started
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../dev/dev.md">&gt; Dev</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->

Jsenv is a set of tools to develop, build and test JavaScript projects. It relies on web standards: source files are regular files a browser or Node.js can execute, and jsenv transforms only what the targeted runtimes do not support.

<!-- PLACEHOLDER_START:TOC_INLINE -->

# Table of contents

<ol>
  <li>
    <a href="#starting-a-new-project">
      Starting a new project
    </a>
  </li>
  <li>
    <a href="#adding-jsenv-to-an-existing-project">
      Adding jsenv to an existing project
    </a>
  </li>
  <li>
    <a href="#the-packages">
      The packages
    </a>
  </li>
</ol>

<!-- PLACEHOLDER_END -->

# Starting a new project

The CLI creates a project already configured, from a template: web, web components, React, Preact or Node.js package.

```console
npx @jsenv/cli
```

# Adding jsenv to an existing project

```console
npm i --save-dev @jsenv/core
```

Jsenv is used from regular JavaScript files, executed with `node`. There is no configuration file: everything is passed as parameters to functions such as `startDevServer` and `build`. A typical project looks like this:

```console
project/
  dist/          -> build files, written by scripts/build.mjs
  scripts/
    build.mjs
    dev.mjs
    test.mjs
  src/           -> source files
    index.html
  package.json
```

- `scripts/dev.mjs`: starts a server for the files in `src/`. See [Dev](../dev/dev.md).
- `scripts/build.mjs`: optimizes the files from `src/` and writes them into `dist/`. See [Build](../build/build.md).
- `scripts/test.mjs`: executes the test files. See [Test](../test/test.md).

Any other structure works, [NPM workspaces](https://docs.npmjs.com/cli/using-npm/workspaces)<sup>↗</sup> included. Keeping source files in a directory of their own is recommended: it is the directory the dev server serves and watches.

Declare the files in _package.json_:

```json
"scripts": {
  "dev": "node ./scripts/dev.mjs",
  "build": "node ./scripts/build.mjs",
  "test": "node ./scripts/test.mjs"
}
```

Then run them with `npm run dev`, `npm run build` and `npm run test`.

# The packages

| Package                                                                                                          | What it is for                                                                    |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `@jsenv/core`                                                                                                    | Dev server, build and build server                                                |
| [@jsenv/test](../test/test.md)                                                                                   | Execute test files in web browsers and Node.js                                    |
| [@jsenv/assert](../../../packages/tooling/assert)                                                                | Assertions with readable diffs                                                    |
| [@jsenv/snapshot](../../../packages/tooling/snapshot)                                                            | Snapshot testing                                                                  |
| [@jsenv/navi](../../../packages/frontend/navi)                                                                   | Preact framework for web applications: routing, data, forms, popups, layout, text |
| [@jsenv/server](../../../packages/backend/server)                                                                | HTTP server for Node.js                                                           |
| [@jsenv/pwa](../../../packages/frontend/pwa), [@jsenv/service-worker](../../../packages/frontend/service-worker) | Installable web applications that work offline                                    |
| [@jsenv/https-local](../../../packages/tooling/https-local)                                                      | Locally trusted certificates                                                      |

Plugins adding support for React, Preact, CommonJS and more are listed in [Plugins](../plugins/plugins.md). Every package is in the [packages](../../../packages/) directory.

<!-- PLACEHOLDER_START:NAV_PREV_NEXT -->

<table>
  <tr>
    <td width="2000px" align="left" nowrap>
      Getting started
    </td>
    <td width="2000px" align="right" nowrap>
      <a href="../dev/dev.md">&gt; Dev</a>
    </td>
  </tr>
</table>

<!-- PLACEHOLDER_END -->
