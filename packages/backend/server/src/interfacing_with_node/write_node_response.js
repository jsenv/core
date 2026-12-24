/*
 * Sends response properties on a node response: http, http2 compat api, or the
 * bare socket of an upgrade request answered with something else than 101.
 *
 * The body is read at the pace of the client. A source that can wait (node
 * stream, web stream, file handle) is paused while the response is full:
 * writing regardless would hold in memory everything a slow client has not
 * received. It is also released as soon as the response is over, whatever the
 * reason, otherwise a client leaving in the middle keeps a file open.
 */

import http, { validateHeaderName, validateHeaderValue } from "node:http";
import { Http2ServerResponse } from "node:http2";
import { Socket } from "node:net";
import { asReasonPhrase } from "../internal/reason_phrase.js";
import { getObservableValueType } from "./get_observable_value_type.js";
import { fileHandleToReadableStream } from "./observable_from_file_handle.js";

// Throws when the headers cannot be sent (a character they cannot hold for
// instance), nothing is written in that case.
export const writeNodeResponse = async (
  responseStream,
  { status, statusText, headers, body },
  { signal, ignoreBody, onAbort, onError, onHeadersSent, onEnd } = {},
) => {
  if (signal.aborted) {
    releaseResponseBody(body);
    responseStream.destroy();
    onAbort();
    return;
  }

  try {
    writeHead(responseStream, {
      status,
      statusText,
      headers,
      body,
      onHeadersSent,
    });
  } catch (e) {
    releaseResponseBody(body);
    throw e;
  }

  if (!body) {
    onEnd();
    responseStream.end();
    return;
  }

  if (ignoreBody) {
    onEnd();
    releaseResponseBody(body);
    responseStream.end();
    return;
  }

  await new Promise((resolve) => {
    let isOver = false;
    let stopBody = null;
    const over = () => {
      isOver = true;
      signal.removeEventListener("abort", onSignalAbort);
      responseStream.removeListener("close", onClose);
      responseStream.removeListener("finish", onFinish);
      resolve();
    };
    const interrupt = () => {
      over();
      if (stopBody) {
        stopBody();
      }
      responseStream.destroy();
    };
    const onSignalAbort = () => {
      interrupt();
      onAbort();
    };
    // "close" without "finish": the client left while the body was written
    const onClose = () => {
      interrupt();
      onAbort();
    };
    const onFinish = () => {
      if (!responseIsFullySent(responseStream)) {
        onClose();
        return;
      }
      over();
      onEnd();
    };
    const fail = (error) => {
      if (isOver) {
        return;
      }
      interrupt();
      onError(error);
    };
    signal.addEventListener("abort", onSignalAbort);
    responseStream.once("close", onClose);
    responseStream.once("finish", onFinish);
    // stays once the response is over: without a listener an error emitted
    // late would be thrown
    responseStream.on("error", fail);

    // returns false when the source should wait for "drain"
    const write = (data) => {
      if (isOver) {
        return true;
      }
      try {
        return responseStream.write(data);
      } catch (e) {
        // Node can leave an http2 stream in a state where write() throws
        // although it is not destroyed and "close" was not emitted
        if (e.code !== "ERR_HTTP2_INVALID_STREAM") {
          fail(e);
        }
        return true;
      }
    };
    const end = (data) => {
      if (!isOver && !responseStream.writableEnded) {
        responseStream.end(data);
      }
    };
    const onceDrained = (callback) => {
      responseStream.once("drain", callback);
    };

    let stop;
    try {
      stop = writeBody(body, { write, end, fail, onceDrained });
    } catch (e) {
      fail(e);
      return;
    }
    if (isOver) {
      stop();
    } else {
      stopBody = stop;
    }
  });
};

/**
 * Tells, once a response is closed, if the client left before the end. An
 * http2 response emits "finish" in both cases, only `writableEnded` differs.
 */
export const responseIsFullySent = (responseStream) => {
  return responseStream.writableEnded && responseStream.writableFinished;
};

/**
 * Let go of a body that will not be sent: closes the file or the stream it
 * reads from.
 */
export const releaseResponseBody = (body) => {
  const bodyType = getObservableValueType(body);
  if (bodyType === "promise") {
    body.then(releaseResponseBody, () => {});
    return;
  }
  if (bodyType === "file_handle") {
    body.close().catch(() => {});
    return;
  }
  if (bodyType === "node_stream") {
    destroyNodeStream(body);
    return;
  }
  if (bodyType === "node_web_stream") {
    body.cancel().catch(() => {});
  }
};

// a stream still opening its file emits "error" after destroy() when the file
// cannot be opened
const destroyNodeStream = (nodeStream) => {
  nodeStream.on("error", () => {});
  nodeStream.destroy();
};

// Each writer returns the function interrupting it
const writeBody = (body, writer) => {
  const bodyType = getObservableValueType(body);
  if (bodyType === "promise") {
    return writePromise(body, writer);
  }
  if (bodyType === "observable") {
    return writeObservable(body, writer);
  }
  if (bodyType === "file_handle") {
    return writeNodeStream(fileHandleToReadableStream(body), writer);
  }
  if (bodyType === "node_stream") {
    return writeNodeStream(body, writer);
  }
  if (bodyType === "node_web_stream") {
    return writeWebStream(body, writer);
  }
  writer.end(body);
  return () => {};
};

