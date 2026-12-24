import {
  assertAndNormalizeDirectoryUrl,
  lookupPackageDirectory,
} from "@jsenv/filesystem";
import { createLogger, createTaskLog } from "@jsenv/humanize";
import {
  jsenvAccessControlAllowedHeaders,
  serverPluginCORS,
  startServer,
} from "@jsenv/server";
import {
  urlIsOrIsInsideOf,
  urlToFileSystemPath,
  urlToRelativeUrl,
} from "@jsenv/urls";
import {
  browserDefaultRuntimeCompat,
  inferRuntimeCompatFromClosestPackage,
} from "@jsenv/runtime-compat";
import { X509Certificate } from "node:crypto";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { createEventEmitter } from "../helpers/event_emitter.js";
import { watchDependencies } from "../helpers/watch_dependencies.js";
import { jsenvCoreDirectoryUrl } from "../jsenv_core_directory_url.js";
import { createPackageDirectory } from "../kitchen/package_directory.js";
import { createJsenvPluginStore } from "../plugins/jsenv_plugins_controller.js";
import { jsenvPluginClientMonitoring } from "../plugins/client_monitoring/jsenv_plugin_client_monitoring.js";
import { jsenvPluginPageSwitcher } from "../plugins/page_switcher/jsenv_plugin_page_switcher.js";
import { jsenvPluginPatches } from "../plugins/patches/jsenv_plugin_patches.js";
import { getCorePlugins } from "../plugins/plugins.js";
import { jsenvPluginServerEvents } from "../plugins/server_events/jsenv_plugin_server_events.js";
import { devServerPluginChromeDevToolsJson } from "./dev_server_plugins/dev_server_plugin_chrome_devtools_json.js";
import {
  HTTPS_TRUST_PATHNAME,
  devServerPluginHttpsTrust,
} from "./dev_server_plugins/dev_server_plugin_https_trust.js";
import { devServerPluginInjectServerResponseHeader } from "./dev_server_plugins/dev_server_plugin_inject_server_response_header.js";
import { devServerPluginOmegaErrorHandler } from "./dev_server_plugins/dev_server_plugin_omega_error_handler.js";
import { devServerPluginServeSourceFiles } from "./dev_server_plugins/dev_server_plugin_serve_source_files.js";

const EXECUTED_BY_TEST_PLAN = process.argv.includes("--jsenv-test");

