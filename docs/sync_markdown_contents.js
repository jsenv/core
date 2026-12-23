import { syncMarkdown } from "@jsenv/md-up";

syncMarkdown(new URL("./users/users.md", import.meta.url), {
  // same order as the list in users.md
  directoryOrder: [
    "getting_started",
    "dev",
    "dev_on_a_phone",
    "build",
    "referencing_files",
    "features",
    "plugins",
    "test",
    "test_in_node",
    "build_a_package",
  ],
});
syncMarkdown(
  new URL("../packages/tooling/assert/tests/readme.md", import.meta.url),
);
syncMarkdown(
  new URL("../packages/tooling/file-size-impact/readme.md", import.meta.url),
);
