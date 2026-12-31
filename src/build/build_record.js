/*
 * What "skipWhenUpToDate" reads to know that a build would write what the build
 * directory already contains: everything the last build depended on and
 * everything it wrote, each with a hash.
 *
 * - Contents are compared, never dates: a git checkout moves dates without
 *   changing anything, or the other way around.
 * - The build directory is compared too: it can be committed, edited, or written
 *   by a build with other params.
 * - A doubt means a build. There is no record while a build runs, so an
 *   interrupted one leaves none, and none is written when what the build used
 *   cannot be told.
 *
 * What goes in the inputs is mostly known by the graph. The rest is told by the
 * code looking at the filesystem, through "addInput": the package.json files, and
 * the files that were looked for and not found, as creating one of them changes
 * what an import leads to. Those are recorded with null for hash.
 */

import { bufferToEtag, removeFileSync, writeFileSync } from "@jsenv/filesystem";
import { readCustomConditionsFromProcessArgs } from "@jsenv/node-esm-resolution";
import { urlToFilename } from "@jsenv/urls";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

// "src/" from the sources, "dist/" once built: the directory around the code that
// is running, not a directory of the sources. new URL("../", import.meta.url) says
// the latter to the build, which rewrites it into "../src/", missing from "dist/".
const moduleUrl = import.meta.url;
const jsenvOwnDirectoryUrl = new URL("../", moduleUrl).href;

// Written by package managers at each install. They stand for the files of
// node_modules a build depends on without having them in its graph: the code of
// the plugins, of the bundler, a package installed closer to its importer...
const installFileRelativeUrls = [
  "node_modules/.package-lock.json", // npm
  "node_modules/.pnpm/lock.yaml", // pnpm
  "node_modules/.yarn-integrity", // yarn 1
  "node_modules/.yarn-state.yml", // yarn
  "bun.lock",
  "bun.lockb",
];

export const createBuildRecord = ({
  sourceDirectoryUrl,
  buildDirectoryUrl,
  outDirectoryUrl,
  // sources of the entry points: several builds can write in the same directory
  entryPointKeys,
  // what must be equal, by name
  params,
  // files given by the caller
  files,
}) => {
  const recordId = createHash("sha256")
    .update(JSON.stringify([buildDirectoryUrl, entryPointKeys]))
    .digest("hex")
    .slice(0, 8);
  const recordFileUrl = new URL(
    `build_records/${urlToFilename(buildDirectoryUrl)}_${recordId}.json`,
    outDirectoryUrl,
  );
  // hashes: the values can be secrets and have no reason to be written on disk
  const paramEtags = {};
  for (const name of Object.keys(params)) {
    paramEtags[name] = contentToEtag(JSON.stringify(params[name]) ?? "");
  }

  const inputUrlSet = new Set(files);
  for (const entry of readdirSync(new URL(jsenvOwnDirectoryUrl), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isFile()) {
      inputUrlSet.add(pathToFileURL(`${entry.parentPath}/${entry.name}`).href);
    }
  }
  forEachSelfAndAncestorDirectoryUrl(sourceDirectoryUrl, (directoryUrl) => {
    for (const installFileRelativeUrl of installFileRelativeUrls) {
      inputUrlSet.add(`${directoryUrl}${installFileRelativeUrl}`);
    }
  });
  const addInput = (url) => {
    const urlObject = new URL(url);
    urlObject.search = "";
    urlObject.hash = "";
    inputUrlSet.add(urlObject.href);
    return urlObject.href;
  };

  return {
    addInput,
    observePackageDirectory: (packageDirectory) => {
      const visitedDirectoryUrlSet = new Set();
      return {
        ...packageDirectory,
        find: (url) => {
          const packageDirectoryUrl = packageDirectory.find(url);
          const urlString = String(url);
          if (urlString.startsWith("file:")) {
            forEachSelfAndAncestorDirectoryUrl(urlString, (directoryUrl) => {
              if (visitedDirectoryUrlSet.has(directoryUrl)) {
                return false;
              }
              visitedDirectoryUrlSet.add(directoryUrl);
              addInput(`${directoryUrl}package.json`);
              return directoryUrl !== packageDirectoryUrl;
            });
          }
          return packageDirectoryUrl;
        },
        read: (packageDirectoryUrl) => {
          addInput(new URL("./package.json", packageDirectoryUrl));
          return packageDirectory.read(packageDirectoryUrl);
        },
      };
    },
    /**
     * @returns {{ returnValue?: object, outdatedReason?: string }}
     */
    compare: () => {
      let record;
      try {
        record = JSON.parse(readFileSync(recordFileUrl, "utf8"));
      } catch {
        return { outdatedReason: "there is no record of the previous build" };
      }
      const paramNameSet = new Set([
        ...Object.keys(record.params),
        ...Object.keys(paramEtags),
      ]);
      for (const paramName of paramNameSet) {
        if (record.params[paramName] !== paramEtags[paramName]) {
          return { outdatedReason: `${paramName} is different` };
        }
      }
      for (const url of Object.keys(record.inputs)) {
        if (readEtag(url) !== record.inputs[url]) {
          return { outdatedReason: `${url} has changed` };
        }
      }
      for (const buildRelativeUrl of Object.keys(record.outputs)) {
        const buildFileUrl = new URL(buildRelativeUrl, buildDirectoryUrl).href;
        if (readEtag(buildFileUrl) !== record.outputs[buildRelativeUrl]) {
          return {
            outdatedReason: `${buildFileUrl} is not what the build wrote`,
          };
        }
      }
      return { returnValue: record.returnValue };
    },
    remove: () => {
      removeFileSync(recordFileUrl, { allowUseless: true });
    },
    /**
     * Must be called before writing in the build directory.
     *
     * @returns {{ inputs?: object, unknownReason?: string }}
     */
    captureInputs: ({ graphs, buildStartMs }) => {
      const readUrlSet = new Set();
      for (const graph of graphs) {
        for (const urlInfo of graph.urlInfoMap.values()) {
          if (urlInfo.isInline || urlInfo === graph.rootUrlInfo) {
            continue;
          }
          if (!urlInfo.url.startsWith("file:")) {
            continue;
          }
          // put in the build by the "http" param
          if (urlInfo.originalUrl?.startsWith("http")) {
            return {
              unknownReason: `${urlInfo.originalUrl} would have to be fetched to know if it has changed`,
            };
          }
          const isRead = urlInfo.content !== undefined;
          if (!isRead && urlInfo.url.endsWith("/")) {
            continue;
          }
          const inputUrl = addInput(urlInfo.url);
          if (urlInfo.data.fileStat) {
            readUrlSet.add(inputUrl);
          }
        }
      }
      const inputs = {};
      for (const url of inputUrlSet) {
        const etag = readEtag(url);
        if (
          etag === null
            ? readUrlSet.has(url)
            : etag !== DIRECTORY_ETAG && isChangedSince(url, buildStartMs)
        ) {
          return { unknownReason: `${url} has changed during the build` };
        }
        inputs[url] = etag;
      }
      return { inputs };
    },
    write: ({ inputs, updatedInputUrl, writtenFileContents, returnValue }) => {
      if (updatedInputUrl && Object.hasOwn(inputs, updatedInputUrl)) {
        inputs[updatedInputUrl] = readEtag(updatedInputUrl);
      }
      const outputs = {};
      for (const buildRelativeUrl of Object.keys(writtenFileContents)) {
        outputs[buildRelativeUrl] = contentToEtag(
          writtenFileContents[buildRelativeUrl],
        );
      }
      writeFileSync(
        recordFileUrl,
        JSON.stringify(
          { params: paramEtags, inputs, outputs, returnValue },
          null,
          "  ",
        ),
      );
    },
  };
};