/**
 * Starts the jsenv development server: serves files from a source directory,
 * transforming (cooking) them on the fly through a plugin pipeline, with live
 * reload. Built on top of `@jsenv/server`.
 *
 * See the "dev-server" skill (.agents/skills/dev-server) for the plugin system,
 * server events, and how internal pages get script injection.
 *
 * @param {Object} [params={}]
 * @param {string|URL} params.sourceDirectoryUrl - Root directory to serve (required; must exist).
 * @param {string} [params.sourceMainFilePath="./index.html"] - File served for "/".
 * @param {boolean} [params.spa=true] - Answer a url matching no file with the closest html file, so the routes of a single page application work on reload. A url with an extension or a trailing slash still gets a 404. `false`: a 404 for every url matching no file.
 * @param {object} [params.ignore] - Urls left as they are written, as `{ urlPattern: boolean }`. Patterns are relative to sourceDirectoryUrl.
 * @param {number} [params.port=3456] - Port to listen on (0 = a free port).
 * @param {string} [params.hostname] - Hostname to bind to.
 * @param {boolean} [params.acceptAnyIp=false] - Also accept connections on the machine's IPs (so other devices on the network — a phone — can reach the server). Off by default: exposing the dev server beyond localhost is an explicit choice, not something a dev tool decides.
 * @param {object} [params.https] - HTTPS as `{ certificate, privateKey }` (PEM strings). With `rootCertificate` (the PEM of the authority that signed `certificate`) and `acceptAnyIp`, the dev server also serves `http://<ip>:<port>/.internal/https/`, a page to trust that authority on a phone (see docs/users/dev_on_a_phone/dev_on_a_phone.md, "Trusting the certificate").
 * @param {boolean} [params.http2=false] - HTTP/2 (requires https).
 * @param {Array} [params.plugins=[]] - jsenv plugins (transformUrlContent, serverRoutes, serverEvents, effect, …).
 * @param {Array} [params.serverPlugins=[]] - `@jsenv/server`-level plugins.
 * @param {string} [params.logLevel="info"] - Logs of the dev server itself (`"warn"` when run by the test plan).
 * @param {string} [params.serverLogLevel="warn"] - Logs of the underlying `@jsenv/server`, one per request with `"info"`.
 * @param {string} [params.serverRouterLogLevel="warn"] - Logs of its router (which route answers a request).
 * @param {boolean|object} [params.clientAutoreload=true] - Live reload; also gates the server-events channel.
 * @param {boolean} [params.clientAutoreloadOnServerRestart=true] - Reload the pages once the server is back after a restart.
 * @param {object} [params.sourceFilesConfig] - Files to watch, as `{ urlPattern: boolean }`, merged with the defaults: everything inside sourceDirectoryUrl except `node_modules/` and what starts with a dot.
 * @param {boolean|object} [params.serverTiming={ minDuration: 0.5 }] - server-timing response headers; `minDuration` (ms) drops entries that took less (0 when run by the test plan, so tests see every entry).
 * @param {boolean|object} [params.ribbon=true] - The "ribbon" overlay marking the page as non-production. As an object: `text` (defaults to `"DEV"`), `color` (background, defaults to `"orange"`), `textColor` (defaults to dark or light depending on `color`), `href` (turns the ribbon into a link; only then does it capture clicks), `target` (defaults to `"_blank"`), `position` (`"top-right"` (default), `"top-left"`, `"bottom-right"`, `"bottom-left"` draw a diagonal corner ribbon; `"top"`, `"bottom"` draw a full width band), `htmlInclude` (defaults to `"/**\/*.html"`).
 * @param {boolean} [params.supervisor=true] - Script supervisor (better error reporting).
 * @param {boolean} [params.dependencyStatus=true] - The overlay saying a dependency installed in node_modules is not the version the package declares. It covers the page and takes its presses: a browser test that drives a page — and is not about that check — turns it off, or a version bump elsewhere in a workspace fails its clicks.
 * @param {boolean} [params.modulepreload=false] - Send `Link: <url>; rel=modulepreload` response headers listing the static import graph of a page (as far as the graph knows it). Off by default, to enable once the server runs on http/2 or http/3: over http/1.1 the preloads take the 6 connections per origin ahead of the render-blocking scripts, and pages get slower (the why, with measures, in jsenv_plugin_modulepreload.js).
 * @param {boolean|object} [params.directoryListing=true] - Directory listing pages.
 * @param {boolean} [params.dropToOpen=true] - Open a file dropped on a page (from VSCode).
 * @param {boolean} [params.customElementsRedefine=true] - Allow `customElements.define` to be called again with the same name, so that the file defining a custom element can hot reload.
 * @param {boolean|object} [params.cacheControl=true] - Let the browser keep versioned urls (`?v=`, the files of node_modules) without asking again. As an object: `versionedUrls` (defaults to `true`), `maxAge` in seconds (defaults to 30 days).
 * @param {boolean} [params.packageBundle=false] - Serve each workspace package as a single bundle instead of file by file.
 * @param {object} [params.referenceAnalysis] - What is searched for urls: `inlineContent` (defaults to `true`), content written inside an other file, such as an inline script.
 * @param {object} [params.nodeEsmResolution] - Node esm resolution per type of file, as `{ js_module: { preservesSymlink: true } }`.
 * @param {object} [params.packageConditions] - Conditions used to read the "exports" of a package.json, as `{ condition: value }`. The value is a boolean, an object of url patterns or a function `(specifier, importer) => boolean`.
 * @param {object} [params.packageConditionsConfig] - The exact conditions for some packages or files, as `{ [packageNameOrUrlPattern]: ["condition"] }`. Wins over packageConditions.
 * @param {Array<string>} [params.magicExtensions=["inherit", ".js"]] - Extensions tried for an import without one (`"inherit"` is the extension of the importing file).
 * @param {boolean} [params.magicDirectoryIndex=true] - Resolve an import leading to a directory to its index file.
 * @param {object} [params.transpilation] - Configuration of what is transpiled for the browser.
 * @param {object} [params.patches] - Text patches applied to files as they are served, as `{ file: [{ from, to }] }`. A key is a url pattern relative to sourceDirectoryUrl (`"./main.js"`) or a path inside a package (`"preact/dist/preact.mjs"`, found in node_modules the way node does). Each `from` must occur exactly once in the file, otherwise the file fails to load and says which patch did not apply.
 * @param {object} [params.injections] - Values to inject into files, as `{ urlPattern: getInjections }`. Keys are url patterns relative to sourceDirectoryUrl (`"./index.html"`, `"**\/*.js"`), values are functions receiving `urlInfo` and returning (or resolving to) an object of placeholders to replace, named `__LIKE_THIS__` by convention. In JS the value is injected as a JS literal (a string brings its own quotes), everywhere else as-is so it can be concatenated: `href="__BACKEND_URL__/users/me"`. An html url pattern also covers what is inlined in that html, so `<script>window.backendUrl = __BACKEND_URL__;</script>` shares the value with every js file of the page. See `INJECTIONS.optional` and `INJECTIONS.global`.
 * @param {object} [params.runtimeCompat] - Target runtimes; warns when dev code wouldn't survive the build.
 * @param {string} [params.sourcemaps="inline"] - Sourcemap mode: `"inline"`, `"file"`, `"programmatic"` or `"none"`.
 * @param {boolean} [params.sourcemapsSourcesContent=true] - Put the source of the files in their sourcemap.
 * @param {string|URL|null} [params.outDirectoryUrl] - Where a copy of the files sent to the browser is written, useful to debug (defaults to `.jsenv/` next to the closest package.json). `null` writes nothing.
 * @param {AbortSignal} [params.signal] - Abort to stop the server.
 * @param {boolean} [params.handleSIGINT=true] - Stop on SIGINT.
 * @param {boolean} [params.keepProcessAlive=true] - Keep the process alive while running.
 * @param {Function} [params.onStop] - Called once the server is stopped.
 * @param {Function} [params.onKitchenCreated] - Called with each kitchen: there is one per browser and version requesting files.
 *
 * @returns {Promise<{origin: string, sourceDirectoryUrl: string, stop: () => Promise<void>, kitchenCache: object}>}
 * @throws {TypeError} On unknown params.
 *
 * @example
 * const server = await startDevServer({
 *   sourceDirectoryUrl: new URL("./src/", import.meta.url),
 * });
 * console.log(`Server started at ${server.origin}`);
 */
