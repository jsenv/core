/*
 * Build is split in 3 steps:
 * 1. craft
 * 2. shape
 * 3. refine
 *
 * craft: prepare all the materials
 *  - resolve, fetch and transform all source files into "rawKitchen.graph"
 * shape: this step can drastically change url content and their relationships
 *  - bundling
 *  - optimizations (minification)
 * refine: perform minor changes on the url contents
 *  - cleaning html
 *  - url versioning
 *  - ressource hints
 *  - injecting urls into service workers
 */

import { Abort, raceProcessTeardownEvents } from "@jsenv/abort";
import { parseHtml, stringifyHtmlAst } from "@jsenv/ast";
import {
  assertAndNormalizeDirectoryUrl,
  assertAndNormalizeFileUrl,
  clearDirectorySync,
  compareFileUrls,
  createLookupPackageDirectory,
  ensureEmptyDirectory,
  updateJsonFileSync,
  writeFileSync,
} from "@jsenv/filesystem";
import {
  ANSI,
  createDetailedMessage,
  createDynamicLog,
  createLogger,
  createTaskLog,
  humanizeDuration,
  humanizeMemory,
  UNICODE,
} from "@jsenv/humanize";
import { applyNodeEsmResolution } from "@jsenv/node-esm-resolution";
import { startMonitoringMemoryUsage } from "@jsenv/os-metrics";
import { URL_META } from "@jsenv/url-meta";
import { jsenvPluginBundling } from "@jsenv/plugin-bundling";
import { jsenvPluginMinification } from "@jsenv/plugin-minification";
import { jsenvPluginJsModuleFallback } from "@jsenv/plugin-transpilation";
import {
  browserDefaultRuntimeCompat,
  inferRuntimeCompatFromClosestPackage,
  nodeDefaultRuntimeCompat,
} from "@jsenv/runtime-compat";
import {
  urlIsOrIsInsideOf,
  urlToBasename,
  urlToExtension,
  urlToFilename,
  urlToRelativeUrl,
} from "@jsenv/urls";
import { existsSync } from "node:fs";
import { memoryUsage as processMemoryUsage } from "node:process";
import { watchSourceFiles } from "../helpers/watch_source_files.js";
import { jsenvCoreDirectoryUrl } from "../jsenv_core_directory_url.js";
import { createKitchen } from "../kitchen/kitchen.js";
import { createPackageDirectory } from "../kitchen/package_directory.js";
import { GRAPH_VISITOR } from "../kitchen/url_graph/url_graph_visitor.js";
import { jsenvPluginDirectoryReferenceEffect } from "../plugins/directory_reference_effect/jsenv_plugin_directory_reference_effect.js";
import { jsenvPluginInlining } from "../plugins/inlining/jsenv_plugin_inlining.js";
import {
  createJsenvPluginsController,
  createJsenvPluginStore,
} from "../plugins/jsenv_plugins_controller.js";
import { isBareSpecifier } from "../helpers/bare_specifier.js";
import { jsenvPluginPatches } from "../plugins/patches/jsenv_plugin_patches.js";
import { getCorePlugins } from "../plugins/plugins.js";
import { jsenvPluginReferenceAnalysis } from "../plugins/reference_analysis/jsenv_plugin_reference_analysis.js";
import { renderBuildDoneLog } from "./build_content_report.js";
import { logsDefault } from "./build_params.js";
import {
  createBuildRecord,
  describeParams,
  describePlugins,
  readNodeParams,
} from "./build_record.js";
import { createBuildSpecifierManager } from "./build_specifier_manager.js";
import { createBuildUrlsGenerator } from "./build_urls_generator.js";
import { jsenvPluginLineBreakNormalization } from "./jsenv_plugin_line_break_normalization.js";
import { jsenvPluginMappings } from "./jsenv_plugin_mappings.js";
import { precompressBuildFiles } from "./precompression.js";