const writePromise = (promise, writer) => {
  let interrupted = false;
  let stop = () => {};
  promise.then(
    (value) => {
      if (interrupted) {
        releaseResponseBody(value);
        return;
      }
      try {
        stop = writeBody(value, writer);
      } catch (e) {
        writer.fail(e);
      }
    },
    (e) => {
      writer.fail(e);
    },
  );
  return () => {
    interrupted = true;
    stop();
  };
};

// an observable pushes its values, it cannot be asked to wait
const writeObservable = (observable, { write, end, fail }) => {
  const abortController = new AbortController();
  observable.subscribe(
    {
      next: (value) => {
        write(value);
      },
      error: fail,
      complete: () => {
        end();
      },
    },
    { signal: abortController.signal },
  );
  return () => {
    abortController.abort();
  };
};

const writeNodeStream = (nodeStream, { write, end, fail, onceDrained }) => {
  nodeStream.on("error", fail);
  if (nodeStream.errored) {
    fail(nodeStream.errored);
  } else if (nodeStream.readableEnded || nodeStream.destroyed) {
    end();
  } else {
    nodeStream.once("end", () => {
      end();
    });
    nodeStream.once("close", () => {
      end();
    });
    nodeStream.on("data", (data) => {
      if (!write(data)) {
        nodeStream.pause();
        onceDrained(() => {
          nodeStream.resume();
        });
      }
    });
    nodeStream.resume();
  }
  return () => {
    destroyNodeStream(nodeStream);
  };
};

const writeWebStream = (webStream, { write, end, fail, onceDrained }) => {
  const reader = webStream.getReader();
  let interrupted = false;
  const readUntilDone = async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (interrupted) {
          return;
        }
        if (done) {
          end();
          return;
        }
        if (!write(value)) {
          await new Promise((resolve) => {
            onceDrained(resolve);
          });
        }
      }
    } catch (e) {
      fail(e);
    }
  };
  readUntilDone();
  return () => {
    interrupted = true;
    reader.cancel().catch(() => {});
  };
};

const writeHead = (
  responseStream,
  { status, statusText, headers, body, onHeadersSent },
) => {
  const responseIsNetSocket = responseStream instanceof Socket;
  const responseIsHttp2ServerResponse =
    responseStream instanceof Http2ServerResponse;
  const nodeHeaders = headersToNodeHeaders(headers, {
    // https://github.com/nodejs/node/blob/79296dc2d02c0b9872bbfcbb89148ea036a546d0/lib/internal/http2/compat.js#L112
    ignoreConnectionHeader: responseIsHttp2ServerResponse,
    contentLength: getContentLength(status, body),
  });
  statusText =
    statusText === undefined
      ? statusTextFromStatus(status)
      : asReasonPhrase(statusText);
  if (responseIsHttp2ServerResponse) {
    // http2 has no reason phrase: statusText only reaches the logs
    responseStream.writeHead(status, nodeHeaders);
    onHeadersSent({ nodeHeaders, status, statusText });
    return;
  }
  if (responseIsNetSocket) {
    // a websocket upgrade request answered with something else than 101:
    // the response is written by hand on the socket
    let head = `HTTP/1.1 ${status} ${statusText}\r\n`;
    for (const name of Object.keys(nodeHeaders)) {
      const value = nodeHeaders[name];
      // several values (set-cookie) are as many lines
      for (const singleValue of Array.isArray(value) ? value : [value]) {
        validateHeaderName(name);
        validateHeaderValue(name, singleValue);
        head += `${name}: ${singleValue}\r\n`;
      }
    }
    responseStream.write(`${head}\r\n`);
    onHeadersSent({ nodeHeaders, status, statusText });
    return;
  }
  responseStream.writeHead(status, statusText, nodeHeaders);
  onHeadersSent({ nodeHeaders, status, statusText });
};

const statusTextFromStatus = (status) =>
  http.STATUS_CODES[status] || "not specified";

// Known for a body held in memory. Without the header node sends the body
// chunked, and closes the connection of an http/1.0 client.
const getContentLength = (status, body) => {
  if (status < 200 || status === 204 || status === 304) {
    return undefined;
  }
  if (typeof body === "string") {
    return Buffer.byteLength(body);
  }
  if (body instanceof Uint8Array) {
    return body.byteLength;
  }
  return undefined;
};

const headersToNodeHeaders = (
  headers,
  { ignoreConnectionHeader, contentLength },
) => {
  const nodeHeaders = {};
  for (const name of Object.keys(headers)) {
    const nameLowerCase = name.toLowerCase();
    if (nameLowerCase === "connection" && ignoreConnectionHeader) {
      continue;
    }
    if (
      nameLowerCase === "content-length" ||
      nameLowerCase === "transfer-encoding"
    ) {
      contentLength = undefined;
    }
    nodeHeaders[name] = headers[name];
  }
  if (contentLength !== undefined) {
    nodeHeaders["content-length"] = contentLength;
  }
  return nodeHeaders;
};
