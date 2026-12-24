import { Abort, raceProcessTeardownEvents } from "@jsenv/abort";
import { createDetailedMessage, createLogger } from "@jsenv/humanize";
import { memoize } from "@jsenv/utils/src/memoize/memoize.js";
import cluster from "node:cluster";

import {
  applyRedirectionToRequest,
  fromNodeRequest,
} from "./interfacing_with_node/from_node_request.js";
import {
  releaseResponseBody,
  responseIsFullySent,
  writeNodeResponse,
} from "./interfacing_with_node/write_node_response.js";
import { websocketSuffixColorized } from "./internal/colorize_response_status.js";
import {
  composeTwoHeaders,
  composeTwoHeaderValues,
} from "./internal/headers_composition.js";
import { createHostChecker } from "./internal/allowed_hosts.js";
import { listen, stopListening } from "./internal/listen.js";
import { listenEvent } from "./internal/listen_event.js";
import { listenRequest } from "./internal/listen_request.js";
import { listenServerConnectionError } from "./internal/listen_server_connection_error.js";
import { readRequestTarget } from "./internal/request_target.js";
import { composeTwoResponses } from "./internal/response_composition.js";
import { createSecureServer } from "./internal/secure_server.js";
import { resolveServerOrigins } from "./internal/server_origins.js";
import { createPolyglotServer } from "./internal/server_polyglot.js";
import { trackServerPendingConnections } from "./internal/track_server_pending_connections.js";
import { trackServerPendingRequests } from "./internal/track_server_pending_requests.js";
import { serverPluginAutoreloadOnRestart } from "./plugins/autoreload_on_server_restart/server_plugin_autoreload_on_server_restart.js";
import { serverPluginResponseCookies } from "./plugins/cookies/server_plugin_response_cookies.js";
import { serverPluginDefaultBody4xx5xx } from "./plugins/default_body_4xx_5xx/server_plugin_default_body_4xx_5xx.js";
import { serverPluginInternalClientFiles } from "./plugins/internal_client_files/server_plugin_internal_client_files.js";
import { serverPluginOpenFile } from "./plugins/open_file/server_plugin_open_file.js";
import { serverPluginRouteInspector } from "./plugins/route_inspector/server_plugin_route_inspector.js";
import { createServerPluginsController } from "./plugins/server_plugins_controller.js";
import { createPermissionHelpers } from "./router/permissions.js";
import { createRouter } from "./router/router.js";
import { timingToServerTimingResponseHeaders } from "./server_timing/timing_header.js";
import {
  STOP_REASON_INTERNAL_ERROR,
  STOP_REASON_NOT_SPECIFIED,
  STOP_REASON_PROCESS_BEFORE_EXIT,
  STOP_REASON_PROCESS_EXIT,
  STOP_REASON_PROCESS_SIGHUP,
  STOP_REASON_PROCESS_SIGINT,
  STOP_REASON_PROCESS_SIGTERM,
} from "./stop_reasons.js";
import { getWebSocketHandler } from "./web_socket_response.js";

const TIMING_NOOP = () => {
  return { end: () => {} };
};