/**
 * Generate an optimized version of source files into a directory.
 *
 * @param {Object} params
 * @param {string|url} params.sourceDirectoryUrl
 *        Directory containing source files
 * @param {string|url} params.buildDirectoryUrl
 *        Directory where optimized files will be written
 * @param {object} params.entryPoints
 *        Object where keys are paths to source files and values are configuration objects for each entry point.
 *        Keys are relative to sourceDirectoryUrl or bare specifiers
 * @param {object} [params.logs]
 *        Configuration for build logging: { level: "info", animated: true } by default,
 *        a key left out keeps its default
 * @param {string|url} [params.outDirectoryUrl]
 *        Directory for temporary build files and cache
 * @param {object} [params.buildDirectoryCleanPatterns]
 *        Patterns for files to clean from build directory before building (defaults to all files).
 *        The build is refused when they can match files inside the source directory
 * @param {boolean} [params.returnBuildInlineContents]
 *        Whether to return inline contents in the result
 * @param {boolean} [params.returnBuildManifest]
 *        Whether to return build manifest in the result
 * @param {boolean} [params.returnBuildFileVersions]
 *        Whether to return file versions in the result
 * @param {AbortSignal} [params.signal]
 *        Signal to abort the build process
 * @param {boolean} [params.handleSIGINT=true]
 *        Whether to handle SIGINT for graceful shutdown
 * @param {boolean} [params.writeOnFileSystem=true]
 *        Whether to write build files to the filesystem
 * @param {boolean} [params.precompression=false]
 *        Write next to each textual file its brotli version at the best quality ("main.js.br"),
 *        for a server able to send it as is: "precompressionEnabled" in @jsenv/server
 * @param {boolean|object} [params.skipWhenUpToDate=false]
 *        Do not build when the build directory already contains what the build would write:
 *        same params, same contents for the files the last build has read and for the ones it has
 *        written. The promise resolves to what that last build returned. A file of the build
 *        directory the build did not write is ignored.
 *        What jsenv cannot see is told by an object:
 *
 *          skipWhenUpToDate: {
 *            files: [import.meta.url], // read by the build script or a plugin, or holding their code
 *            values: { BACKEND_URL }, // compared as JSON
 *          }
 *
 *        "files" is required as soon as a param is a function or there are plugins. The
 *        values these use must be in "values": when one is missing, changing it does not
 *        trigger a build.
 *        The build always happens when it contains files fetched over http.
 * @param {boolean} [params.watch=false]
 *        Whether to enable watch mode for continuous building. A failing build is logged and
 *        retried on the next change; the promise resolves once a build succeeds, to a function
 *        that stops watching
 * @param {object} [params.sourceFilesConfig]
 *        Configuration for source file watching
 * @param {number} [params.cooldownBetweenFileEvents]
 *        Cooldown time between file change events in watch mode
 *
 * Entry point configuration (values in params.entryPoints):
 * @param {string} [entryPoint.buildRelativeUrl]
 *        Relative URL where this entry point will be written in the build directory
 *        (defaults to its path in the source directory)
 * @param {'package'} [entryPoint.mode]
 *        "package" sets the defaults of a build meant to be published on npm: "./" as base,
 *        no minification, no versioning, comments preserved, sourcemaps in files
 *        and package dependencies kept as imports
 * @param {Array} [entryPoint.plugins=[]]
 *        jsenv plugins
 * @param {object} [entryPoint.mappings]
 *        Replace a file or package by an other, as { "react": "preact/compat" }
 * @param {object} [entryPoint.ignore]
 *        Urls left as they are written and kept out of the build, as { urlPattern: boolean }.
 *        Patterns are relative to sourceDirectoryUrl
 * @param {('auto'|'ignore'|'include')|object} [entryPoint.packageDependencies="auto"]
 *        What to do of the "dependencies" and "optionalDependencies" of the package.json:
 *        "include" puts them in the build, "ignore" keeps the imports,
 *        "auto" ignores them when building a package or for node.
 *        An object decides per dependency: { "*": "ignore", "lodash": "include" }
 * @param {boolean|object} [entryPoint.http=false]
 *        Put the http urls in the build: true for all, { include: { urlPattern: boolean } }
 *        to choose. Otherwise they are left as they are written
 * @param {object} [entryPoint.runtimeCompat]
 *        Runtime compatibility configuration for this entry point
 * @param {boolean} [entryPoint.dev=false]
 *        Produce a dev-flavored build: import.meta.dev is replaced by true
 *        (instead of undefined), process.env.NODE_ENV by "development"
 *        (instead of "production"), __DEV__ by true and dependencies resolve their "development"
 *        package export condition (instead of "production"). Meant for packages
 *        publishing two flavors, the dev one exposed to consumers via the
 *        "development" condition in their package.json "exports"
 * @param {string} [entryPoint.assetsDirectory]
 *        Directory where asset files will be written for this entry point
 *        (defaults to the directory of buildRelativeUrl)
 * @param {string|url} [entryPoint.base]
 *        Base URL prefix for references in this entry point (the trailing "/" is optional).
 *        Defaults to "/", or "./" when building a package or for node
 * @param {boolean|object} [entryPoint.bundling=true]
 *        Whether to enable bundling for this entry point
 * @param {boolean|object} [entryPoint.minification]
 *        Whether to enable minification for this entry point
 *        (defaults to true, false when building a package or for node)
 * @param {boolean} [entryPoint.preserveComments]
 *        Whether comments are kept in the js files that are not minified
 *        (defaults to true when building a package or for node)
 * @param {boolean} [entryPoint.versioning]
 *        Whether to enable versioning for this entry point
 *        (defaults to true, false when building a package or for node)
 * @param {('search_param'|'filename')} [entryPoint.versioningMethod]
 *        How URLs are versioned for this entry point (defaults to "search_param")
 * @param {number} [entryPoint.versionLength=8]
 *        Number of characters of a version
 * @param {boolean} [entryPoint.versioningViaImportmap=true]
 *        Write the versions of js modules in an importmap when the browsers support it, so that
 *        a file changing does not change the version of the files importing it
 * @param {boolean} [entryPoint.assetManifest]
 *        Write a json file associating each build file to its versioned url
 *        (defaults to true when versioningMethod is "filename")
 * @param {string} [entryPoint.assetManifestFileRelativeUrl="asset-manifest.json"]
 *        Where that file is written in the build directory
 * @param {('none'|'inline'|'file'|'programmatic')} [entryPoint.sourcemaps]
 *        Sourcemap generation strategy for this entry point
 *        (defaults to "none", "file" when building a package)
 * @param {boolean} [entryPoint.sourcemapsSourcesContent=true]
 *        Whether sourcemaps contain the source of the files
 * @param {boolean} [entryPoint.packageSideEffects=true]
 *        Whether the "sideEffects" field of package.json files is used to drop unused modules
 * @param {('error'|'copy'|'preserve')|object|Function} [entryPoint.directoryReferenceEffect="error"]
 *        What to do of an url leading to a directory: fail, copy the directory in the build or
 *        keep the url as it is written. An object decides per url pattern
 * @param {object} [entryPoint.referenceAnalysis]
 *        See startDevServer
 * @param {object} [entryPoint.nodeEsmResolution]
 *        See startDevServer
 * @param {object} [entryPoint.packageConditions]
 *        See startDevServer
 * @param {object} [entryPoint.packageConditionsConfig]
 *        See startDevServer
 * @param {Array<string>} [entryPoint.magicExtensions=["inherit", ".js"]]
 *        See startDevServer
 * @param {boolean} [entryPoint.magicDirectoryIndex=true]
 *        See startDevServer
 * @param {object} [entryPoint.transpilation]
 *        Configuration of what is transpiled for runtimeCompat
 * @param {boolean} [entryPoint.scenarioPlaceholders=true]
 *        Whether __DEV__ and __BUILD__ are replaced in source files
 * @param {boolean} [entryPoint.lineBreakNormalization]
 *        Whether to write unix line breaks in the build files (defaults to true on windows)
 * @param {boolean|object} [entryPoint.ribbon=false]
 *        Inject a ribbon marking the page as non-production. Disabled by default
 *        because the ribbon ends up inside the build directory: enable it on the
 *        builds meant for a preview/review app, not on the production build.
 *
 *          ribbon: {
 *            text: "preview",
 *            color: "#7c3aed",
 *            href: "https://github.com/org/repo/pull/42",
 *          }
 *
 *        See startDevServer "ribbon" param for the full list of options.
 * @param {object} [entryPoint.patches]
 *        Text patches applied to files as they are built, as { file: [{ from, to }] }.
 *        A key is a url pattern relative to sourceDirectoryUrl ("./main.js") or a path
 *        inside a package ("preact/dist/preact.mjs", found in node_modules the way node does):
 *
 *          patches: {
 *            "preact/dist/preact.mjs": [{ from: "a&&b", to: "a&&b&&c" }],
 *          }
 *
 *        Each `from` must occur exactly once in the file, otherwise the build fails
 *        and says which patch did not apply.
 * @param {object} [entryPoint.injections]
 *        Values to inject into files, as { urlPattern: getInjections }.
 *        Keys are url patterns relative to sourceDirectoryUrl ("./index.html", "**\/*.js"),
 *        values are functions receiving urlInfo and returning (or resolving to)
 *        an object of placeholders to replace, named `__LIKE_THIS__` by convention:
 *
 *          injections: {
 *            "./index.html": () => ({ __BACKEND_URL__: "https://api.example.com" }),
 *          }
 *
 *        In JS files the value is injected as a JS literal (a string value brings its own quotes),
 *        everywhere else it is injected as-is, so it can be concatenated:
 *        `href="__BACKEND_URL__/users/me"`.
 *        An html url pattern also covers what is inlined in that html: an inline
 *        `<script>window.backendUrl = __BACKEND_URL__;</script>` gets the JS literal,
 *        which is how a value is shared with every js file of the page.
 *        Use INJECTIONS.optional(value) for a placeholder that may be absent from the file
 *        and INJECTIONS.global(value) to inject `Object.assign(globalThis, { ... })` instead of
 *        replacing a placeholder.
 *
 * @return {Promise<Object|Function>} buildReturnValue
 *        With "watch", the function that stops watching
 * @return {Promise<Object>} [buildReturnValue.buildInlineContents]
 *        Contents that are inlined into build files (if returnBuildInlineContents is true)
 * @return {Promise<Object>} [buildReturnValue.buildManifest]
 *        Map of build file paths without versioning to versioned file paths (if returnBuildManifest is true)
 * @return {Promise<Object>} [buildReturnValue.buildFileVersions]
 *        Version of each build file, by build relative url (if returnBuildFileVersions is true):
 *        the one in its url, or for a file whose url is not versioned (an html) the hash of its
 *        content, called `contentVersion` in the `resourcesFromJsenvBuild` of a service worker.
 *        A server can compare it with the version a request asks for.
 */