export const startDevServer = async ({
  sourceDirectoryUrl,
  sourceMainFilePath = "./index.html",
  ignore,
  port = 3456,
  hostname,
  acceptAnyIp = false,
  https,
  // it's better to use http1 by default because it allows to get statusText in devtools
  // which gives valuable information when there is errors
  http2 = false,
  logLevel = EXECUTED_BY_TEST_PLAN ? "warn" : "info",
  serverLogLevel = "warn",
  serverRouterLogLevel = "warn",
  serverPlugins = [],

  signal = new AbortController().signal,
  handleSIGINT = true,
  keepProcessAlive = true,
  onStop = () => {},

  sourceFilesConfig = {},
  clientAutoreload = true,
  clientAutoreloadOnServerRestart = true,
  modulepreload = false,
  // server-timing response headers: devtools show how the time to answer is
  // spent (cook measures come from the kitchen, see urlInfo.timing). Entries
  // under minDuration are dropped so a human reads the measures that matter;
  // a test wants them all, hence 0 there.
  serverTiming = { minDuration: EXECUTED_BY_TEST_PLAN ? 0 : 0.5 },

  // The runtimeCompat the build will use: the dev server warns when code works
  // in dev but would not survive that build, and transpiles what those runtimes
  // lack. Left out, it is inferred exactly as build() infers it, so the two
  // never disagree on what they target.
  runtimeCompat,
  plugins = [],
  referenceAnalysis = {},
  nodeEsmResolution,
  packageConditions,
  packageConditionsConfig,
  supervisor = true,
  dependencyStatus = true,
  magicExtensions,
  magicDirectoryIndex,
  directoryListing,
  patches,
  injections,
  transpilation,
  cacheControl = true,
  ribbon = true,
  dropToOpen = true,
  customElementsRedefine = true,
  // toolbar = false,
  onKitchenCreated = () => {},
  spa,
  packageBundle,

  sourcemaps = "inline",
  sourcemapsSourcesContent,
  outDirectoryUrl,
  ...rest
}) => {
  // params type checking
  {
    const unexpectedParamNames = Object.keys(rest);
    if (unexpectedParamNames.length > 0) {
      throw new TypeError(
        `${unexpectedParamNames.join(",")}: there is no such param`,
      );
    }
    sourceDirectoryUrl = assertAndNormalizeDirectoryUrl(
      sourceDirectoryUrl,
      "sourceDirectoryUrl",
    );
    if (!existsSync(new URL(sourceDirectoryUrl))) {
      throw new Error(`ENOENT on sourceDirectoryUrl at ${sourceDirectoryUrl}`);
    }
    if (typeof sourceMainFilePath !== "string") {
      throw new TypeError(
        `sourceMainFilePath must be a string, got ${sourceMainFilePath}`,
      );
    }
    sourceMainFilePath = urlToRelativeUrl(
      new URL(sourceMainFilePath, sourceDirectoryUrl),
      sourceDirectoryUrl,
    );
    if (outDirectoryUrl === undefined) {
      if (
        process.env.CAPTURING_SIDE_EFFECTS ||
        (!import.meta.build &&
          urlIsOrIsInsideOf(sourceDirectoryUrl, jsenvCoreDirectoryUrl))
      ) {
        outDirectoryUrl = new URL("../.jsenv/", sourceDirectoryUrl);
      } else {
        const packageDirectoryUrl = lookupPackageDirectory(sourceDirectoryUrl);
        if (packageDirectoryUrl) {
          outDirectoryUrl = `${packageDirectoryUrl}.jsenv/`;
        }
      }
    } else if (outDirectoryUrl !== null && outDirectoryUrl !== false) {
      outDirectoryUrl = assertAndNormalizeDirectoryUrl(
        outDirectoryUrl,
        "outDirectoryUrl",
      );
    }
  }
  let httpsTrust = null;
  // params normalization
  {
    if (runtimeCompat === undefined) {
      runtimeCompat =
        (await inferRuntimeCompatFromClosestPackage(sourceDirectoryUrl, {
          runtimeType: "browser",
        })) || browserDefaultRuntimeCompat;
    }
    if (clientAutoreload === true) {
      clientAutoreload = {};
    }
    if (clientAutoreload === false) {
      clientAutoreload = { enabled: false };
    }
    if (https) {
      const { certificate, privateKey, rootCertificate } = https;
      https = { certificate, privateKey };
      // a localhost-only server has no phone to serve
      if (rootCertificate && acceptAnyIp) {
        httpsTrust = {
          rootCertificate: new X509Certificate(rootCertificate),
        };
      }
    }
  }

  const logger = createLogger({ logLevel });
  const startDevServerTask = createTaskLog(
    `start dev server for ${humanizeSourceDirectory(sourceDirectoryUrl)}`,
    {
      disabled: !logger.levels.info,
    },
  );

  const serverStopCallbackSet = new Set();
  const serverStopAbortController = new AbortController();
  serverStopCallbackSet.add(() => {
    serverStopAbortController.abort();
  });
  const serverStopAbortSignal = serverStopAbortController.signal;

  const kitchenCache = new Map();
  const packageDirectory = createPackageDirectory({ sourceDirectoryUrl });
  const clientFileChangeEventEmitter = createEventEmitter();
  const clientFileDereferencedEventEmitter = createEventEmitter();
  const reloadRequestEventEmitter = createEventEmitter();
  clientAutoreload = {
    enabled: true,
    clientServerEventsConfig: {},
    clientFileChangeEventEmitter,
    clientFileDereferencedEventEmitter,
    reloadRequestEventEmitter,
    ...clientAutoreload,
  };
  const dependencyProblemEventEmitter = createEventEmitter();
  const dependencyWatcher = watchDependencies(packageDirectory, {
    getKitchens: () => kitchenCache.values(),
    onChange: (problems) => {
      dependencyProblemEventEmitter.emit(problems);
    },
    onProblem: ({
      packageName,
      declaredVersion,
      installedVersion,
      declaredIn,
      state,
      severity,
    }) => {
      const message =
        state === "missing"
          ? `"${packageName}@${declaredVersion}" is declared in package.json but not installed, run npm install`
          : `"${packageName}" is installed in ${installedVersion} but package.json declares ${declaredVersion} in ${declaredIn}, run npm install`;
      if (severity === "warning") {
        logger.warn(message);
      } else {
        logger.info(message);
      }
    },
    onInstalled: ({
      packageName,
      installedVersion,
      servedVersion,
      declaredVersion,
      severity,
    }) => {
      if (servedVersion) {
        logger.info(
          `"${packageName}@${installedVersion}" is now installed, the page runs ${servedVersion}`,
        );
      } else {
        logger.info(`"${packageName}@${declaredVersion}" is now installed`);
      }
      if (severity !== "warning") {
        return;
      }
      if (servedVersion) {
        reloadRequestEventEmitter.emit({
          cause: `${packageName} ${servedVersion} -> ${installedVersion} installed`,
          reason: `a dependency the page runs changed version in node_modules`,
        });
        return;
      }
      reloadRequestEventEmitter.emit({
        cause: `${packageName}@${declaredVersion} installed`,
        reason: `a dependency became available in node_modules`,
      });
    },
  });
  serverStopCallbackSet.add(dependencyWatcher.stop);

  const devServerJsenvPluginStore = await createJsenvPluginStore([
    // First, ahead of the plugins given by the caller: what every other plugin
    // reads must be the patched file, and a caller's plugin may rewrite a file
    // (plugin-preact reprints one it instruments) before a patch written
    // against its text on disk gets to see it.
    ...jsenvPluginPatches(patches),
    jsenvPluginServerEvents({ clientAutoreload }),
    // The client-monitoring dashboard is a dev-time convenience; a test-plan run
    // doesn't use it and shouldn't pay for the reporter being injected into
    // every page.
    ...(EXECUTED_BY_TEST_PLAN
      ? []
      : [
          jsenvPluginClientMonitoring(),
          // cmd+K on any served page to jump to another one.
          jsenvPluginPageSwitcher(),
        ]),
    ...plugins,
    ...getCorePlugins({
      packageDirectory,
      rootDirectoryUrl: sourceDirectoryUrl,
      mainFilePath: sourceMainFilePath,
      runtimeCompat,
      sourceFilesConfig,

      referenceAnalysis,
      nodeEsmResolution,
      packageConditions,
      packageConditionsConfig,
      magicExtensions,
      magicDirectoryIndex,
      directoryListing,
      supervisor,
      injections,
      transpilation,
      spa,
      packageBundle,

      clientAutoreload,
      clientAutoreloadOnServerRestart,
      modulepreload,
      dependencyStatus: dependencyStatus
        ? {
            dependencyProblemEventEmitter,
            getDependencyProblems: dependencyWatcher.getProblems,
            getDependencyWatchInfo: dependencyWatcher.getWatchInfo,
          }
        : null,
      cacheControl,
      ribbon,
      dropToOpen,
      customElementsRedefine,
    }),
  ]);

  const finalServerPlugins = [];
  finalServerPlugins.push(
    // "header" service
    devServerPluginInjectServerResponseHeader({ sourceDirectoryUrl }),
    // cors service
    serverPluginCORS({
      accessControlAllowRequestOrigin: true,
      accessControlAllowRequestMethod: true,
      accessControlAllowRequestHeaders: true,
      accessControlAllowedRequestHeaders: [
        ...jsenvAccessControlAllowedHeaders,
        "x-jsenv-execution-id",
      ],
      accessControlAllowCredentials: true,
      timingAllowOrigin: true,
    }),
    // chrome devtools
    devServerPluginChromeDevToolsJson({ sourceDirectoryUrl }),
    ...(httpsTrust ? [devServerPluginHttpsTrust(httpsTrust)] : []),
    ...serverPlugins,
    devServerPluginServeSourceFiles({
      packageDirectory,
      sourceDirectoryUrl,
      sourceMainFilePath,
      ignore,
      sourceFilesConfig,
      clientAutoreload,

      logLevel,
      runtimeCompat,
      onKitchenCreated,

      supervisor,
      sourcemaps,
      sourcemapsSourcesContent,
      outDirectoryUrl,

      serverStopAbortSignal,
      serverStopCallbackSet,
      devServerJsenvPluginStore,
      kitchenCache,
    }),
    // jsenv error handler service
    devServerPluginOmegaErrorHandler(),
  );

  const server = await startServer({
    signal,
    stopOnExit: false,
    stopOnSIGINT: handleSIGINT,
    stopOnInternalError: false,
    keepProcessAlive,
    logLevel: serverLogLevel,
    routerLogLevel: serverRouterLogLevel,
    startLog: false,

    https,
    ...(httpsTrust
      ? {
          redirectHttpToHttps: ({ resource }) =>
            !resource.startsWith(HTTPS_TRUST_PATHNAME),
        }
      : {}),
    http2,
    acceptAnyIp,
    hostname,
    port,
    requestWaitingMs: 60_000,
    serverTiming,
    plugins: finalServerPlugins,
    // will allow to open file, provide more context on each route
    canExposeSensitiveData: true,
  });
  const stopCallbacksPromise = server.stoppedPromise.then(async (reason) => {
    onStop();
    const promises = [];
    for (const serverStopCallback of serverStopCallbackSet) {
      promises.push(serverStopCallback(reason));
    }
    serverStopCallbackSet.clear();
    await Promise.all(promises);
  });
  startDevServerTask.done();
  if (hostname) {
    delete server.origins.localip;
    delete server.origins.externalip;
  }
  logger.info(``);
  Object.keys(server.origins).forEach((key) => {
    logger.info(`- ${server.origins[key]}`);
    if (httpsTrust && key === "externalip") {
      const externalHostname = new URL(server.origins.externalip).hostname;
      const httpsTrustPageUrl = new URL(
        HTTPS_TRUST_PATHNAME,
        `http://${externalHostname}:${server.port}`,
      );
      logger.info(`  trust it on a phone: ${httpsTrustPageUrl}`);
      logger.info(
        `  root certificate SHA-256: ${httpsTrust.rootCertificate.fingerprint256}`,
      );
    }
  });
  logger.info(``);
  return {
    origin: server.origin,
    sourceDirectoryUrl,
    stop: async () => {
      await server.stop();
      await stopCallbacksPromise;
    },
    kitchenCache,
  };
};

// "./src/" when inside the current working directory, the full path otherwise
const humanizeSourceDirectory = (sourceDirectoryUrl) => {
  const cwdUrl = pathToFileURL(`${process.cwd()}/`).href;
  if (urlIsOrIsInsideOf(sourceDirectoryUrl, cwdUrl)) {
    return `./${urlToRelativeUrl(sourceDirectoryUrl, cwdUrl)}`;
  }
  return urlToFileSystemPath(sourceDirectoryUrl);
};