/**
 * Start an http server (https and http2 optional) answering each request with
 * the first route producing a response.
 *
 * @param {Object} [params={}]
 * @param {Array<Object>} [params.routes=[]] - Route descriptors, tried in order. Each has:
 *   - `endpoint` {string} — Required. `"GET /users/:id"`: an http method (or `*` for any)
 *     and a resource pattern. `:name` captures a segment and `*` a run of segments, both
 *     land in `request.params`; `?page=:page` captures a search param. `"*"` alone
 *     matches everything. Only `*` widens a pattern: `GET /` is the root alone and
 *     `GET /docs/` that one path, while `GET /docs/*` answers `/docs`, `/docs/` and
 *     everything under it (`request.params[0]` is `""` for the first two): declare the
 *     routes it covers before it. An endpoint ending in `.websocket` marks a websocket route.
 *   - `fetch` {Function} — Required. `(request, helpers) => response`, async or not.
 *     Returns a `Response`, a plain `{ status, statusText, statusMessage, headers, body,
 *     timing }` object (`status` defaults to 404, `statusMessage` feeds the body of 4xx/5xx
 *     responses), a `WebSocketResponse`, or `null`/`undefined` to let the next route try.
 *     `request` is described in docs/handling_requests.md. `helpers` holds `timing(name)`,
 *     `injectResponseHeader(name, value)`, `contentNegotiation` (`{ mediaType, language,
 *     version, encoding }` picked from the `available*` lists below), `responseCookies`
 *     (`set`/`delete`), `hasPermissions`, `getAllPermissions`, `router`,
 *     `canExposeSensitiveData`, plus whatever plugins add with "augmentRouteFetchSecondArg".
 *   - `headers` {Object} — Header pattern the request must match
 *     (`{ upgrade: "websocket" }` marks a websocket route).
 *   - `availableMediaTypes`, `availableLanguages`, `availableVersions`, `availableEncodings`
 *     {Array} — What the route can produce, in order of preference. Drives content
 *     negotiation, the `vary` header and 406 responses. Media types are inferred from the
 *     endpoint extension when omitted.
 *   - `acceptedMediaTypes` {Array<string>} — Request body media types accepted by
 *     POST/PATCH/PUT (415 otherwise).
 *   - `permissionsRequired` {Array<string>} — Permissions (granted by "grantPermissions"
 *     plugins) needed to access the route; `[]` opens it to everyone. Once any route
 *     declares permissions, a route without them is hidden (404) from everyone.
 *   - `permissionsToSee` {Array<string>} — Permissions needed to learn the route exists
 *     (403 instead of 404 when access is denied); `[]` makes it visible to everyone.
 *   - `description` {string}, `clientCodeExample` {string|Function}, `declarationSource`
 *     {string} — Shown by the route inspector at `/.internal/route_inspector`.
 *
 * @param {Array<Object>} [params.plugins=[]] - Server plugins, see docs/plugins.md.
 * @param {number} [params.port=0] - `0` lets the OS pick a free port.
 * @param {number} [params.portHint] - With `port: 0`, try this port first, then the next ones.
 * @param {string} [params.hostname="localhost"] - Hostname or ip to listen to; `server.origin` is built from it.
 * @param {boolean} [params.acceptAnyIp=false] - Listen on every interface (`0.0.0.0` or `::`)
 *   so that other machines on the network can reach the server; `server.origins.externalip`
 *   then tells the address to use from there.
 * @param {boolean} [params.preferIpv6] - Favor ipv6 addresses in `server.origins`.
 * @param {Array<string>|true} [params.allowedHosts=[]] - Names the server may be requested
 *   with (the `host` header), on top of localhost, `hostname`, the machine name and ips,
 *   and every ip when `acceptAnyIp`. `".example.com"` covers the subdomains. Any other
 *   host is answered 403: a page served elsewhere cannot read the responses by rebinding
 *   its DNS name to this machine. `true` disables the check.
 * @param {Object|false} [params.https=false] - `{ certificate, privateKey }` (PEM strings) to serve https.
 * @param {boolean|Function} [params.redirectHttpToHttps] - With https, answer http requests
 *   with a 301 to https, on the host the request was sent to. Defaults to true unless
 *   `allowHttpRequestOnHttps` is set. `({ resource }) => boolean` redirects only the requests
 *   it returns true for; the others are served over http.
 * @param {boolean} [params.allowHttpRequestOnHttps=false] - With https, also serve plain http
 *   requests on the same port (`request.origin` tells them apart).
 * @param {boolean} [params.http2=false] - Serve http2 (needs `https`, http/1.1 clients are still
 *   accepted). Brings nothing on localhost; a page loading many modules from another machine
 *   loads several times faster. Http2 has no reason phrase: `statusText` then only reaches the
 *   logs and the body of 4xx/5xx responses.
 * @param {boolean} [params.http1Allowed=true] - With http2, still accept http/1.1 clients.
 * @param {string} [params.logLevel] - `"debug"`, `"info"` (default), `"warn"`, `"error"` or `"off"`.
 * @param {string} [params.routerLogLevel] - Same, for the router logs (which route matched).
 * @param {boolean} [params.startLog=true] - Log "server started at …" once listening.
 * @param {string} [params.serverName="server"] - Name used in the logs.
 * @param {AbortSignal} [params.signal] - Cancels the start (an AbortError is thrown). Once
 *   listening the server is stopped with `stop`.
 * @param {boolean} [params.stopOnSIGINT] - Stop on SIGINT (ctrl+c). Defaults to true, except
 *   inside a cluster worker where the primary process is in charge.
 * @param {boolean} [params.stopOnExit=true] - Stop on SIGHUP, SIGTERM, beforeExit and exit.
 * @param {number} [params.stopGracePeriod=4000] - Ms given to the requests still running
 *   when the server stops, before they are answered 503. `0` answers them at once. The default
 *   fits the shortest delay hosting platforms leave between SIGTERM and SIGKILL (5 seconds).
 * @param {boolean} [params.stopOnInternalError=false] - Stop as soon as a route throws. The
 *   request that threw and every other pending request are answered 500 with no body, the
 *   "handleError" plugins' response is not sent.
 * @param {boolean} [params.keepProcessAlive=true] - When false the server alone does not keep
 *   the process alive.
 * @param {boolean} [params.canExposeSensitiveData=false] - Lets the server hand out what
 *   belongs to the machine it runs on. Development only, never in production. It unlocks:
 *   - file paths in status texts (a 404 from `createFileSystemFetch` says which path);
 *   - the declaration source of every route in the route inspector, where every route is
 *     listed whatever its permissions;
 *   - `GET /.internal/open_file/*`, opening a file of the machine in the editor;
 *   - `GET /@jsenv/server/*`, serving this package's own client files;
 *   - `/.internal/alive.websocket` and `/.internal/alive.eventsource`, which a client
 *     subscribes to in order to reload when the server restarts.
 * @param {boolean|Function|Object} [params.serverTiming=false] - `true`, `(request) =>
 *   boolean` or `{ enabled, minDuration }` to send `server-timing` response headers: the
 *   time to start responding, the routing of each plugin, what routes measure with
 *   `helpers.timing` and the `timing` a response hands back. `enabled` can be a function
 *   too: it is asked once per request, so a server can measure for a client it recognizes
 *   (a header, a cookie, an origin) and stay silent for everyone else. `minDuration` (ms)
 *   drops the entries that took less: 0 keeps everything (what a test wants), a human
 *   reading devtools usually wants the sub-millisecond noise gone.
 * @param {number} [params.requestWaitingMs=0] - Call `requestWaitingCallback` when a request
 *   still has no response after that many ms (0 disables).
 * @param {Function} [params.requestWaitingCallback] - `({ request, requestWaitingMs })`, logs a warning by default.
 * @param {number} [params.responseTimeout=600000] - Ms a route can take to start responding
 *   before a 504 is sent instead (10 minutes).
 * @param {number} [params.requestBodyMaxSize=1048576] - Bytes `request.json()`, `text()`,
 *   `buffer()` and `queryString()` accept before answering 413 (1 MiB). A route can pass
 *   its own `{ maxSize }` to these readers; `request.body` is never limited.
 *
 * @returns {Promise<Object>} The server: `{ origin, origins, port, hostname, nodeServer,
 *   webSocketOrigin, stop, stoppedPromise, getStatus, addEffect }`.
 *   - `origins`: `{ local, localip, externalip }`, `origin` being `origins.local`.
 *   - `stop(reason)`: refuses new connections, lets the pending requests finish during
 *     `stopGracePeriod`, answers the others with 503, closes every connection and
 *     resolves once done; `reason` can be anything, becomes the 503 status text and
 *     defaults to `STOP_REASON_NOT_SPECIFIED`.
 *   - `stoppedPromise`: resolves with the reason the server stopped for (one of the
 *     `STOP_REASON_*` exports or what was given to `stop`).
 *   - `getStatus()`: `"starting"`, `"opened"`, `"stopping"` or `"stopped"`.
 *   - `addEffect(callback)`: runs `callback` right away; the function it returns runs
 *     when the server stops.
 */