export const build = async ({
  sourceDirectoryUrl,
  buildDirectoryUrl,
  entryPoints = {},
  logs,

  outDirectoryUrl,
  buildDirectoryCleanPatterns = { "**/*": true },
  returnBuildInlineContents,
  returnBuildManifest,
  returnBuildFileVersions,
  signal = new AbortController().signal,
  handleSIGINT = true,

  writeOnFileSystem = true,
  precompression = false,
  skipWhenUpToDate = false,

  watch = false,
  sourceFilesConfig = {},
  cooldownBetweenFileEvents,

  ...rest
}) => {
  const entryPointArray = [];
  let upToDateFiles;
  let upToDateParams;

  // param validation
  {
    const unexpectedParamNames = Object.keys(rest);
    if (unexpectedParamNames.length > 0) {
      const entryPointParamNames = unexpectedParamNames.filter((name) =>
        Object.hasOwn(entryPointDefaultParams, name),
      );
      if (entryPointParamNames.length > 0) {
        throw new TypeError(
          `${entryPointParamNames.join(",")}: param(s) configured per entry point, move them into entryPoints, as in:
entryPoints: {
  "./index.html": { ${entryPointParamNames.map((name) => `${name}: ...`).join(", ")} },
}`,
        );
      }
      throw new TypeError(
        `${unexpectedParamNames.join(",")}: there is no such param`,
      );
    }
    // source and build directory
    {
      sourceDirectoryUrl = assertAndNormalizeDirectoryUrl(
        sourceDirectoryUrl,
        "sourceDirectoryUrl",
      );
      buildDirectoryUrl = assertAndNormalizeDirectoryUrl(
        buildDirectoryUrl,
        "buildDirectoryUrl",
      );
      if (
        writeOnFileSystem &&
        urlIsOrIsInsideOf(sourceDirectoryUrl, buildDirectoryUrl) &&
        URL_META.urlChildMayMatch({
          url: sourceDirectoryUrl,
          associations: URL_META.resolveAssociations(
            { remove: buildDirectoryCleanPatterns },
            buildDirectoryUrl,
          ),
          predicate: ({ remove }) => remove,
        })
      ) {
        throw new Error(
          createDetailedMessage(
            `cleaning "buildDirectoryUrl" would delete source files`,
            {
              "source directory": sourceDirectoryUrl,
              "build directory": buildDirectoryUrl,
              "suggestion": `use a build directory that does not contain the source directory, or exclude the source directory with "buildDirectoryCleanPatterns"`,
            },
          ),
        );
      }
    }
    // entry points
    {
      if (typeof entryPoints !== "object" || entryPoints === null) {
        throw new TypeError(
          `The value "${entryPoints}" for "entryPoints" is invalid: it must be an object.`,
        );
      }
      const keys = Object.keys(entryPoints);
      const isSingleEntryPoint = keys.length === 1;
      for (const key of keys) {
        // key (sourceRelativeUrl)
        let sourceUrl;
        let runtimeType;
        {
          if (isBareSpecifier(key)) {
            // "development" is not resolved here on purpose: it points at a
            // package's dev-flavored dist, which is not a build input;
            // "dev:*" points at sources, which are.
            const packageConditions = ["dev:*", "node", "import"];
            try {
              const { url, type } = applyNodeEsmResolution({
                conditions: packageConditions,
                parentUrl: sourceDirectoryUrl,
                specifier: key,
              });
              if (type === "field:browser") {
                runtimeType = "browser";
              }
              sourceUrl = url;
            } catch (e) {
              throw new Error(
                `The key "${key}" in "entryPoints" is invalid: it cannot be resolved.`,
                { cause: e },
              );
            }
          } else {
            if (!key.startsWith("./")) {
              throw new TypeError(
                `The key "${key}" in "entryPoints" is invalid: it must start with "./".`,
              );
            }

            try {
              sourceUrl = new URL(key, sourceDirectoryUrl).href;
            } catch {
              throw new TypeError(
                `The key "${key}" in "entryPoints" is invalid: it must be a relative url.`,
              );
            }
          }
          if (!urlIsOrIsInsideOf(sourceUrl, sourceDirectoryUrl)) {
            throw new Error(
              `The key "${key}" in "entryPoints" is invalid: it must be inside the source directory at ${sourceDirectoryUrl}.`,
            );
          }

          if (!runtimeType) {
            const ext = urlToExtension(sourceUrl);
            if (ext === ".html" || ext === ".css") {
              runtimeType = "browser";
            }
          }
        }

        // value (entryPointParams)
        const value = entryPoints[key];
        {
          if (value === null || typeof value !== "object") {
            throw new TypeError(
              `The value "${value}" in "entryPoints" is invalid: it must be an object.`,
            );
          }
          const forEntryPointOrEmpty = isSingleEntryPoint
            ? ""
            : ` for entry point "${key}"`;
          const unexpectedEntryPointParamNames = Object.keys(value).filter(
            (key) => !Object.hasOwn(entryPointDefaultParams, key),
          );
          if (unexpectedEntryPointParamNames.length) {
            throw new TypeError(
              `The value${forEntryPointOrEmpty} contains unknown keys: ${unexpectedEntryPointParamNames.join(",")}.`,
            );
          }
          const { versioningMethod } = value;
          if (versioningMethod !== undefined) {
            if (!["filename", "search_param"].includes(versioningMethod)) {
              throw new TypeError(
                `The versioningMethod "${versioningMethod}"${forEntryPointOrEmpty} is invalid: it must be "filename" or "search_param".`,
              );
            }
          }
          const { buildRelativeUrl } = value;
          if (buildRelativeUrl !== undefined) {
            let buildUrl;
            try {
              buildUrl = new URL(buildRelativeUrl, buildDirectoryUrl);
            } catch {
              throw new TypeError(
                `The buildRelativeUrl "${buildRelativeUrl}"${forEntryPointOrEmpty} is invalid: it must be a relative url.`,
              );
            }
            if (!urlIsOrIsInsideOf(buildUrl, buildDirectoryUrl)) {
              throw new Error(
                `The buildRelativeUrl "${buildRelativeUrl}"${forEntryPointOrEmpty} is invalid: it must be inside the build directory at ${buildDirectoryUrl}.`,
              );
            }
          }
          const { runtimeCompat } = value;
          if (runtimeCompat !== undefined) {
            if (runtimeCompat === null || typeof runtimeCompat !== "object") {
              throw new TypeError(
                `The runtimeCompat "${runtimeCompat}"${forEntryPointOrEmpty} is invalid: it must be an object.`,
              );
            }
          }
        }

        entryPointArray.push({
          key,
          sourceUrl,
          sourceRelativeUrl: `./${urlToRelativeUrl(sourceUrl, sourceDirectoryUrl)}`,
          params: { ...value },
          runtimeType,
        });
      }
    }
    // logs
    if (logs === undefined) {
      logs = logsDefault;
    } else {
      if (logs === null || typeof logs !== "object") {
        throw new TypeError(
          `The value "${logs}" is invalid for param logs: it must be an object.`,
        );
      }
      const unexpectedLogsKeys = Object.keys(logs).filter(
        (key) => !Object.hasOwn(logsDefault, key),
      );
      if (unexpectedLogsKeys.length > 0) {
        throw new TypeError(
          `The param logs have unknown params: ${unexpectedLogsKeys.join(",")}.`,
        );
      }
      logs = { ...logsDefault, ...logs };
    }
    if (outDirectoryUrl !== undefined) {
      outDirectoryUrl = assertAndNormalizeDirectoryUrl(
        outDirectoryUrl,
        "outDirectoryUrl",
      );
    }
    if (skipWhenUpToDate) {
      ({ files: upToDateFiles, params: upToDateParams } =
        normalizeSkipWhenUpToDate(skipWhenUpToDate, {
          entryPoints,
          writeOnFileSystem,
          returnBuildInlineContents,
        }));
      Object.assign(upToDateParams, {
        sourceDirectoryUrl,
        buildDirectoryUrl,
        buildDirectoryCleanPatterns,
        precompression: Boolean(precompression),
        returnBuildManifest: Boolean(returnBuildManifest),
        returnBuildFileVersions: Boolean(returnBuildFileVersions),
      });
    }
  }

  const operation = Abort.startOperation();
  operation.addAbortSignal(signal);
  if (handleSIGINT) {
    operation.addAbortSource((abort) => {
      return raceProcessTeardownEvents(
        {
          SIGINT: true,
        },
        abort,
      );
    });
  }

  // cpu is not sampled: cooking and rollup hold the event loop for
  // seconds at a time, a sampler only runs in the gaps and would report the
  // idle time. What the build cost is process.cpuUsage() over its duration.
  const memoryMonitoring = startMonitoringMemoryUsage();
  const [processMemoryUsageMonitoring] = memoryMonitoring;
  const interval = setInterval(() => {
    processMemoryUsageMonitoring.measure();
  }, 500).unref();
  operation.addEndCallback(() => {
    clearInterval(interval);
  });

  const logLevel = logs.level;
  let logger = createLogger({ logLevel });
  const animatedLogEnabled =
    logs.animated &&
    // canEraseProcessStdout
    process.stdout.isTTY &&
    // if there is an error during execution npm will mess up the output
    // (happens when npm runs several command in a workspace)
    // so we enable hot replace only when !process.exitCode (no error so far)
    process.exitCode !== 1;
  let startBuildLogs = () => {};

  const renderEntyPointBuildDoneLog = (
    entryBuildInfo,
    { sourceUrlToLog, buildUrlToLog },
  ) => {
    let content = "";

    const applyColorOnFileRelativeUrl = (fileRelativeUrl, color) => {
      if (!rootPackageDirectoryUrl) {
        return ANSI.color(fileRelativeUrl, color);
      }
      const fileUrl = new URL(fileRelativeUrl, rootPackageDirectoryUrl);
      const packageDirectoryUrl = lookupPackageDirectory(fileUrl);
      if (
        !packageDirectoryUrl ||
        packageDirectoryUrl === rootPackageDirectoryUrl
      ) {
        return ANSI.color(fileRelativeUrl, color);
      }
      const parentDirectoryUrl = new URL("../", packageDirectoryUrl).href;
      const beforePackageDirectoryName = urlToRelativeUrl(
        parentDirectoryUrl,
        rootPackageDirectoryUrl,
      );
      const packageDirectoryName = urlToFilename(packageDirectoryUrl);
      const afterPackageDirectoryUrl = urlToRelativeUrl(
        fileUrl,
        packageDirectoryUrl,
      );
      const beforePackageNameStylized = ANSI.color(
        beforePackageDirectoryName,
        color,
      );
      const packageNameStylized = ANSI.color(
        ANSI.effect(packageDirectoryName, ANSI.UNDERLINE),
        color,
      );
      const afterPackageNameStylized = ANSI.color(
        `/${afterPackageDirectoryUrl}`,
        color,
      );
      return `${beforePackageNameStylized}${packageNameStylized}${afterPackageNameStylized}`;
    };

    content += `${UNICODE.OK} ${applyColorOnFileRelativeUrl(sourceUrlToLog, ANSI.GREY)} ${ANSI.color("->", ANSI.GREY)} ${applyColorOnFileRelativeUrl(buildUrlToLog, "")}`;
    // content += " ";
    // content += ANSI.color("(", ANSI.GREY);
    // content += ANSI.color(
    //   humanizeDuration(entryBuildInfo.duration, { short: true }),
    //   ANSI.GREY,
    // );
    // content += ANSI.color(")", ANSI.GREY);
    content += "\n";
    return content;
  };
  const renderBuildEndLog = ({
    duration,
    buildFileContents,
    cpuUsage,
    phaseTimings,
  }) => {
    // tell how many files are generated in build directory
    // tell the repartition?
    // this is not really useful for single build right?

    processMemoryUsageMonitoring.end();

    return renderBuildDoneLog({
      entryPointArray,
      duration,
      buildFileContents,
      cpuUsage,
      phaseTimings,
      processMemoryUsage: processMemoryUsageMonitoring.info,
    });
  };

  if (animatedLogEnabled) {
    startBuildLogs = () => {
      const startMs = Date.now();
      let dynamicLog = createDynamicLog();
      const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
      let frameIndex = 0;
      let oneWrite = false;
      const memoryHeapUsedAtStart = processMemoryUsage().heapUsed;
      const renderDynamicLog = () => {
        frameIndex = frameIndex === frames.length - 1 ? 0 : frameIndex + 1;
        let dynamicLogContent = "";
        dynamicLogContent += `${frames[frameIndex]} `;
        dynamicLogContent += `building ${entryPointArray.length} entry points`;

        const msEllapsed = Date.now() - startMs;
        const infos = [];
        const duration = humanizeDuration(msEllapsed, {
          short: true,
          decimals: 0,
          rounded: false,
        });
        infos.push(ANSI.color(duration, ANSI.GREY));
        let memoryUsageColor = ANSI.GREY;
        const memoryHeapUsed = processMemoryUsage().heapUsed;
        if (memoryHeapUsed > 2.5 * memoryHeapUsedAtStart) {
          memoryUsageColor = ANSI.YELLOW;
        } else if (memoryHeapUsed > 1.5 * memoryHeapUsedAtStart) {
          memoryUsageColor = null;
        }
        const memoryHeapUsedFormatted = humanizeMemory(memoryHeapUsed, {
          short: true,
          decimals: 0,
        });
        infos.push(ANSI.color(memoryHeapUsedFormatted, memoryUsageColor));

        const infoFormatted = infos.join(ANSI.color(`/`, ANSI.GREY));
        dynamicLogContent += ` ${ANSI.color(
          "[",
          ANSI.GREY,
        )}${infoFormatted}${ANSI.color("]", ANSI.GREY)}`;

        if (oneWrite) {
          dynamicLogContent = `\n${dynamicLogContent}`;
        }
        dynamicLogContent = `${dynamicLogContent}\n`;
        return dynamicLogContent;
      };
      dynamicLog.update(renderDynamicLog());
      const interval = setInterval(() => {
        dynamicLog.update(renderDynamicLog());
      }, 150).unref();
      signal.addEventListener("abort", () => {
        clearInterval(interval);
      });
      return {
        onEntryPointBuildStart: (
          entryBuildInfo,
          { sourceUrlToLog, buildUrlToLog },
        ) => {
          return () => {
            oneWrite = true;
            dynamicLog.clearDuringFunctionCall((write) => {
              const log = renderEntyPointBuildDoneLog(entryBuildInfo, {
                sourceUrlToLog,
                buildUrlToLog,
              });
              write(log);
            }, renderDynamicLog());
          };
        },
        onBuildError: () => {
          clearInterval(interval);
          dynamicLog.update("");
          dynamicLog.destroy();
          dynamicLog = null;
        },
        onBuildEnd: ({
          buildFileContents,
          duration,
          cpuUsage,
          phaseTimings,
        }) => {
          clearInterval(interval);
          dynamicLog.update("");
          dynamicLog.destroy();
          dynamicLog = null;
          logger.info("");
          logger.info(
            renderBuildEndLog({
              duration,
              buildFileContents,
              cpuUsage,
              phaseTimings,
            }),
          );
        },
      };
    };
  } else {
    startBuildLogs = () => {
      if (entryPointArray.length === 1) {
        const [singleEntryPoint] = entryPointArray;
        logger.info(`building ${singleEntryPoint.key}`);
      } else {
        logger.info(`building ${entryPointArray.length} entry points`);
      }
      logger.info("");
      return {
        onEntryPointBuildStart: (
          entryBuildInfo,
          { sourceUrlToLog, buildUrlToLog },
        ) => {
          return () => {
            logger.info(
              renderEntyPointBuildDoneLog(entryBuildInfo, {
                sourceUrlToLog,
                buildUrlToLog,
              }),
            );
          };
        },
        onBuildError: () => {},
        onBuildEnd: ({
          buildFileContents,
          duration,
          cpuUsage,
          phaseTimings,
        }) => {
          logger.info(
            renderBuildEndLog({
              duration,
              buildFileContents,
              cpuUsage,
              phaseTimings,
            }),
          );
        },
      };
    };
  }

  // we want to start building the entry point that are deeper
  // - they are more likely to be small
  // - they are more likely to be referenced by highter files that will depend on them
  entryPointArray.sort((a, b) => {
    return compareFileUrls(a.sourceUrl, b.sourceUrl);
  });

  const lookupPackageDirectory = createLookupPackageDirectory();
  const packageDirectory = createPackageDirectory({
    sourceDirectoryUrl,
    lookupPackageDirectory,
  });
  if (outDirectoryUrl === undefined) {
    if (
      process.env.CAPTURING_SIDE_EFFECTS ||
      (!import.meta.build &&
        urlIsOrIsInsideOf(sourceDirectoryUrl, jsenvCoreDirectoryUrl))
    ) {
      outDirectoryUrl = new URL("../.jsenv_b/", sourceDirectoryUrl).href;
    } else if (packageDirectory.url) {
      outDirectoryUrl = `${packageDirectory.url}.jsenv/`;
    }
  }
  if (skipWhenUpToDate && !outDirectoryUrl) {
    throw new Error(
      `"skipWhenUpToDate" needs "outDirectoryUrl" to remember the build: it has no default as there is no package.json above ${sourceDirectoryUrl}`,
    );
  }
  let rootPackageDirectoryUrl;
  if (packageDirectory.url) {
    const parentPackageDirectoryUrl = packageDirectory.find(
      new URL("../", packageDirectory.url),
    );
    rootPackageDirectoryUrl = parentPackageDirectoryUrl || packageDirectory.url;
  } else {
    rootPackageDirectoryUrl = packageDirectory.url;
  }

  const runBuild = async ({ signal }) => {
    const startDate = Date.now();
    const cpuUsageAtStart = process.cpuUsage();

    let someEntryPointUseNode = false;
    for (const entryPoint of entryPointArray) {
      let { runtimeCompat } = entryPoint.params;
      if (runtimeCompat === undefined) {
        const runtimeCompatFromPackage =
          await inferRuntimeCompatFromClosestPackage(entryPoint.sourceUrl, {
            runtimeType: entryPoint.runtimeType,
          });
        if (runtimeCompatFromPackage) {
          entryPoint.params.runtimeCompat = runtimeCompat =
            runtimeCompatFromPackage;
        } else {
          entryPoint.params.runtimeCompat = runtimeCompat =
            entryPoint.runtimeType === "browser"
              ? browserDefaultRuntimeCompat
              : nodeDefaultRuntimeCompat;
        }
      }
      if (!someEntryPointUseNode && "node" in runtimeCompat) {
        someEntryPointUseNode = true;
      }
    }

    let buildRecord;
    if (skipWhenUpToDate) {
      buildRecord = createBuildRecord({
        sourceDirectoryUrl,
        buildDirectoryUrl,
        outDirectoryUrl,
        entryPointKeys: entryPointArray.map(({ key }) => key),
        files: upToDateFiles,
        params: {
          ...upToDateParams,
          runtimeCompat: entryPointArray.map(
            ({ params }) => params.runtimeCompat,
          ),
        },
      });
      const { returnValue, outdatedReason } = buildRecord.compare();
      if (returnValue) {
        const buildDirectoryToLog = rootPackageDirectoryUrl
          ? urlToRelativeUrl(buildDirectoryUrl, rootPackageDirectoryUrl)
          : buildDirectoryUrl;
        logger.info(`${buildDirectoryToLog} is up to date, build skipped`);
        return returnValue;
      }
      logger.debug(`build needed: ${outdatedReason}`);
      buildRecord.remove();
    }

    const { onBuildEnd, onBuildError, onEntryPointBuildStart } =
      startBuildLogs();
    // The same plugin object can be used by several entry points: plugins are
    // destroyed once every entry point is done with them.
    const jsenvPluginsControllerSet = new Set();
    try {
      const buildUrlsGenerator = createBuildUrlsGenerator({
        sourceDirectoryUrl,
        buildDirectoryUrl,
      });

      const observedPackageDirectory = buildRecord
        ? buildRecord.observePackageDirectory(packageDirectory)
        : packageDirectory;
      const entryBuildInfoMap = new Map();
      let entryPointIndex = 0;
      const entryOutDirSet = new Set();
      for (const entryPoint of entryPointArray) {
        let entryOutDirCandidate = `entry_${urlToBasename(entryPoint.sourceRelativeUrl)}/`;
        let entryInteger = 1;
        while (entryOutDirSet.has(entryOutDirCandidate)) {
          entryInteger++;
          entryOutDirCandidate = `entry_${urlToBasename(entryPoint.sourceRelativeUrl)}_${entryInteger}/`;
        }
        const entryOutDirname = entryOutDirCandidate;
        entryOutDirSet.add(entryOutDirname);
        const entryOutDirectoryUrl = outDirectoryUrl
          ? new URL(entryOutDirname, outDirectoryUrl)
          : undefined;
        const { entryReference, buildEntryPoint } =
          await prepareEntryPointBuild(
            {
              signal,
              sourceDirectoryUrl,
              buildDirectoryUrl,
              outDirectoryUrl: entryOutDirectoryUrl,
              sourceRelativeUrl: entryPoint.sourceRelativeUrl,
              packageDirectory: observedPackageDirectory,
              onUrlTried: buildRecord?.addInput,
              buildUrlsGenerator,
              someEntryPointUseNode,
              jsenvPluginsControllerSet,
            },
            entryPoint.params,
          );
        const entryPointBuildRelativeUrl = entryPoint.params.buildRelativeUrl;
        const entryBuildInfo = {
          index: entryPointIndex,
          entryReference,
          entryUrlInfo: entryReference.urlInfo,
          buildRelativeUrl: entryPointBuildRelativeUrl,
          buildFileContents: undefined,
          buildFileVersions: undefined,
          buildInlineContents: undefined,
          buildManifest: undefined,
          duration: null,
          buildEntryPoint: () => {
            const sourceUrl = new URL(
              entryPoint.sourceRelativeUrl,
              sourceDirectoryUrl,
            );
            const buildUrl = new URL(
              entryPointBuildRelativeUrl,
              buildDirectoryUrl,
            );
            const sourceUrlToLog = rootPackageDirectoryUrl
              ? urlToRelativeUrl(sourceUrl, rootPackageDirectoryUrl)
              : entryPoint.key;
            const buildUrlToLog = rootPackageDirectoryUrl
              ? urlToRelativeUrl(buildUrl, rootPackageDirectoryUrl)
              : entryPointBuildRelativeUrl;

            const entryPointBuildStartMs = Date.now();
            const onEntryPointBuildEnd = onEntryPointBuildStart(
              entryBuildInfo,
              {
                sourceUrlToLog,
                buildUrlToLog,
              },
            );
            const promise = (async () => {
              const result = await buildEntryPoint({
                getOtherEntryBuildInfo: (url) => {
                  if (url === entryReference.url) {
                    return null;
                  }
                  const otherEntryBuildInfo = entryBuildInfoMap.get(url);
                  if (!otherEntryBuildInfo) {
                    return null;
                  }
                  return otherEntryBuildInfo;
                },
              });
              entryBuildInfo.buildFileContents = result.buildFileContents;
              entryBuildInfo.buildFileVersions = result.buildFileVersions;
              entryBuildInfo.buildInlineContents = result.buildInlineContents;
              entryBuildInfo.buildManifest = result.buildManifest;
              entryBuildInfo.buildSideEffectFiles = result.buildSideEffectFiles;
              entryBuildInfo.phaseTimings = result.phaseTimings;
              entryBuildInfo.duration = Date.now() - entryPointBuildStartMs;
              onEntryPointBuildEnd();
            })();
            entryBuildInfo.promise = promise;
            return promise;
          },
        };
        entryBuildInfoMap.set(entryReference.url, entryBuildInfo);
        entryPointIndex++;
      }

      const promises = [];
      for (const [, entryBuildInfo] of entryBuildInfoMap) {
        const promise = entryBuildInfo.buildEntryPoint();
        promises.push(promise);
      }
      await Promise.all(promises);

      const buildFileContents = {};
      const buildFileVersions = {};
      const buildInlineContents = {};
      const buildManifest = {};
      const buildSideEffectUrlSet = new Set();
      for (const [, entryBuildInfo] of entryBuildInfoMap) {
        Object.assign(buildFileContents, entryBuildInfo.buildFileContents);
        Object.assign(buildFileVersions, entryBuildInfo.buildFileVersions);
        Object.assign(buildInlineContents, entryBuildInfo.buildInlineContents);
        Object.assign(buildManifest, entryBuildInfo.buildManifest);
        for (const buildSideEffectUrl of entryBuildInfo.buildSideEffectFiles) {
          buildSideEffectUrlSet.add(buildSideEffectUrl);
        }
      }
      let capturedInputs;
      let updatedInputUrl;
      if (buildRecord) {
        capturedInputs = buildRecord.captureInputs({
          graphs: Array.from(
            entryBuildInfoMap.values(),
            ({ entryUrlInfo }) => entryUrlInfo.graph,
          ),
          buildStartMs: startDate,
        });
      }
      let writtenFileContents = buildFileContents;
      if (writeOnFileSystem) {
        if (precompression) {
          writtenFileContents = {
            ...buildFileContents,
            ...(await precompressBuildFiles(buildFileContents, {
              buildDirectoryUrl,
            })),
          };
        }
        clearDirectorySync(buildDirectoryUrl, buildDirectoryCleanPatterns);
        for (const buildRelativeUrl of Object.keys(writtenFileContents)) {
          const buildUrl = new URL(buildRelativeUrl, buildDirectoryUrl);
          writeFileSync(buildUrl, writtenFileContents[buildRelativeUrl]);
        }
        if (buildSideEffectUrlSet.size && packageDirectory.url) {
          const normalizeSideEffectFileUrl = (url) => {
            const urlRelativeToPackage = urlToRelativeUrl(
              url,
              packageDirectory.url,
            );
            return urlRelativeToPackage[0] === "."
              ? urlRelativeToPackage
              : `./${urlRelativeToPackage}`;
          };
          const updatePackageSideEffects = (sideEffectUrlSet) => {
            const packageJsonFileUrl = new URL(
              "./package.json",
              packageDirectory.url,
            ).href;
            const sideEffectRelativeUrlArray = [];
            for (const sideEffectUrl of sideEffectUrlSet) {
              sideEffectRelativeUrlArray.push(
                normalizeSideEffectFileUrl(sideEffectUrl),
              );
            }
            updateJsonFileSync(packageJsonFileUrl, {
              sideEffects: sideEffectRelativeUrlArray,
            });
            updatedInputUrl = packageJsonFileUrl;
          };
          const sideEffects = packageDirectory.read(
            packageDirectory.url,
          )?.sideEffects;
          if (sideEffects === false) {
            updatePackageSideEffects(buildSideEffectUrlSet);
          } else if (Array.isArray(sideEffects)) {
            const sideEffectUrlSet = new Set();
            const packageSideEffectUrlSet = new Set();
            for (const sideEffectFileRelativeUrl of sideEffects) {
              const sideEffectFileUrl = new URL(
                sideEffectFileRelativeUrl,
                packageDirectory.url,
              ).href;
              packageSideEffectUrlSet.add(sideEffectFileUrl);
            }
            // A side effect entry is outdated (and pruned) only when this build
            // owns it: it is inside the build directory AND the clean patterns
            // would remove it. A file kept by buildDirectoryCleanPatterns
            // belongs to another build writing inside this directory (e.g. a
            // dev-flavored build in a subdirectory, possibly running in
            // parallel): its entries must be preserved, like files outside the
            // build directory.
            const cleanAssociations = URL_META.resolveAssociations(
              { remove: buildDirectoryCleanPatterns },
              buildDirectoryUrl,
            );
            const isOwnedByThisBuild = (url) => {
              if (!urlIsOrIsInsideOf(url, buildDirectoryUrl)) {
                return false;
              }
              const { remove } = URL_META.applyAssociations({
                url,
                associations: cleanAssociations,
              });
              return Boolean(remove);
            };
            let hasSomeOutdatedSideEffectUrl = false;
            for (const packageSideEffectUrl of packageSideEffectUrlSet) {
              if (
                isOwnedByThisBuild(packageSideEffectUrl) &&
                !buildSideEffectUrlSet.has(packageSideEffectUrl)
              ) {
                hasSomeOutdatedSideEffectUrl = true;
              } else {
                sideEffectUrlSet.add(packageSideEffectUrl);
              }
            }
            let hasSomeNewSideEffectsUrl = false;
            for (const buildSideEffectUrl of buildSideEffectUrlSet) {
              if (packageSideEffectUrlSet.has(buildSideEffectUrl)) {
                continue;
              }
              hasSomeNewSideEffectsUrl = true;
              sideEffectUrlSet.add(buildSideEffectUrl);
            }
            if (hasSomeOutdatedSideEffectUrl || hasSomeNewSideEffectsUrl) {
              updatePackageSideEffects(sideEffectUrlSet);
            }
          }
        }
      }
      // entry points are built concurrently, interleaved on the same thread:
      // their phases overlap and only a single one can be told apart
      const phaseTimings =
        entryBuildInfoMap.size === 1
          ? entryBuildInfoMap.values().next().value.phaseTimings
          : null;
      onBuildEnd({
        buildFileContents,
        buildInlineContents,
        buildManifest,
        duration: Date.now() - startDate,
        cpuUsage: process.cpuUsage(cpuUsageAtStart),
        phaseTimings,
      });
      const returnValue = {
        ...(returnBuildInlineContents ? { buildInlineContents } : {}),
        ...(returnBuildManifest ? { buildManifest } : {}),
        ...(returnBuildFileVersions ? { buildFileVersions } : {}),
      };
      if (buildRecord) {
        const { inputs, unknownReason } = capturedInputs;
        if (inputs) {
          buildRecord.write({
            inputs,
            updatedInputUrl,
            writtenFileContents,
            returnValue,
          });
        } else {
          logger.info(`next build will not be skipped: ${unknownReason}`);
        }
      }
      return returnValue;
    } catch (e) {
      onBuildError();
      throw e;
    } finally {
      for (const jsenvPluginsController of jsenvPluginsControllerSet) {
        await jsenvPluginsController.destroyAllPlugins();
      }
    }
  };

  if (!watch) {
    try {
      const result = await runBuild({
        signal: operation.signal,
      });
      return result;
    } finally {
      await operation.end();
    }
  }

  let resolveFirstBuild;
  const firstBuildPromise = new Promise((resolve) => {
    resolveFirstBuild = resolve;
  });
  let buildAbortController;
  let watchFilesTask;
  const startBuild = async () => {
    const buildTask = createTaskLog("build");
    buildAbortController = new AbortController();
    try {
      logger = createLogger({ logLevel: "warn" });
      const result = await runBuild({
        signal: buildAbortController.signal,
      });
      buildTask.done();
      resolveFirstBuild(result);
      watchFilesTask = createTaskLog("watch files");
    } catch (e) {
      if (Abort.isAbortError(e)) {
        buildTask.fail(`build aborted`);
      } else {
        // whatever the error (syntax error, import of a file not created yet...)
        // the next change in the source files might fix it: keep watching
        buildTask.fail();
        console.error(e);
        watchFilesTask = createTaskLog("watch files");
      }
    }
  };

  startBuild();
  let startTimeout;
  const stopWatchingSourceFiles = watchSourceFiles(
    sourceDirectoryUrl,
    ({ url, event }) => {
      if (watchFilesTask) {
        watchFilesTask.happen(
          `${url.slice(sourceDirectoryUrl.length)} ${event}`,
        );
        watchFilesTask = null;
      }
      buildAbortController.abort();
      // setTimeout is to ensure the abortController.abort() above
      // is properly taken into account so that logs about abort comes first
      // then logs about re-running the build happens
      clearTimeout(startTimeout);
      startTimeout = setTimeout(startBuild, 20);
    },
    {
      sourceFilesConfig,
      keepProcessAlive: true,
      cooldownBetweenFileEvents,
    },
  );
  operation.addAbortCallback(() => {
    stopWatchingSourceFiles();
  });
  await firstBuildPromise;
  return stopWatchingSourceFiles;
};