/**
 * Turn params into something that can be compared as JSON.
 * What cannot (a function, a plugin) is listed in "opaqueNames": its code is
 * partly visible, the values it closes over are not.
 */
export const describeParams = (value, name) => {
  const opaqueNames = [];
  const ancestors = [];
  const describe = (value, name) => {
    if (typeof value === "function") {
      opaqueNames.push(name);
      return String(value);
    }
    if (typeof value === "bigint") {
      return String(value);
    }
    if (value === null || typeof value !== "object") {
      return value;
    }
    if (value instanceof URL || value instanceof RegExp) {
      return String(value);
    }
    if (ancestors.includes(value)) {
      return "[circular]";
    }
    ancestors.push(value);
    let description;
    if (Array.isArray(value)) {
      description = value.map((item, index) =>
        describe(item, `${name}[${index}]`),
      );
    } else if (isPlainObject(value)) {
      description = {};
      for (const key of Object.keys(value)) {
        description[key] = describe(value[key], `${name}.${key}`);
      }
    } else {
      opaqueNames.push(name);
      description = `[${value.constructor?.name}]`;
    }
    ancestors.pop();
    return description;
  };
  return { description: describe(value, name), opaqueNames };
};

// A plugin can hold a state that differs from one process to an other, only its
// name is worth comparing
export const describePlugins = (plugins) => {
  return [plugins]
    .flat(Infinity)
    .filter(Boolean)
    .map((plugin) => plugin.name);
};

export const readNodeParams = () => {
  return {
    "node version": process.version,
    "node --conditions": readCustomConditionsFromProcessArgs(),
  };
};

const isPlainObject = (value) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || Object.getPrototypeOf(prototype) === null;
};

const forEachSelfAndAncestorDirectoryUrl = (url, callback) => {
  let directoryUrl = new URL("./", url).href;
  while (callback(directoryUrl) !== false) {
    const parentDirectoryUrl = new URL("../", directoryUrl).href;
    if (parentDirectoryUrl === directoryUrl) {
      return;
    }
    directoryUrl = parentDirectoryUrl;
  }
};

const contentToEtag = (content) => {
  return bufferToEtag(Buffer.from(content));
};

const DIRECTORY_ETAG = "directory";
// null when there is nothing at this url
const readEtag = (url) => {
  const urlObject = new URL(url);
  try {
    if (url.endsWith("/")) {
      return contentToEtag(JSON.stringify(readdirSync(urlObject).sort()));
    }
    if (statSync(urlObject).isDirectory()) {
      return DIRECTORY_ETAG;
    }
    return bufferToEtag(readFileSync(urlObject));
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") {
      return null;
    }
    throw e;
  }
};

// ctime and not mtime: a file moved over an other keeps its mtime
const isChangedSince = (url, ms) => {
  const stat = statSync(new URL(url), { throwIfNoEntry: false });
  return !stat || stat.ctimeMs >= ms;
};
