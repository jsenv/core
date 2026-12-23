import { assert } from "@jsenv/assert";
import {
  assertAndNormalizeDirectoryUrl,
  assertAndNormalizeFileUrl,
  comparePathnames,
  ensureEmptyDirectorySync,
  readEntryStatSync,
  removeDirectorySync,
  removeFileSync,
  writeFileSync,
} from "@jsenv/filesystem";
import { URL_META } from "@jsenv/url-meta";
import {
  ensurePathnameTrailingSlash,
  urlToFilename,
  urlToRelativeUrl,
} from "@jsenv/urls";
import { CONTENT_TYPE } from "@jsenv/utils/src/content_type/content_type.js";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { comparePngFilesDetailed } from "./compare_png_files.js";
import {
  ExtraFileAssertionError,
  FileContentAssertionError,
  FileContentNotFoundAssertionError,
  FileMissingAssertionError,
} from "./errors.js";
import { replaceFluctuatingValues } from "./replace_fluctuating_values.js";

/**
 * Read then remove a file, so that what the code writes there can be compared
 * to what it wrote on a previous run.
 *
 * @param {string|URL} fileUrl
 * @param {Object} [options]
 * @param {Object} [options.png] How to compare a ".png", see comparePngFilesDetailed
 * @returns {{
 *   compare: (throwWhenDiff?: boolean) => void,
 *   update: (content: string|Buffer, options?: { mockFluctuatingValues?: boolean, rootDirectoryUrl?: string|URL, throwWhenDiff?: boolean }) => void,
 *   restore: () => void,
 * }}
 *   "compare" throws on a difference in CI, or when throwWhenDiff is true.
 *   "update" writes content, fluctuating values replaced, then compares.
 *   "restore" puts the file back as it was.
 */
export const takeFileSnapshot = (fileUrl, { png } = {}) => {
  fileUrl = assertAndNormalizeFileUrl(fileUrl);
  const fileSnapshot = createFileSnapshot(fileUrl, { png });
  removeFileSync(fileUrl, { allowUseless: true });
  const compare = (throwWhenDiff = process.env.CI) => {
    fileSnapshot.compare(createFileSnapshot(fileUrl, { png }), {
      throwWhenDiff,
    });
  };
  return {
    compare,
    update: (
      content,
      { mockFluctuatingValues = true, rootDirectoryUrl, throwWhenDiff } = {},
    ) => {
      if (mockFluctuatingValues) {
        content = replaceFluctuatingValues(content, {
          fileUrl,
          rootDirectoryUrl,
        });
      }
      writeFileSync(fileUrl, content);
      compare(throwWhenDiff);
    },
    restore: fileSnapshot.restore,
  };
};
const createFileSnapshot = (fileUrl, { png } = {}) => {
  const fileSnapshot = {
    type: "file",
    url: fileUrl,
    stat: null,
    contentType: CONTENT_TYPE.fromUrlExtension(fileUrl),
    content: "",
    compare: (nextFileSnapshot, { throwWhenDiff }) => {
      const filename = urlToFilename(fileUrl);
      const failureMessage = `snapshot comparison failed for "${filename}"`;

      if (!nextFileSnapshot.stat) {
        if (!throwWhenDiff) {
          return;
        }
        const fileNotFoundAssertionError =
          new FileContentNotFoundAssertionError(`${failureMessage}
--- reason ---
file not found
--- file ---
${fileUrl}`);
        throw fileNotFoundAssertionError;
      }
      if (!fileSnapshot.stat) {
        return;
      }
      const fileContent = fileSnapshot.content;
      const nextFileContent = nextFileSnapshot.content;
      if (Buffer.isBuffer(nextFileContent)) {
        if (nextFileContent.equals(fileContent)) {
          return;
        }
        let reason = "content has changed";
        if (fileSnapshot.contentType === "image/png") {
          const pngComparison = comparePngFilesDetailed(
            fileContent,
            nextFileContent,
            png,
          );
          if (pngComparison.same) {
            // restore old version to prevent git diff
            writeFileSync(fileUrl, fileContent);
            return;
          }
          reason = describePngDiff(pngComparison);
        }
        if (!throwWhenDiff) {
          return;
        }
        const fileContentAssertionError =
          new FileContentAssertionError(`${failureMessage}
--- reason ---
${reason}
--- file ---
${fileUrl}`);
        throw fileContentAssertionError;
      }
      if (nextFileContent === fileContent) {
        return;
      }
      if (!throwWhenDiff) {
        return;
      }
      assert({
        message: failureMessage,
        actual: nextFileContent,
        expect: fileContent,
        details: fileUrl,
        forceMultilineDiff: true,
        MAX_CONTEXT_BEFORE_DIFF: 10,
        MAX_CONTEXT_AFTER_DIFF: 10,
      });
    },
    restore: () => {
      if (!fileSnapshot.stat) {
        removeFileSync(fileUrl, { allowUseless: true });
        return;
      }
      writeFileSync(fileUrl, fileSnapshot.content);
    },
  };

  try {
    fileSnapshot.stat = readEntryStatSync(new URL(fileUrl));
  } catch (e) {
    if (e.code === "ENOENT") {
      return fileSnapshot;
    }
    throw e;
  }
  if (!fileSnapshot.stat.isFile()) {
    throw new Error(`file expect at ${fileUrl}`);
  }

  const isTextual = CONTENT_TYPE.isTextual(fileSnapshot.contentType);
  if (isTextual) {
    const contentAsString = readFileSync(new URL(fileUrl), "utf8");
    if (process.platform === "win32") {
      // ensure unix line breaks
      fileSnapshot.content = contentAsString.replace(/\r\n/g, "\n");
    } else {
      fileSnapshot.content = contentAsString;
    }
  } else {
    fileSnapshot.content = readFileSync(new URL(fileUrl));
  }
  return fileSnapshot;
};