export const startServer = async ({
  signal = new AbortController().signal,
  logLevel,
  routerLogLevel,
  startLog = true,
  serverName = "server",

  https = false,
  http2 = false,
  http1Allowed = true,
  redirectHttpToHttps,
  allowHttpRequestOnHttps = false,
  acceptAnyIp = false,
  preferIpv6,
  allowedHosts = [],
  hostname = "localhost",
  port = 0, // assign a random available port
  portHint,

  // when inside a worker, we should not try to stop server on SIGINT
  // otherwise it can create an EPIPE error while primary process tries
  // to kill the server
  stopOnSIGINT = !cluster.isWorker,
  // auto close the server when the process exits
  stopOnExit = true,
  stopGracePeriod = 4_000,
  // auto close when requestToResponse throw an error
  stopOnInternalError = false,
  keepProcessAlive = true,
  routes = [],
  plugins = [],
  canExposeSensitiveData = false,
  serverTiming = false,
  requestWaitingMs = 0,
  requestWaitingCallback = ({ request, requestWaitingMs }) => {
    request.logger.warn(
      createDetailedMessage(
        `still no response found for request after ${requestWaitingMs} ms`,
        {
          "request url": request.url,
          "request headers": JSON.stringify(request.headers, null, "  "),
        },
      ),
    );
  },
  responseTimeout = 60_000 * 10, // 10 minutes
  requestBodyMaxSize = 1024 * 1024,
  ...rest
} = {}) => {
  // param validations
  {
    const unexpectedParamNames = Object.keys(rest);
    if (unexpectedParamNames.length > 0) {
      throw new TypeError(
        `${unexpectedParamNames.join(",")}: there is no such param`,
      );
    }
    if (https) {
      if (typeof https !== "object") {
        throw new TypeError(`https must be an object, got ${https}`);
      }
      const { certificate, privateKey } = https;
      if (!certificate || !privateKey) {
        throw new TypeError(
          `https must be an object with { certificate, privateKey }`,
        );
      }
    }
    if (http2 && !https) {
      throw new Error(`http2 needs https`);
    }
    if (allowedHosts !== true && !Array.isArray(allowedHosts)) {
      throw new TypeError(
        `allowedHosts must be an array of hosts or true, got ${allowedHosts}`,
      );
    }
  }
  const logger = createLogger({ logLevel });
  // param warnings and normalization
  {
    if (
      redirectHttpToHttps === undefined &&
      https &&
      !allowHttpRequestOnHttps
    ) {
      redirectHttpToHttps = true;
    }
    if (redirectHttpToHttps && !https) {
      logger.warn(`redirectHttpToHttps ignored because protocol is http`);
      redirectHttpToHttps = false;
    }
    if (allowHttpRequestOnHttps && redirectHttpToHttps) {
      logger.warn(
        `redirectHttpToHttps ignored because allowHttpRequestOnHttps is enabled`,
      );
      redirectHttpToHttps = false;
    }

    if (allowHttpRequestOnHttps && !https) {
      logger.warn(`allowHttpRequestOnHttps ignored because protocol is http`);
      allowHttpRequestOnHttps = false;
    }
  }

  plugins = [
    ...(canExposeSensitiveData ? [serverPluginOpenFile()] : []),
    serverPluginResponseCookies(),
    serverPluginDefaultBody4xx5xx(),
    serverPluginRouteInspector({ canExposeSensitiveData }),
    ...(canExposeSensitiveData ? [serverPluginInternalClientFiles()] : []),
    ...(canExposeSensitiveData ? [serverPluginAutoreloadOnRestart()] : []),
    ...plugins,
  ];

  const serverPluginsController = await createServerPluginsController(plugins);
  const allRouteArray = [];
  for (const route of routes) {
    allRouteArray.push(route);
  }
  for (const serverPlugin of serverPluginsController.activePlugins) {
    const routes = serverPlugin.routes;
    if (routes) {
      for (const route of routes) {
        route.serverPlugin = serverPlugin;
        allRouteArray.push(route);
      }
    }
  }

  const router = createRouter(allRouteArray, {
    optionsFallback: true,
    logLevel: routerLogLevel,
  });

  const server = {};
  const processTeardownEvents = {
    SIGHUP: stopOnExit,
    SIGTERM: stopOnExit,
    SIGINT: stopOnSIGINT,
    beforeExit: stopOnExit,
    exit: stopOnExit,
  };

  let status = "starting";
  let nodeServer;
  const startServerOperation = Abort.startOperation();
  const stopCallbackSet = new Set();
  let serverOrigins;

  try {
    startServerOperation.addAbortSignal(signal);
    startServerOperation.addAbortSource((abort) => {
      return raceProcessTeardownEvents(processTeardownEvents, ({ name }) => {
        logger.info(`process teardown (${name}) -> aborting start server`);
        abort();
      });
    });
    startServerOperation.throwIfAborted();
    nodeServer = await createNodeServer({
      https,
      redirectHttpToHttps,
      allowHttpRequestOnHttps,
      http2,
      http1Allowed,
    });
    startServerOperation.throwIfAborted();

    // https://nodejs.org/api/net.html#net_server_unref
    if (!keepProcessAlive) {
      nodeServer.unref();
    }

    const resolved = await resolveServerOrigins({
      https,
      hostname,
      acceptAnyIp,
      preferIpv6,
    });
    hostname = resolved.hostname;
    serverOrigins = resolved.serverOrigins;
    const hostnameToListen = resolved.hostnameToListen;

    port = await listen({
      signal: startServerOperation.signal,
      server: nodeServer,
      port,
      portHint,
      hostname: hostnameToListen,
    });

    // normalize origins (remove :80 when port is 80 for instance)
    Object.keys(serverOrigins).forEach((key) => {
      serverOrigins[key] = new URL(`${serverOrigins[key]}:${port}`).origin;
    });

    serverPluginsController.callHooks("serverListening", { port });
    startServerOperation.addAbortCallback(async () => {
      await stopListening(nodeServer);
    });
    startServerOperation.throwIfAborted();
  } finally {
    await startServerOperation.end();
  }

  // the main server origin
  // - when protocol is http
  //   node-fetch do not apply local dns resolution to map localhost back to 127.0.0.1
  //   despites localhost being mapped so we prefer to use the internal ip
  //   (127.0.0.1)
  // - when protocol is https
  //   using the hostname becomes important because the certificate is generated
  //   for hostnames, not for ips
  //   so we prefer https://locahost or https://local_hostname
  //   over the ip
  const serverOrigin = serverOrigins.local;
  const isHostAllowed = createHostChecker({
    allowedHosts,
    hostname,
    serverOrigins,
    acceptAnyIp,
  });

  // now the server is started (listening) it cannot be aborted anymore
  // (otherwise an AbortError is thrown to the code calling "startServer")
  // we can proceed to create a stop function to stop it gacefully
  // and add a request handler
  // Stopping has two phases: what must happen at once (stopCallbackImmediateSet),
  // then, once the pending requests are done, the rest: what those requests
  // rely on must outlive them.
  const stopCallbackImmediateSet = new Set();
  stopCallbackImmediateSet.add(({ reason }) => {
    if (reason !== STOP_REASON_PROCESS_BEFORE_EXIT) {
      logger.info(`${serverName} stopping server (reason: ${reason})`);
    }
  });
  stopCallbackImmediateSet.add(async () => {
    await stopListening(nodeServer);
  });
  let stoppedResolve;
  const stoppedPromise = new Promise((resolve) => {
    stoppedResolve = resolve;
  });
  const stop = memoize(async (reason = STOP_REASON_NOT_SPECIFIED) => {
    status = "stopping";
    const promises = [];
    for (const stopCallback of stopCallbackImmediateSet) {
      promises.push(stopCallback({ reason }));
    }
    stopCallbackImmediateSet.clear();
    // No time for that when the process exits, everything must be synchronous.
    // And after an internal error the server is in an unknown state.
    if (
      stopGracePeriod > 0 &&
      reason !== STOP_REASON_PROCESS_EXIT &&
      reason !== STOP_REASON_INTERNAL_ERROR
    ) {
      const nonePendingPromise =
        pendingRequestsTracker.waitForNonePending(stopGracePeriod);
      if (nonePendingPromise) {
        await nonePendingPromise;
      }
    }
    for (const stopCallback of stopCallbackSet) {
      promises.push(stopCallback({ reason }));
    }
    stopCallbackSet.clear();
    await Promise.all(promises);
    serverPluginsController.callHooks("serverStopped", { reason });
    await serverPluginsController.destroyAllPlugins();
    status = "stopped";
    stoppedResolve(reason);
  });
  let stopAbortSignal;
  stop_signal: {
    let stopAbortController = new AbortController();
    stopCallbackSet.add(() => {
      stopAbortController.abort();
      stopAbortController = undefined;
    });
    stopAbortSignal = stopAbortController.signal;
  }

  const cancelProcessTeardownRace = raceProcessTeardownEvents(
    processTeardownEvents,
    (winner) => {
      stop(PROCESS_TEARDOWN_EVENTS_MAP[winner.name]);
    },
  );
  stopCallbackImmediateSet.add(cancelProcessTeardownRace);

  const onError = (error) => {
    if (status === "stopping" && error.code === "ECONNRESET") {
      return;
    }
    throw error;
  };

  status = "opened";

  const removeConnectionErrorListener = listenServerConnectionError(
    nodeServer,
    onError,
  );
  stopCallbackSet.add(removeConnectionErrorListener);

  const connectionsTracker = trackServerPendingConnections(nodeServer);
  const pendingRequestsTracker = trackServerPendingRequests(nodeServer);
  // The pending requests are answered before any connection is destroyed:
  // destroyed first, their clients would only see a socket error. The
  // connections must still be shut down for the close event to be emitted.
  stopCallbackSet.add(async ({ reason }) => {
    await pendingRequestsTracker.stop({
      status: reason === STOP_REASON_INTERNAL_ERROR ? 500 : 503,
      reason,
    });
    await connectionsTracker.stop(reason);
  });

  const applyRequestInternalRedirection = (request) => {
    serverPluginsController.callHooks(
      "redirectRequest",
      request,
      {},
      (newRequestProperties) => {
        if (newRequestProperties) {
          request = applyRedirectionToRequest(request, {
            original: request.original || request,
            previous: request,
            ...newRequestProperties,
          });
        }
      },
    );
    return request;
  };

  // Aborts when the server stops or when the connection closes before the
  // response is fully sent: the client left. For an upgrade request the
  // response stream is the socket, its end is always the client leaving.
  const createRequestSignal = (responseStream, { isUpgrade = false } = {}) => {
    const abortController = new AbortController();
    const abort = () => {
      abortController.abort();
    };
    stopAbortSignal.addEventListener("abort", abort);
    responseStream.once("close", () => {
      stopAbortSignal.removeEventListener("abort", abort);
      if (isUpgrade || !responseIsFullySent(responseStream)) {
        abort();
      }
    });
    return abortController.signal;
  };
  const { serverTimingEnabled, serverTimingMinDuration } =
    resolveServerTiming(serverTiming);
  const getResponseProperties = async (request) => {
    // Asked once per request, on what the client sent: an api can then measure
    // for everyone and disclose to a token, a cookie, an origin — instead of
    // choosing between measuring nothing and telling every client what it does
    // internally.
    const timingEnabled = serverTimingEnabled(request);
    const timings = {};
    const timing = timingEnabled
      ? (name) => {
          const start = performance.now();
          timings[name] = null;
          return {
            name,
            end: () => {
              const end = performance.now();
              const duration = end - start;
              timings[name] = duration;
            },
          };
        }
      : TIMING_NOOP;
    const startRespondingTiming = timing("time to start responding");

    request.logger.info(
      request.headers["upgrade"] === "websocket"
        ? `GET ${request.url} ${websocketSuffixColorized}`
        : `${request.method} ${request.url}`,
    );
    let requestWaitingTimeout;
    if (requestWaitingMs) {
      requestWaitingTimeout = setTimeout(
        () =>
          requestWaitingCallback({
            request,
            requestWaitingMs,
          }),
        requestWaitingMs,
      ).unref();
    }

    let headersToInject;
    const finalizeResponseProperties = (responseProperties) => {
      if (timingEnabled) {
        startRespondingTiming.end();
        // A response can hand back measures of its own (a `timing` property —
        // durations keyed by description, null for a plain marker): they join
        // the server's own in the same server-timing header.
        if (responseProperties.timing) {
          Object.assign(timings, responseProperties.timing);
          delete responseProperties.timing;
        }
        // serverTiming.minDuration drops what took less: a request crosses
        // every registered route, and a wall of sub-millisecond ".routing"
        // entries buries the measures worth reading. Markers (null) and the
        // overall "time to start responding" — the summary the rest details —
        // always stay.
        const timingsWorthReading = {};
        for (const name of Object.keys(timings)) {
          const duration = timings[name];
          if (
            name === startRespondingTiming.name ||
            typeof duration !== "number" ||
            duration >= serverTimingMinDuration
          ) {
            timingsWorthReading[name] = duration;
          }
        }
        responseProperties.headers = composeTwoHeaders(
          responseProperties.headers,
          timingToServerTimingResponseHeaders(timingsWorthReading),
        );
      }
      if (
        request.method !== "HEAD" &&
        responseProperties.headers &&
        responseProperties.headers["content-length"] > 0 &&
        !responseProperties.body
      ) {
        request.logger.warn(
          `content-length response header found without body`,
        );
      }

      if (headersToInject) {
        responseProperties.headers = composeTwoHeaders(
          responseProperties.headers,
          headersToInject,
        );
      }
      serverPluginsController.callHooks(
        "injectResponseProperties",
        request,
        responseProperties,
        (returnValue) => {
          if (!returnValue) {
            return;
          }
          responseProperties = composeTwoResponses(
            responseProperties,
            returnValue,
          );
        },
      );
      serverPluginsController.callHooks("inspectResponse", request, {
        response: responseProperties,
        warn: (message) => {
          request.logger.warn(message);
        },
      });
      return responseProperties;
    };

    let timeout;
    let timedOut = false;
    const clearTimeouts = () => {
      clearTimeout(timeout);
      clearTimeout(requestWaitingTimeout);
    };
    try {
      request = applyRequestInternalRedirection(request);
      const timeoutResponsePropertiesPromise = new Promise((resolve) => {
        timeout = setTimeout(() => {
          timedOut = true;
          resolve({
            // the correct status code should be 500 because it's
            // we don't really know what takes time
            // in practice it's often because server is trying to reach an other server
            // that is not responding so 504 is more correct
            status: 504,
            statusText: `server timeout after ${
              responseTimeout / 1000
            }s waiting to handle request`,
          });
        }, responseTimeout);
      });
      const routerResponsePropertiesPromise = (async () => {
        const fetchSecondArg = {
          timing,
          canExposeSensitiveData,
          injectResponseHeader: (name, value) => {
            if (!headersToInject) {
              headersToInject = {};
            }
            headersToInject[name] = composeTwoHeaderValues(
              name,
              headersToInject[name],
              value,
            );
          },
        };
        await serverPluginsController.callAsyncHooks(
          "augmentRouteFetchSecondArg",
          request,
          fetchSecondArg,
          (properties) => {
            if (properties) {
              Object.assign(fetchSecondArg, properties);
            }
          },
        );
        Object.assign(
          fetchSecondArg,
          createPermissionHelpers(serverPluginsController, request),
        );
        const routerResponseProperties = await router.match(
          request,
          fetchSecondArg,
        );
        return routerResponseProperties;
      })();
      // once the 504 is sent the route keeps running: what it responds or
      // throws afterwards has nobody to go to
      routerResponsePropertiesPromise.then(
        (lateResponseProperties) => {
          if (timedOut) {
            releaseResponseBody(lateResponseProperties.body);
          }
        },
        (e) => {
          if (timedOut) {
            logger.error(
              createDetailedMessage(`error after the 504 timeout response`, {
                "request url": request.url,
                "error stack": e?.stack,
              }),
            );
          }
        },
      );
      const responseProperties = await Promise.race([
        timeoutResponsePropertiesPromise,
        routerResponsePropertiesPromise,
      ]);
      clearTimeouts();
      return finalizeResponseProperties(responseProperties);
    } catch (e) {
      clearTimeouts();
      if (request.signal.aborted && isErrorCausedByAbort(e)) {
        // nobody waits for a response, and nothing went wrong
        return null;
      }
      // an error carrying its own response (a request body too large for
      // instance) is not an internal error: it is answered as such, whatever
      // the plugins
      if (e && typeof e.asResponse === "function") {
        const responseProperties = composeTwoResponses(
          {
            status: 500,
            headers: {
              "cache-control": "no-store",
            },
          },
          await e.asResponse(),
        );
        return finalizeResponseProperties(responseProperties);
      }
      // internal error, create 500 response
      if (
        // stopOnInternalError stops server only if requestToResponse generated
        // a non controlled error (internal error).
        // if requestToResponse gracefully produced a 500 response (it did not throw)
        // then we can assume we are still in control of what we are doing
        stopOnInternalError
      ) {
        // il faudrais pouvoir stop que les autres response ?
        stop(STOP_REASON_INTERNAL_ERROR);
      }
      const handleErrorReturnValue =
        await serverPluginsController.callAsyncHooksUntil("handleError", e, {
          request,
        });
      if (!handleErrorReturnValue) {
        throw e;
      }
      request.logger.error(
        createDetailedMessage(`internal error while handling request`, {
          "error stack": e?.stack,
        }),
      );
      const responseProperties = composeTwoResponses(
        {
          status: 500,
          statusText: "Internal Server Error",
          headers: {
            // ensure error are not cached
            "cache-control": "no-store",
          },
        },
        handleErrorReturnValue,
      );
      return finalizeResponseProperties(responseProperties);
    }
  };
  // When a response is sent before the request body was read (a 413, a 404
  // on an upload...) node keeps draining what the client sends so that the
  // client gets to read the response, as nginx does with its lingering close.
  // A client that has not finished sending after that delay is cut off:
  // draining a body forever is what the 413 was meant to avoid.
  const lingerAfterEarlyResponse = (nodeRequest) => {
    if (nodeRequest.complete) {
      return;
    }
    const lingerTimeout = setTimeout(() => {
      if (nodeRequest.stream) {
        // the other requests of an http2 connection are left alone
        nodeRequest.stream.close();
      } else {
        nodeRequest.socket.destroy();
      }
    }, REQUEST_BODY_LINGER_MS).unref();
    nodeRequest.once("close", () => {
      clearTimeout(lingerTimeout);
    });
  };
  // Event streams never end by themselves: they are cut as soon as the server
  // stops, their clients reconnect elsewhere.
  const eventStreamResponseSet = new Set();
  stopCallbackImmediateSet.add(() => {
    for (const responseStream of eventStreamResponseSet) {
      responseStream.destroy();
    }
    eventStreamResponseSet.clear();
  });
  const sendResponse = async (
    responseStream,
    responseProperties,
    { signal, request },
  ) => {
    if (isEventStream(responseProperties)) {
      if (status === "stopping") {
        releaseResponseBody(responseProperties.body);
        responseProperties = { status: 503, headers: {} };
      } else {
        eventStreamResponseSet.add(responseStream);
        responseStream.once("close", () => {
          eventStreamResponseSet.delete(responseStream);
        });
      }
    }
    if (status === "stopping" && !request.http2) {
      // node adds "connection: close": the client must not send its next
      // request on a connection about to be closed
      responseStream.shouldKeepAlive = false;
    }
    const ignoreBody = request.method === "HEAD";
    await writeNodeResponse(responseStream, responseProperties, {
      signal,
      ignoreBody,
      onAbort: () => {
        request.logger.info(`response aborted`);
        request.logger.end();
      },
      onError: (error) => {
        request.logger.error(
          createDetailedMessage(`An error occured while sending response`, {
            "error stack": error.stack,
          }),
        );
        request.logger.end();
      },
      onHeadersSent: ({ status, statusText }) => {
        request.logger.onHeadersSent({
          status,
          statusText: responseProperties.statusMessage || statusText,
        });
        request.logger.end();
      },
      onEnd: () => {
        request.logger.end();
      },
    });
  };

  // Returns false when the client left (or the server stopped) while the
  // response was being made
  const requestIsStillPending = (request, responseProperties) => {
    if (!request.signal.aborted) {
      return true;
    }
    if (responseProperties) {
      releaseResponseBody(responseProperties.body);
    }
    request.logger.info(`request aborted`);
    request.logger.end();
    return false;
  };
  // A response that cannot be sent (a header value node refuses, a websocket
  // response to a regular request...) concerns this request alone: the
  // plugins have already had their say, it is answered 500 and the server
  // goes on.
  const logResponseFailure = (request, error) => {
    request.logger.error(
      createDetailedMessage(`response cannot be sent`, {
        "error stack": error?.stack,
      }),
    );
    request.logger.end();
  };

  request: {
    const shouldRedirectHttpToHttps =
      typeof redirectHttpToHttps === "function"
        ? redirectHttpToHttps
        : () => redirectHttpToHttps;
    const requestEventHandler = async (nodeRequest, nodeResponse) => {
      const requestTarget = readRequestTarget(nodeRequest.url);
      if (!requestTarget) {
        nodeResponse.writeHead(400, "Request url is not supported");
        nodeResponse.end();
        return;
      }
      const requestHost =
        requestTarget.host || nodeRequest.authority || nodeRequest.headers.host;
      if (!isHostAllowed(requestHost)) {
        logger.warn(
          `${nodeRequest.method} ${nodeRequest.url} refused: host "${requestHost}" is not allowed (see the allowedHosts option)`,
        );
        nodeResponse.writeHead(403, { "content-type": "text/plain" });
        nodeResponse.end("Host not allowed");
        return;
      }
      if (
        !nodeRequest.connection.encrypted &&
        shouldRedirectHttpToHttps(requestTarget)
      ) {
        nodeResponse.writeHead(301, {
          location: httpsUrlFromHttpRequest({
            requestHost,
            resource: requestTarget.resource,
            port,
            serverOrigin,
          }),
        });
        nodeResponse.end();
        return;
      }

      let request;
      try {
        request = fromNodeRequest(nodeRequest, {
          signal: createRequestSignal(nodeResponse),
          serverOrigin,
          logger,
          requestBodyMaxSize,
        });
      } catch (e) {
        // the request cannot even be read: there is nothing to hand to the routes
        logger.error(
          createDetailedMessage(`error while reading request`, {
            "request url": nodeRequest.url,
            "error stack": e.stack,
          }),
        );
        nodeResponse.writeHead(500);
        nodeResponse.end();
        return;
      }

      const responseProperties = await getResponseProperties(request);
      if (!requestIsStillPending(request, responseProperties)) {
        return;
      }
      try {
        if (getWebSocketHandler(responseProperties)) {
          throw new Error(
            "unexpected websocketResponse received for request that does not want to be upgraded to websocket. A regular response was expected.",
          );
        }
        await sendResponse(nodeResponse, responseProperties, {
          signal: request.signal,
          request,
        });
      } catch (e) {
        logResponseFailure(request, e);
        if (nodeResponse.headersSent) {
          nodeResponse.destroy();
          return;
        }
        for (const headerName of nodeResponse.getHeaderNames()) {
          nodeResponse.removeHeader(headerName);
        }
        nodeResponse.writeHead(500);
        nodeResponse.end();
      }
      lingerAfterEarlyResponse(nodeRequest);
    };
    const removeRequestListener = listenRequest(
      nodeServer,
      requestEventHandler,
    );
    // ensure we don't try to handle new requests while server is stopping
    stopCallbackSet.add(removeRequestListener);
  }

  websocket: {
    // https://github.com/websockets/ws/blob/master/doc/ws.md#class-websocket
    const webSocketOrigin = https
      ? `wss://${hostname}:${port}`
      : `ws://${hostname}:${port}`;
    server.webSocketOrigin = webSocketOrigin;
    const webSocketSet = new Set();
    const loadUpgradeRequestToWebSocket = memoize(async () => {
      const { WebSocketServer } = await import("ws");
      const webSocketServer = new WebSocketServer({ noServer: true });
      stopCallbackSet.add(() => {
        webSocketServer.close();
      });
      return ({ nodeRequest, socket, head }) => {
        return new Promise((resolve) => {
          webSocketServer.handleUpgrade(nodeRequest, socket, head, resolve);
        });
      };
    });
    // https://github.com/websockets/ws/blob/b92745a9d6760e6b4b2394bfac78cbcd258a8c8d/lib/websocket-server.js#L491
    const upgradeEventHandler = async (nodeRequest, socket, head) => {
      // node hands the socket over without any listener: a client resetting
      // the connection would be an uncaught error. "close" always follows.
      socket.on("error", (error) => {
        logger.debug(
          createDetailedMessage(`error on upgraded socket`, {
            "error stack": error.stack,
          }),
        );
      });
      const requestTarget = readRequestTarget(nodeRequest.url);
      if (!requestTarget) {
        socket.write(`HTTP/1.1 400 Request url is not supported\r\n\r\n`);
        socket.destroy();
        return;
      }
      const requestHost = requestTarget.host || nodeRequest.headers.host;
      if (!isHostAllowed(requestHost)) {
        logger.warn(
          `${nodeRequest.method} ${nodeRequest.url} refused: host "${requestHost}" is not allowed (see the allowedHosts option)`,
        );
        socket.write(
          `HTTP/1.1 403 Forbidden\r\ncontent-type: text/plain\r\ncontent-length: 16\r\n\r\nHost not allowed`,
        );
        socket.destroy();
        return;
      }
      let request;
      try {
        request = fromNodeRequest(nodeRequest, {
          signal: createRequestSignal(socket, { isUpgrade: true }),
          serverOrigin,
          logger,
          requestBodyMaxSize,
        });
      } catch (e) {
        logger.error(
          createDetailedMessage(`error while reading upgrade request`, {
            "request url": nodeRequest.url,
            "error stack": e.stack,
          }),
        );
        socket.write(`HTTP/1.1 500 Internal Server Error\r\n\r\n`);
        socket.destroy();
        return;
      }
      const responseProperties = await getResponseProperties(request);
      if (!requestIsStillPending(request, responseProperties)) {
        return;
      }
      let webSocketHandler;
      try {
        if (responseProperties.status !== 101) {
          await sendResponse(socket, responseProperties, {
            signal: request.signal,
            request,
          });
          return;
        }
        webSocketHandler = getWebSocketHandler(responseProperties);
        if (!webSocketHandler) {
          throw new Error(
            "unexpected response received for request that wants to be upgraded to websocket. A webSocketResponse was expected.",
          );
        }
      } catch (e) {
        logResponseFailure(request, e);
        socket.end(
          `HTTP/1.1 500 Internal Server Error\r\nconnection: close\r\n\r\n`,
        );
        return;
      }
      const upgradeRequestToWebSocket = await loadUpgradeRequestToWebSocket();
      if (!requestIsStillPending(request)) {
        return;
      }
      const webSocket = await upgradeRequestToWebSocket({
        nodeRequest,
        socket,
        head,
      });
      // ws reports here what the client did wrong (an invalid frame for
      // instance) and closes the socket itself. Without a listener any client
      // could take the process down.
      webSocket.on("error", (error) => {
        logger.warn(
          createDetailedMessage(`websocket error`, {
            "request url": request.url,
            "error stack": error.stack,
          }),
        );
      });
      webSocketSet.add(webSocket);
      let webSocketIsClosed = false;
      let cleanup;
      webSocket.once("close", () => {
        webSocketIsClosed = true;
        webSocketSet.delete(webSocket);
        if (cleanup) {
          cleanup();
        }
      });
      request.logger.onHeadersSent({
        status: 101,
        statusText: "Switching Protocols",
      });
      request.logger.end();
      try {
        const returnValue = await webSocketHandler(webSocket);
        if (typeof returnValue === "function") {
          if (webSocketIsClosed) {
            returnValue();
          } else {
            cleanup = returnValue;
          }
        }
      } catch (e) {
        logger.error(
          createDetailedMessage(`error in websocket handler`, {
            "request url": request.url,
            "error stack": e?.stack,
          }),
        );
        webSocket.close(WEBSOCKET_INTERNAL_ERROR_CODE);
      }
    };
    // see server_polyglot.js, upgrade must be listened on https server when used
    const facadeServer = nodeServer._tlsServer || nodeServer;
    const removeUpgradeCallback = listenEvent(
      facadeServer,
      "upgrade",
      upgradeEventHandler,
    );
    stopCallbackImmediateSet.add(removeUpgradeCallback);
    stopCallbackImmediateSet.add(() => {
      for (const websocket of webSocketSet) {
        websocket.close();
      }
      webSocketSet.clear();
    });
  }

  if (startLog) {
    if (serverOrigins.externalip) {
      logger.info(
        `${serverName} started at ${serverOrigins.local} (${serverOrigins.externalip})`,
      );
    } else {
      logger.info(`${serverName} started at ${serverOrigins.local}`);
    }
  }

  Object.assign(server, {
    getStatus: () => status,
    port,
    hostname,
    origin: serverOrigin,
    origins: serverOrigins,
    nodeServer,
    stop,
    stoppedPromise,
    addEffect: (callback) => {
      const cleanup = callback();
      if (typeof cleanup === "function") {
        stopCallbackSet.add(cleanup);
      }
    },
  });
  return server;
};