const normalizeSkipWhenUpToDate = (
  skipWhenUpToDate,
  { entryPoints, writeOnFileSystem, returnBuildInlineContents },
) => {
  if (skipWhenUpToDate === true) {
    skipWhenUpToDate = {};
  }
  if (typeof skipWhenUpToDate !== "object") {
    throw new TypeError(
      `The value "${skipWhenUpToDate}" for "skipWhenUpToDate" is invalid: it must be a boolean or an object.`,
    );
  }
  const { files = [], values = {}, ...rest } = skipWhenUpToDate;
  const unexpectedKeys = Object.keys(rest);
  if (unexpectedKeys.length > 0) {
    throw new TypeError(
      `"skipWhenUpToDate" contains unknown keys: ${unexpectedKeys.join(",")}.`,
    );
  }
  if (!writeOnFileSystem) {
    throw new TypeError(
      `"skipWhenUpToDate" cannot be used with "writeOnFileSystem: false": there is no build directory to compare.`,
    );
  }
  if (returnBuildInlineContents) {
    throw new TypeError(
      `"skipWhenUpToDate" cannot be used with "returnBuildInlineContents": these contents are not kept from one build to the next.`,
    );
  }
  if (!Array.isArray(files)) {
    throw new TypeError(
      `The value "${files}" for "skipWhenUpToDate.files" is invalid: it must be an array.`,
    );
  }
  const fileUrls = files.map((file) => {
    const fileUrl = assertAndNormalizeFileUrl(
      file,
      undefined,
      "skipWhenUpToDate.files",
    );
    if (!existsSync(new URL(fileUrl))) {
      throw new Error(`"skipWhenUpToDate.files": no file at ${fileUrl}`);
    }
    return fileUrl;
  });

  const params = { ...readNodeParams(), files: fileUrls };
  if (values === null || typeof values !== "object") {
    throw new TypeError(
      `The value "${values}" for "skipWhenUpToDate.values" is invalid: it must be an object.`,
    );
  }
  for (const key of Object.keys(values)) {
    const name = `skipWhenUpToDate.values.${key}`;
    const { description, opaqueNames } = describeParams(values[key], name);
    if (opaqueNames.length > 0) {
      throw new TypeError(
        `${opaqueNames.join(", ")} cannot be compared from one build to the next: use strings, numbers, arrays, objects.`,
      );
    }
    params[name] = description;
  }
  const namesNeedingFiles = [];
  for (const key of Object.keys(entryPoints)) {
    const { plugins = [], ...entryPointParams } = entryPoints[key];
    const name = `entryPoints["${key}"]`;
    const pluginNames = describePlugins(plugins);
    if (pluginNames.length > 0) {
      namesNeedingFiles.push(`${name}.plugins`);
    }
    const { description, opaqueNames } = describeParams(entryPointParams, name);
    namesNeedingFiles.push(...opaqueNames);
    params[name] = { ...description, plugins: pluginNames };
  }
  if (namesNeedingFiles.length > 0 && fileUrls.length === 0) {
    throw new TypeError(
      createDetailedMessage(
        `"skipWhenUpToDate" needs "files": the code of some params cannot be compared from one build to the next`,
        {
          params: namesNeedingFiles,
          suggestion: `skipWhenUpToDate: {
  files: [import.meta.url], // the files where this code is
  values: {}, // the values it uses, like environment variables
}`,
        },
      ),
    );
  }
  return { files: fileUrls, params };
};

