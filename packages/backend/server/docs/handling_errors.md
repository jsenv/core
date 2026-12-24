# Handling errors

A route that throws (or rejects) is answered by the first plugin whose `handleError` hook returns a response. **Without such a plugin the error is thrown and the process exits**: a server always runs with one. `serverPluginErrorHandler` is the generic one:

```js
import { serverPluginErrorHandler, startServer } from "@jsenv/server";

await startServer({
  plugins: [serverPluginErrorHandler()],
  routes: [
    {
      endpoint: "GET *",
      fetch: () => {
        throw new Error("toto");
      },
    },
  ],
});
```

It answers 500 with an html page, a text or a json, depending on what the request accepts.

![screenshot of internal error page](./screenshots/500.png)

![screenshot of internal error page expanded](./screenshots/500_expanded.png)

With `sendErrorDetails: true` the error stack (and its properties, in json) is sent. A stack reveals file paths and code: development only.

![screenshot of internal error page with details expanded](./screenshots/500_expanded_and_details_enabled.png)

The error responses get `cache-control: no-store`.

## Handling some errors yourself

`serverPluginErrorHandler` catches every error, so it comes last; a plugin handling a subset of them comes before:

```js
await startServer({
  plugins: [
    {
      handleError: (error) => {
        if (error.code === "FOO") {
          return new Response('Custom response for error with code "FOO"', {
            status: 500,
          });
        }
        return null;
      },
    },
    serverPluginErrorHandler(),
  ],
});
```

An error exposing an `asResponse()` method is answered with what it returns, with or without an error plugin: a way for a domain error to carry its own status (a request body too large is answered 413 that way, an invalid JSON 400).

A route can also decide not to throw:

```js
fetch: async () => {
  try {
    return Response.json(await fetchExternalData());
  } catch (error) {
    return Response.json({ error: "Could not retrieve data" }, { status: 502 });
  },
};
```

## What is not an internal error

These are contained by the server, whatever the plugins; `handleError` is not called:

- **The client left.** What a route throws because `request.signal` aborted, or because the request body stopped coming, is dropped: there is nobody to answer.
- **The response cannot be sent.** A header value with a character http refuses, a `WebSocketResponse` to a regular request: the error is logged and the request answered 500.
- **The body fails while it is sent.** The status is already sent, so the connection is cut: the client sees a failed request rather than a truncated body it would take for complete.
- **A websocket.** An error thrown by a `WebSocketResponse` handler is logged and closes that socket (see [websocket](./websocket.md)).

## Timeouts

A route that has not started responding after `responseTimeout` (10 minutes by default) is answered 504; the route keeps running and what it throws afterwards is logged.

## Stopping on internal error

`stopOnInternalError: true` stops the server as soon as a route throws, for a supervisor to restart it in a clean state. The request that threw, and every other request still running, is answered 500 with no body, without any grace period: the `handleError` plugins still run, but their response is not sent.
