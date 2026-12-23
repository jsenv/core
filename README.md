# @jsenv/core

[![npm package](https://img.shields.io/npm/v/@jsenv/core.svg?logo=npm&label=package)](https://www.npmjs.com/package/@jsenv/core)

## Overview

Jsenv is a suite of tools for JavaScript projects that prioritizes standards and simplicity, making it ideal for both beginners and those who need straightforward tools.

## Installation

```console
npm install --save-dev @jsenv/core
```

> **Compatibility**: Mac, Windows, and Linux with Node.js 22.22+ or 24.11+.

## Documentation

See the [user documentation](https://github.com/jsenv/core/blob/main/docs/users/users.md). It starts with [Getting started](https://github.com/jsenv/core/blob/main/docs/users/getting_started/getting_started.md), which also lists the other packages.

## Basic Usage

Start a development server:

```js
import { startDevServer } from "@jsenv/core";

await startDevServer({
  sourceDirectoryUrl: import.meta.resolve("./"),
});
```

## Core Features

`@jsenv/core` provides three main tools:

1. **Dev Server**: Serves source files with live reloading to facilitate development
2. **Build**: Optimizes source files into a specified directory for production
3. **Build Server**: Serves the built files, allowing for testing and verifying the production build

A test runner is available separately in [@jsenv/test](https://github.com/jsenv/core/blob/main/docs/users/test/test.md): it executes test files in web browsers and Node.js.

## Key Advantages

- **Standards-first approach**: Built on web standards rather than custom abstractions
- **Robust versioning**: Avoids cascading hash changes during builds
- **Broad browser compatibility**: Works with modern and older browsers
- **Simple API**: Designed for clarity and ease of use

## Quick Start

The easiest way to try jsenv is with the CLI:

```console
npx @jsenv/cli
```

The CLI provides templates for web applications, React projects, and Node.js packages to get you started quickly.

Read more in [@jsenv/cli](https://github.com/jsenv/core/tree/main/packages/related/cli#jsenvcli).

## Name

"jsenv" stands for JavaScript environments: web browsers and Node.js.
