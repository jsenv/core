import { build } from "@jsenv/core";

await build({
  logs: {
    animated: false,
  },
  sourceDirectoryUrl: import.meta.resolve("./src/"),
  buildDirectoryUrl: import.meta.resolve("./dist/"),
  entryPoints: {
    "./index.html": {
      bundling: false,
      minification: false,
    },
  },
});