const createNodeServer = async ({
  https,
  redirectHttpToHttps,
  allowHttpRequestOnHttps,
  http2,
  http1Allowed,
}) => {
  if (https) {
    const { certificate, privateKey } = https;
    if (redirectHttpToHttps || allowHttpRequestOnHttps) {
      return createPolyglotServer({
        certificate,
        privateKey,
        http2,
        http1Allowed,
      });
    }
    return createSecureServer({
      certificate,
      privateKey,
      http2,
      http1Allowed,
    });
  }
  const { createServer } = await import("node:http");
  return createServer();
};

// http and https share the port (see server_polyglot.js): only the scheme
// changes, the host stays the one the client used. The server origin would
// send a phone that typed the network ip to its own loopback.
const httpsUrlFromHttpRequest = ({
  requestHost,
  resource,
  port,
  serverOrigin,
}) => {
  const httpsUrlString = `https://${requestHost}`;
  // no host header (http/1.0), or any host at all with `allowedHosts: true`
  if (requestHost === undefined || !URL.canParse(httpsUrlString)) {
    return `${serverOrigin}${resource}`;
  }
  const httpsUrl = new URL(httpsUrlString);
  httpsUrl.port = port;
  return `${httpsUrl.origin}${resource}`;
};

const isEventStream = ({ headers }) => {
  const contentType = headers && headers["content-type"];
  return (
    typeof contentType === "string" &&
    contentType.startsWith("text/event-stream")
  );
};

