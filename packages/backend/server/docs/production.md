# Running in production

What to decide before exposing a server, and what happens when things go wrong. Most defaults suit a server on a developer's machine: the ones below are worth a look.

```js
import {
  createFileSystemFetch,
  serverPluginErrorHandler,
  startServer,
} from "@jsenv/server";

await startServer({
  port: 8080,
  acceptAnyIp: true,
  allowedHosts: ["app.example.com"],
  logLevel: "warn",
  responseTimeout: 30_000,
  plugins: [serverPluginErrorHandler()],
  routes: [
    { endpoint: "GET /health", fetch: () => new Response("ok") },
    {
      endpoint: "GET /*",
      fetch: createFileSystemFetch(import.meta.resolve("./public/"), {
        mainFileRelativeUrl: "./index.html",
        etagEnabled: true,
      }),
    },
  ],
});
```

## Checklist

- **An error handler.** Without a plugin implementing `handleError`, a route that throws exits the process. `serverPluginErrorHandler()` answers 500 instead, see [handling errors](./handling_errors.md).
- **The public hostname in `allowedHosts`.** A request whose `host` header is not a name of the server gets 403. Behind a proxy that header is usually the public name, which the server cannot guess. A health check requesting the server by its private ip is covered by `acceptAnyIp`.
- **`acceptAnyIp: true` in a container.** The server listens on localhost by default, which nothing outside the container reaches.
- **No `canExposeSensitiveData`, no `sendErrorDetails`.** Both reveal the machine, see [security](./security.md).
- **`logLevel: "warn"`.** The default, `"info"`, writes two lines per request. With `"warn"` only the requests that went wrong are logged, with their url.
- **A shorter `responseTimeout`.** 10 minutes by default: a route waiting for a service that does not answer keeps its client waiting that long before the 504.

## Behind a proxy

- `request.ip` is the proxy; the client is in `request.ipForwarded`. Any client can send that header: trust it only when every request comes through the proxy.
- `request.origin` is what the proxy used to reach the server, usually `http://`. The public one is in `request.protoForwarded` and `request.hostForwarded`.
- Node closes an idle keep-alive connection after 5 seconds. A load balancer that keeps its connections longer can send a request on one being closed, and answer 502. Keep them open longer than it does:

  ```js
  const server = await startServer({ … });
  server.nodeServer.keepAliveTimeout = 65_000; // for a load balancer closing after 60s
  ```

- Leave compression to the proxy or the cdn when there is one: `compressionEnabled` compresses again for every request. An etag that a proxy turns into a weak one (`W/"…"`) is still recognized.

## Stopping what nobody waits for

`request.signal` aborts when the client leaves before the response is sent, and when the server stops (after the grace period). Giving it to what a route waits for frees the database or the service behind it as soon as the answer became useless:

```js
fetch: async (request) => {
  const response = await fetch("https://api.example.com/report", {
    signal: request.signal,
  });
  return Response.json(await response.json());
},
```

The `AbortError` this throws is not an internal error: no error handler runs, nothing is sent, the request is logged as aborted. Do not pass the signal to work that must complete once started, such as a payment.

## Big responses

A Node stream, a web `ReadableStream` or a file handle is read at the pace of the client and closed as soon as the client leaves, so the size of a response does not matter. Two cases hold data in memory:

- a string or a `Buffer` is there entirely;
- `ProgressiveResponse` and `ServerEvents` push: what a slow client has not received accumulates.

## Deploying a new version

On SIGTERM the server refuses new connections and gives the requests still running 4 seconds to finish, then answers them 503 (see [lifecycle](./lifecycle.md)). When some routes take longer, raise `stopGracePeriod`, and keep it below the delay your platform leaves between SIGTERM and SIGKILL: a killed process answers nothing.

A process uses one CPU core. [Cluster](./cluster.md) runs one server per core and replaces those that exit.