/**
 * Read then remove the content of a directory, so that what the code writes
 * there can be compared to what it wrote on a previous run.
 *
 * @param {string|URL} directoryUrl
 * @param {Object} [pattern] What to do with the files matching each url pattern:
 *   true or "compare", "compare_presence_only" (content is not compared),
 *   false or "ignore" (left where it is, never reported).
 *   Everything is compared by default except directories starting with a dot.
 * @param {Object} [options]
 * @param {Object} [options.png] How to compare ".png" files, see comparePngFilesDetailed
 * @returns {{ compare: (throwWhenDiff?: boolean) => void, addFile: (relativeUrl: string, content: string|Buffer) => void, restore: () => void }}
 *   "compare" throws on a difference in CI, or when throwWhenDiff is true.
 */
export const takeDirectorySnapshot = (
  directoryUrl,
  pattern = {
    "**/*": true,
    "**/.*/": false,
  },
  { png } = {},
) => {
  directoryUrl = assertAndNormalizeDirectoryUrl(directoryUrl);
  directoryUrl = new URL(directoryUrl);
  const associations = URL_META.resolveAssociations(
    {
      action: pattern,
    },
    directoryUrl,
  );
  const shouldVisitDirectory = (url) => {
    return URL_META.urlChildMayMatch({
      url,
      associations,
      predicate: (meta) => meta.action && meta.action !== "ignore",
    });
  };
  const shouldIncludeFile = (url) => {
    const meta = URL_META.applyAssociations({
      url,
      associations,
    });
    return (
      meta.action === true ||
      meta.action === "compare" ||
      meta.action === "compare_presence_only"
    );
  };
  const shouldCompareFileContent = (url) => {
    const meta = URL_META.applyAssociations({
      url,
      associations,
    });
    return meta.action === true || meta.action === "compare";
  };
  const directorySnapshot = createDirectorySnapshot(directoryUrl, {
    shouldVisitDirectory,
    shouldIncludeFile,
    shouldCompareFileContent,
    png,
    clean: true,
  });
  return {
    __snapshot: directorySnapshot,
    compare: (throwWhenDiff = process.env.CI) => {
      const nextDirectorySnapshot = createDirectorySnapshot(directoryUrl, {
        shouldVisitDirectory,
        shouldIncludeFile,
        shouldCompareFileContent,
        png,
      });
      directorySnapshot.compare(nextDirectorySnapshot, { throwWhenDiff });
    },
    addFile: (relativeUrl, content) => {
      writeFileSync(new URL(relativeUrl, directoryUrl), content);
    },
    restore: () => {
      if (!directorySnapshot.stat) {
        removeDirectorySync(directoryUrl, {
          recursive: true,
          allowUseless: true,
        });
        return;
      }
      if (directorySnapshot.empty) {
        ensureEmptyDirectorySync(directoryUrl);
        return;
      }
      // remove what was written since the snapshot was taken
      createDirectorySnapshot(directoryUrl, {
        shouldVisitDirectory,
        shouldIncludeFile,
        shouldCompareFileContent,
        clean: true,
      });
      directorySnapshot.restore();
    },
  };
};
const createDirectorySnapshot = (
  directoryUrl,
  {
    shouldVisitDirectory,
    shouldIncludeFile,
    shouldCompareFileContent,
    png,
    clean,
  },
) => {
  const directorySnapshot = {
    type: "directory",
    url: directoryUrl.href,
    stat: null,
    empty: false,
    contentSnapshot: {},
    compare: (nextDirectorySnapshot, { throwWhenDiff }) => {
      const dirname = `${urlToFilename(directoryUrl)}/`;
      const failureMessage = `snapshot comparison failed for "${dirname}"`;
      if (!directorySnapshot.stat || directorySnapshot.empty) {
        // the snapshot taken for directory/file/whatever is empty:
        // - first time code executes:
        //   it defines snapshot that will be used for comparison by future runs
        // - snapshot have been cleaned:
        //   we want to re-generated all snapshots without failing tests
        //   (happens when we know beforehand snapshot will change and we just want
        //   to review them using git diff)
        return;
      }
      const directoryContentSnapshot = directorySnapshot.contentSnapshot;
      const relativeUrls = Object.keys(directoryContentSnapshot);
      const nextDirectoryContentSnapshot =
        nextDirectorySnapshot.contentSnapshot;
      const nextRelativeUrls = Object.keys(nextDirectoryContentSnapshot);
      // first compare the content
      {
        for (const relativeUrl of relativeUrls) {
          const snapshot = directoryContentSnapshot[relativeUrl];
          // a directory is always entered: a pattern like "**/*.txt" matches
          // the files it contains, not the directory itself
          if (
            snapshot.type === "file" &&
            !shouldCompareFileContent(new URL(relativeUrl, directoryUrl))
          ) {
            continue;
          }
          const nextSnapshot = nextDirectoryContentSnapshot[relativeUrl];
          if (nextSnapshot && nextSnapshot.type === snapshot.type) {
            snapshot.compare(nextSnapshot, {
              throwWhenDiff: relativeUrl.endsWith(".gif")
                ? false
                : throwWhenDiff,
            });
          }
        }
      }
      // missing content
      if (throwWhenDiff) {
        const missingRelativeUrls = relativeUrls.filter(
          (relativeUrl) =>
            !nextRelativeUrls.includes(relativeUrl) ||
            // a file became a directory, or the opposite
            nextDirectoryContentSnapshot[relativeUrl].type !==
              directoryContentSnapshot[relativeUrl].type,
        );
        const missingFileCount = missingRelativeUrls.length;
        if (missingFileCount > 0) {
          const missingUrls = missingRelativeUrls.map(
            (relativeUrl) => new URL(relativeUrl, directoryUrl).href,
          );
          if (missingFileCount === 1) {
            const fileMissingAssertionError =
              new FileMissingAssertionError(`${failureMessage}
--- reason ---
"${missingRelativeUrls[0]}" directory entry is missing
--- missing entry ---
${missingUrls[0]}`);
            throw fileMissingAssertionError;
          }
          const fileMissingAssertionError =
            new FileMissingAssertionError(`${failureMessage}
--- reason ---
${missingFileCount} directory entries are missing
--- missing entries ---
${missingUrls.join("\n")}`);
          throw fileMissingAssertionError;
        }
      }
      // unexpected content
      if (throwWhenDiff) {
        const extraRelativeUrls = nextRelativeUrls.filter(
          (nextRelativeUrl) => !relativeUrls.includes(nextRelativeUrl),
        );
        const extraFileCount = extraRelativeUrls.length;
        if (extraFileCount > 0) {
          const extraUrls = extraRelativeUrls.map(
            (relativeUrl) => new URL(relativeUrl, directoryUrl).href,
          );
          if (extraFileCount === 1) {
            const extraFileAssertionError =
              new ExtraFileAssertionError(`${failureMessage}
--- reason ---
"${extraRelativeUrls[0]}" directory entry is unexpected
--- unexpected entry ---
${extraUrls[0]}`);
            throw extraFileAssertionError;
          }
          const extraFileAssertionError =
            new ExtraFileAssertionError(`${failureMessage}
--- reason ---
${extraFileCount} directory entries are unexpected
--- unexpected entries ---
${extraUrls.join("\n")}`);
          throw extraFileAssertionError;
        }
      }
    },
    restore: () => {
      mkdirSync(directoryUrl, { recursive: true });
      for (const relativeUrl of Object.keys(
        directorySnapshot.contentSnapshot,
      )) {
        directorySnapshot.contentSnapshot[relativeUrl].restore();
      }
    },
  };
  try {
    directorySnapshot.stat = readEntryStatSync(new URL(directoryUrl));
  } catch (e) {
    if (e.code === "ENOENT") {
      return directorySnapshot;
    }
    if (e.code === "ENOTDIR") {
      // trailing slash is forced on directoryUrl
      // as a result Node.js throw ENOTDIR when doing "stat" operation
      throw new Error(`directory expected at ${directoryUrl}`);
    }
    throw e;
  }
  if (!directorySnapshot.stat.isDirectory()) {
    throw new Error(`directory expected at ${directoryUrl}`);
  }
  const entryNames = readdirSync(directoryUrl);
  if (entryNames.length === 0) {
    directorySnapshot.empty = true;
    return directorySnapshot;
  }
  const contentSnapshotNaturalOrder = {};
  try {
    const directoryItemArray = readdirSync(directoryUrl);
    for (const directoryItem of directoryItemArray) {
      let directoryItemUrl;
      if (directoryItem === "file:") {
        // without this check it would create infinite loop
        directoryItemUrl = new URL(`${directoryUrl}${directoryItem}`);
      } else {
        directoryItemUrl = new URL(directoryItem, directoryUrl);
      }
      let directoryItemStat;
      try {
        directoryItemStat = readEntryStatSync(directoryItemUrl);
      } catch (e) {
        if (e.code === "ENOENT") {
          continue;
        }
        throw e;
      }
      const relativeUrl = urlToRelativeUrl(directoryItemUrl, directoryUrl);
      if (directoryItemStat.isDirectory()) {
        ensurePathnameTrailingSlash(directoryItemUrl);
        if (!shouldVisitDirectory(directoryItemUrl.href)) {
          continue;
        }
        const subdirSnapshot = createDirectorySnapshot(directoryItemUrl, {
          shouldVisitDirectory,
          shouldIncludeFile,
          shouldCompareFileContent,
          png,
          clean,
        });
        contentSnapshotNaturalOrder[relativeUrl] = subdirSnapshot;
        // what is left inside is ignored by the snapshot and must be kept
        if (clean && readdirSync(directoryItemUrl).length === 0) {
          removeDirectorySync(directoryItemUrl);
        }
        continue;
      }
      if (!shouldIncludeFile(directoryItemUrl.href)) {
        continue;
      }
      contentSnapshotNaturalOrder[relativeUrl] = createFileSnapshot(
        directoryItemUrl,
        { png },
      );
      if (clean) {
        removeFileSync(directoryItemUrl, { allowUseless: true });
      }
    }
  } catch (e) {
    if (e && e.code === "ENOENT") {
    } else {
      throw e;
    }
  }
  const relativeUrls = Object.keys(contentSnapshotNaturalOrder);
  relativeUrls.sort(comparePathnames);
  relativeUrls.forEach((relativeUrl) => {
    directorySnapshot.contentSnapshot[relativeUrl] =
      contentSnapshotNaturalOrder[relativeUrl];
  });
  return directorySnapshot;
};

const describePngDiff = ({ reason, diffPixelCount, diffRatio }) => {
  if (reason === "size") {
    return "image dimensions have changed";
  }
  if (reason === "unreadable") {
    return "image cannot be compared";
  }
  const diffPercentage = (diffRatio * 100).toFixed(3);
  return `${diffPixelCount} pixels have changed (${diffPercentage}%)`;
};
