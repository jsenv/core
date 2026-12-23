import { assert } from "@jsenv/assert";
import {
  readFileSync,
  removeEntrySync,
  writeFileSync,
} from "@jsenv/filesystem";

import { takeFileSnapshot } from "@jsenv/snapshot";
import { FileContentAssertionError } from "@jsenv/snapshot/src/errors.js";

const snapshotFileUrl = new URL("./snapshots/file.png", import.meta.url);
const test = (callback) => {
  removeEntrySync(snapshotFileUrl, { allowUseless: true });
  try {
    callback();
  } finally {
    removeEntrySync(snapshotFileUrl, { allowUseless: true });
  }
};

test(() => {
  writeFileSync(
    snapshotFileUrl,
    readFileSync(new URL("./fixtures/map_actual.png", import.meta.url)),
  );
  const fileSnapshot = takeFileSnapshot(snapshotFileUrl);
  writeFileSync(
    snapshotFileUrl,
    readFileSync(new URL("./fixtures/map_expect.png", import.meta.url)),
  );
  try {
    fileSnapshot.compare(true);
    throw new Error("should throw");
  } catch (e) {
    assert({
      actual: e,
      expect:
        new FileContentAssertionError(`snapshot comparison failed for "file.png"
--- reason ---
7616 pixels have changed (4.220%)
--- file ---
${snapshotFileUrl.href}`),
    });
  }
});

test(() => {
  writeFileSync(
    snapshotFileUrl,
    readFileSync(new URL("./fixtures/restau_actual.png", import.meta.url)),
  );
  const fileSnapshot = takeFileSnapshot(snapshotFileUrl, {
    // 0.153% of the pixels differ between the two fixtures
    png: { maxDiffRatio: 0.002 },
  });
  writeFileSync(
    snapshotFileUrl,
    readFileSync(new URL("./fixtures/restau_expect.png", import.meta.url)),
  );
  fileSnapshot.compare(true);
});