const entryPointDefaultParams = {
  buildRelativeUrl: undefined,
  mode: undefined,
  dev: false,
  runtimeCompat: undefined,
  plugins: [],
  mappings: undefined,
  assetsDirectory: undefined,
  base: undefined,
  ignore: undefined,

  bundling: true,
  minification: true,
  versioning: true,

  referenceAnalysis: {},
  nodeEsmResolution: undefined,
  packageConditions: undefined,
  packageConditionsConfig: undefined,
  magicExtensions: undefined,
  magicDirectoryIndex: undefined,
  directoryReferenceEffect: undefined,
  scenarioPlaceholders: undefined,
  ribbon: false,
  patches: undefined,
  injections: undefined,
  transpilation: {},
  preserveComments: undefined,

  versioningMethod: "search_param", // "filename", "search_param"
  versioningViaImportmap: true,
  versionLength: 8,
  lineBreakNormalization: process.platform === "win32",

  http: false,

  sourcemaps: "none",
  sourcemapsSourcesContent: undefined,
  assetManifest: false,
  assetManifestFileRelativeUrl: "asset-manifest.json",
  packageSideEffects: true,
  packageDependencies: "auto", // "auto", "ignore", "include"
};

const prepareEntryPointBuild = async (
  {
    signal,
    sourceDirectoryUrl,
    buildDirectoryUrl,
    outDirectoryUrl,
    sourceRelativeUrl,
    packageDirectory,
    onUrlTried,
    buildUrlsGenerator,
    someEntryPointUseNode,
    jsenvPluginsControllerSet,
  },
  entryPointParams,
) => {
  let {
    buildRelativeUrl,
    mode,
    dev,
    runtimeCompat,
    plugins,
    mappings,
    assetsDirectory,
    base,
    ignore,

    bundling,
    minification,
    versioning,

    referenceAnalysis,
    nodeEsmResolution,
    packageConditions,
    packageConditionsConfig,
    magicExtensions,
    magicDirectoryIndex,
    directoryReferenceEffect,
    scenarioPlaceholders,
    ribbon,
    patches,
    injections,
    transpilation,
    preserveComments,

    versioningMethod,
    versioningViaImportmap,
    versionLength,
    lineBreakNormalization,

    http,

    sourcemaps,
    sourcemapsSourcesContent,
    assetManifest,
    assetManifestFileRelativeUrl,
    packageSideEffects,
    packageDependencies,
  } = {
    ...entryPointDefaultParams,
    ...entryPointParams,
  };

  // param defaults and normalization
  {
    if (entryPointParams.buildRelativeUrl === undefined) {
      buildRelativeUrl = entryPointParams.buildRelativeUrl = sourceRelativeUrl;
    }
    const buildUrl = new URL(buildRelativeUrl, buildDirectoryUrl);
    entryPointParams.buildRelativeUrl = buildRelativeUrl = urlToRelativeUrl(
      buildUrl,
      buildDirectoryUrl,
    );
    if (entryPointParams.assetsDirectory === undefined) {
      const entryBuildUrl = new URL(buildRelativeUrl, buildDirectoryUrl).href;
      const entryBuildRelativeUrl = urlToRelativeUrl(
        entryBuildUrl,
        buildDirectoryUrl,
      );
      if (entryBuildRelativeUrl.includes("/")) {
        const assetDirectoryUrl = new URL("./", entryBuildUrl);
        assetsDirectory = urlToRelativeUrl(
          assetDirectoryUrl,
          buildDirectoryUrl,
        );
      } else {
        assetsDirectory = "";
      }
    }
    if (
      assetsDirectory &&
      assetsDirectory[assetsDirectory.length - 1] !== "/"
    ) {
      assetsDirectory = `${assetsDirectory}/`;
    }
    if (entryPointParams.base === undefined) {
      base = mode === "package" || someEntryPointUseNode ? "./" : "/";
    } else {
      base = String(base);
      if (base && !base.endsWith("/")) {
        base = `${base}/`;
      }
    }
    if (entryPointParams.bundling === undefined) {
      bundling = true;
    }
    if (bundling === true) {
      bundling = {};
    }
    if (entryPointParams.minification === undefined) {
      if (mode === "package" || someEntryPointUseNode) {
        minification = false;
      } else {
        minification = true;
      }
    }
    if (minification === true) {
      minification = {};
    }
    if (entryPointParams.versioning === undefined) {
      if (mode === "package" || someEntryPointUseNode) {
        versioning = false;
      } else {
        versioning = true;
      }
    }
    if (entryPointParams.versioningMethod === undefined) {
      versioningMethod = entryPointDefaultParams.versioningMethod;
    }
    if (entryPointParams.assetManifest === undefined) {
      assetManifest = versioningMethod === "filename";
    }
    if (entryPointParams.preserveComments === undefined) {
      if (mode === "package" || someEntryPointUseNode) {
        preserveComments = true;
      }
    }
    if (entryPointParams.sourcemaps === undefined) {
      if (mode === "package") {
        sourcemaps = "file";
      }
    }
  }

  const buildOperation = Abort.startOperation();
  buildOperation.addAbortSignal(signal);

  const explicitJsModuleConversion =
    sourceRelativeUrl.includes("?js_module_fallback") ||
    sourceRelativeUrl.includes("?as_js_classic");
  const contextSharedDuringBuild = {
    buildStep: "craft",
    buildDirectoryUrl,
    assetsDirectory,
    versioning,
    versioningViaImportmap,
    onUrlTried,
  };
  const rawKitchen = createKitchen({
    signal,
    logLevel: "warn",
    rootDirectoryUrl: sourceDirectoryUrl,
    ignore,
    // during first pass (craft) we keep "ignore:" when a reference is ignored
    // so that the second pass (shape) properly ignore those urls
    ignoreProtocol: "keep",
    build: true,
    runtimeCompat,
    mode,
    initialContext: contextSharedDuringBuild,
    sourcemaps,
    sourcemapsSourcesContent,
    outDirectoryUrl: outDirectoryUrl
      ? new URL("craft/", outDirectoryUrl)
      : undefined,
    packageDirectory,
    packageDependencies,
  });

  let _getOtherEntryBuildInfo;
  const rawJsenvPluginStore = await createJsenvPluginStore([
    // First, ahead of the plugins given by the caller: what every other plugin
    // reads must be the patched file (see start_dev_server.js).
    ...jsenvPluginPatches(patches),
    ...(mappings ? [jsenvPluginMappings(mappings)] : []),
    {
      name: "jsenv:other_entry_point_build_during_craft",
      fetchUrlContent: async (urlInfo) => {
        if (!_getOtherEntryBuildInfo) {
          return null;
        }
        const otherEntryBuildInfo = _getOtherEntryBuildInfo(urlInfo.url);
        if (!otherEntryBuildInfo) {
          return null;
        }
        if (urlInfo.subtypeHint === "service_worker") {
          // A registered service worker is already an entry of the build
          // registering it: that build owns its bundle and the resources list
          // it precaches. A second owner from "entryPoints" would receive
          // neither, so the configuration is refused.
          const workerRelativeUrl = urlToRelativeUrl(
            urlInfo.url,
            sourceDirectoryUrl,
          );
          const registeringRelativeUrl = urlToRelativeUrl(
            urlInfo.firstReference.ownerUrlInfo.url,
            sourceDirectoryUrl,
          );
          throw new Error(
            createDetailedMessage(
              `"${workerRelativeUrl}" is registered as a service worker and declared in "entryPoints"`,
              {
                "registered by": registeringRelativeUrl,
                "suggestion": `remove "./${workerRelativeUrl}" from "entryPoints": a registered service worker is built as its own entry by the build registering it, and its "injections" go under "${sourceRelativeUrl}" keyed by "./${workerRelativeUrl}"`,
              },
            ),
          );
        }
        urlInfo.otherEntryBuildInfo = otherEntryBuildInfo;
        return {
          type: "entry_build", // this ensure the rest of jsenv do not try to scan or modify the content
          content: "", // we don't know yet the content it will be known later
          filenameHint: otherEntryBuildInfo.entryUrlInfo.filenameHint,
        };
      },
    },
    ...plugins,
    ...(bundling ? [jsenvPluginBundling(bundling)] : []),
    jsenvPluginMinification(minification, { preserveComments }),
    ...getCorePlugins({
      packageDirectory,
      rootDirectoryUrl: sourceDirectoryUrl,
      runtimeCompat,
      dev,
      referenceAnalysis,
      nodeEsmResolution,
      packageConditions,
      packageConditionsConfig,
      magicExtensions,
      magicDirectoryIndex,
      directoryReferenceEffect,
      injections,
      transpilation: {
        babelHelpersAsImport: !explicitJsModuleConversion,
        ...transpilation,
        jsModuleFallback: false,
      },
      inlining: false,
      http,
      scenarioPlaceholders,
      ribbon,
      packageSideEffects,
    }),
  ]);
  const rawJsenvPluginsController = await createJsenvPluginsController(
    rawJsenvPluginStore,
    rawKitchen,
  );
  rawKitchen.setJsenvPluginsController(rawJsenvPluginsController);
  jsenvPluginsControllerSet.add(rawJsenvPluginsController);

  const rawRootUrlInfo = rawKitchen.graph.rootUrlInfo;
  let entryReference;
  await rawRootUrlInfo.dependencies.startCollecting(() => {
    entryReference = rawRootUrlInfo.dependencies.found({
      trace: { message: `"${sourceRelativeUrl}" from "entryPoints"` },
      isEntryPoint: true,
      type: "entry_point",
      specifier: sourceRelativeUrl,
      filenameHint: buildRelativeUrl,
    });
  });

  return {
    entryReference,
    buildEntryPoint: async ({ getOtherEntryBuildInfo }) => {
      const phaseTimings = {};
      let phaseStartMs = Date.now();
      const endPhase = (name) => {
        const nowMs = Date.now();
        phaseTimings[name] = nowMs - phaseStartMs;
        phaseStartMs = nowMs;
      };

      craft: {
        _getOtherEntryBuildInfo = getOtherEntryBuildInfo;
        if (outDirectoryUrl) {
          await ensureEmptyDirectory(new URL(`craft/`, outDirectoryUrl));
        }
        await rawRootUrlInfo.cookDependencies({ operation: buildOperation });
      }
      endPhase("craft");

      const finalKitchen = createKitchen({
        name: "shape",
        logLevel: "warn",
        rootDirectoryUrl: sourceDirectoryUrl,
        // here most plugins are not there
        // - no external plugin
        // - no plugin putting reference.mustIgnore on https urls
        // At this stage it's only about redirecting urls to the build directory
        // consequently only a subset or urls are supported
        includedProtocols: ["file:", "data:", "virtual:", "ignore:"],
        ignore,
        ignoreProtocol: "remove",
        build: true,
        runtimeCompat,
        mode,
        initialContext: contextSharedDuringBuild,
        sourcemaps,
        sourcemapsComment: "relative",
        sourcemapsSourcesContent,
        outDirectoryUrl: outDirectoryUrl
          ? new URL("shape/", outDirectoryUrl)
          : undefined,
        packageDirectory,
        packageDependencies,
      });
      const buildSpecifierManager = createBuildSpecifierManager({
        rawKitchen,
        finalKitchen,
        logger: createLogger({ logLevel: "warn" }),
        sourceDirectoryUrl,
        buildDirectoryUrl,
        base,
        assetsDirectory,
        buildUrlsGenerator,
        entryKey: sourceRelativeUrl,

        versioning,
        versioningMethod,
        versionLength,
        canUseImportmap:
          versioningViaImportmap &&
          rawKitchen.graph.getUrlInfo(entryReference.url).type === "html" &&
          rawKitchen.context.isSupportedOnCurrentClients("importmap"),
      });
      const finalJsenvPluginStore = await createJsenvPluginStore([
        jsenvPluginReferenceAnalysis({
          ...referenceAnalysis,
          fetchInlineUrls: false,
          // inlineContent: false,
        }),
        jsenvPluginDirectoryReferenceEffect(directoryReferenceEffect, {
          rootDirectoryUrl: sourceDirectoryUrl,
        }),
        ...(lineBreakNormalization
          ? [jsenvPluginLineBreakNormalization()]
          : []),
        jsenvPluginJsModuleFallback({
          remapImportSpecifier: (specifier, parentUrl) => {
            return buildSpecifierManager.remapPlaceholder(specifier, parentUrl);
          },
        }),
        jsenvPluginInlining(),
        {
          name: "jsenv:optimize",
          appliesDuring: "build",
          transformUrlContent: async (urlInfo) => {
            await rawKitchen.jsenvPluginsController.callAsyncHooks(
              "optimizeBuildUrlContent",
              urlInfo,
              (optimizeReturnValue) => {
                urlInfo.mutateContent(optimizeReturnValue);
              },
            );
          },
        },
        buildSpecifierManager.jsenvPluginMoveToBuildDirectory,
      ]);
      const finalJsenvPluginsController = await createJsenvPluginsController(
        finalJsenvPluginStore,
        finalKitchen,
        {
          meta: rawKitchen.jsenvPluginsController.getMeta(),
        },
      );
      finalKitchen.setJsenvPluginsController(finalJsenvPluginsController);

      bundle: {
        const bundlerMap = new Map();
        for (const plugin of rawKitchen.jsenvPluginsController.activePlugins) {
          const bundle = plugin.bundle;
          if (!bundle) {
            continue;
          }
          if (typeof bundle !== "object") {
            throw new Error(
              `bundle must be an object, found "${bundle}" on plugin named "${plugin.name}"`,
            );
          }
          for (const type of Object.keys(bundle)) {
            const bundleFunction = bundle[type];
            if (!bundleFunction) {
              continue;
            }
            if (bundlerMap.has(type)) {
              // first plugin to define a bundle hook wins
              continue;
            }
            bundlerMap.set(type, {
              plugin,
              bundleFunction: bundle[type],
              urlInfoMap: new Map(),
            });
          }
        }
        if (bundlerMap.size === 0) {
          break bundle;
        }
        const addToBundlerIfAny = (rawUrlInfo) => {
          const bundler = bundlerMap.get(rawUrlInfo.type);
          if (bundler) {
            bundler.urlInfoMap.set(rawUrlInfo.url, rawUrlInfo);
          }
        };
        // ignore unused urls thanks to "forEachUrlInfoStronglyReferenced"
        // it avoid bundling things that are not actually used
        // happens for:
        // - js import assertions
        // - conversion to js classic using ?as_js_classic or ?js_module_fallback
        GRAPH_VISITOR.forEachUrlInfoStronglyReferenced(
          rawKitchen.graph.rootUrlInfo,
          (rawUrlInfo) => {
            if (rawUrlInfo.isEntryPoint) {
              addToBundlerIfAny(rawUrlInfo);
            }
            if (rawUrlInfo.type === "html") {
              for (const referenceToOther of rawUrlInfo.referenceToOthersSet) {
                if (
                  referenceToOther.isResourceHint &&
                  referenceToOther.expectedType === "js_module"
                ) {
                  const referencedUrlInfo = referenceToOther.urlInfo;
                  if (
                    referencedUrlInfo &&
                    // something else than the resource hint is using this url
                    referencedUrlInfo.referenceFromOthersSet.size > 0
                  ) {
                    addToBundlerIfAny(referencedUrlInfo);
                    continue;
                  }
                }
                if (referenceToOther.isWeak) {
                  continue;
                }
                const referencedUrlInfo = referenceToOther.urlInfo;
                if (referencedUrlInfo.isInline) {
                  if (referencedUrlInfo.type !== "js_module") {
                    continue;
                  }
                  addToBundlerIfAny(referencedUrlInfo);
                  continue;
                }
                addToBundlerIfAny(referencedUrlInfo);
              }
              return;
            }
            // File referenced with
            // - new URL("./file.js", import.meta.url)
            // - import.meta.resolve("./file.js")
            // are entry points that should be bundled
            // For instance we will bundle service worker/workers detected like this
            if (rawUrlInfo.type === "js_module") {
              for (const referenceToOther of rawUrlInfo.referenceToOthersSet) {
                if (
                  referenceToOther.type === "js_url" ||
                  referenceToOther.subtype === "import_meta_resolve"
                ) {
                  const referencedUrlInfo = referenceToOther.urlInfo;
                  let isAlreadyBundled = false;
                  for (const referenceFromOther of referencedUrlInfo.referenceFromOthersSet) {
                    if (referenceFromOther.url === referencedUrlInfo.url) {
                      if (
                        referenceFromOther.subtype === "import_dynamic" ||
                        referenceFromOther.type === "script"
                      ) {
                        isAlreadyBundled = true;
                        break;
                      }
                    }
                  }
                  if (!isAlreadyBundled) {
                    addToBundlerIfAny(referencedUrlInfo);
                  }
                  continue;
                }
                if (referenceToOther.type === "js_inline_content") {
                  // we should bundle it too right?
                }
              }
            }
          },
        );
        for (const [, bundler] of bundlerMap) {
          const urlInfosToBundle = Array.from(bundler.urlInfoMap.values());
          if (urlInfosToBundle.length === 0) {
            continue;
          }
          await buildSpecifierManager.applyBundling({
            bundler,
            urlInfosToBundle,
          });
        }
      }

      endPhase("bundle");

      shape: {
        finalKitchen.context.buildStep = "shape";
        if (outDirectoryUrl) {
          await ensureEmptyDirectory(new URL(`shape/`, outDirectoryUrl));
        }
        const finalRootUrlInfo = finalKitchen.graph.rootUrlInfo;
        await finalRootUrlInfo.dependencies.startCollecting(() => {
          finalRootUrlInfo.dependencies.found({
            trace: { message: `entryPoint` },
            isEntryPoint: true,
            type: "entry_point",
            specifier: entryReference.url,
          });
        });
        await finalRootUrlInfo.cookDependencies({
          operation: buildOperation,
        });
      }

      endPhase("shape");

      const buildSideEffectFiles = [];
      refine: {
        finalKitchen.context.buildStep = "refine";

        const htmlRefineSet = new Set();
        const registerHtmlRefine = (htmlRefine) => {
          htmlRefineSet.add(htmlRefine);
        };

        replace_placeholders: {
          await buildSpecifierManager.replacePlaceholders();
        }

        /*
         * Update <link rel="preload"> and friends after build (once we know everything)
         * - Used to remove resource hint targeting an url that is no longer used:
         *   - because of bundlings
         *   - because of import assertions transpilation (file is inlined into JS)
         */
        resync_resource_hints: {
          buildSpecifierManager.prepareResyncResourceHints({
            registerHtmlRefine,
          });
        }

        mutate_html: {
          GRAPH_VISITOR.forEach(finalKitchen.graph, (urlInfo) => {
            if (!urlInfo.url.startsWith("file:")) {
              return;
            }
            if (urlInfo.type !== "html") {
              return;
            }
            const htmlAst = parseHtml({
              html: urlInfo.content,
              url: urlInfo.url,
              storeOriginalPositions: false,
            });
            for (const htmlRefine of htmlRefineSet) {
              const htmlMutationCallbackSet = new Set();
              const registerHtmlMutation = (callback) => {
                htmlMutationCallbackSet.add(callback);
              };
              htmlRefine(htmlAst, {
                registerHtmlMutation,
                htmlUrlInfo: urlInfo,
              });
              for (const htmlMutationCallback of htmlMutationCallbackSet) {
                htmlMutationCallback();
              }
            }
            // cleanup jsenv attributes from html as a last step
            urlInfo.content = stringifyHtmlAst(htmlAst, {
              cleanupJsenvAttributes: true,
              cleanupPositionAttributes: true,
            });
          });
        }

        inject_urls_in_service_workers: {
          const inject =
            buildSpecifierManager.prepareServiceWorkerUrlInjection();
          if (inject) {
            await inject();
            buildOperation.throwIfAborted();
          }
        }

        refine_hook: {
          const refineBuildUrlContentCallbackSet = new Set();
          const refineBuildCallbackSet = new Set();
          for (const plugin of rawKitchen.jsenvPluginsController
            .activePlugins) {
            const refineBuildUrlContent = plugin.refineBuildUrlContent;
            if (refineBuildUrlContent) {
              refineBuildUrlContentCallbackSet.add(refineBuildUrlContent);
            }
            const refineBuild = plugin.refineBuild;
            if (refineBuild) {
              refineBuildCallbackSet.add(refineBuild);
            }
          }
          if (refineBuildUrlContentCallbackSet.size) {
            GRAPH_VISITOR.forEachUrlInfoStronglyReferenced(
              finalKitchen.graph.rootUrlInfo,
              (buildUrlInfo) => {
                if (!buildUrlInfo.url.startsWith("file:")) {
                  return;
                }
                for (const refineBuildUrlContentCallback of refineBuildUrlContentCallbackSet) {
                  refineBuildUrlContentCallback(buildUrlInfo, {
                    buildUrl: buildSpecifierManager.getBuildUrl(buildUrlInfo),
                    registerBuildSideEffectFile: (buildFileUrl) => {
                      buildSideEffectFiles.push(buildFileUrl);
                    },
                  });
                }
              },
            );
          }
          if (refineBuildCallbackSet.size) {
            for (const refineBuildCallback of refineBuildCallbackSet) {
              refineBuildCallback(finalKitchen);
            }
          }
        }
      }
      endPhase("refine");

      const {
        buildFileContents,
        buildFileVersions,
        buildInlineContents,
        buildManifest,
      } = buildSpecifierManager.getBuildInfo();
      if (versioning && assetManifest && Object.keys(buildManifest).length) {
        buildFileContents[assetManifestFileRelativeUrl] = JSON.stringify(
          buildManifest,
          null,
          "  ",
        );
      }
      return {
        buildFileContents,
        buildFileVersions,
        buildInlineContents,
        buildManifest,
        buildSideEffectFiles,
        phaseTimings,
      };
    },
  };
};