const REQUEST_BODY_LINGER_MS = 5_000;

// https://www.rfc-editor.org/rfc/rfc6455#section-7.4.1
const WEBSOCKET_INTERNAL_ERROR_CODE = 1011;

// What a route throws once request.signal is aborted: an AbortError from the
// work it had bound to the signal, or node's error for a body that stops coming
const isErrorCausedByAbort = (error) => {
  if (!error) {
    return false;
  }
  return (
    error.name === "AbortError" ||
    (error.code === "ECONNRESET" && error.message === "aborted")
  );
};

const PROCESS_TEARDOWN_EVENTS_MAP = {
  SIGHUP: STOP_REASON_PROCESS_SIGHUP,
  SIGTERM: STOP_REASON_PROCESS_SIGTERM,
  SIGINT: STOP_REASON_PROCESS_SIGINT,
  beforeExit: STOP_REASON_PROCESS_BEFORE_EXIT,
  exit: STOP_REASON_PROCESS_EXIT,
};

const SERVER_TIMING_DISABLED = () => false;
const SERVER_TIMING_ENABLED = () => true;

const resolveServerTiming = (serverTiming) => {
  if (typeof serverTiming === "function") {
    return {
      serverTimingEnabled: serverTiming,
      serverTimingMinDuration: 0,
    };
  }
  if (serverTiming && typeof serverTiming === "object") {
    const { enabled = true, minDuration = 0 } = serverTiming;
    return {
      serverTimingEnabled:
        typeof enabled === "function"
          ? enabled
          : enabled
            ? SERVER_TIMING_ENABLED
            : SERVER_TIMING_DISABLED,
      serverTimingMinDuration: minDuration,
    };
  }
  return {
    serverTimingEnabled: serverTiming
      ? SERVER_TIMING_ENABLED
      : SERVER_TIMING_DISABLED,
    serverTimingMinDuration: 0,
  };
};
