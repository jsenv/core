import cluster from "node:cluster";
import { extname } from "node:path";
import { parse } from "node:querystring";
import require$$0, { validateHeaderName, validateHeaderValue, STATUS_CODES } from "node:http";
import { Http2ServerResponse } from "node:http2";
import net, { Socket, createServer, isIP } from "node:net";
import { Stream, Writable, Readable, pipeline } from "node:stream";
import { hostname, networkInterfaces } from "node:os";
import { lookup } from "node:dns";
import { readFileSync, existsSync, readdirSync, lstatSync, createReadStream } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { performance as performance$1 } from "node:perf_hooks";
import { createHash } from "node:crypto";
import { stat, readFile, open } from "node:fs/promises";
import { pipeline as pipeline$1 } from "node:stream/promises";
import { createGzip, createDeflate, createBrotliCompress, constants } from "node:zlib";

const createCallbackListNotifiedOnce = () => {
  let callbacks = [];
  let status = "waiting";
  let currentCallbackIndex = -1;

  const callbackListOnce = {};

  const add = (callback) => {
    if (status !== "waiting") {
      emitUnexpectedActionWarning({ action: "add", status });
      return removeNoop;
    }

    if (typeof callback !== "function") {
      throw new Error(`callback must be a function, got ${callback}`);
    }

    // don't register twice
    const existingCallback = callbacks.find((callbackCandidate) => {
      return callbackCandidate === callback;
    });
    if (existingCallback) {
      emitCallbackDuplicationWarning();
      return removeNoop;
    }

    callbacks.push(callback);
    return () => {
      if (status === "notified") {
        // once called removing does nothing
        // as the callbacks array is frozen to null
        return;
      }

      const index = callbacks.indexOf(callback);
      if (index === -1) {
        return;
      }

      if (status === "looping") {
        if (index <= currentCallbackIndex) {
          // The callback was already called (or is the current callback)
          // We don't want to mutate the callbacks array
          // or it would alter the looping done in "call" and the next callback
          // would be skipped
          return;
        }

        // Callback is part of the next callback to call,
        // we mutate the callbacks array to prevent this callback to be called
      }

      callbacks.splice(index, 1);
    };
  };

  const notify = (param) => {
    if (status !== "waiting") {
      emitUnexpectedActionWarning({ action: "call", status });
      return [];
    }
    status = "looping";
    const values = callbacks.map((callback, index) => {
      currentCallbackIndex = index;
      return callback(param);
    });
    callbackListOnce.notified = true;
    status = "notified";
    // we reset callbacks to null after looping
    // so that it's possible to remove during the loop
    callbacks = null;
    currentCallbackIndex = -1;

    return values;
  };

  callbackListOnce.notified = false;
  callbackListOnce.add = add;
  callbackListOnce.notify = notify;

  return callbackListOnce;
};

const emitUnexpectedActionWarning = ({ action, status }) => {
  if (typeof process.emitWarning === "function") {
    process.emitWarning(
      `"${action}" should not happen when callback list is ${status}`,
      {
        CODE: "UNEXPECTED_ACTION_ON_CALLBACK_LIST",
        detail: `Code is potentially executed when it should not`,
      },
    );
  } else {
    console.warn(
      `"${action}" should not happen when callback list is ${status}`,
    );
  }
};

const emitCallbackDuplicationWarning = () => {
  if (typeof process.emitWarning === "function") {
    process.emitWarning(`Trying to add a callback already in the list`, {
      CODE: "CALLBACK_DUPLICATION",
      detail: `Code is potentially executed more than it should`,
    });
  } else {
    console.warn(`Trying to add same callback twice`);
  }
};

const removeNoop = () => {};

/*
 * See callback_race.md
 */

const raceCallbacks = (raceDescription, winnerCallback) => {
  let cleanCallbacks = [];
  let status = "racing";

  const clean = () => {
    cleanCallbacks.forEach((clean) => {
      clean();
    });
    cleanCallbacks = null;
  };

  const cancel = () => {
    if (status !== "racing") {
      return;
    }
    status = "cancelled";
    clean();
  };

  Object.keys(raceDescription).forEach((candidateName) => {
    const register = raceDescription[candidateName];
    const returnValue = register((data) => {
      if (status !== "racing") {
        return;
      }
      status = "done";
      clean();
      winnerCallback({
        name: candidateName,
        data,
      });
    });
    if (typeof returnValue === "function") {
      cleanCallbacks.push(returnValue);
    }
  });

  return cancel;
};

/*
 * https://github.com/whatwg/dom/issues/920
 */


const Abort = {
  isAbortError: (error) => {
    return error && error.name === "AbortError";
  },

  startOperation: () => {
    return createOperation();
  },

  throwIfAborted: (signal) => {
    if (signal.aborted) {
      const error = new Error(`The operation was aborted`);
      error.name = "AbortError";
      error.type = "aborted";
      throw error;
    }
  },
};

const createOperation = () => {
  const operationAbortController = new AbortController();
  // const abortOperation = (value) => abortController.abort(value)
  const operationSignal = operationAbortController.signal;

  // abortCallbackList is used to ignore the max listeners warning from Node.js
  // this warning is useful but becomes problematic when it's expect
  // (a function doing 20 http call in parallel)
  // To be 100% sure we don't have memory leak, only Abortable.asyncCallback
  // uses abortCallbackList to know when something is aborted
  const abortCallbackList = createCallbackListNotifiedOnce();
  const endCallbackList = createCallbackListNotifiedOnce();

  let isAbortAfterEnd = false;

  operationSignal.onabort = () => {
    operationSignal.onabort = null;

    const allAbortCallbacksPromise = Promise.all(abortCallbackList.notify());
    if (!isAbortAfterEnd) {
      addEndCallback(async () => {
        await allAbortCallbacksPromise;
      });
    }
  };

  const throwIfAborted = () => {
    Abort.throwIfAborted(operationSignal);
  };

  // add a callback called on abort
  // differences with signal.addEventListener('abort')
  // - operation.end awaits the return value of this callback
  // - It won't increase the count of listeners for "abort" that would
  //   trigger max listeners warning when count > 10
  const addAbortCallback = (callback) => {
    // It would be painful and not super redable to check if signal is aborted
    // before deciding if it's an abort or end callback
    // with pseudo-code below where we want to stop server either
    // on abort or when ended because signal is aborted
    // operation[operation.signal.aborted ? 'addAbortCallback': 'addEndCallback'](async () => {
    //   await server.stop()
    // })
    if (operationSignal.aborted) {
      return addEndCallback(callback);
    }
    return abortCallbackList.add(callback);
  };

  const addEndCallback = (callback) => {
    return endCallbackList.add(callback);
  };

  const end = async ({ abortAfterEnd = false } = {}) => {
    await Promise.all(endCallbackList.notify());

    // "abortAfterEnd" can be handy to ensure "abort" callbacks
    // added with { once: true } are removed
    // It might also help garbage collection because
    // runtime implementing AbortSignal (Node.js, browsers) can consider abortSignal
    // as settled and clean up things
    if (abortAfterEnd) {
      // because of operationSignal.onabort = null
      // + abortCallbackList.clear() this won't re-call
      // callbacks
      if (!operationSignal.aborted) {
        isAbortAfterEnd = true;
        operationAbortController.abort();
      }
    }
  };

  const addAbortSignal = (
    signal,
    { onAbort = callbackNoop, onRemove = callbackNoop } = {},
  ) => {
    const applyAbortEffects = () => {
      const onAbortCallback = onAbort;
      onAbort = callbackNoop;
      onAbortCallback();
    };
    const applyRemoveEffects = () => {
      const onRemoveCallback = onRemove;
      onRemove = callbackNoop;
      onAbort = callbackNoop;
      onRemoveCallback();
    };

    if (operationSignal.aborted) {
      applyAbortEffects();
      applyRemoveEffects();
      return callbackNoop;
    }

    if (signal.aborted) {
      operationAbortController.abort();
      applyAbortEffects();
      applyRemoveEffects();
      return callbackNoop;
    }

    const cancelRace = raceCallbacks(
      {
        operation_abort: (cb) => {
          return addAbortCallback(cb);
        },
        operation_end: (cb) => {
          return addEndCallback(cb);
        },
        child_abort: (cb) => {
          return addEventListener(signal, "abort", cb);
        },
      },
      (winner) => {
        const raceEffects = {
          // Both "operation_abort" and "operation_end"
          // means we don't care anymore if the child aborts.
          // So we can:
          // - remove "abort" event listener on child (done by raceCallback)
          // - remove abort callback on operation (done by raceCallback)
          // - remove end callback on operation (done by raceCallback)
          // - call any custom cancel function
          operation_abort: () => {
            applyAbortEffects();
            applyRemoveEffects();
          },
          operation_end: () => {
            // Exists to
            // - remove abort callback on operation
            // - remove "abort" event listener on child
            // - call any custom cancel function
            applyRemoveEffects();
          },
          child_abort: () => {
            applyAbortEffects();
            operationAbortController.abort();
          },
        };
        raceEffects[winner.name](winner.value);
      },
    );

    return () => {
      cancelRace();
      applyRemoveEffects();
    };
  };

  const addAbortSource = (abortSourceCallback) => {
    const abortSource = {
      cleaned: false,
      signal: null,
      remove: callbackNoop,
    };
    const abortSourceController = new AbortController();
    const abortSourceSignal = abortSourceController.signal;
    abortSource.signal = abortSourceSignal;
    if (operationSignal.aborted) {
      return abortSource;
    }
    const returnValue = abortSourceCallback((value) => {
      abortSourceController.abort(value);
    });
    const removeAbortSignal = addAbortSignal(abortSourceSignal, {
      onRemove: () => {
        if (typeof returnValue === "function") {
          returnValue();
        }
        abortSource.cleaned = true;
      },
    });
    abortSource.remove = removeAbortSignal;
    return abortSource;
  };

  const timeout = (ms) => {
    return addAbortSource((abort) => {
      const timeoutId = setTimeout(abort, ms);
      // an abort source return value is called when:
      // - operation is aborted (by an other source)
      // - operation ends
      return () => {
        clearTimeout(timeoutId);
      };
    });
  };

  const wait = (ms) => {
    return new Promise((resolve) => {
      const timeoutId = setTimeout(() => {
        removeAbortCallback();
        resolve();
      }, ms);
      const removeAbortCallback = addAbortCallback(() => {
        clearTimeout(timeoutId);
      });
    });
  };

  const withSignal = async (asyncCallback) => {
    const abortController = new AbortController();
    const signal = abortController.signal;
    const removeAbortSignal = addAbortSignal(signal, {
      onAbort: () => {
        abortController.abort();
      },
    });
    try {
      const value = await asyncCallback(signal);
      removeAbortSignal();
      return value;
    } catch (e) {
      removeAbortSignal();
      throw e;
    }
  };

  const withSignalSync = (callback) => {
    const abortController = new AbortController();
    const signal = abortController.signal;
    const removeAbortSignal = addAbortSignal(signal, {
      onAbort: () => {
        abortController.abort();
      },
    });
    try {
      const value = callback(signal);
      removeAbortSignal();
      return value;
    } catch (e) {
      removeAbortSignal();
      throw e;
    }
  };

  const fork = () => {
    const forkedOperation = createOperation();
    forkedOperation.addAbortSignal(operationSignal);
    return forkedOperation;
  };

  return {
    // We could almost hide the operationSignal
    // But it can be handy for 2 things:
    // - know if operation is aborted (operation.signal.aborted)
    // - forward the operation.signal directly (not using "withSignal" or "withSignalSync")
    signal: operationSignal,

    throwIfAborted,
    addAbortCallback,
    addAbortSignal,
    addAbortSource,
    fork,
    timeout,
    wait,
    withSignal,
    withSignalSync,
    addEndCallback,
    end,
  };
};

const callbackNoop = () => {};

const addEventListener = (target, eventName, cb) => {
  target.addEventListener(eventName, cb);
  return () => {
    target.removeEventListener(eventName, cb);
  };
};

const raceProcessTeardownEvents = (processTeardownEvents, callback) => {
  return raceCallbacks(
    {
      ...(processTeardownEvents.SIGHUP ? SIGHUP_CALLBACK : {}),
      ...(processTeardownEvents.SIGTERM ? SIGTERM_CALLBACK : {}),
      ...(processTeardownEvents.SIGINT ? SIGINT_CALLBACK : {}),
      ...(processTeardownEvents.beforeExit ? BEFORE_EXIT_CALLBACK : {}),
      ...(processTeardownEvents.exit ? EXIT_CALLBACK : {}),
    },
    callback,
  );
};

const SIGHUP_CALLBACK = {
  SIGHUP: (cb) => {
    process.on("SIGHUP", cb);
    return () => {
      process.removeListener("SIGHUP", cb);
    };
  },
};

const SIGTERM_CALLBACK = {
  SIGTERM: (cb) => {
    process.on("SIGTERM", cb);
    return () => {
      process.removeListener("SIGTERM", cb);
    };
  },
};

const BEFORE_EXIT_CALLBACK = {
  beforeExit: (cb) => {
    process.on("beforeExit", cb);
    return () => {
      process.removeListener("beforeExit", cb);
    };
  },
};

const EXIT_CALLBACK = {
  exit: (cb) => {
    process.on("exit", cb);
    return () => {
      process.removeListener("exit", cb);
    };
  },
};

const SIGINT_CALLBACK = {
  SIGINT: (cb) => {
    process.on("SIGINT", cb);
    return () => {
      process.removeListener("SIGINT", cb);
    };
  },
};

const createDetailedMessage = (message, details = {}) => {
  let text = `${message}`;
  const namedSectionsText = renderNamedSections(details);
  if (namedSectionsText) {
    text += `
${namedSectionsText}`;
  }
  return text;
};

const renderNamedSections = (namedSections) => {
  let text = "";
  let keys = Object.keys(namedSections);
  for (const key of keys) {
    const isLastKey = key === keys[keys.length - 1];
    const value = namedSections[key];
    text += `--- ${key} ---
${
  Array.isArray(value)
    ? value.join(`
`)
    : value
}`;
    if (!isLastKey) {
      text += "\n";
    }
  }
  return text;
};

const errorToHTML = (error) => {
  const errorIsAPrimitive =
    error === null ||
    (typeof error !== "object" && typeof error !== "function");

  if (errorIsAPrimitive) {
    if (typeof error === "string") {
      return `<pre>${escapeHtml$1(error)}</pre>`;
    }
    return `<pre>${JSON.stringify(error, null, "  ")}</pre>`;
  }
  return `<pre>${escapeHtml$1(error.stack)}</pre>`;
};

const escapeHtml$1 = (string) => {
  return string
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

const LOG_LEVEL_OFF = "off";

const LOG_LEVEL_DEBUG = "debug";

const LOG_LEVEL_INFO = "info";

const LOG_LEVEL_WARN = "warn";

const LOG_LEVEL_ERROR = "error";

const createLogger = ({ logLevel = LOG_LEVEL_INFO } = {}) => {
  if (logLevel === LOG_LEVEL_DEBUG) {
    return {
      level: "debug",
      levels: { debug: true, info: true, warn: true, error: true },
      debug,
      info,
      warn,
      error,
    };
  }
  if (logLevel === LOG_LEVEL_INFO) {
    return {
      level: "info",
      levels: { debug: false, info: true, warn: true, error: true },
      debug: debugDisabled,
      info,
      warn,
      error,
    };
  }
  if (logLevel === LOG_LEVEL_WARN) {
    return {
      level: "warn",
      levels: { debug: false, info: false, warn: true, error: true },
      debug: debugDisabled,
      info: infoDisabled,
      warn,
      error,
    };
  }
  if (logLevel === LOG_LEVEL_ERROR) {
    return {
      level: "error",
      levels: { debug: false, info: false, warn: false, error: true },
      debug: debugDisabled,
      info: infoDisabled,
      warn: warnDisabled,
      error,
    };
  }
  if (logLevel === LOG_LEVEL_OFF) {
    return {
      level: "off",
      levels: { debug: false, info: false, warn: false, error: false },
      debug: debugDisabled,
      info: infoDisabled,
      warn: warnDisabled,
      error: errorDisabled,
    };
  }
  throw new Error(`unexpected logLevel.
--- logLevel ---
${logLevel}
--- allowed log levels ---
${LOG_LEVEL_OFF}
${LOG_LEVEL_ERROR}
${LOG_LEVEL_WARN}
${LOG_LEVEL_INFO}
${LOG_LEVEL_DEBUG}`);
};

const debug = (...args) => console.debug(...args);

const debugDisabled = () => {};

const info = (...args) => console.info(...args);

const infoDisabled = () => {};

const warn = (...args) => console.warn(...args);

const warnDisabled = () => {};

const error = (...args) => console.error(...args);

const errorDisabled = () => {};

const memoize = (compute) => {
  let memoized = false;
  let memoizedValue;

  const fnWithMemoization = (...args) => {
    if (memoized) {
      return memoizedValue;
    }
    // if compute is recursive wait for it to be fully done before storing the lockValue
    // so set locked later
    memoizedValue = compute(...args);
    memoized = true;
    return memoizedValue;
  };

  fnWithMemoization.forget = () => {
    const value = memoizedValue;
    memoized = false;
    memoizedValue = undefined;
    return value;
  };

  return fnWithMemoization;
};

const mediaTypeInfos = {
  "application/json": {
    extensions: ["json", "map"],
    isTextual: true,
  },
  "application/importmap+json": {
    extensions: ["importmap"],
    isTextual: true,
  },
  "application/manifest+json": {
    extensions: ["webmanifest"],
    isTextual: true,
  },
  "application/octet-stream": {},
  "application/pdf": {
    extensions: ["pdf"],
  },
  "application/xml": {
    extensions: ["xml"],
    isTextual: true,
  },
  "application/x-gzip": {
    extensions: ["gz"],
  },
  "application/yaml": {
    extensions: ["yml", "yaml"],
    isTextual: true,
  },
  "application/wasm": {
    extensions: ["wasm"],
  },
  "application/zip": {
    extensions: ["zip"],
  },
  "audio/basic": {
    extensions: ["au", "snd"],
  },
  "audio/mpeg": {
    extensions: ["mpga", "mp2", "mp2a", "mp3", "m2a", "m3a"],
  },
  "audio/midi": {
    extensions: ["midi", "mid", "kar", "rmi"],
  },
  "audio/mp4": {
    extensions: ["m4a", "mp4a"],
  },
  "audio/ogg": {
    extensions: ["oga", "ogg", "spx"],
  },
  "audio/webm": {
    extensions: ["weba"],
  },
  "audio/x-wav": {
    extensions: ["wav"],
  },
  "font/ttf": {
    extensions: ["ttf"],
  },
  "font/woff": {
    extensions: ["woff"],
  },
  "font/woff2": {
    extensions: ["woff2"],
  },
  "image/png": {
    extensions: ["png"],
  },
  "image/gif": {
    extensions: ["gif"],
  },
  "image/jpeg": {
    extensions: ["jpg"],
  },
  "image/svg+xml": {
    extensions: ["svg", "svgz"],
    isTextual: true,
  },
  "text/plain": {
    extensions: ["txt"],
    isTextual: true,
  },
  "text/html": {
    extensions: ["html"],
    isTextual: true,
  },
  "text/css": {
    extensions: ["css"],
    isTextual: true,
  },
  "text/javascript": {
    extensions: ["js", "cjs", "mjs", "ts", "jsx", "tsx"],
    isTextual: true,
  },
  "text/markdown": {
    extensions: ["md", "mdx"],
    isTextual: true,
  },
  "text/x-sass": {
    extensions: ["sass"],
    isTextual: true,
  },
  "text/x-scss": {
    extensions: ["scss"],
    isTextual: true,
  },
  "text/cache-manifest": {
    extensions: ["appcache"],
  },
  "video/mp4": {
    extensions: ["mp4", "mp4v", "mpg4"],
  },
  "video/mpeg": {
    extensions: ["mpeg", "mpg", "mpe", "m1v", "m2v"],
  },
  "video/ogg": {
    extensions: ["ogv"],
  },
  "video/webm": {
    extensions: ["webm"],
  },
};

const CONTENT_TYPE = {
  parse: (string) => {
    const [mediaType, charset] = string.split(";");
    return { mediaType: normalizeMediaType(mediaType), charset };
  },

  stringify: ({ mediaType, charset }) => {
    if (charset) {
      return `${mediaType};${charset}`;
    }
    return mediaType;
  },

  asMediaType: (value) => {
    if (typeof value === "string") {
      return CONTENT_TYPE.parse(value).mediaType;
    }
    if (typeof value === "object") {
      return value.mediaType;
    }
    return null;
  },

  isJson: (value) => {
    const mediaType = CONTENT_TYPE.asMediaType(value);
    return (
      mediaType === "application/json" ||
      /^application\/\w+\+json$/.test(mediaType)
    );
  },

  isTextual: (value) => {
    const mediaType = CONTENT_TYPE.asMediaType(value);
    if (!mediaType) {
      return false;
    }
    if (mediaType.startsWith("text/")) {
      return true;
    }
    const mediaTypeInfo = mediaTypeInfos[mediaType];
    if (mediaTypeInfo && mediaTypeInfo.isTextual) {
      return true;
    }
    // catch things like application/manifest+json, application/importmap+json
    if (/^application\/\w+\+json$/.test(mediaType)) {
      return true;
    }
    return false;
  },

  isBinary: (value) => !CONTENT_TYPE.isTextual(value),

  asFileExtension: (value) => {
    const mediaType = CONTENT_TYPE.asMediaType(value);
    const mediaTypeInfo = mediaTypeInfos[mediaType];
    return mediaTypeInfo ? `.${mediaTypeInfo.extensions[0]}` : "";
  },

  fromExtension: (extension) => {
    if (extension[0] === ".") {
      extension = extension.slice(1);
    }
    for (const mediaTypeCandidate of Object.keys(mediaTypeInfos)) {
      const mediaTypeCandidateInfo = mediaTypeInfos[mediaTypeCandidate];
      if (
        mediaTypeCandidateInfo.extensions &&
        mediaTypeCandidateInfo.extensions.includes(extension)
      ) {
        return mediaTypeCandidate;
      }
    }
    return "application/octet-stream";
  },

  fromUrlExtension: (url) => {
    const { pathname } = new URL(url);
    const extensionWithDot = extname(pathname);
    if (!extensionWithDot || extensionWithDot === ".") {
      return "application/octet-stream";
    }
    const extension = extensionWithDot.slice(1);
    return CONTENT_TYPE.fromExtension(extension);
  },

  toUrlExtension: (contentType) => {
    const mediaType = CONTENT_TYPE.asMediaType(contentType);
    const mediaTypeInfo = mediaTypeInfos[mediaType];
    return mediaTypeInfo ? `.${mediaTypeInfo.extensions[0]}` : "";
  },
};

const normalizeMediaType = (value) => {
  if (value === "application/javascript") {
    return "text/javascript";
  }
  return value;
};

// https://github.com/Marak/colors.js/blob/b63ef88e521b42920a9e908848de340b31e68c9d/lib/styles.js#L29

const close = "\x1b[0m";
const red = "\x1b[31m";
const green = "\x1b[32m";
const yellow = "\x1b[33m";
// const blue = "\x1b[34m"
const magenta = "\x1b[35m";
const cyan = "\x1b[36m";
// const white = "\x1b[37m"

const websocketSuffixColorized = `{ upgrade: ${magenta}websocket${close} }`;

const colorizeResponseStatus = (status) => {
  const statusType = statusToType(status);
  if (statusType === "information") return `${cyan}${status}${close}`;
  if (statusType === "success") return `${green}${status}${close}`;
  if (statusType === "redirection") return `${magenta}${status}${close}`;
  if (statusType === "client_error") return `${yellow}${status}${close}`;
  if (statusType === "server_error") return `${red}${status}${close}`;
  return status;
};

// https://developer.mozilla.org/en-US/docs/Web/HTTP/Status
const statusToType = (status) => {
  if (statusIsInformation(status)) return "information";
  if (statusIsSuccess(status)) return "success";
  if (statusIsRedirection(status)) return "redirection";
  if (statusIsClientError(status)) return "client_error";
  if (statusIsServerError(status)) return "server_error";
  return "unknown";
};

const statusIsInformation = (status) => status >= 100 && status < 200;

const statusIsSuccess = (status) => status >= 200 && status < 300;

const statusIsRedirection = (status) => status >= 300 && status < 400;

const statusIsClientError = (status) => status >= 400 && status < 500;

const statusIsServerError = (status) => status >= 500 && status < 600;

const normalizeHeaderName = (headerName) => {
  headerName = String(headerName);
  if (/[^a-z0-9\-#$%&'*+.^_`|~]/i.test(headerName)) {
    throw new TypeError("Invalid character in header field name");
  }

  return headerName.toLowerCase();
};

const normalizeHeaderValue = (headerValue) => {
  return String(headerValue);
};

/*
https://developer.mozilla.org/en-US/docs/Web/API/Headers
https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch
*/


const headersFromObject = (headersObject) => {
  const headers = {};

  Object.keys(headersObject).forEach((headerName) => {
    if (headerName[0] === ":") {
      // exclude http2 headers
      return;
    }
    headers[normalizeHeaderName(headerName)] = normalizeHeaderValue(
      headersObject[headerName],
    );
  });

  return headers;
};

/**

 A multiple header is a header with multiple values like

 "text/plain, application/json;q=0.1"

 Each, means it's a new value (it's optionally followed by a space)

 Each; mean it's a property followed by =
 if "" is a string
 if not it's likely a number
 */

const parseMultipleHeader = (
  multipleHeaderString,
  { validateName = () => true, validateProperty = () => true } = {},
) => {
  const values = multipleHeaderString.split(",");
  const multipleHeader = {};
  values.forEach((value) => {
    const valueTrimmed = value.trim();
    const valueParts = valueTrimmed.split(";");
    const name = valueParts[0];
    const nameValidation = validateName(name);
    if (!nameValidation) {
      return;
    }
    const afterName = valueParts.slice(1);
    const properties = parseHeaderProperties(afterName, { validateProperty });
    multipleHeader[name] = properties;
  });
  return multipleHeader;
};

// "for=192.0.2.60;proto=http;by=203.0.113.43", the shape of a Forwarded
// header element (RFC 7239). Several elements, one per proxy, can be joined
// with a comma: only the first one, the closest to the client, is read.
// Attributes without "=" are ignored, values may be quoted.
const parseSingleHeaderWithAttributes = (
  string,
  { validateAttribute = () => true } = {},
) => {
  const props = {};
  const [firstElement] = string.split(",");
  for (const attribute of firstElement.split(";")) {
    const equalIndex = attribute.indexOf("=");
    if (equalIndex === -1) {
      continue;
    }
    const name = attribute.slice(0, equalIndex).trim();
    let value = attribute.slice(equalIndex + 1).trim();
    if (
      value.length > 1 &&
      value[0] === '"' &&
      value[value.length - 1] === '"'
    ) {
      value = value.slice(1, -1);
    }
    if (name && validateAttribute({ name, value })) {
      props[name] = value;
    }
  }
  return props;
};

const parseHeaderProperties = (headerProperties, { validateProperty }) => {
  const properties = {};
  for (const propertySource of headerProperties) {
    const equalIndex = propertySource.indexOf("=");
    // "text/html;foo": a property without value is kept as a flag
    const propertyName = (
      equalIndex === -1 ? propertySource : propertySource.slice(0, equalIndex)
    ).trim();
    const propertyValue =
      equalIndex === -1
        ? true
        : parseHeaderPropertyValue(propertySource.slice(equalIndex + 1).trim());
    const property = { name: propertyName, value: propertyValue };
    const propertyValidation = validateProperty(property);
    if (!propertyValidation) {
      continue;
    }
    properties[propertyName] = propertyValue;
  }
  return properties;
};

const parseHeaderPropertyValue = (headerPropertyValueString) => {
  if (headerPropertyValueString === "") {
    return "";
  }
  const firstChar = headerPropertyValueString[0];
  const lastChar =
    headerPropertyValueString[headerPropertyValueString.length - 1];
  if (firstChar === '"' && lastChar === '"') {
    return headerPropertyValueString.slice(1, -1);
  }
  if (isNaN(headerPropertyValueString)) {
    return headerPropertyValueString;
  }
  return parseFloat(headerPropertyValueString);
};

const stringifyMultipleHeader = (
  multipleHeader,
  { validateName = () => true, validateProperty = () => true } = {},
) => {
  return Object.keys(multipleHeader)
    .filter((name) => {
      const headerProperties = multipleHeader[name];
      if (!headerProperties) {
        return false;
      }
      if (typeof headerProperties !== "object") {
        return false;
      }
      const nameValidation = validateName(name);
      if (!nameValidation) {
        return false;
      }
      return true;
    })
    .map((name) => {
      const headerProperties = multipleHeader[name];
      const headerPropertiesString = stringifyHeaderProperties(
        headerProperties,
        {
          validateProperty,
        },
      );
      if (headerPropertiesString.length) {
        return `${name};${headerPropertiesString}`;
      }
      return name;
    })
    .join(", ");
};

const stringifyHeaderProperties = (headerProperties, { validateProperty }) => {
  const headerPropertiesString = Object.keys(headerProperties)
    .map((name) => {
      const property = {
        name,
        value: headerProperties[name],
      };
      return property;
    })
    .filter((property) => {
      const propertyValidation = validateProperty(property);
      if (!propertyValidation) {
        return false;
      }
      return true;
    })
    .map(stringifyHeaderProperty)
    .join(";");
  return headerPropertiesString;
};

const stringifyHeaderProperty = ({ name, value }) => {
  if (typeof value === "string") {
    return `${name}="${value}"`;
  }
  return `${name}=${value}`;
};

/*
 * A request target is the text between the method and the http version on the
 * request line (RFC 9112 section 3.2), or the ":path" pseudo header in http2.
 * It is a path, not a url reference, and the two must never be confused:
 * "//wp-includes/x" is an origin-form target whose first path segment is
 * empty, but `new URL("//wp-includes/x", origin)` reads it as a
 * protocol-relative reference and turns "wp-includes" into the host. So the
 * path is assigned onto the origin instead, and what a client sends can never
 * replace that origin.
 *
 * The one form that legitimately names an origin is absolute-form
 * ("GET http://host/path", sent by proxies and open-proxy scanners); it is
 * read as such so the origin it names goes through the allowedHosts check
 * like any other host, instead of reaching the routes unchecked.
 */

const ABSOLUTE_FORM_REGEX = /^[a-z][a-z0-9+\-.]*:\/\//i;

/**
 * @param {string} target the raw request target
 * @returns {{ origin: string|null, host: string|null, resource: string }|null}
 *   null when the target cannot be read; the server answers 400
 */
const readRequestTarget = (target) => {
  if (!ABSOLUTE_FORM_REGEX.test(target)) {
    // origin-form ("/path?query"), asterisk-form ("*") or authority-form
    return { origin: null, host: null, resource: target };
  }
  if (!URL.canParse(target)) {
    return null;
  }
  const urlObject = new URL(target);
  if (urlObject.protocol !== "http:" && urlObject.protocol !== "https:") {
    return null;
  }
  return {
    origin: urlObject.origin,
    host: urlObject.host,
    resource: `${urlObject.pathname}${urlObject.search}`,
  };
};

// the search of baseUrl is dropped: the resource carries its own
const resourceToUrlObject = (resource, baseUrl) => {
  const urlObject = new URL(baseUrl);
  const searchSeparatorIndex = resource.indexOf("?");
  if (searchSeparatorIndex === -1) {
    urlObject.pathname = resource;
    urlObject.search = "";
  } else {
    urlObject.pathname = resource.slice(0, searchSeparatorIndex);
    urlObject.search = resource.slice(searchSeparatorIndex);
  }
  return urlObject;
};

// https://wicg.github.io/observable/#core-infrastructure

if ("observable" in Symbol === false) {
  Symbol.observable = Symbol.for("observable");
}

const createObservable = (producer) => {
  if (typeof producer !== "function") {
    throw new TypeError(`producer must be a function, got ${producer}`);
  }

  const observable = {
    [Symbol.observable]: () => observable,
    subscribe: (
      {
        next = () => {},
        error = (value) => {
          throw value;
        },
        complete = () => {},
      },
      { signal = new AbortController().signal } = {},
    ) => {
      const subscription = {
        active: true};

      const teardownCallbackList = [];
      const close = () => {
        subscription.active = false;
        let i = teardownCallbackList.length;
        while (i--) {
          teardownCallbackList[i]();
        }
        teardownCallbackList.length = 0;
      };

      signal.addEventListener("abort", () => {
        close();
      });

      producer({
        next: (value) => {
          if (!subscription.active) {
            return;
          }
          next(value);
        },
        error: (value) => {
          if (!subscription.active) {
            return;
          }
          error(value);
          close();
        },
        complete: () => {
          if (!subscription.active) {
            return;
          }
          complete();
          close();
        },
        addTeardown: (teardownCallback) => {
          if (!subscription.active) {
            teardownCallback();
            return;
          }
          teardownCallbackList.push(teardownCallback);
        },
      });
      return undefined;
    },
  };

  return observable;
};

const isObservable = (value) => {
  if (value === null || value === undefined) {
    return false;
  }

  if (typeof value === "object" || typeof value === "function") {
    return Symbol.observable in value;
  }

  return false;
};

// https://github.com/jamestalmage/stream-to-observable/blob/master/index.js

const observableFromNodeStream = (nodeStream) => {
  return createObservable(({ next, error, complete, addTeardown }) => {
    const errorEventCallback = (e) => {
      error(e);
    };
    const dataEventCallback = (data) => {
      next(data);
    };
    const closeEventCallback = () => {
      complete();
    };
    const endEventCallback = () => {
      complete();
    };
    nodeStream.once("error", errorEventCallback);
    nodeStream.on("data", dataEventCallback);
    nodeStream.once("end", endEventCallback);
    nodeStream.once("close", closeEventCallback); // not sure it's required
    addTeardown(() => {
      nodeStream.removeListener("error", errorEventCallback);
      nodeStream.removeListener("data", dataEventCallback);
      nodeStream.removeListener("end", endEventCallback);
      nodeStream.removeListener("close", closeEventCallback); // not sure it's required
    });
    if (nodeStream.isPaused()) {
      nodeStream.resume();
    } else if (nodeStream.complete) {
      complete();
    }
  });
};

/*
 * Builds the `request` object handed to routes from a node request (http or
 * http2 compat api). It is frozen: a plugin wanting another request returns
 * new properties from "redirectRequest" and gets a copy (see
 * applyRedirectionToRequest). The shape is described in
 * docs/handling_requests.md.
 *
 * The values read from headers (`forwarded`, `cookie`...) come from the
 * network: the parsers must never throw on garbage, a request that cannot
 * be read would otherwise escape the request handler.
 */


// `signal` aborts when the client leaves before it got the response, or when
// the server stops. It cannot come from the "close" event of nodeRequest: node
// emits it as soon as the request body is read, the client being still there.
const fromNodeRequest = (
  nodeRequest,
  { serverOrigin, signal, logger, requestBodyMaxSize = Infinity },
) => {
  const requestLogger = createRequestLogger(nodeRequest, (type, value) => {
    const logFunction = logger[type];
    logFunction(value);
  });
  nodeRequest.on("error", (error) => {
    if (error.message === "aborted") {
      requestLogger.debug(
        createDetailedMessage(`request aborted by client`, {
          "error message": error.message,
        }),
      );
    } else {
      // I'm not sure this can happen but it's here in case
      requestLogger.error(
        createDetailedMessage(`"error" event emitted on request`, {
          "error stack": error.stack,
        }),
      );
    }
  });

  const headers = headersFromObject(nodeRequest.headers);
  const cookies = parseRequestCookieHeader(headers["cookie"]);
  // pause the request body stream to let a chance for other parts of the code to subscribe to the stream
  // Without this the request body readable stream
  // might be closed when we'll try to attach "data" and "end" listeners to it
  nodeRequest.pause();
  const body = observableFromNodeStream(nodeRequest);

  // an absolute-form target names the origin the request is for; the host
  // header is ignored in that case (RFC 9112 section 3.3)
  const requestTarget = readRequestTarget(nodeRequest.url);
  let requestOrigin;
  if (requestTarget.origin) {
    requestOrigin = requestTarget.origin;
  } else if (nodeRequest.upgrade) {
    requestOrigin = serverOrigin;
  } else if (nodeRequest.authority) {
    requestOrigin = nodeRequest.connection.encrypted
      ? `https://${nodeRequest.authority}`
      : `http://${nodeRequest.authority}`;
  } else if (nodeRequest.headers.host) {
    requestOrigin = nodeRequest.connection.encrypted
      ? `https://${nodeRequest.headers.host}`
      : `http://${nodeRequest.headers.host}`;
  } else {
    requestOrigin = serverOrigin;
  }

  // check the following parsers if we want to support more request body content types
  // https://github.com/node-formidable/formidable/tree/master/src/parsers
  // Every reader below buffers the body in memory: past maxSize it throws an
  // error the server answers with 413 (see RequestBodyTooLargeError).
  const buffer = async ({ maxSize = requestBodyMaxSize } = {}) => {
    // here we don't really need to warn, one might want to read anything as binary
    const requestBodyBuffer = await readBody(body, {
      as: "buffer",
      maxSize,
      headers,
    });
    return requestBodyBuffer;
  };
  // maybe we could use https://github.com/form-data/form-data
  // for now we'll just return { fields, files } it's good enough to work with
  const formData = async () => {
    const contentType = headers["content-type"];
    // the header holds more than the media type: "multipart/form-data; boundary=…"
    if (CONTENT_TYPE.asMediaType(contentType) !== "multipart/form-data") {
      console.warn(
        `formData() called on a request with content-type: "${contentType}". multipart/form-data was expected.`,
      );
    }
    const { formidable } = await import("./formidable_index/formidable_index.js");
    const form = formidable({});
    nodeRequest.resume(); // paused above, formidable reads the node stream directly
    const [fields, files] = await form.parse(nodeRequest);
    const requestBodyFormData = { fields, files };
    return requestBodyFormData;
  };
  const text = async ({ maxSize = requestBodyMaxSize } = {}) => {
    const contentType = headers["content-type"];
    if (!CONTENT_TYPE.isTextual(contentType)) {
      console.warn(
        `text() called on a request with content-type "${contentType}". A textual content-type was expected.`,
      );
    }
    const requestBodyString = await readBody(body, {
      as: "string",
      maxSize,
      headers,
    });
    return requestBodyString;
  };
  const json = async ({ maxSize = requestBodyMaxSize } = {}) => {
    const contentType = headers["content-type"];
    if (!CONTENT_TYPE.isJson(contentType)) {
      console.warn(
        `json() called on a request with content-type "${contentType}". A json content-type was expected.`,
      );
    }
    const requestBodyString = await readBody(body, {
      as: "string",
      maxSize,
      headers,
    });
    try {
      return JSON.parse(requestBodyString);
    } catch (e) {
      // the client is at fault: answered 400, not as an internal error
      e.asResponse = () => {
        return {
          status: 400,
          statusMessage: `The request body is not valid JSON: ${e.message}`,
        };
      };
      throw e;
    }
  };
  const queryString = async ({ maxSize = requestBodyMaxSize } = {}) => {
    const contentType = headers["content-type"];
    if (
      CONTENT_TYPE.asMediaType(contentType) !==
      "application/x-www-form-urlencoded"
    ) {
      console.warn(
        `queryString() called on a request with content-type "${contentType}". application/x-www-form-urlencoded was expected.`,
      );
    }
    const requestBodyString = await readBody(body, {
      as: "string",
      maxSize,
      headers,
    });
    const requestBodyQueryStringParsed = parse(requestBodyString);
    return requestBodyQueryStringParsed;
  };

  // request.ip          -> request ip as received by the server
  // request.ipForwarded -> ip of the client before proxying, undefined when there is no proxy
  // same applies on request.proto and request.host
  // These forwarded values are what the headers say: any client can send them.
  let ip = nodeRequest.socket.remoteAddress;
  let proto = requestOrigin.startsWith("http:") ? "http" : "https";
  let host = headers["host"];
  const forwarded = headers["forwarded"];
  let hostForwarded;
  let ipForwarded;
  let protoForwarded;
  if (forwarded) {
    const forwardedParsed = parseSingleHeaderWithAttributes(forwarded);
    ipForwarded = forwardedParsed.for;
    protoForwarded = forwardedParsed.proto;
    hostForwarded = forwardedParsed.host;
  } else {
    const forwardedFor = headers["x-forwarded-for"];
    const forwardedProto = headers["x-forwarded-proto"];
    const forwardedHost = headers["x-forwarded-host"];
    if (forwardedFor) {
      // format is <client-ip>, <proxy1>, <proxy2>
      ipForwarded = forwardedFor.split(",")[0].trim();
    }
    if (forwardedProto) {
      protoForwarded = forwardedProto;
    }
    if (forwardedHost) {
      hostForwarded = forwardedHost;
    }
  }

  return Object.freeze({
    logger: requestLogger,
    ip,
    ipForwarded,
    proto,
    protoForwarded,
    host,
    hostForwarded,
    params: {},
    signal,
    http2: Boolean(nodeRequest.stream),
    origin: requestOrigin,
    ...getPropertiesFromResource({
      resource: requestTarget.resource,
      baseUrl: requestOrigin,
    }),
    method: nodeRequest.method,
    headers,
    cookies,
    body,
    buffer,
    formData,
    text,
    json,
    queryString,
  });
};

// Handling a request is asynchronous: its logs are buffered until the
// response headers are sent (or the request is dropped) so that the logs of
// concurrent requests do not interleave.
const createRequestLogger = (nodeRequest, write) => {
  const logArray = [];
  const add = (type, value) => {
    logArray.push({ type, value });
  };

  const requestLogger = {
    debug: (value) => {
      add("debug", value);
    },
    info: (value) => {
      add("info", value);
    },
    warn: (value) => {
      add("warn", value);
    },
    error: (value) => {
      add("error", value);
    },
    onHeadersSent: ({ status, statusText }) => {
      const isFaviconNotFound =
        status === 404 && nodeRequest.url === "/favicon.ico";
      if (isFaviconNotFound) {
        if (process.env.CAPTURING_SIDE_EFFECTS) {
          // we don't care about this 99.999999% of the time, it only pollute logs
          return;
        }
      }
      const statusType = statusToType(status);
      let message = `${colorizeResponseStatus(status)}`;
      if (statusText) {
        message += ` ${statusText}`;
      }
      add(
        isFaviconNotFound
          ? "debug"
          : {
              information: "info",
              success: "info",
              redirection: "info",
              client_error: "warn",
              server_error: "error",
            }[statusType] || "error",
        message,
      );
    },
    ended: false,
    end: () => {
      if (requestLogger.ended) {
        return;
      }
      requestLogger.ended = true;
      if (logArray.length === 0) {
        return;
      }
      let someLogIsError = false;
      let someLogIsWarn = false;
      for (const log of logArray) {
        if (log.type === "error") {
          someLogIsError = true;
        }
        if (log.type === "warn") {
          someLogIsWarn = true;
        }
      }
      // every info log of a request that went wrong is written at the
      // warn/error level, so that it shows up next to what went wrong
      const writeLog = ({ type, value }, { indent }) => {
        if (indent) {
          value = prefixLines(value, "  ");
        }
        if (type === "info") {
          if (someLogIsError) {
            type = "error";
          } else if (someLogIsWarn) {
            type = "warn";
          }
        }
        write(type, value);
      };
      // the last log is the response status, shown under the request line
      const lastLog = logArray.length > 1 ? logArray.pop() : null;
      for (const log of logArray) {
        writeLog(log, { indent: false });
      }
      if (lastLog) {
        writeLog(lastLog, { indent: true });
      }
    },
  };

  return requestLogger;
};

const prefixLines = (string, prefix) => {
  return string.replace(/^(?!\s*$)/gm, prefix);
};

const readBody = (body, { as, maxSize, headers }) => {
  return new Promise((resolve, reject) => {
    const contentLength = headers["content-length"];
    if (contentLength !== undefined && Number(contentLength) > maxSize) {
      reject(new RequestBodyTooLargeError({ maxSize }));
      return;
    }
    const bufferArray = [];
    let length = 0;
    const abortController = new AbortController();
    body.subscribe(
      {
        error: reject,
        next: (buffer) => {
          length += buffer.length;
          if (length > maxSize) {
            abortController.abort();
            reject(new RequestBodyTooLargeError({ maxSize }));
            return;
          }
          bufferArray.push(buffer);
        },
        complete: () => {
          const bodyAsBuffer = Buffer.concat(bufferArray);
          if (as === "buffer") {
            resolve(bodyAsBuffer);
            return;
          }
          if (as === "string") {
            const bodyAsString = bodyAsBuffer.toString();
            resolve(bodyAsString);
            return;
          }
          if (as === "json") {
            const bodyAsString = bodyAsBuffer.toString();
            const bodyAsJSON = JSON.parse(bodyAsString);
            resolve(bodyAsJSON);
            return;
          }
        },
      },
      { signal: abortController.signal },
    );
  });
};

class RequestBodyTooLargeError extends Error {
  constructor({ maxSize }) {
    super(`request body exceeds ${maxSize} bytes`);
    this.name = "RequestBodyTooLargeError";
    this.code = "REQUEST_BODY_TOO_LARGE";
    this.maxSize = maxSize;
  }

  asResponse() {
    return {
      status: 413,
      statusText: "Payload Too Large",
      statusMessage: `The request body exceeds ${this.maxSize} bytes.`,
    };
  }
}

const parseRequestCookieHeader = (cookieHeader) => {
  const map = new Map();
  if (!cookieHeader) {
    return map;
  }
  for (const pair of cookieHeader.split(";")) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex === -1) {
      continue;
    }
    const name = pair.slice(0, eqIndex).trim();
    const value = decodeCookieValue(pair.slice(eqIndex + 1).trim());
    map.set(name, value);
  }
  return map;
};

// a cookie value is not necessarily percent-encoded: a malformed sequence
// keeps the raw value
const decodeCookieValue = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const applyRedirectionToRequest = (
  request,
  { resource, pathname, ...rest },
) => {
  return {
    ...request,
    ...(resource
      ? getPropertiesFromResource({
          resource,
          baseUrl: request.url,
        })
      : pathname
        ? getPropertiesFromPathname({
            pathname,
            baseUrl: request.url,
          })
        : {}),
    ...rest,
  };
};
const getPropertiesFromResource = ({ resource, baseUrl }) => {
  const urlObject = resourceToUrlObject(resource, baseUrl);

  return {
    url: String(urlObject),
    searchParams: urlObject.searchParams,
    pathname: urlObject.pathname,
    resource,
  };
};
const getPropertiesFromPathname = ({ pathname, baseUrl }) => {
  return getPropertiesFromResource({
    resource: `${pathname}${new URL(baseUrl).search}`,
    baseUrl,
  });
};

// An HTTP/1.1 reason phrase allows HTAB, SP, VCHAR and obs-text (0x80-0xFF),
// see RFC 9112 section 4. Node's writeHead and the Response constructor both
// throw on anything else. A status text often echoes a request (a file path
// decoded from the url for instance), so the characters outside that set are
// percent-encoded rather than dropped: the text stays readable and reversible.
const asReasonPhrase = (value) => {
  return String(value).replace(/[^\t\x20-\x7e\x80-\xff]/g, encodeChar);
};

const encodeChar = (char) => {
  try {
    return encodeURIComponent(char);
  } catch {
    // lone surrogate
    return "%3F";
  }
};

const isFileHandle = (value) => {
  return value && value.constructor && value.constructor.name === "FileHandle";
};

const fileHandleToReadableStream = (fileHandle) => {
  return fileHandle.createReadStream();
};

const getObservableValueType = (value) => {
  if (value && typeof value.then === "function") {
    return "promise";
  }

  if (isObservable(value)) {
    return "observable";
  }

  if (isFileHandle(value)) {
    return "file_handle";
  }

  if (isNodeStream(value)) {
    return "node_stream";
  }

  if (value instanceof ReadableStream) {
    return "node_web_stream";
  }

  return "js_value";
};

const isNodeStream = (value) => {
  if (value === undefined) {
    return false;
  }

  if (
    value instanceof Stream ||
    value instanceof Writable ||
    value instanceof Readable
  ) {
    return true;
  }

  return false;
};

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


// Throws when the headers cannot be sent (a character they cannot hold for
// instance), nothing is written in that case.
const writeNodeResponse = async (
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
const responseIsFullySent = (responseStream) => {
  return responseStream.writableEnded && responseStream.writableFinished;
};

/**
 * Let go of a body that will not be sent: closes the file or the stream it
 * reads from.
 */
const releaseResponseBody = (body) => {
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
  require$$0.STATUS_CODES[status] || "not specified";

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

const composeTwoObjects = (
  firstObject,
  secondObject,
  { keysComposition, strict = false, forceLowerCase = false } = {},
) => {
  if (forceLowerCase) {
    return applyCompositionForcingLowerCase(firstObject, secondObject, {
      keysComposition,
      strict,
    });
  }

  return applyCaseSensitiveComposition(firstObject, secondObject, {
    keysComposition,
    strict,
  });
};

const applyCaseSensitiveComposition = (
  firstObject,
  secondObject,
  { keysComposition, strict },
) => {
  if (strict) {
    const composed = {};
    for (const key of Object.keys(keysComposition)) {
      composed[key] = composeValueAtKey({
        firstObject,
        secondObject,
        keysComposition,
        key,
        firstKey: keyExistsIn(key, firstObject) ? key : null,
        secondKey: keyExistsIn(key, secondObject) ? key : null,
      });
    }
    return composed;
  }

  const composed = {};
  Object.keys(firstObject).forEach((key) => {
    composed[key] = firstObject[key];
  });
  Object.keys(secondObject).forEach((key) => {
    composed[key] = composeValueAtKey({
      firstObject,
      secondObject,
      keysComposition,
      key,
      firstKey: keyExistsIn(key, firstObject) ? key : null,
      secondKey: keyExistsIn(key, secondObject) ? key : null,
    });
  });
  return composed;
};

const applyCompositionForcingLowerCase = (
  firstObject,
  secondObject,
  { keysComposition, strict },
) => {
  if (strict) {
    const firstObjectKeyMapping = {};
    Object.keys(firstObject).forEach((key) => {
      firstObjectKeyMapping[key.toLowerCase()] = key;
    });
    const secondObjectKeyMapping = {};
    Object.keys(secondObject).forEach((key) => {
      secondObjectKeyMapping[key.toLowerCase()] = key;
    });
    Object.keys(keysComposition).forEach((key) => {
      composed[key] = composeValueAtKey({
        firstObject,
        secondObject,
        keysComposition,
        key,
        firstKey: firstObjectKeyMapping[key] || null,
        secondKey: secondObjectKeyMapping[key] || null,
      });
    });
  }

  const composed = {};
  Object.keys(firstObject).forEach((key) => {
    composed[key.toLowerCase()] = firstObject[key];
  });
  Object.keys(secondObject).forEach((key) => {
    const keyLowercased = key.toLowerCase();

    composed[key.toLowerCase()] = composeValueAtKey({
      firstObject,
      secondObject,
      keysComposition,
      key: keyLowercased,
      firstKey: keyExistsIn(keyLowercased, firstObject)
        ? keyLowercased
        : keyExistsIn(key, firstObject)
          ? key
          : null,
      secondKey: keyExistsIn(keyLowercased, secondObject)
        ? keyLowercased
        : keyExistsIn(key, secondObject)
          ? key
          : null,
    });
  });
  return composed;
};

const composeValueAtKey = ({
  firstObject,
  secondObject,
  firstKey,
  secondKey,
  key,
  keysComposition,
}) => {
  if (!firstKey) {
    return secondObject[secondKey];
  }

  if (!secondKey) {
    return firstObject[firstKey];
  }

  const keyForCustomComposition = keyExistsIn(key, keysComposition)
    ? key
    : null;
  if (!keyForCustomComposition) {
    return secondObject[secondKey];
  }

  const composeTwoValues = keysComposition[keyForCustomComposition];
  return composeTwoValues(firstObject[firstKey], secondObject[secondKey]);
};

const keyExistsIn = (key, object) => {
  return Object.prototype.hasOwnProperty.call(object, key);
};

const composeTwoHeaders = (firstHeaders, secondHeaders) => {
  if (firstHeaders && typeof firstHeaders.entries === "function") {
    firstHeaders = Object.fromEntries(firstHeaders.entries());
  }
  if (secondHeaders && typeof secondHeaders.entries === "function") {
    secondHeaders = Object.fromEntries(secondHeaders.entries());
  }
  return composeTwoObjects(firstHeaders, secondHeaders, {
    keysComposition: HEADER_NAMES_COMPOSITION,
    forceLowerCase: true,
  });
};

const composeTwoHeaderValues = (name, leftValue, rightValue) => {
  if (HEADER_NAMES_COMPOSITION[name]) {
    return HEADER_NAMES_COMPOSITION[name](leftValue, rightValue);
  }
  return rightValue;
};

const composeTwoCommaSeparatedValues = (value, nextValue) => {
  if (!value) {
    return nextValue;
  }
  if (!nextValue) {
    return value;
  }
  const composedValues = value.split(",").map((part) => part.trim());
  const valueSet = new Set(composedValues.map((part) => part.toLowerCase()));
  for (const nextPart of nextValue.split(",")) {
    const nextPartTrimmed = nextPart.trim();
    const nextPartLowerCase = nextPartTrimmed.toLowerCase();
    if (!valueSet.has(nextPartLowerCase)) {
      valueSet.add(nextPartLowerCase);
      composedValues.push(nextPartTrimmed);
    }
  }
  return composedValues.join(", ");
};

const HEADER_NAMES_COMPOSITION = {
  "accept": composeTwoCommaSeparatedValues,
  "accept-charset": composeTwoCommaSeparatedValues,
  "accept-language": composeTwoCommaSeparatedValues,
  "access-control-allow-headers": composeTwoCommaSeparatedValues,
  "access-control-allow-methods": composeTwoCommaSeparatedValues,
  "access-control-allow-origin": composeTwoCommaSeparatedValues,
  "accept-patch": composeTwoCommaSeparatedValues,
  "accept-post": composeTwoCommaSeparatedValues,
  "allow": composeTwoCommaSeparatedValues,
  // https://www.w3.org/TR/server-timing/
  // https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Server-Timing
  "server-timing": composeTwoCommaSeparatedValues,
  // 'content-type', // https://github.com/ninenines/cowboy/issues/1230
  "vary": composeTwoCommaSeparatedValues,
  // set-cookie is special: multiple values must be kept as an array
  "set-cookie": (leftValue, rightValue) => {
    if (!leftValue) {
      return rightValue;
    }
    if (!rightValue) {
      return leftValue;
    }
    const left = Array.isArray(leftValue) ? leftValue : [leftValue];
    const right = Array.isArray(rightValue) ? rightValue : [rightValue];
    return [...left, ...right];
  },
};

// The Host header of a request is compared to the names the server can
// legitimately be reached at. Without this a page served by another site
// reads the responses once its DNS name is rebound to this machine (DNS
// rebinding): the request then comes from the developer's own browser, so
// listening on localhost does not help, only the Host name tells.
const createHostChecker = ({
  allowedHosts,
  hostname: hostname$1,
  serverOrigins,
  acceptAnyIp,
}) => {
  if (allowedHosts === true) {
    return () => true;
  }

  const allowedHostSet = new Set();
  const allowedHostSuffixes = [];
  const allow = (host) => {
    if (host.startsWith(".")) {
      // ".example.com" allows example.com and every subdomain
      allowedHostSuffixes.push(host.toLowerCase());
      allowedHostSet.add(host.slice(1).toLowerCase());
      return;
    }
    const hostNormalized = normalizeHost(host);
    if (hostNormalized) {
      allowedHostSet.add(hostNormalized);
    }
  };

  allow("localhost");
  allow("127.0.0.1");
  allow("[::1]");
  allow(hostname$1);
  for (const origin of Object.values(serverOrigins)) {
    allow(new URL(origin).hostname);
  }
  // the name other machines use for this one (mDNS gives "name.local")
  const machineName = hostname();
  allow(machineName);
  if (!machineName.endsWith(".local")) {
    allow(`${machineName}.local`);
  }
  if (acceptAnyIp) {
    for (const addresses of Object.values(networkInterfaces())) {
      for (const { address, family } of addresses) {
        allow(family === "IPv6" || family === 6 ? `[${address}]` : address);
      }
    }
  }
  for (const allowedHost of allowedHosts) {
    allow(allowedHost);
  }

  return (host) => {
    if (host === undefined) {
      // an http/1.0 client; a browser always sends the header
      return true;
    }
    const hostNormalized = normalizeHost(host);
    if (hostNormalized === null) {
      return false;
    }
    if (allowedHostSet.has(hostNormalized)) {
      return true;
    }
    for (const suffix of allowedHostSuffixes) {
      if (hostNormalized.endsWith(suffix)) {
        return true;
      }
    }
    return false;
  };
};

// "example.com:3456" or "[::1]:3456": the port is not part of the name
const normalizeHost = (host) => {
  const url = `http://${host}`;
  if (!URL.canParse(url)) {
    return null;
  }
  return new URL(url).hostname.toLowerCase();
};

const listen = async ({
  signal = new AbortController().signal,
  server,
  port,
  portHint,
  hostname,
}) => {
  const listeningOperation = Abort.startOperation();

  try {
    listeningOperation.addAbortSignal(signal);

    if (portHint) {
      listeningOperation.throwIfAborted();
      port = await findFreePort(portHint, {
        signal: listeningOperation.signal,
        hostname,
      });
    }
    listeningOperation.throwIfAborted();
    port = await startListening({ server, port, hostname });
    listeningOperation.addAbortCallback(() => stopListening(server));
    listeningOperation.throwIfAborted();

    return port;
  } finally {
    await listeningOperation.end();
  }
};

/**
 * Find a port nobody listens to on the given hostname, trying `initialPort`
 * first then the following ones.
 *
 * @param {number} [initialPort=1] - First port to try.
 * @param {Object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {string} [options.hostname="127.0.0.1"] - Interface the port must be free on.
 * @param {number} [options.min=1]
 * @param {number} [options.max=65534] - Give up (throw) past this port.
 * @param {(port: number) => number} [options.next] - How to pick the next port to try.
 * @returns {Promise<number>}
 */
const findFreePort = async (
  initialPort = 1,
  {
    signal = new AbortController().signal,
    hostname = "127.0.0.1",
    min = 1,
    max = 65534,
    next = (port) => port + 1,
  } = {},
) => {
  const findFreePortOperation = Abort.startOperation();
  try {
    findFreePortOperation.addAbortSignal(signal);
    findFreePortOperation.throwIfAborted();

    const testUntil = async (port, host) => {
      findFreePortOperation.throwIfAborted();
      const free = await portIsFree(port, host);
      if (free) {
        return port;
      }

      const nextPort = next(port);
      if (nextPort > max) {
        throw new Error(
          `${hostname} has no available port between ${min} and ${max}`,
        );
      }
      return testUntil(nextPort, hostname);
    };
    const freePort = await testUntil(initialPort, hostname);
    return freePort;
  } finally {
    await findFreePortOperation.end();
  }
};

const portIsFree = async (port, hostname) => {
  const server = createServer();

  try {
    await startListening({
      server,
      port,
      hostname,
    });
  } catch (error) {
    if (error && error.code === "EADDRINUSE") {
      return false;
    }
    if (error && error.code === "EACCES") {
      return false;
    }
    throw error;
  }

  await stopListening(server);
  return true;
};

const startListening = ({ server, port, hostname }) => {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      // in case port is 0 (randomly assign an available port)
      // https://nodejs.org/api/net.html#net_server_listen_port_host_backlog_callback
      resolve(server.address().port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, hostname);
  });
};

const stopListening = (server) => {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener("close", onClose);
      reject(error);
    };
    const onClose = () => {
      server.removeListener("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("close", onClose);
    server.close();
  });
};

const listenEvent = (
  objectWithEventEmitter,
  eventName,
  callback,
  { once = false } = {},
) => {
  if (once) {
    objectWithEventEmitter.once(eventName, callback);
  } else {
    objectWithEventEmitter.addListener(eventName, callback);
  }
  return () => {
    objectWithEventEmitter.removeListener(eventName, callback);
  };
};

const listenRequest = (nodeServer, requestCallback) => {
  if (nodeServer._httpServer) {
    const removeHttpRequestListener = listenEvent(
      nodeServer._httpServer,
      "request",
      requestCallback,
    );
    const removeTlsRequestListener = listenEvent(
      nodeServer._tlsServer,
      "request",
      requestCallback,
    );
    return () => {
      removeHttpRequestListener();
      removeTlsRequestListener();
    };
  }
  return listenEvent(nodeServer, "request", requestCallback);
};

const listenServerConnectionError = (
  nodeServer,
  connectionErrorCallback,
  { ignoreErrorAfterConnectionIsDestroyed = true } = {},
) => {
  const cleanupSet = new Set();

  const removeConnectionListener = listenEvent(
    nodeServer,
    "connection",
    (socket) => {
      const removeSocketErrorListener = listenEvent(
        socket,
        "error",
        (error) => {
          if (ignoreErrorAfterConnectionIsDestroyed && socket.destroyed) {
            return;
          }
          connectionErrorCallback(error, socket);
        },
      );
      const removeOnceSocketCloseListener = listenEvent(
        socket,
        "close",
        () => {
          removeSocketErrorListener();
          cleanupSet.delete(cleanup);
        },
        {
          once: true,
        },
      );
      const cleanup = () => {
        removeSocketErrorListener();
        removeOnceSocketCloseListener();
      };
      cleanupSet.add(cleanup);
    },
  );
  return () => {
    removeConnectionListener();
    cleanupSet.forEach((cleanup) => {
      cleanup();
    });
    cleanupSet.clear();
  };
};

const asResponseProperties = (value) => {
  if (value && value instanceof Response) {
    return {
      status: value.status,
      statusText: value.statusText,
      headers: Object.fromEntries(value.headers),
      body: value.body,
    };
  }
  return value;
};

/**
 * Merge two responses into one. Each can be a `Response` instance or a plain
 * `{ status, statusText, statusMessage, headers, body, timing }` object.
 * The second response wins for status, statusText, statusMessage and body;
 * headers are composed (list headers such as `vary` or `allow` accumulate
 * their values, `set-cookie` becomes an array) and `timing` objects are merged.
 *
 * @param {Response|Object} firstResponse
 * @param {Response|Object} secondResponse
 * @returns {Object} Plain response properties.
 */
const composeTwoResponses = (firstResponse, secondResponse) => {
  firstResponse = asResponseProperties(firstResponse);
  secondResponse = asResponseProperties(secondResponse);

  return composeTwoObjects(firstResponse, secondResponse, {
    keysComposition: RESPONSE_KEYS_COMPOSITION,
    strict: true,
  });
};

const RESPONSE_KEYS_COMPOSITION = {
  status: (prevStatus, status) => status,
  statusText: (prevStatusText, statusText) => statusText,
  statusMessage: (prevStatusMessage, statusMessage) => statusMessage,
  headers: composeTwoHeaders,
  body: (prevBody, body) => body,
  // measures a response hands back, merged into the server-timing header when
  // the server has serverTiming enabled (see finalizeResponseProperties)
  timing: (prevTiming, timing) => ({ ...prevTiming, ...timing }),
};

// The imports are dynamic so that "node:http2" / "node:https" are only parsed
// when a secure server is actually created.
const createSecureServer = async ({
  certificate,
  privateKey,
  http2,
  http1Allowed,
}) => {
  if (http2) {
    const { createSecureServer } = await import("node:http2");
    return createSecureServer({
      cert: certificate,
      key: privateKey,
      allowHTTP1: http1Allowed,
    });
  }
  const { createServer } = await import("node:https");
  return createServer({
    cert: certificate,
    key: privateKey,
  });
};

const applyDnsResolution = async (
  hostname,
  { verbatim = false } = {},
) => {
  const dnsResolution = await new Promise((resolve, reject) => {
    lookup(hostname, { verbatim }, (error, address, family) => {
      if (error) {
        reject(error);
      } else {
        resolve({ address, family });
      }
    });
  });
  return dnsResolution;
};

const parseHostname = (hostname) => {
  if (hostname === "0.0.0.0") {
    return {
      type: "ip",
      label: "unspecified",
      version: 4,
    };
  }
  if (
    hostname === "::" ||
    hostname === "0000:0000:0000:0000:0000:0000:0000:0000"
  ) {
    return {
      type: "ip",
      label: "unspecified",
      version: 6,
    };
  }
  if (hostname === "127.0.0.1") {
    return {
      type: "ip",
      label: "loopback",
      version: 4,
    };
  }
  if (
    hostname === "::1" ||
    hostname === "0000:0000:0000:0000:0000:0000:0000:0001"
  ) {
    return {
      type: "ip",
      label: "loopback",
      version: 6,
    };
  }
  const ipVersion = isIP(hostname);
  if (ipVersion === 0) {
    return {
      type: "hostname",
    };
  }
  return {
    type: "ip",
    version: ipVersion,
  };
};

const createIpGetters = () => {
  const networkAddresses = [];
  const networkInterfaceMap = networkInterfaces();
  for (const key of Object.keys(networkInterfaceMap)) {
    for (const networkAddress of networkInterfaceMap[key]) {
      networkAddresses.push(networkAddress);
    }
  }
  return {
    getFirstInternalIp: ({ preferIpv6 }) => {
      const isPref = preferIpv6 ? isIpV6 : isIpV4;
      let firstInternalIp;
      for (const networkAddress of networkAddresses) {
        if (networkAddress.internal) {
          firstInternalIp = networkAddress.address;
          if (isPref(networkAddress)) {
            break;
          }
        }
      }
      return firstInternalIp;
    },
    getFirstExternalIp: ({ preferIpv6 }) => {
      const isPref = preferIpv6 ? isIpV6 : isIpV4;
      let firstExternalIp;
      for (const networkAddress of networkAddresses) {
        if (!networkAddress.internal) {
          firstExternalIp = networkAddress.address;
          if (isPref(networkAddress)) {
            break;
          }
        }
      }
      return firstExternalIp;
    },
  };
};

const isIpV4 = (networkAddress) => {
  // node 18.5
  if (typeof networkAddress.family === "number") {
    return networkAddress.family === 4;
  }
  return networkAddress.family === "IPv4";
};

const isIpV6 = (networkAddress) => !isIpV4(networkAddress);

// Decides what the server listens to and the origins it can be reached at:
// - local: favors the hostname (an https certificate is for a hostname, not an ip)
// - localip: the ip behind the hostname
// - externalip: the machine ip on the network, when the server accepts it
// The port is not known yet: the origins are completed once listening.
const resolveServerOrigins = async ({
  https,
  hostname,
  acceptAnyIp,
  preferIpv6,
}) => {
  const createOrigin = (host) => {
    const protocol = https ? "https" : "http";
    if (isIP(host) === 6) {
      return `${protocol}://[${host}]`;
    }
    return `${protocol}://${host}`;
  };

  const serverOrigins = {
    local: "",
  };
  const ipGetters = createIpGetters();
  let hostnameToListen;
  if (acceptAnyIp) {
    const firstInternalIp = ipGetters.getFirstInternalIp({ preferIpv6 });
    serverOrigins.local = createOrigin(firstInternalIp);
    serverOrigins.localip = createOrigin(firstInternalIp);
    const firstExternalIp = ipGetters.getFirstExternalIp({ preferIpv6 });
    serverOrigins.externalip = createOrigin(firstExternalIp);
    hostnameToListen = preferIpv6 ? "::" : "0.0.0.0";
  } else {
    hostnameToListen = hostname;
  }
  const hostnameInfo = parseHostname(hostname);
  if (hostnameInfo.type === "ip") {
    if (acceptAnyIp) {
      throw new Error(
        `hostname cannot be an ip when acceptAnyIp is enabled, got ${hostname}`,
      );
    }

    preferIpv6 = hostnameInfo.version === 6;
    const firstInternalIp = ipGetters.getFirstInternalIp({ preferIpv6 });
    serverOrigins.local = createOrigin(firstInternalIp);
    serverOrigins.localip = createOrigin(firstInternalIp);
    if (hostnameInfo.label === "unspecified") {
      const firstExternalIp = ipGetters.getFirstExternalIp({ preferIpv6 });
      serverOrigins.externalip = createOrigin(firstExternalIp);
    } else if (hostnameInfo.label === "loopback") ; else {
      serverOrigins.local = createOrigin(hostname);
    }
  } else {
    const hostnameDnsResolution = await applyDnsResolution(hostname, {
      verbatim: true,
    });
    if (hostnameDnsResolution) {
      const hostnameIp = hostnameDnsResolution.address;
      serverOrigins.localip = createOrigin(hostnameIp);
      serverOrigins.local = createOrigin(hostname);
    } else {
      const firstInternalIp = ipGetters.getFirstInternalIp({ preferIpv6 });
      // fallback to internal ip because there is no ip
      // associated to this hostname on operating system (in hosts file)
      hostname = firstInternalIp;
      hostnameToListen = firstInternalIp;
      serverOrigins.local = createOrigin(firstInternalIp);
    }
  }
  return { hostname, hostnameToListen, serverOrigins };
};

/*
 * A net server accepting both http and tls on the same port: the first byte
 * of each connection tells which one it is (0x16 is a TLS handshake) and the
 * socket is handed to the matching http or tls server.
 * https://stackoverflow.com/a/42019773/2634179
 *
 * The http and tls servers are exposed as _httpServer/_tlsServer because
 * "request", "upgrade" and "clientError" are emitted on them, not on the net
 * server (see listen_request.js).
 */


const createPolyglotServer = async ({
  http2 = false,
  http1Allowed = true,
  certificate,
  privateKey,
}) => {
  const httpServer = require$$0.createServer();
  const tlsServer = await createSecureServer({
    certificate,
    privateKey,
    http2,
    http1Allowed,
  });
  const netServer = net.createServer({
    allowHalfOpen: false,
  });

  listenEvent(netServer, "connection", (socket) => {
    detectSocketProtocol(socket, (protocol) => {
      if (protocol === "http") {
        httpServer.emit("connection", socket);
        return;
      }

      if (protocol === "tls") {
        tlsServer.emit("connection", socket);
        return;
      }

      const response = [
        `HTTP/1.1 400 Bad Request`,
        `Content-Length: 0`,
        "",
        "",
      ].join("\r\n");
      socket.write(response);
      socket.end();
      socket.destroy();
      netServer.emit(
        "clientError",
        new Error("protocol error, Neither http, nor tls"),
        socket,
      );
    });
  });

  netServer._httpServer = httpServer;
  netServer._tlsServer = tlsServer;

  return netServer;
};

const detectSocketProtocol = (socket, protocolDetectedCallback) => {
  const tryToRead = () => {
    const buffer = socket.read(1);
    if (buffer === null) {
      socket.once("readable", tryToRead);
      return;
    }

    const firstByte = buffer[0];
    socket.unshift(buffer);
    if (firstByte === 22) {
      protocolDetectedCallback("tls");
      return;
    }
    if (firstByte > 32 && firstByte < 127) {
      protocolDetectedCallback("http");
      return;
    }
    protocolDetectedCallback(null);
  };

  tryToRead();
};

const trackServerPendingConnections = (nodeServer) => {
  const pendingConnections = new Set();

  const removeConnectionListener = listenEvent(
    nodeServer,
    "connection",
    (connection) => {
      pendingConnections.add(connection);
      listenEvent(
        connection,
        "close",
        () => {
          pendingConnections.delete(connection);
        },
        { once: true },
      );
    },
  );

  const stop = async (reason) => {
    removeConnectionListener();
    const pendingConnectionsArray = Array.from(pendingConnections);
    pendingConnections.clear();
    await Promise.all(
      pendingConnectionsArray.map((pendingConnection) => {
        return destroyConnection(pendingConnection, reason);
      }),
    );
  };

  return { stop };
};

const destroyConnection = (connection, reason) => {
  return new Promise((resolve, reject) => {
    connection.destroy(reason, (error) => {
      if (error) {
        if (error === reason || error.code === "ENOTCONN") {
          resolve();
        } else {
          reject(error);
        }
      } else {
        resolve();
      }
    });
  });
};

const trackServerPendingRequests = (nodeServer) => {
  const pendingClients = new Set();
  let onceNonePending = null;

  const removeRequestListener = listenRequest(
    nodeServer,
    (nodeRequest, nodeResponse) => {
      const client = { nodeRequest, nodeResponse };
      pendingClients.add(client);
      nodeResponse.once("close", () => {
        pendingClients.delete(client);
        if (pendingClients.size === 0 && onceNonePending) {
          onceNonePending();
        }
      });
    },
  );

  const stop = async ({ status, reason }) => {
    removeRequestListener();
    const pendingClientsArray = Array.from(pendingClients);
    pendingClients.clear();
    await Promise.all(
      pendingClientsArray.map(({ nodeRequest, nodeResponse }) => {
        return new Promise((resolve) => {
          if (nodeResponse.destroyed) {
            resolve();
            return;
          }
          nodeResponse.once("close", () => {
            resolve();
          });
          if (nodeResponse.headersSent) {
            // a status already sent cannot be replaced: the response is cut
            nodeResponse.destroy();
            return;
          }
          if (nodeRequest.stream) {
            // http2 has no reason phrase, nor a connection header
            nodeResponse.writeHead(status);
          } else {
            nodeResponse.writeHead(status, asReasonPhrase(reason), {
              connection: "close",
            });
          }
          nodeResponse.end();
        });
      }),
    );
  };

  // Resolves once every request got its response, or after that many ms.
  // null when nothing is pending: the caller can go on synchronously.
  const waitForNonePending = (ms) => {
    if (pendingClients.size === 0) {
      return null;
    }
    return new Promise((resolve) => {
      const timeout = setTimeout(resolve, ms);
      onceNonePending = () => {
        clearTimeout(timeout);
        resolve();
      };
    });
  };

  return { stop, waitForNonePending };
};

/**
 * The standard ways to create a Response
 * - new Response(body, init)
 * - Response.json(data, init)
 * Here we need a way to tell: I want to handle websocket
 * to align with the style of new Response and Response.json to make it look as follow:
 * ```js
 * import { WebSocketResponse } from "@jsenv/server"
 * new WebSocketResponse((websocket) => {
 *   // do stuff with the websocket
 * })
 * ```
 *
 * But we don't really need a class so we are just returning a regular object under the hood
 */

/**
 * Return this from a route `fetch` to accept a websocket upgrade on that
 * endpoint.
 *
 * @param {(websocket: import("ws").WebSocket) => void | (() => void)} webSocketHandler
 *   Called with the raw `ws` socket once the upgrade completes. Use
 *   `websocket.on("message", …)` / `websocket.send(…)`. If it returns a
 *   function, that function runs as cleanup when the socket closes. If it
 *   throws, the error is logged and the socket closed with the code 1011.
 * @param {object} [init]
 * @param {number} [init.status=101]
 * @param {string} [init.statusText]
 * @param {object} [init.headers]
 *
 * @example
 * {
 *   endpoint: "GET /chat.websocket",
 *   fetch: () => new WebSocketResponse((websocket) => {
 *     websocket.on("message", (data) => websocket.send(data));
 *     return () => {
 *       // socket closed
 *     };
 *   }),
 * }
 */
class WebSocketResponse {
  constructor(
    webSocketHandler,
    {
      status = 101,
      statusText = status === 101 ? "Switching Protocols" : undefined,
      headers,
    } = {},
  ) {
    const webSocketResponse = {
      status,
      statusText,
      headers,
      body: {
        websocket: webSocketHandler,
      },
    };
    // eslint-disable-next-line no-constructor-return
    return webSocketResponse;
  }
}

const getWebSocketHandler = (responseProperties) => {
  const responseBody = responseProperties.body;
  if (!responseBody) {
    return undefined;
  }
  const webSocketHandler = responseBody.websocket;
  return webSocketHandler;
};

/**
 * https://www.html5rocks.com/en/tutorials/eventsource/basics/
 *
 */


/**
 * Creates a Server-Sent Events controller that manages client connections and event distribution.
 * Supports both SSE (EventSource) and WebSocket connections with automatic event history tracking.
 *
 * @class
 * @param {Object} options - Configuration options for the SSE controller
 * @param {String} [options.logLevel] - Controls logging verbosity ('debug', 'info', 'warn', 'error', etc.)
 * @param {Boolean} [options.keepProcessAlive=false] - If true, the keepalive timer keeps the process alive until `close()`
 * @param {Number} [options.keepaliveDuration=30000] - Milliseconds between keepalive messages to prevent connection timeout
 * @param {Number} [options.retryDuration=1000] - Suggested client reconnection delay in milliseconds
 * @param {Number} [options.historyLength=1000] - Maximum number of events to keep in history for reconnecting clients
 * @param {Number} [options.maxClientAllowed=100] - Maximum number of concurrent client connections allowed
 * @param {Function} [options.computeEventId] - Function to generate event IDs, receives (event, lastEventId) and returns new ID
 * @param {Boolean} [options.welcomeEventEnabled=false] - Whether to send a welcome event to new clients
 * @param {Boolean} [options.welcomeEventPublic=false] - If true, welcome events are broadcast to all clients, not just the new one
 * @param {String} [options.actionOnClientLimitReached='refuse'] - Action when client limit is reached ('refuse' or 'kick-oldest')
 *
 * @returns {Object} SSE controller with the following methods:
 * @returns {Function} .sendEventToAllClients - Sends an event to all connected clients
 * @returns {Function} .fetch - Handles HTTP requests and upgrades them to SSE/WebSocket connections
 * @returns {Function} .getAllEventSince - Retrieves events since a specific ID
 * @returns {Function} .getClientCount - Returns the number of connected clients
 * @returns {Function} .close - Closes all connections and stops the controller
 * @returns {Function} .open - Reopens the controller after closing
 *
 * @example
 * import { ServerEvents } from "@jsenv/server";
 *
 * const serverEvents = new ServerEvents({
 *   welcomeEventEnabled: true,
 *   historyLength: 50
 * });
 *
 * // Send events to all connected clients
 * serverEvents.sendEventToAllClients({
 *   type: "update",
 *   data: JSON.stringify({ timestamp: Date.now() })
 * });
 *
 * // Use in server route
 * {
 *   endpoint: "GET /events",
 *   fetch: (request) => serverEvents.fetch(request)
 * }
 */
class ServerEvents {
  constructor(...args) {
    // eslint-disable-next-line no-constructor-return
    return createServerEvents(...args);
  }
}

/**
 * Creates a minimal Server-Sent Events controller that exposes only the fetch method
 * to handle client connections, keeping other controller methods private.
 *
 * This is useful when you want to provide a minimal API surface and ensure
 * the events can only be pushed through a given function.
 *
 * @class
 * @param {Function} producer - Function called when first client connects
 * @param {Object} [options] - Configuration options for the SSE controller
 * @param {String} [options.logLevel] - Controls logging verbosity ('debug', 'info', 'warn', 'error', etc.)
 * @param {Boolean} [options.keepProcessAlive=false] - If true, the keepalive timer keeps the process alive until `close()`
 * @param {Number} [options.keepaliveDuration=30000] - Milliseconds between keepalive messages to prevent connection timeout
 * @param {Number} [options.retryDuration=1000] - Suggested client reconnection delay in milliseconds
 * @param {Number} [options.historyLength=1000] - Maximum number of events to keep in history for reconnecting clients
 * @param {Number} [options.maxClientAllowed=100] - Maximum number of concurrent client connections allowed
 * @param {Function} [options.computeEventId] - Function to generate event IDs, receives (event, lastEventId) and returns new ID
 * @param {Boolean} [options.welcomeEventEnabled=false] - Whether to send a welcome event to new clients
 * @param {Boolean} [options.welcomeEventPublic=false] - If true, welcome events are broadcast to all clients, not just the new one
 * @param {String} [options.actionOnClientLimitReached='refuse'] - Action when client limit is reached ('refuse' or 'kick-oldest')
 *
 * @returns {Object} An object with only the fetch method to handle client connections
 *
 * @example
 * import { LazyServerEvents } from "@jsenv/server";
 *
 * // Events can only be sent through the producer function
 * const events = new LazyServerEvents((api) => {
 *   console.log("First client connected");
 *
 *   // Setup interval, database watchers, etc.
 *   const interval = setInterval(() => {
 *     api.sendEvent({
 *       type: "tick",
 *       data: new Date().toISOString()
 *     });
 *   }, 1000);
 *
 *   // Return cleanup function that runs when last client disconnects
 *   return () => {
 *     console.log("Last client disconnected");
 *     clearInterval(interval);
 *   };
 * });
 *
 * // Use in server route
 * {
 *   endpoint: "GET /events",
 *   fetch: (request) => events.fetch(request)
 * }
 */
class LazyServerEvents {
  constructor(producer, options = {}) {
    const serverEvents = createServerEvents({
      producer,
      ...options,
    });
    // eslint-disable-next-line no-constructor-return
    return {
      fetch: serverEvents.fetch,
    };
  }
}

const createServerEvents = ({
  producer,
  logLevel,
  // do not keep process alive because of event source, something else must keep it alive
  keepProcessAlive = false,
  keepaliveDuration = 30 * 1000,
  retryDuration = 1 * 1000,
  historyLength = 1 * 1000,
  maxClientAllowed = 100, // max 100 clients accepted
  computeEventId = (event, lastEventId) => lastEventId + 1,
  welcomeEventEnabled = false,
  welcomeEventPublic = false,
  actionOnClientLimitReached = "refuse",
} = {}) => {
  const logger = createLogger({ logLevel });

  // starts closed: open() below installs the keepalive interval
  const serverEventSource = {
    closed: true,
  };
  const clientArray = [];
  const eventHistory = createEventHistory(historyLength);
  // what about previousEventId that keeps growing ?
  // we could add some limit
  // one limit could be that an event older than 24h is deleted
  let previousEventId = 0;
  let interval;
  let producerReturnValue;

  const addClient = (client) => {
    if (clientArray.length === 0) {
      if (typeof producer === "function") {
        producerReturnValue = producer({
          sendEvent: sendEventToAllClients,
        });
      }
    }
    clientArray.push(client);
    logger.debug(
      `A client has joined. Number of client: ${clientArray.length}`,
    );
    if (client.lastKnownId !== undefined) {
      const previousEvents = getAllEventSince(client.lastKnownId);
      const eventMissedCount = previousEvents.length;
      if (eventMissedCount > 0) {
        logger.info(
          `send ${eventMissedCount} event missed by client since event with id "${client.lastKnownId}"`,
        );
        for (const previousEvent of previousEvents) {
          client.sendEvent(previousEvent);
        }
      }
    }
    if (welcomeEventEnabled) {
      const welcomeEvent = {
        retry: retryDuration,
        type: "welcome",
        data: new Date().toLocaleTimeString(),
      };
      addEventToHistory(welcomeEvent);

      // send to everyone
      if (welcomeEventPublic) {
        sendEventToAllClients(welcomeEvent, {
          history: false,
        });
      }
      // send only to this client
      else {
        client.sendEvent(welcomeEvent);
      }
    } else {
      const firstEvent = {
        retry: retryDuration,
        type: "comment",
        data: new Date().toLocaleTimeString(),
      };
      client.sendEvent(firstEvent);
    }
  };
  const removeClient = (client) => {
    const index = clientArray.indexOf(client);
    if (index === -1) {
      return;
    }
    clientArray.splice(index, 1);
    logger.debug(`A client left. Number of client: ${clientArray.length}`);
    if (clientArray.length === 0) {
      if (typeof producerReturnValue === "function") {
        producerReturnValue();
        producerReturnValue = undefined;
      }
    }
  };

  const fetch = (request) => {
    const isWebsocketUpgradeRequest =
      request.headers["upgrade"] === "websocket";
    const isEventSourceRequest = isWebsocketUpgradeRequest
      ? false
      : request.headers["accept"] &&
        request.headers["accept"].includes("text/event-stream");
    if (!isWebsocketUpgradeRequest && !isEventSourceRequest) {
      return {
        status: 400,
        body: "Bad Request, this endpoint only accepts WebSocket or EventSource requests",
      };
    }

    if (clientArray.length >= maxClientAllowed) {
      if (actionOnClientLimitReached === "refuse") {
        return {
          status: 503,
        };
      }
      // "kick-oldest"
      const [oldestClient] = clientArray;
      removeClient(oldestClient);
      oldestClient.close();
    }

    if (serverEventSource.closed) {
      return {
        status: 204,
      };
    }

    const lastKnownId =
      request.headers["last-event-id"] ||
      request.searchParams.get("last-event-id");
    if (isWebsocketUpgradeRequest) {
      return new WebSocketResponse((websocket) => {
        const webSocketClient = {
          type: "websocket",
          lastKnownId,
          request,
          websocket,
          sendEvent: (event) => {
            websocket.send(JSON.stringify(event));
          },
          close: () => {
            websocket.close();
          },
        };
        addClient(webSocketClient);
        return () => {
          removeClient(webSocketClient);
        };
      });
    }
    // event source request
    return {
      status: 200,
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
        "connection": "keep-alive",
      },
      body: createObservable(({ next, complete, addTeardown }) => {
        const client = {
          type: "event_source",
          lastKnownId,
          request,
          sendEvent: (event) => {
            next(stringifySourceEvent(event));
          },
          close: () => {
            complete(); // will terminate the http connection as body ends
          },
        };
        addClient(client);
        addTeardown(() => {
          removeClient(client);
        });
      }),
    };
  };

  const addEventToHistory = (event) => {
    if (typeof event.id === "undefined") {
      event.id = computeEventId(event, previousEventId);
    }
    previousEventId = event.id;
    eventHistory.add(event);
  };

  const sendEventToAllClients = (event, { history = true } = {}) => {
    if (history) {
      addEventToHistory(event);
    }
    logger.debug(
      `send "${event.type}" event to ${clientArray.length} client(s)`,
    );
    for (const client of clientArray) {
      client.sendEvent(event);
    }
  };

  const getAllEventSince = (id) => {
    const events = eventHistory.since(id);
    if (welcomeEventEnabled && !welcomeEventPublic) {
      return events.filter((event) => event.type !== "welcome");
    }
    return events;
  };

  const keepAlive = () => {
    // maybe that, when an event occurs, we can delay the keep alive event
    logger.debug(
      `send keep alive event, number of client listening this event source: ${clientArray.length}`,
    );
    sendEventToAllClients(
      {
        type: "comment",
        data: new Date().toLocaleTimeString(),
      },
      { history: false },
    );
  };

  const open = () => {
    if (!serverEventSource.closed) {
      return;
    }
    interval = setInterval(keepAlive, keepaliveDuration);
    if (!keepProcessAlive) {
      interval.unref();
    }
    serverEventSource.closed = false;
  };

  const close = () => {
    if (serverEventSource.closed) {
      return;
    }
    logger.debug(`closing, number of client : ${clientArray.length}`);
    // removing a client mutates clientArray
    for (const client of [...clientArray]) {
      removeClient(client);
      client.close();
    }
    clearInterval(interval);
    eventHistory.reset();
    serverEventSource.closed = true;
  };

  Object.assign(serverEventSource, {
    // main api:
    // - ability to sendEvent to clients in the room
    // - ability to join the room
    // - ability to leave the room
    sendEventToAllClients,
    fetch,

    // should rarely be necessary, get information about the room
    getAllEventSince,
    getClientCount: () => clientArray.length,

    // should rarely be used
    close,
    open,
  });
  open();
  return serverEventSource;
};

// https://github.com/dmail-old/project/commit/da7d2c88fc8273850812972885d030a22f9d7448
// https://github.com/dmail-old/project/commit/98b3ae6748d461ac4bd9c48944a551b1128f4459
// https://github.com/dmail-old/http-eventsource/blob/master/lib/event-source.js
// http://html5doctor.com/server-sent-events/
const stringifySourceEvent = ({ data, type = "message", id, retry }) => {
  let string = "";

  if (id !== undefined) {
    string += `id:${id}\n`;
  }

  if (retry) {
    string += `retry:${retry}\n`;
  }

  if (type !== "message") {
    string += `event:${type}\n`;
  }

  // a line break ends a field: each line of data is a field of its own, the
  // client joins them back
  for (const line of String(data).split(/\r\n|\r|\n/)) {
    string += `data:${line}\n`;
  }

  return `${string}\n`;
};

const createEventHistory = (limit) => {
  const events = [];

  const add = (data) => {
    events.push(data);
    // Strictly above, not "as many as": shifting at `>= limit` keeps one less
    // than asked for.
    if (events.length > limit) {
      events.shift();
    }
  };

  const since = (id) => {
    const index = events.findIndex((event) => String(event.id) === id);
    return index === -1 ? [] : events.slice(index + 1);
  };

  const reset = () => {
    events.length = 0;
  };

  return { add, since, reset };
};

const serverPluginAutoreloadOnRestart = () => {
  const aliveServerEvents = new LazyServerEvents(() => {});

  return {
    name: "jsenv:autoreload_on_server_restart",

    routes: [
      {
        endpoint: "GET /.internal/alive.websocket",
        description:
          "Client can connect to this websocket endpoint to detect when server connection is lost.",
        declarationSource: import.meta.url,
        /* eslint-disable no-undef */
        clientCodeExample: () => {
          const websocket = new WebSocket(
            "ws://localhost/.internal/alive.websocket",
          );
          websocket.onclose = () => {
            // server connection closed
            window.location.reload();
          };
        },
        fetch: aliveServerEvents.fetch,
      },
      {
        endpoint: "GET /.internal/alive.eventsource",
        description: `Client can connect to this eventsource endpoint to detect when server connection is lost.
This endpoint exists mostly to demo eventsource as there is already the websocket endpoint.`,
        declarationSource: import.meta.url,
        /* eslint-disable no-undef */
        clientCodeExample: async () => {
          const eventSource = new EventSource("/.internal/alive.eventsource");
          eventSource.onerror = () => {
            // server connection closed
            window.location.reload();
          };
        },
        /* eslint-enable no-undef */
        fetch: aliveServerEvents.fetch,
      },
    ],
  };
};

// https://bun.sh/docs/api/cookie

const COOKIE = {
  from: (name, value, options = {}) => {
    return { name, value, options };
  },
  parse: (cookieString) => {
    const parts = cookieString.split("; ");
    const [nameValue, ...attributes] = parts;
    const [name, value] = nameValue.split("=");
    const options = {};
    for (const attr of attributes) {
      const [key, val] = attr.split("=");
      if (key === "expires") {
        options.expires = new Date(val);
        continue;
      }
      if (key === "path") {
        options.path = val;
        continue;
      }
      if (key === "domain") {
        options.domain = val;
        continue;
      }
      if (key === "secure") {
        options.secure = true;
        continue;
      }
      if (key === "httponly") {
        options.httpOnly = true;
        continue;
      }
    }

    return { name, value, options };
  },
  stringify: ({ name, value, options }) => {
    let str = `${name}=${encodeUnsafeChars(value)}`;
    if (options.expires) {
      str += `; Expires=${options.expires.toUTCString()}`;
    }
    if (options.maxAge !== undefined) {
      str += `; Max-Age=${options.maxAge}`;
    }
    if (options.path) {
      str += `; Path=${options.path}`;
    }
    if (options.domain) {
      str += `; Domain=${options.domain}`;
    }
    if (options.sameSite) {
      str += `; SameSite=${options.sameSite}`;
    }
    if (options.secure) {
      str += "; Secure";
    }
    if (options.httpOnly) {
      str += "; HttpOnly";
    }
    return str;
  },
  toSetCookieHeaders: (cookies) => {
    const headers = {};
    for (const cookie of cookies) {
      const value = COOKIE.stringify(cookie);
      if (headers["set-cookie"] === undefined) {
        headers["set-cookie"] = value;
      } else if (Array.isArray(headers["set-cookie"])) {
        headers["set-cookie"].push(value);
      } else {
        headers["set-cookie"] = [headers["set-cookie"], value];
      }
    }
    return headers;
  },
};

// Only what a cookie value cannot hold: ";" would end it, the others make node
// refuse the header. request.cookies decodes them. The rest is left as is, "%"
// included: the value may already be encoded.
const encodeUnsafeChars = (value) => {
  return String(value).replace(/[^\x20-\x3a\x3c-\x7e]+/g, encodeURIComponent);
};

const serverPluginResponseCookies = () => {
  return {
    name: "jsenv:response_cookies",
    augmentRouteFetchSecondArg: (request, fetchSecondArg) => {
      const responseCookies = {
        set: (name, value, options = {}) => {
          fetchSecondArg.injectResponseHeader(
            "set-cookie",
            COOKIE.stringify(COOKIE.from(name, value, options)),
          );
        },
        delete: (name, options = {}) => {
          fetchSecondArg.injectResponseHeader(
            "set-cookie",
            COOKIE.stringify(
              COOKIE.from(name, "", {
                ...options,
                expires: new Date(0),
              }),
            ),
          );
        },
      };

      return { responseCookies };
    },
  };
};

const pickAcceptedContent = ({
  availables,
  accepteds,
  getAcceptanceScore,
}) => {
  let highestScore = -1;
  let availableWithHighestScore = null;
  let availableIndex = 0;
  while (availableIndex < availables.length) {
    const available = availables[availableIndex];
    availableIndex++;

    let acceptedIndex = 0;
    while (acceptedIndex < accepteds.length) {
      const accepted = accepteds[acceptedIndex];
      acceptedIndex++;

      const score = getAcceptanceScore(accepted, available);
      if (score > highestScore) {
        availableWithHighestScore = available;
        highestScore = score;
      }
    }
  }
  return availableWithHighestScore;
};

/**
 * Pick, among the media types the server can produce, the one the request
 * prefers according to its `accept` header (quality values honored, `text/*`
 * style wildcards understood).
 *
 * @param {{ headers: Object }} request - Anything carrying lowercased `headers`.
 * @param {Array<string>} availableContentTypes - In order of server preference: on a tie the first one wins.
 * @returns {string|null} The media type to respond with, `null` when the request
 *   accepts none of them or has no `accept` header.
 */
const pickContentType = (request, availableContentTypes) => {
  const { headers = {} } = request;
  const requestAcceptHeader = headers.accept;
  if (!requestAcceptHeader) {
    return null;
  }

  const contentTypesAccepted = parseAcceptHeader(requestAcceptHeader);
  return pickAcceptedContent({
    accepteds: contentTypesAccepted,
    availables: availableContentTypes,
    getAcceptanceScore: getContentTypeAcceptanceScore,
  });
};

const parseAcceptHeader = (acceptHeader) => {
  const acceptHeaderObject = parseMultipleHeader(acceptHeader, {
    validateProperty: ({ name }) => {
      // read only q, anything else is ignored
      return name === "q";
    },
  });

  const accepts = [];
  Object.keys(acceptHeaderObject).forEach((key) => {
    const { q = 1 } = acceptHeaderObject[key];
    const value = key;
    accepts.push({
      value,
      quality: q,
    });
  });
  accepts.sort((a, b) => {
    return b.quality - a.quality;
  });
  return accepts;
};

const getContentTypeAcceptanceScore = (
  { value, quality },
  availableContentType,
) => {
  const [acceptedType, acceptedSubtype] = decomposeContentType(value);
  const [availableType, availableSubtype] =
    decomposeContentType(availableContentType);

  const typeAccepted = acceptedType === "*" || acceptedType === availableType;
  const subtypeAccepted =
    acceptedSubtype === "*" || acceptedSubtype === availableSubtype;

  if (typeAccepted && subtypeAccepted) {
    return quality;
  }
  return -1;
};

const decomposeContentType = (fullType) => {
  const [type, subtype] = fullType.split("/");
  return [type, subtype];
};

const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escapeHtml = (value) => {
  return String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
};

const replacePlaceholdersInHtml = (html, replacers) => {
  return html.replace(/\$\{(\w+)\}/g, (match, name) => {
    const replacer = replacers[name];
    if (replacer === undefined) {
      return match;
    }
    if (typeof replacer === "function") {
      return replacer();
    }
    return replacer;
  });
};

const clientErrorHtmlTemplateFileUrl = import.meta.resolve("./client/default_body_4xx_5xx/4xx.html");
let clientErrorHtmlTemplate;
const readClientErrorHtmlTemplate = () => {
  if (clientErrorHtmlTemplate === undefined) {
    clientErrorHtmlTemplate = readFileSync(
      new URL(clientErrorHtmlTemplateFileUrl),
      "utf8",
    );
  }
  return clientErrorHtmlTemplate;
};

const serverPluginDefaultBody4xx5xx = () => {
  return {
    name: "jsenv:default_body_4xx_5xx",

    injectResponseProperties: (request, responseProperties) => {
      if (responseProperties.body !== undefined) {
        return null;
      }
      if (responseProperties.status >= 400 && responseProperties.status < 600) {
        return generateBadStatusResponse(request, responseProperties);
      }
      return null;
    },
  };
};

const generateBadStatusResponse = (
  request,
  { status, statusText, statusMessage },
) => {
  statusText = asReasonPhrase(statusText || STATUS_CODES[status] || "");
  const contentTypeNegotiated = pickContentType(request, [
    "text/html",
    "text/plain",
    "application/json",
  ]);
  if (contentTypeNegotiated === "text/html") {
    const html = replacePlaceholdersInHtml(readClientErrorHtmlTemplate(), {
      status,
      statusText: escapeHtml(statusText),
      statusMessage: statusMessage ? statusMessageToHtml(statusMessage) : "",
    });
    return new Response(html, {
      headers: { "content-type": "text/html" },
      status,
      statusText,
    });
  }
  if (contentTypeNegotiated === "text/plain") {
    return new Response(statusMessage, {
      status,
      statusText,
    });
  }
  return Response.json(
    { statusMessage },
    {
      status,
      statusText,
    },
  );
};

// A status message echoes the request (its url for instance): it is escaped
// before urls and resources are turned into links.
const statusMessageToHtml = (statusMessage) => {
  let html = escapeHtml(statusMessage);
  html = html.replace(/https?:\/\/\S+/g, (url) => {
    return `<a href="${url}">${url}</a>`;
  });
  html = html.replace(/(^|\s)(\/\S+)/g, (match, startOrSpace, resource) => {
    let end = "";
    if (resource[resource.length - 1] === ".") {
      resource = resource.slice(0, -1);
      end = ".";
    }
    return `${startOrSpace}<a href="${resource}">${resource}</a>${end}`;
  });
  html = html.replace(/\r\n|\r|\n/g, "<br />");
  return html;
};

const jsenvServerRootDirectoryUrl = import.meta.resolve("./");

const serverPluginInternalClientFiles = () => {
  return {
    name: "jsenv:internal_client_files",

    routes: [
      {
        endpoint: "GET /@jsenv/server/*",
        description: "Serve @jsenv/server internal files.",
        availableMediaTypes: ["text/javascript"],
        declarationSource: import.meta.url,
        fetch: (request) => {
          const path = request.params[0];
          const jsenvServerClientFileUrl = new URL(
            `./${path}`,
            jsenvServerRootDirectoryUrl,
          );
          const fileContent = readFileSync(jsenvServerClientFileUrl, "utf8");
          return new Response(fileContent, {
            headers: {
              "content-type": CONTENT_TYPE.fromUrlExtension(
                jsenvServerClientFileUrl,
              ),
            },
          });
        },
      },
    ],
  };
};

const pathnameToExtension = (pathname) => {
  const slashLastIndex = pathname.lastIndexOf("/");
  const filename =
    slashLastIndex === -1 ? pathname : pathname.slice(slashLastIndex + 1);
  if (filename.match(/@([0-9])+(\.[0-9]+)?(\.[0-9]+)?$/)) {
    return "";
  }
  const dotLastIndex = filename.lastIndexOf(".");
  if (dotLastIndex === -1) {
    return "";
  }
  // if (dotLastIndex === pathname.length - 1) return ""
  const extension = filename.slice(dotLastIndex);
  return extension;
};

const resourceToParts = (resource) => {
  const searchSeparatorIndex = resource.indexOf("?");
  if (searchSeparatorIndex === -1) {
    const hashSeparatorIndex = resource.indexOf("#");
    if (hashSeparatorIndex === -1) {
      return [resource, "", ""];
    }
    const beforeHashSeparator = resource.slice(0, hashSeparatorIndex);
    const afterHashSeparator = resource.slice(hashSeparatorIndex + 1);
    return [beforeHashSeparator, "", afterHashSeparator];
  }
  const beforeSearchSeparator = resource.slice(0, searchSeparatorIndex);
  const afterSearchSeparator = resource.slice(searchSeparatorIndex + 1);
  const hashSeparatorIndex = afterSearchSeparator.indexOf("#");
  if (hashSeparatorIndex === -1) {
    return [beforeSearchSeparator, afterSearchSeparator, ""];
  }
  const afterSearchSeparatorAndBeforeHashSeparator = afterSearchSeparator.slice(
    0,
    hashSeparatorIndex,
  );
  const afterHashSeparator = afterSearchSeparator.slice(hashSeparatorIndex + 1);
  return [
    beforeSearchSeparator,
    afterSearchSeparatorAndBeforeHashSeparator,
    afterHashSeparator,
  ];
};

const resourceToPathname = (resource) => {
  const searchSeparatorIndex = resource.indexOf("?");
  if (searchSeparatorIndex > -1) {
    return resource.slice(0, searchSeparatorIndex);
  }
  const hashIndex = resource.indexOf("#");
  if (hashIndex > -1) {
    return resource.slice(0, hashIndex);
  }
  return resource;
};

const resourceToExtension = (resource) => {
  const pathname = resourceToPathname(resource);
  return pathnameToExtension(pathname);
};

const urlToScheme = (url) => {
  const urlString = String(url);
  const colonIndex = urlString.indexOf(":");
  if (colonIndex === -1) {
    return "";
  }

  const scheme = urlString.slice(0, colonIndex);
  return scheme;
};

const urlToResource = (url) => {
  const scheme = urlToScheme(url);

  if (scheme === "file") {
    const urlAsStringWithoutFileProtocol = String(url).slice("file://".length);
    return urlAsStringWithoutFileProtocol;
  }

  if (scheme === "https" || scheme === "http") {
    // remove origin
    const afterProtocol = String(url).slice(scheme.length + "://".length);
    const pathnameSlashIndex = afterProtocol.indexOf("/", "://".length);
    const urlAsStringWithoutOrigin = afterProtocol.slice(pathnameSlashIndex);
    return urlAsStringWithoutOrigin;
  }

  const urlAsStringWithoutProtocol = String(url).slice(scheme.length + 1);
  return urlAsStringWithoutProtocol;
};

const urlToPathname = (url) => {
  const resource = urlToResource(url);
  const pathname = resourceToPathname(resource);
  return pathname;
};

const urlToExtension = (url) => {
  const pathname = urlToPathname(url);
  return pathnameToExtension(pathname);
};

const getCommonPathname = (pathname, otherPathname) => {
  if (pathname === otherPathname) {
    return pathname;
  }
  let commonPart = "";
  let commonPathname = "";
  let i = 0;
  const length = pathname.length;
  const otherLength = otherPathname.length;
  while (i < length) {
    const char = pathname.charAt(i);
    const otherChar = otherPathname.charAt(i);
    i++;
    if (char === otherChar) {
      if (char === "/") {
        commonPart += "/";
        commonPathname += commonPart;
        commonPart = "";
      } else {
        commonPart += char;
      }
    } else {
      if (char === "/" && i - 1 === otherLength) {
        commonPart += "/";
        commonPathname += commonPart;
      }
      return commonPathname;
    }
  }
  if (length === otherLength) {
    commonPathname += commonPart;
  } else if (otherPathname.charAt(i) === "/") {
    commonPathname += commonPart;
  }
  return commonPathname;
};

const urlToRelativeUrl = (
  url,
  baseUrl,
  { preferRelativeNotation } = {},
) => {
  const urlObject = new URL(url);
  const baseUrlObject = new URL(baseUrl);

  if (urlObject.protocol !== baseUrlObject.protocol) {
    const urlAsString = String(url);
    return urlAsString;
  }

  if (
    urlObject.username !== baseUrlObject.username ||
    urlObject.password !== baseUrlObject.password ||
    urlObject.host !== baseUrlObject.host
  ) {
    const afterUrlScheme = String(url).slice(urlObject.protocol.length);
    return afterUrlScheme;
  }

  const { pathname, hash, search } = urlObject;
  if (pathname === "/") {
    const baseUrlResourceWithoutLeadingSlash = baseUrlObject.pathname.slice(1);
    return baseUrlResourceWithoutLeadingSlash;
  }

  const basePathname = baseUrlObject.pathname;
  const commonPathname = getCommonPathname(pathname, basePathname);
  if (!commonPathname) {
    const urlAsString = String(url);
    return urlAsString;
  }
  const specificPathname = pathname.slice(commonPathname.length);
  const baseSpecificPathname = basePathname.slice(commonPathname.length);
  if (baseSpecificPathname.includes("/")) {
    const baseSpecificParentPathname =
      pathnameToParentPathname(baseSpecificPathname);
    const relativeDirectoriesNotation = baseSpecificParentPathname.replace(
      /.*?\//g,
      "../",
    );
    const relativeUrl = `${relativeDirectoriesNotation}${specificPathname}${search}${hash}`;
    return relativeUrl;
  }

  const relativeUrl = `${specificPathname}${search}${hash}`;
  return preferRelativeNotation ? `./${relativeUrl}` : relativeUrl;
};

const pathnameToParentPathname = (pathname) => {
  const slashLastIndex = pathname.lastIndexOf("/");
  if (slashLastIndex === -1) {
    return "/";
  }
  return pathname.slice(0, slashLastIndex + 1);
};

const urlIsOrIsInsideOf = (url, otherUrl) => {
  const urlObject = new URL(url);
  const otherUrlObject = new URL(otherUrl);

  if (urlObject.origin !== otherUrlObject.origin) {
    return false;
  }

  const urlPathname = urlObject.pathname;
  const otherUrlPathname = otherUrlObject.pathname;
  if (urlPathname === otherUrlPathname) {
    return true;
  }

  const isInside = urlPathname.startsWith(otherUrlPathname);
  return isInside;
};

const urlToFileSystemPath = (url) => {
  const urlObject = new URL(url);
  let { origin, pathname, hash } = urlObject;
  if (urlObject.protocol === "file:") {
    origin = "file://";
  }
  pathname = pathname
    .split("/")
    .map((part) => {
      return part.replace(/%(?![0-9A-F][0-9A-F])/g, "%25");
    })
    .join("/");
  if (hash) {
    pathname += `%23${encodeURIComponent(hash.slice(1))}`;
  }
  const urlString = `${origin}${pathname}`;
  const fileSystemPath = fileURLToPath(urlString);
  if (fileSystemPath[fileSystemPath.length - 1] === "/") {
    // remove trailing / so that nodejs path becomes predictable otherwise it logs
    // the trailing slash on linux but does not on windows
    return fileSystemPath.slice(0, -1);
  }
  return fileSystemPath;
};

const serverPluginOpenFile = () => {
  return {
    name: "jsenv:open_file",
    routes: [
      {
        endpoint: "GET /.internal/open_file/*",
        description: "Can be used to open a given file in your editor.",
        declarationSource: import.meta.url,
        fetch: async (request) => {
          const file = request.params[0];
          if (!file) {
            return {
              status: 400,
              body: "Missing file in url",
            };
          }
          let fileUrl;
          try {
            fileUrl = new URL(file);
          } catch {
            return {
              status: 400,
              body: `"${file}" is not a file url`,
            };
          }
          const filePath = urlToFileSystemPath(fileUrl);
          const { default: launchEditor } = await import("launch-editor");
          launchEditor(filePath, () => {
            // ignore error for now
          });
          return {
            status: 200,
            headers: {
              "cache-control": "no-store",
            },
          };
        },
      },
    ],
  };
};

const routeInspectorHtmlFileUrl = import.meta
  .resolve("./client/route_inspector/route_inspector.html");
let routeInspectorHtml;
const readRouteInspectorHtml = () => {
  if (routeInspectorHtml === undefined) {
    routeInspectorHtml = readFileSync(
      new URL(routeInspectorHtmlFileUrl),
      "utf8",
    );
  }
  return routeInspectorHtml;
};

const serverPluginRouteInspector = ({ canExposeSensitiveData }) => {
  return {
    name: "jsenv:route_inspector",
    routes: [
      {
        endpoint: "GET /.internal/route_inspector",
        description:
          "Explore the routes available on this server using a web interface.",
        availableMediaTypes: ["text/html"],
        declarationSource: import.meta.url,
        fetch: () => {
          return new Response(readRouteInspectorHtml(), {
            headers: { "content-type": "text/html" },
          });
        },
      },
      {
        endpoint: "GET /.internal/routes.json",
        availableMediaTypes: ["application/json"],
        description: "Get the routes available on this server in JSON.",
        declarationSource: import.meta.url,
        fetch: async (request, helpers) => {
          const routeJSON = await helpers.router.inspect({
            canExposeSensitiveData,
            fetchSecondArg: helpers,
          });
          return Response.json(routeJSON);
        },
      },
    ],
  };
};

// createPluginsController manages an ordered list of plugins.
// "plugins" is a generic term: it can refer to jsenv core plugins,
// server plugins, or any extensibility mechanism using the same pattern.
const createPluginsController = async ({
  plugins,
  pluginDescription = {},
  filterPlugin,
  getInitPluginArgs,
  getHookFunction = defaultGetHookFunction,
  getTimingKey = defaultGetTimingKey,
  getEffectArgs = defaultGetEffectArgs,
  meta = {},
}) => {
  const { name: pluginName = "plugin", properties = {} } = pluginDescription;

  const hookSetMap = new Map();

  const addHook = (hook) => {
    let hookSet = hookSetMap.get(hook.name);
    if (!hookSet) {
      hookSet = new Set();
      hookSetMap.set(hook.name, hookSet);
    }
    hookSet.add(hook);
  };

  const addPluginToHookSetMap = (plugin) => {
    for (const key of Object.keys(plugin)) {
      if (
        key === "name" ||
        key === "init" ||
        key === "destroy" ||
        key === "meta" ||
        key === "effect"
      ) {
        continue;
      }
      const propDef = properties[key];
      if (propDef === undefined) {
        console.warn(
          `Unexpected "${key}" property on "${plugin.name}" ${pluginName}`,
        );
        continue;
      }
      if (propDef.type !== "hook") {
        // non-hook key, silently skip
        continue;
      }
      const hookValue = plugin[key];
      if (!hookValue) {
        continue;
      }
      addHook({
        plugin,
        name: key,
        value: hookValue,
      });
    }
  };

  const activatePlugin = (plugin) => {
    if (plugin.meta) {
      const pluginMeta = plugin.meta;
      if (typeof pluginMeta !== "object" || pluginMeta === null) {
        console.warn(`${pluginName}.meta must be an object, got ${pluginMeta}`);
      } else {
        Object.assign(meta, pluginMeta);
        Object.freeze(pluginMeta);
      }
    }
    addPluginToHookSetMap(plugin);
  };

  // What "init" and "effect" return belongs to this controller, not to the
  // plugin: the same plugin object can be given to several controllers (the
  // jsenv dev server has one per browser), each has its own cleanup to do.
  const cleanupsByPlugin = new Map();
  const addCleanup = (plugin, cleanup) => {
    const cleanups = cleanupsByPlugin.get(plugin);
    if (cleanups) {
      cleanups.push(cleanup);
    } else {
      cleanupsByPlugin.set(plugin, [cleanup]);
    }
  };
  const callCleanups = async (plugin) => {
    const cleanups = cleanupsByPlugin.get(plugin);
    if (!cleanups) {
      return;
    }
    cleanupsByPlugin.delete(plugin);
    for (const cleanup of cleanups) {
      await cleanup();
    }
  };

  const pluginCandidates = plugins.flat(Infinity);
  const activePlugins = [];
  const pluginsWithEffect = [];

  for (const pluginCandidate of pluginCandidates) {
    if (filterPlugin && !filterPlugin(pluginCandidate)) {
      pluginCandidate.destroy?.();
      continue;
    }
    const active = await callInitOnPlugin(pluginCandidate, {
      getInitPluginArgs,
      addCleanup,
    });
    if (!active) {
      pluginCandidate.destroy?.();
      continue;
    }
    if (pluginCandidate.effect) {
      pluginsWithEffect.push(pluginCandidate);
    } else {
      activePlugins.push(pluginCandidate);
    }
  }

  for (const pluginWithEffect of pluginsWithEffect) {
    const effectArgs = getEffectArgs({ otherPlugins: activePlugins });
    const returnValue = pluginWithEffect.effect(...effectArgs);
    if (!returnValue) {
      await callCleanups(pluginWithEffect);
      continue;
    }
    activePlugins.push(pluginWithEffect);
    if (typeof returnValue === "function") {
      addCleanup(pluginWithEffect, returnValue);
    }
  }

  // Preserve original declaration order
  activePlugins.sort(
    (a, b) => pluginCandidates.indexOf(a) - pluginCandidates.indexOf(b),
  );

  for (const activePlugin of activePlugins) {
    activatePlugin(activePlugin);
  }

  const assertAndNormalizeReturnValue = (valueReturned, info, { hook }) => {
    if (valueReturned === null || valueReturned === undefined) {
      // all hooks are allowed to return null/undefined as a signal of "I don't do anything"
      return valueReturned;
    }
    const propDef = properties[hook.name];
    if (!propDef || !propDef.assertAndNormalize) {
      return valueReturned;
    }
    const assertAndNormalizeResult = propDef.assertAndNormalize(
      valueReturned,
      info,
      { hook },
    );
    return assertAndNormalizeResult;
  };

  let lastPluginUsed = null;
  let currentPlugin = null;
  let currentHookName = null;

  const callHook = (hook, info, secondArg) => {
    const hookFn = getHookFunction(hook, info);
    if (!hookFn) {
      return null;
    }
    lastPluginUsed = hook.plugin;
    currentPlugin = hook.plugin;
    currentHookName = hook.name;
    let startTimestamp;
    if (info && info.timing) {
      startTimestamp = performance$1.now();
    }
    let valueReturned = hookFn(info, secondArg);
    if (startTimestamp !== undefined) {
      info.timing[getTimingKey(hook)] = performance$1.now() - startTimestamp;
    }
    valueReturned = assertAndNormalizeReturnValue(valueReturned, info, {
      hook,
    });
    currentPlugin = null;
    currentHookName = null;
    return valueReturned;
  };
  const callAsyncHook = async (hook, info, secondArg) => {
    const hookFn = getHookFunction(hook, info);
    if (!hookFn) {
      return null;
    }
    lastPluginUsed = hook.plugin;
    currentPlugin = hook.plugin;
    currentHookName = hook.name;
    let startTimestamp;
    if (info && info.timing) {
      startTimestamp = performance$1.now();
    }
    let valueReturned = await hookFn(info, secondArg);
    if (startTimestamp !== undefined) {
      info.timing[getTimingKey(hook)] = performance$1.now() - startTimestamp;
    }
    valueReturned = assertAndNormalizeReturnValue(valueReturned, info, {
      hook,
    });
    currentPlugin = null;
    currentHookName = null;
    return valueReturned;
  };
  // callHooks(hookName, info, callback)
  // callHooks(hookName, info, secondArg, callback)
  const callHooks = (hookName, info, secondArgOrCallback, callback) => {
    const hookSet = hookSetMap.get(hookName);
    if (!hookSet) {
      return;
    }
    let secondArg;
    if (typeof secondArgOrCallback === "function") {
      callback = secondArgOrCallback;
      secondArg = undefined;
    } else {
      secondArg = secondArgOrCallback;
    }
    const setHookParams = (firstArg = info) => {
      info = firstArg;
    };
    for (const hook of hookSet) {
      const returnValue = callHook(hook, info, secondArg);
      if (returnValue && callback) {
        callback(returnValue, hook.plugin, setHookParams);
      }
    }
  };
  // callAsyncHooks(hookName, info, callback)
  // callAsyncHooks(hookName, info, secondArg, callback)
  const callAsyncHooks = async (
    hookName,
    info,
    secondArgOrCallback,
    callback,
  ) => {
    const hookSet = hookSetMap.get(hookName);
    if (!hookSet) {
      return;
    }
    let secondArg;
    if (typeof secondArgOrCallback === "function") {
      callback = secondArgOrCallback;
      secondArg = undefined;
    } else {
      secondArg = secondArgOrCallback;
    }
    for (const hook of hookSet) {
      const returnValue = await callAsyncHook(hook, info, secondArg);
      if (returnValue && callback) {
        await callback(returnValue, hook.plugin);
      }
    }
  };
  // callHooksUntil(hookName, info)
  // callHooksUntil(hookName, info, secondArg)
  // callHooksUntil(hookName, info, secondArg, until)
  const callHooksUntil = (hookName, info, secondArgOrUntil, until) => {
    const hookSet = hookSetMap.get(hookName);
    if (!hookSet) {
      return null;
    }
    let secondArg;
    if (typeof secondArgOrUntil === "function") {
      until = secondArgOrUntil;
      secondArg = undefined;
    } else {
      secondArg = secondArgOrUntil;
    }
    for (const hook of hookSet) {
      const returnValue = callHook(hook, info, secondArg);
      if (until) {
        const untilValue = until(returnValue);
        if (untilValue) {
          return untilValue;
        }
      } else if (returnValue) {
        return returnValue;
      }
    }
    return null;
  };
  // callAsyncHooksUntil(hookName, info)
  // callAsyncHooksUntil(hookName, info, secondArg)
  const callAsyncHooksUntil = async (hookName, info, secondArg) => {
    const hookSet = hookSetMap.get(hookName);
    if (!hookSet) {
      return null;
    }
    if (hookSet.size === 0) {
      return null;
    }
    const iterator = hookSet.values()[Symbol.iterator]();
    let result;
    const visit = async () => {
      const { done, value: hook } = iterator.next();
      if (done) {
        return;
      }
      const returnValue = await callAsyncHook(hook, info, secondArg);
      if (returnValue) {
        result = returnValue;
        return;
      }
      await visit();
    };
    await visit();
    return result;
  };

  return {
    activePlugins,

    callHook,
    callAsyncHook,
    callHooks,
    callHooksUntil,
    callAsyncHooks,
    callAsyncHooksUntil,
    // callAsyncHooksWhile(hookName, info, callback)
    // Calls hooks one by one, passing each return value to callback.
    // Stops as soon as callback returns false.
    callAsyncHooksWhile: async (hookName, info, callback) => {
      const hookSet = hookSetMap.get(hookName);
      if (!hookSet) {
        return;
      }
      for (const hook of hookSet) {
        const returnValue = await callAsyncHook(hook, info);
        const shouldContinue = await callback(returnValue);
        if (!shouldContinue) {
          return;
        }
      }
    },

    // createAsyncHookIterator(hookName, info)
    // Returns an async function that calls the next hook on each invocation.
    // Returns { done: true } when all hooks have been called.
    // Allows callers to maintain a shared cursor across multiple consumers.
    createAsyncHookIterator: (hookName, info) => {
      const hookSet = hookSetMap.get(hookName);
      if (!hookSet) {
        return async () => ({ done: true, value: undefined });
      }
      const iterator = hookSet.values();
      return async () => {
        const { done, value: hook } = iterator.next();
        if (done) {
          return { done: true, value: undefined };
        }
        const value = await callAsyncHook(hook, info);
        return { done: false, value };
      };
    },

    getPluginMeta: (pluginName) => meta[pluginName],
    getMeta: () => meta,
    getLastPluginUsed: () => lastPluginUsed,
    getCurrentPlugin: () => currentPlugin,
    getCurrentHookName: () => currentHookName,
    destroyAllPlugins: async () => {
      for (const plugin of activePlugins) {
        await callCleanups(plugin);
        if (plugin.destroy) {
          await plugin.destroy();
        }
      }
    },
  };
};

const callInitOnPlugin = async (plugin, { getInitPluginArgs, addCleanup }) => {
  const { init } = plugin;
  if (!init) {
    return true;
  }
  const initArgs = getInitPluginArgs ? getInitPluginArgs(plugin) : [];
  const initReturnValue = await init(...initArgs);
  if (initReturnValue === false) {
    return false;
  }
  if (typeof initReturnValue === "function") {
    addCleanup(plugin, initReturnValue);
  }
  return true;
};

const defaultGetTimingKey = (hook) =>
  `${hook.name}-${hook.plugin.name.replace("jsenv:", "")}`;
const defaultGetEffectArgs = ({ otherPlugins }) => [{ otherPlugins }];

// By default, hook values can be a function or an object keyed by info.type.
// When an object, the hook for the matching type (or "*") is used.
const defaultGetHookFunction = (hook, info = {}) => {
  const hookValue = hook.value;
  if (typeof hookValue === "object") {
    const hookForType = hookValue[info.type] || hookValue["*"];
    if (!hookForType) {
      return null;
    }
    return hookForType;
  }
  return hookValue;
};

// The hooks a server plugin can implement, in the order they run for a
// request. See docs/plugins.md for what each one is meant for.
const SERVER_PLUGIN_PROPERTIES = {
  // ({ port }) once the server listens
  serverListening: { type: "hook" },
  // (request) => { resource | pathname, ...requestProperties } | null
  redirectRequest: { type: "hook" },
  // async (request, helpers) => { ...helpersToAdd } | null
  augmentRouteFetchSecondArg: { type: "hook" },
  // async (request) => ["permission", ...] | null, called lazily and at most
  // once per request when a route declares permissions
  grantPermissions: { type: "hook" },
  // async (error, { request }) => response | null
  handleError: { type: "hook" },
  // (request, response) => responseToCompose | null
  injectResponseProperties: { type: "hook" },
  // (request, { response, warn }) to look at the final response before it is sent
  inspectResponse: { type: "hook" },
  // ({ reason }) once the server is stopped
  serverStopped: { type: "hook" },
  // route descriptors, appended after the routes given to startServer
  routes: {},
};

const createServerPluginsController = async (serverPlugins) => {
  const serverPluginsController = await createPluginsController({
    plugins: serverPlugins,
    pluginDescription: {
      name: "server plugin",
      properties: SERVER_PLUGIN_PROPERTIES,
    },
  });
  return serverPluginsController;
};

const permissionsSatisfy = (permissionsSet, permissionsRequired) => {
  for (const permission of permissionsRequired) {
    if (!permissionsSet.has(permission)) {
      return false;
    }
  }
  return true;
};

// Both helpers share one cursor over the "grantPermissions" hooks so that each
// plugin runs at most once per request: hasPermissions stops as soon as the
// required permissions are all granted, getAllPermissions drains the plugins
// left.
const createPermissionHelpers = (serverPluginsController, request) => {
  const permissionsSet = new Set();
  const nextPermissionsHook = serverPluginsController.createAsyncHookIterator(
    "grantPermissions",
    request,
  );
  const drainPermissionsUntil = async (permissionsRequired) => {
    for (;;) {
      if (
        permissionsRequired !== undefined &&
        permissionsSatisfy(permissionsSet, permissionsRequired)
      ) {
        return true;
      }
      const { done, value } = await nextPermissionsHook();
      if (done) {
        break;
      }
      if (Array.isArray(value)) {
        for (const permission of value) {
          permissionsSet.add(permission);
        }
      }
    }
    return false;
  };

  const getAllPermissions = async () => {
    await drainPermissionsUntil(undefined);
    return permissionsSet;
  };
  const hasPermissions = async (permissionsRequired) => {
    if (permissionsRequired.length === 0) {
      return true;
    }
    return drainPermissionsUntil(permissionsRequired);
  };
  return { getAllPermissions, hasPermissions };
};

// This file is used just for test and internal tests
// so super-linear-backtracking is ok
// and I don't know how to update the regexes to prevent this
/* eslint-disable regexp/no-super-linear-backtracking */

const parseFunction = (fn) => {
  const string = fn.toString();
  for (const candidate of CANDIDATES) {
    const returnValue = candidate(string, fn);
    if (returnValue) {
      return returnValue;
    }
  }
  return {
    type: "unknwon",
    name: "",
    argsSource: "()",
    body: removeRootIndentation(string),
  };
};

const CANDIDATES = [
  (fnString, fn) => {
    const ARROW_FUNCTION_BODY_REGEX =
      /^(?:async\s*)?(\([\s\S]*?\))\s*=>\s*\{([\s\S]*)\}$/;
    const match = fnString.match(ARROW_FUNCTION_BODY_REGEX);
    if (match) {
      return {
        type: "arrow",
        name: fn.name,
        argsSource: normalizeArgsSource(match[1]),
        body: removeRootIndentation(match[2]),
      };
    }
    return null;
  },
  (fnString, fn) => {
    const ARROW_FUNCTION_SHORTHAND_BODY_REGEX =
      /^(\([\s\S]*?\))\s*=>([\s\S]*)$/;
    const match = fnString.match(ARROW_FUNCTION_SHORTHAND_BODY_REGEX);
    if (match) {
      return {
        type: "arrow",
        name: fn.name,
        argsSource: normalizeArgsSource(match[1]),
        body: removeRootIndentation(match[2]),
      };
    }
    return null;
  },
  (fnString) => {
    const FUNCTION_BODY_REGEX =
      /^function\s*(\S*)\s*(\([\s\S]*?\))\s*\{([\s\S]*)\}$/;
    const match = fnString.match(FUNCTION_BODY_REGEX);
    if (match) {
      return {
        type: "classic",
        name: match[1],
        argsSource: normalizeArgsSource(match[2]),
        body: removeRootIndentation(match[3]),
      };
    }
    return null;
  },
  (fnString) => {
    const GETTER_SETTER_FUNCTION_BODY_REGEX =
      /^[gs]et\s*(\S*)\s*(\([\s\S]*?\))\s*\{([\s\S]*)\}$/;
    const match = fnString.match(GETTER_SETTER_FUNCTION_BODY_REGEX);
    if (match) {
      return {
        type: fnString.startsWith("get") ? "getter" : "setter",
        name: match[1],
        argsSource: normalizeArgsSource(match[2]),
        body: removeRootIndentation(match[3]),
      };
    }
    return null;
  },
];
// function with default params not supported and fallback to "()"
const normalizeArgsSource = (argsSource) => {
  if (argsSource.indexOf("(", 1)) {
    return "()";
  }
  return argsSource;
};

const removeRootIndentation = (text) => {
  const lines = text.split(/\r?\n/);
  let result = ``;
  let i = 0;

  let charsToRemove = 0;
  while (i < lines.length) {
    const line = lines[i];
    const isFirstLine = i === 0;
    const isLastLine = i === lines.length - 1;
    const isRootLine = lines[0] === "" ? i === 1 : isFirstLine;
    i++;
    if (isFirstLine && line === "") {
      // remove first line when empty
      continue;
    }
    let lineShortened = "";
    let j = 0;
    let searchIndentChar = true;
    while (j < line.length) {
      const char = line[j];
      j++;
      if (searchIndentChar && (char === " " || char === "\t")) {
        if (isRootLine) {
          charsToRemove++;
          continue;
        }
        if (j <= charsToRemove) {
          continue;
        }
      }
      searchIndentChar = false;
      lineShortened += char;
    }
    if (isLastLine && lineShortened === "") {
      // remove last line when empty
      continue;
    }
    result += isRootLine ? `${lineShortened}` : `\n${lineShortened}`;
  }
  return result;
};

const getParentDirectoryUrl = (url) => {
  if (url.startsWith("file://")) {
    // With node.js new URL('../', 'file:///C:/').href
    // returns "file:///C:/" instead of "file:///"
    const resource = url.slice("file://".length);
    const slashLastIndex = resource.lastIndexOf("/");
    if (slashLastIndex === -1) {
      return url;
    }
    const lastCharIndex = resource.length - 1;
    if (slashLastIndex === lastCharIndex) {
      const slashBeforeLastIndex = resource.lastIndexOf(
        "/",
        slashLastIndex - 1,
      );
      if (slashBeforeLastIndex === -1) {
        return url;
      }
      return `file://${resource.slice(0, slashBeforeLastIndex + 1)}`;
    }
    return `file://${resource.slice(0, slashLastIndex + 1)}`;
  }
  return new URL(url.endsWith("/") ? "../" : "./", url).href;
};

const findSelfOrAncestorDirectoryUrl = (url, callback) => {
  url = String(url);
  if (!url.endsWith("/")) {
    url = new URL("./", url).href;
  }
  while (url !== "file:///") {
    if (callback(url)) {
      return url;
    }
    url = getParentDirectoryUrl(url);
  }
  return null;
};

const lookupPackageDirectory = (currentUrl) => {
  return findSelfOrAncestorDirectoryUrl(currentUrl, (ancestorDirectoryUrl) => {
    const potentialPackageJsonFileUrl = `${ancestorDirectoryUrl}package.json`;
    return existsSync(new URL(potentialPackageJsonFileUrl));
  });
};

/*
 * Link to things doing pattern matching:
 * https://git-scm.com/docs/gitignore
 * https://github.com/kaelzhang/node-ignore
 */

/** @module jsenv_url_meta **/
/**
 * An object representing the result of applying a pattern to an url
 * @typedef {Object} MatchResult
 * @property {boolean} matched Indicates if url matched pattern
 * @property {number} patternIndex Index where pattern stopped matching url, otherwise pattern.length
 * @property {number} urlIndex Index where url stopped matching pattern, otherwise url.length
 * @property {Array} matchGroups Array of strings captured during pattern matching
 */

/**
 * Apply a pattern to an url
 * @param {Object} applyPatternMatchingParams
 * @param {string} applyPatternMatchingParams.pattern "*", "**" and trailing slash have special meaning
 * @param {string} applyPatternMatchingParams.url a string representing an url
 * @return {MatchResult}
 */
const applyPattern = ({ url, pattern }) => {
  const { matched, patternIndex, index, groups } = applyMatching(pattern, url);
  const matchGroups = [];
  let groupIndex = 0;
  for (const group of groups) {
    if (group.name) {
      matchGroups[group.name] = group.string;
    } else {
      matchGroups[groupIndex] = group.string;
      groupIndex++;
    }
  }
  return {
    matched,
    patternIndex,
    urlIndex: index,
    matchGroups,
  };
};

/**
 * Core pattern matching function that processes patterns against strings
 * @param {string} pattern - The pattern with special syntax (*,**,/) to match against
 * @param {string} string - The string to test against the pattern
 * @returns {Object} Result containing match status and capture groups
 * @private
 */
const applyMatching = (pattern, string) => {
  const groups = [];
  let patternIndex = 0;
  let index = 0;
  let remainingPattern = pattern;
  let remainingString = string;
  let restoreIndexes = true;

  const consumePattern = (count) => {
    const subpattern = remainingPattern.slice(0, count);
    remainingPattern = remainingPattern.slice(count);
    patternIndex += count;
    return subpattern;
  };
  const consumeString = (count) => {
    const substring = remainingString.slice(0, count);
    remainingString = remainingString.slice(count);
    index += count;
    return substring;
  };
  const consumeRemainingString = () => {
    return consumeString(remainingString.length);
  };

  const matchOne = () => {
    // pattern consumed
    if (remainingPattern === "") {
      if (remainingString === "") {
        return true; // string fully matched pattern
      }
      if (remainingString[0] === "?") {
        // match search params
        consumeRemainingString();
        return true;
      }
      return false; // fails because string longer than expect
    }

    // -- from this point pattern is not consumed --
    // string consumed, pattern not consumed
    if (remainingString === "") {
      if (remainingPattern === "**") {
        // trailing "**" is optional
        consumePattern(2);
        return true;
      }
      if (remainingPattern === "*") {
        groups.push({ string: "" });
      }
      return false; // fail because string shorter than expect
    }

    // -- from this point pattern and string are not consumed --
    // fast path trailing slash
    if (remainingPattern === "/") {
      if (remainingString[0] === "/") {
        // trailing slash match remaining
        consumePattern(1);
        groups.push({ string: consumeRemainingString() });
        return true;
      }
      return false;
    }

    // fast path trailing '**'
    if (remainingPattern === "**") {
      consumePattern(2);
      consumeRemainingString();
      return true;
    }

    if (remainingPattern.slice(0, 4) === "/**/") {
      consumePattern(3); // consumes "/**/"
      const skipResult = skipUntilMatchIterative({
        pattern: remainingPattern,
        string: remainingString,
        canSkipSlash: true,
      });
      for (let i = 0; i < skipResult.groups.length; i++) {
        groups.push(skipResult.groups[i]);
      }
      consumePattern(skipResult.patternIndex);
      consumeRemainingString();
      restoreIndexes = false;
      return skipResult.matched;
    }

    // pattern leading **
    if (remainingPattern.slice(0, 2) === "**") {
      consumePattern(2); // consumes "**"
      let skipAllowed = true;
      if (remainingPattern[0] === "/") {
        consumePattern(1); // consumes "/"
        // when remainingPattern was preceeded by "**/"
        // and remainingString have no "/"
        // then skip is not allowed, a regular match will be performed
        if (remainingString.includes("/")) {
          skipAllowed = false;
        }
      }
      // pattern ending with "**" or "**/" match remaining string
      if (remainingPattern === "") {
        consumeRemainingString();
        return true;
      }
      if (skipAllowed) {
        const skipResult = skipUntilMatchIterative({
          pattern: remainingPattern,
          string: remainingString,
          canSkipSlash: true,
        });
        for (let i = 0; i < skipResult.groups.length; i++) {
          groups.push(skipResult.groups[i]);
        }
        consumePattern(skipResult.patternIndex);
        consumeRemainingString();
        restoreIndexes = false;
        return skipResult.matched;
      }
    }

    if (remainingPattern[0] === "*") {
      consumePattern(1); // consumes "*"
      if (remainingPattern === "") {
        // matches everything except "/"
        const slashIndex = remainingString.indexOf("/");
        if (slashIndex === -1) {
          groups.push({ string: consumeRemainingString() });
          return true;
        }
        groups.push({ string: consumeString(slashIndex) });
        return false;
      }
      // the next char must not the one expect by remainingPattern[0]
      // because * is greedy and expect to skip at least one char
      if (remainingPattern[0] === remainingString[0]) {
        groups.push({ string: "" });
        patternIndex = patternIndex - 1;
        return false;
      }
      const skipResult = skipUntilMatchIterative({
        pattern: remainingPattern,
        string: remainingString,
        canSkipSlash: false,
      });
      groups.push(skipResult.group);
      for (let i = 0; i < skipResult.groups.length; i++) {
        groups.push(skipResult.groups[i]);
      }
      consumePattern(skipResult.patternIndex);
      consumeString(skipResult.index);
      restoreIndexes = false;
      return skipResult.matched;
    }

    if (remainingPattern[0] !== remainingString[0]) {
      return false;
    }

    return undefined;
  };

  // Replace recursive iterate() with iterative approach
  let matched;
  let continueIteration = true;

  while (continueIteration) {
    const patternIndexBefore = patternIndex;
    const indexBefore = index;

    matched = matchOne();

    if (matched === undefined) {
      consumePattern(1);
      consumeString(1);
      // Continue the loop instead of recursion
      continue;
    }

    if (matched === false && restoreIndexes) {
      patternIndex = patternIndexBefore;
      index = indexBefore;
    }

    // End the loop
    continueIteration = false;
  }

  return {
    matched,
    patternIndex,
    index,
    groups,
  };
};

/**
 * Iterative version of skipUntilMatch that avoids recursion
 * @param {Object} params
 * @param {string} params.pattern - The pattern to match
 * @param {string} params.string - The string to test against
 * @param {boolean} params.canSkipSlash - Whether slash characters can be skipped
 * @returns {Object} Result of the matching attempt
 */
const skipUntilMatchIterative = ({ pattern, string, canSkipSlash }) => {
  let index = 0;
  let remainingString = string;
  let longestAttemptRange = null;
  let isLastAttempt = false;

  const failure = () => {
    return {
      matched: false,
      patternIndex: longestAttemptRange.patternIndex,
      index: longestAttemptRange.index + longestAttemptRange.length,
      groups: longestAttemptRange.groups,
      group: {
        string: string.slice(0, longestAttemptRange.index),
      },
    };
  };

  // Loop until a match is found or all attempts fail
  while (true) {
    const matchAttempt = applyMatching(pattern, remainingString);

    if (matchAttempt.matched) {
      return {
        matched: true,
        patternIndex: matchAttempt.patternIndex,
        index: index + matchAttempt.index,
        groups: matchAttempt.groups,
        group: {
          string:
            remainingString === ""
              ? string
              : string.slice(0, -remainingString.length),
        },
      };
    }

    const attemptIndex = matchAttempt.index;
    const attemptRange = {
      patternIndex: matchAttempt.patternIndex,
      index,
      length: attemptIndex,
      groups: matchAttempt.groups,
    };

    if (
      !longestAttemptRange ||
      longestAttemptRange.length < attemptRange.length
    ) {
      longestAttemptRange = attemptRange;
    }

    if (isLastAttempt) {
      return failure();
    }

    const nextIndex = attemptIndex + 1;
    if (nextIndex >= remainingString.length) {
      return failure();
    }

    if (remainingString[0] === "/") {
      if (!canSkipSlash) {
        return failure();
      }
      // when it's the last slash, the next attempt is the last
      if (remainingString.indexOf("/", 1) === -1) {
        isLastAttempt = true;
      }
    }

    // search against the next unattempted string
    index += nextIndex;
    remainingString = remainingString.slice(nextIndex);
  }
};

const applyPatternMatching = ({ url, pattern }) => {
  assertUrlLike(pattern, "pattern");
  if (url && typeof url.href === "string") url = url.href;
  assertUrlLike(url, "url");
  return applyPattern({ url, pattern });
};

const resolveAssociations = (associations, resolver) => {
  let resolve = () => {};
  if (typeof resolver === "function") {
    resolve = resolver;
  } else if (typeof resolver === "string") {
    const baseUrl = resolver;
    assertUrlLike(baseUrl, "baseUrl");
    resolve = (pattern) => new URL(pattern, baseUrl).href;
  } else if (resolver && typeof resolver.href === "string") {
    const baseUrl = resolver.href;
    assertUrlLike(baseUrl, "baseUrl");
    resolve = (pattern) => new URL(pattern, baseUrl).href;
  }

  const associationsResolved = {};
  for (const key of Object.keys(associations)) {
    const value = associations[key];
    if (typeof value === "object" && value !== null) {
      const valueMapResolved = {};
      for (const pattern of Object.keys(value)) {
        const valueAssociated = value[pattern];
        let patternResolved;
        try {
          patternResolved = resolve(pattern);
        } catch {
          // it's not really an url, no need to perform url resolution nor encoding
          patternResolved = pattern;
        }
        valueMapResolved[patternResolved] = valueAssociated;
      }
      associationsResolved[key] = valueMapResolved;
    } else {
      associationsResolved[key] = value;
    }
  }
  return associationsResolved;
};

const asFlatAssociations = (associations) => {
  if (!isPlainObject(associations)) {
    throw new TypeError(
      `associations must be a plain object, got ${associations}`,
    );
  }
  const flatAssociations = {};
  for (const associationName of Object.keys(associations)) {
    const associationValue = associations[associationName];
    if (!isPlainObject(associationValue)) {
      continue;
    }
    for (const pattern of Object.keys(associationValue)) {
      const patternValue = associationValue[pattern];
      const previousValue = flatAssociations[pattern];
      if (isPlainObject(previousValue)) {
        flatAssociations[pattern] = {
          ...previousValue,
          [associationName]: patternValue,
        };
      } else {
        flatAssociations[pattern] = {
          [associationName]: patternValue,
        };
      }
    }
  }
  return flatAssociations;
};

// The same associations object is matched against the same urls over and
// over (node esm resolution conditions, ignore checks: once per reference).
// Matched values are memoized per (associations, url); the returned object
// stays built fresh on every call (callers may mutate it). The per-url map
// is capped: in a long-lived dev server, urls carry changing search params
// (?hot=timestamp) and would otherwise accumulate without bound.
const matchedValuesCacheMap = new WeakMap();
const MATCHED_VALUES_CACHE_LIMIT = 4096;

const applyAssociations = ({ url, associations }) => {
  if (url && typeof url.href === "string") url = url.href;
  assertUrlLike(url);
  let urlCache = matchedValuesCacheMap.get(associations);
  if (!urlCache) {
    urlCache = new Map();
    matchedValuesCacheMap.set(associations, urlCache);
  }
  let matchedValues = urlCache.get(url);
  if (!matchedValues) {
    const flatAssociations = asFlatAssociations(associations);
    matchedValues = [];
    for (const pattern of Object.keys(flatAssociations)) {
      const { matched } = applyPatternMatching({
        pattern,
        url,
      });
      if (matched) {
        matchedValues.push(flatAssociations[pattern]);
      }
    }
    if (urlCache.size >= MATCHED_VALUES_CACHE_LIMIT) {
      urlCache.clear();
    }
    urlCache.set(url, matchedValues);
  }
  let associatedValue = {};
  for (const value of matchedValues) {
    associatedValue = deepAssign(associatedValue, value);
  }
  return associatedValue;
};

const deepAssign = (firstValue, secondValue) => {
  if (!isPlainObject(firstValue)) {
    if (isPlainObject(secondValue)) {
      return deepAssign({}, secondValue);
    }
    return secondValue;
  }
  if (!isPlainObject(secondValue)) {
    return secondValue;
  }
  for (const key of Object.keys(secondValue)) {
    const leftPopertyValue = firstValue[key];
    const rightPropertyValue = secondValue[key];
    firstValue[key] = deepAssign(leftPopertyValue, rightPropertyValue);
  }
  return firstValue;
};

const urlChildMayMatch = ({ url, associations, predicate }) => {
  if (url && typeof url.href === "string") url = url.href;
  assertUrlLike(url, "url");
  // the function was meants to be used on url ending with '/'
  if (!url.endsWith("/")) {
    throw new Error(`url should end with /, got ${url}`);
  }
  if (typeof predicate !== "function") {
    throw new TypeError(`predicate must be a function, got ${predicate}`);
  }
  const flatAssociations = asFlatAssociations(associations);
  // for full match we must create an object to allow pattern to override previous ones
  let fullMatchMeta = {};
  let someFullMatch = false;
  // for partial match, any meta satisfying predicate will be valid because
  // we don't know for sure if pattern will still match for a file inside pathname
  const partialMatchMetaArray = [];
  for (const pattern of Object.keys(flatAssociations)) {
    const value = flatAssociations[pattern];
    const matchResult = applyPatternMatching({
      pattern,
      url,
    });
    if (matchResult.matched) {
      someFullMatch = true;
      if (isPlainObject(fullMatchMeta) && isPlainObject(value)) {
        fullMatchMeta = {
          ...fullMatchMeta,
          ...value,
        };
      } else {
        fullMatchMeta = value;
      }
    } else if (someFullMatch === false && matchResult.urlIndex >= url.length) {
      partialMatchMetaArray.push(value);
    }
  }
  if (someFullMatch) {
    return Boolean(predicate(fullMatchMeta));
  }
  return partialMatchMetaArray.some((partialMatchMeta) =>
    predicate(partialMatchMeta),
  );
};

const applyAliases = ({ url, aliases }) => {
  for (const key of Object.keys(aliases)) {
    const matchResult = applyPatternMatching({
      pattern: key,
      url,
    });
    if (!matchResult.matched) {
      continue;
    }
    const { matchGroups } = matchResult;
    const alias = aliases[key];
    const parts = alias.split("*");
    let newUrl = "";
    let index = 0;
    for (const part of parts) {
      newUrl += `${part}`;
      if (index < parts.length - 1) {
        newUrl += matchGroups[index];
      }
      index++;
    }
    return newUrl;
  }
  return url;
};

const matches = (url, patterns) => {
  return Boolean(
    applyAssociations({
      url,
      associations: {
        yes: patterns,
      },
    }).yes,
  );
};

// const assertSpecifierMetaMap = (value, checkComposition = true) => {
//   if (!isPlainObject(value)) {
//     throw new TypeError(
//       `specifierMetaMap must be a plain object, got ${value}`,
//     );
//   }
//   if (checkComposition) {
//     const plainObject = value;
//     Object.keys(plainObject).forEach((key) => {
//       assertUrlLike(key, "specifierMetaMap key");
//       const value = plainObject[key];
//       if (value !== null && !isPlainObject(value)) {
//         throw new TypeError(
//           `specifierMetaMap value must be a plain object or null, got ${value} under key ${key}`,
//         );
//       }
//     });
//   }
// };
const assertUrlLike = (value, name = "url") => {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a url string, got ${value}`);
  }
  if (isWindowsPathnameSpecifier(value)) {
    throw new TypeError(
      `${name} must be a url but looks like a windows pathname, got ${value}`,
    );
  }
  if (!hasScheme(value)) {
    throw new TypeError(
      `${name} must be a url and no scheme found, got ${value}`,
    );
  }
};
const isPlainObject = (value) => {
  if (value === null) {
    return false;
  }
  if (typeof value === "object") {
    if (Array.isArray(value)) {
      return false;
    }
    return true;
  }
  return false;
};
const isWindowsPathnameSpecifier = (specifier) => {
  const firstChar = specifier[0];
  if (!/[a-zA-Z]/.test(firstChar)) return false;
  const secondChar = specifier[1];
  if (secondChar !== ":") return false;
  const thirdChar = specifier[2];
  return thirdChar === "/" || thirdChar === "\\";
};
const hasScheme = (specifier) => /^[a-zA-Z]+:/.test(specifier);

const createFilter = (patterns, url, map = (v) => v) => {
  const associations = resolveAssociations(
    {
      yes: patterns,
    },
    url,
  );
  return (url) => {
    const meta = applyAssociations({ url, associations });
    return Boolean(map(meta.yes));
  };
};

const URL_META = {
  resolveAssociations,
  applyAssociations,
  applyAliases,
  applyPatternMatching,
  urlChildMayMatch,
  matches,
  createFilter,
};

const isEscaped = (i, string) => {
  let backslashBeforeCount = 0;
  while (i--) {
    const previousChar = string[i];
    if (previousChar === "\\") {
      backslashBeforeCount++;
    }
    break;
  }
  const isEven = backslashBeforeCount % 2 === 0;
  return !isEven;
};

const escapeChars = (string, replacements) => {
  const charsToEscape = Object.keys(replacements);
  let result = "";
  let last = 0;
  let i = 0;
  while (i < string.length) {
    const char = string[i];
    i++;
    if (charsToEscape.includes(char) && !isEscaped(i - 1, string)) {
      if (last === i - 1) {
        result += replacements[char];
      } else {
        result += `${string.slice(last, i - 1)}${replacements[char]}`;
      }
      last = i;
    }
  }
  if (last !== string.length) {
    result += string.slice(last);
  }
  return result;
};

// https://github.com/benjamingr/RegExp.escape/blob/master/polyfill.js

const escapeRegexpSpecialChars = (string) => {
  return escapeChars(String(string), {
    "/": "\\/",
    "^": "\\^",
    "\\": "\\\\",
    "[": "\\[",
    "]": "\\]",
    "(": "\\(",
    ")": "\\)",
    "{": "\\{",
    "}": "\\}",
    "?": "\\?",
    "+": "\\+",
    "*": "\\*",
    ".": "\\.",
    "|": "\\|",
    "$": "\\$",
  });
};

const createPattern = (
  pattern,
  {
    namedGroupDelimiter,
    prepareStringToGenerate = (stringToBuild) => stringToBuild,
    finalizeGeneratedString = (generatedString) => generatedString,
    // encode = encodeURIComponent,
    // decode = decodeURIComponent,
  } = {},
) => {
  if (pattern === "*") {
    return {
      regexp: /.*/,
      match: () => true,
      generate: (stringToGenerate) => stringToGenerate,
      generateExample: (stringToGenerate) => stringToGenerate,
    };
  }

  const parts = [];
  const namedParams = [];
  let starParamCount = 0;
  let regexpSource = "";
  let lastIndex = 0;
  regexpSource += "^";
  for (const match of pattern.matchAll(/:\w+|\*/g)) {
    const string = match[0];
    const index = match.index;
    let before = pattern.slice(lastIndex, index);
    parts.push({ type: "static", value: before });
    regexpSource += escapeRegexpSpecialChars(before);
    if (string === "*") {
      starParamCount++;
      regexpSource += `(?<star_${starParamCount - 1}>.+)`;
      parts.push({ type: "star", value: starParamCount - 1 });
    } else {
      const paramName = string.slice(1);
      namedParams.push(paramName);
      regexpSource += namedGroupDelimiter
        ? `(?<${paramName}>[^${escapeRegexpSpecialChars(namedGroupDelimiter)}]+)`
        : `(?<${paramName}>.+)`;
      parts.push({ type: "named", value: paramName });
    }
    lastIndex = index + string.length;
  }
  const after = pattern.slice(lastIndex);
  parts.push({ type: "static", value: after });
  regexpSource += escapeRegexpSpecialChars(after);
  regexpSource += "$";

  const regexp = new RegExp(regexpSource);

  const generateWhenPatternIsStatic = () => {
    return prepareStringToGenerate(pattern);
  };
  const generateWhenPatternUsesOnlyStarParams = (...values) => {
    let generatedString = "";
    for (const part of parts) {
      if (part.type === "static") {
        generatedString += part.value;
      } else {
        generatedString += values[part.value];
      }
    }
    return finalizeGeneratedString(generatedString, pattern);
  };
  const generateWhenPatternUsesOnlyNamedParams = (namedValues) => {
    let generatedString = "";
    for (const part of parts) {
      if (part.type === "static") {
        generatedString += part.value;
      } else {
        generatedString += namedValues[part.value];
      }
    }
    return finalizeGeneratedString(generatedString, pattern);
  };
  const generateWhenPatternUsesNamedAndStarParams = (
    namedValues,
    ...values
  ) => {
    let generatedString = "";
    for (const part of parts) {
      if (part.type === "static") {
        generatedString += part.value;
      } else if (part.type === "named") {
        generatedString += namedValues[part.value];
      } else {
        generatedString += values[part.value];
      }
    }
    return finalizeGeneratedString(generatedString, pattern);
  };

  const isStatic = namedParams.length === 0 && starParamCount === 0;
  const usesOnlyNamedParams = namedParams.length > 0 && starParamCount === 0;
  const usesOnlyStarParams = namedParams.length === 0 && starParamCount > 0;
  const usesNamedAndStarParams = namedParams.length > 0 && starParamCount > 0;

  const generate = isStatic
    ? generateWhenPatternIsStatic
    : usesOnlyNamedParams
      ? generateWhenPatternUsesOnlyNamedParams
      : usesOnlyStarParams
        ? generateWhenPatternUsesOnlyStarParams
        : generateWhenPatternUsesNamedAndStarParams;

  // what every match starts with: comparing it first spares the regexp for
  // most of the patterns that do not match
  const staticStart = parts[0].value;

  return {
    regexp,
    match: (value) => {
      if (value === undefined) {
        return null;
      }
      value = String(value);
      if (isStatic) {
        return value === pattern ? { named: null, stars: null } : null;
      }
      if (!value.startsWith(staticStart)) {
        return null;
      }
      const match = value.match(regexp);
      if (!match) {
        return null;
      }
      const groups = match.groups;
      if (groups && Object.keys(groups).length) {
        const stars = [];
        const named = {};
        for (const key of Object.keys(groups)) {
          if (key.startsWith("star_")) {
            const index = parseInt(key.slice("star_".length));
            stars[index] = groups[key];
          } else {
            named[key] = groups[key];
          }
        }
        return {
          named: Object.keys(named).length === 0 ? null : named,
          stars: stars.length === 0 ? null : stars,
        };
      }
      return { named: null, stars: null };
    },
    generate,
    generateExample: () => {
      if (usesNamedAndStarParams) {
        return generate(
          generateNamedParamsExample(namedParams),
          ...generateStarParamsExample(starParamCount),
        );
      }
      if (usesOnlyNamedParams) {
        return generate(generateNamedParamsExample(namedParams));
      }
      if (usesOnlyStarParams) {
        return generate(...generateStarParamsExample(starParamCount));
      }
      return generate();
    },
  };
};

const composeTwoMatchResults = (left, right) => {
  if (!left || !right) {
    return false;
  }
  let named;
  const leftNamed = left.named;
  const rightNamed = right.named;
  if (leftNamed && rightNamed) {
    named = { ...leftNamed, ...rightNamed };
  } else if (leftNamed) {
    named = leftNamed;
  } else if (rightNamed) {
    named = rightNamed;
  }
  let stars;
  const leftStars = left.stars;
  const rightStars = right.stars;
  if (leftStars && rightStars) {
    stars = [...leftStars, ...rightStars];
  } else if (leftStars) {
    stars = leftStars;
  } else if (rightStars) {
    stars = rightStars;
  }
  return { named, stars };
};

const PATTERN = {
  create: createPattern,
  composeTwoMatchResults,
  createKeyValue: (object) => {
    const patternMap = new Map();
    const keys = Object.keys(object);
    for (const key of keys) {
      const value = object[key];
      if (typeof value === "function") {
        patternMap.set(key, {
          match: (value) => {
            return Boolean(value(value));
          },
          generate: () => {
            return "?";
          },
        });
      } else {
        const valuePattern = PATTERN.create(value);
        patternMap.set(key, valuePattern);
      }
    }
    return {
      match: (objectToMatch) => {
        const namedValues = {};
        for (const [key, pattern] of patternMap) {
          const value = objectToMatch[key];
          const matchResult = pattern.match(value);
          if (!matchResult) {
            return false;
          }
          const named = matchResult.named;
          Object.assign(namedValues, named);
        }
        return namedValues;
      },
      generate: (values) => {
        const generatedObject = {};
        for (const [key, pattern] of patternMap) {
          generatedObject[key] = pattern.generate(values);
        }
        return generatedObject;
      },
      generateExample: () => {
        const generatedObject = {};
        for (const [key, pattern] of patternMap) {
          generatedObject[key] = pattern.generateExample();
        }
        return generatedObject;
      },
    };
  },
};

const generateNamedParamsExample = (namedParams) => {
  const namedParamValues = {};
  for (const name of namedParams) {
    namedParamValues[name] = name;
  }
  return namedParamValues;
};
const generateStarParamsExample = (starParamCount) => {
  const starValues = [];
  while (starValues.length < starParamCount) {
    starValues.push(starValues.length);
  }
  return starValues;
};

const createHeadersPattern = (headers) => {
  return PATTERN.createKeyValue(headers);
};

/**
 * Split and decode a resource once, to match it against many patterns: a
 * router tries every route, and decoding for each of them is what matching
 * mostly costs.
 *
 * @param {string} resource
 * @returns {{ pathname: string|null, search: string, hash: string }}
 *   `pathname` is null when it cannot be decoded (/%c0): the resource comes
 *   from the client, such a path names nothing and matches no pattern
 */
const parseResource = (resource) => {
  const [pathname, search, hash] = resourceToParts(resource);
  if (!pathname.includes("%")) {
    return { pathname, search, hash };
  }
  try {
    return { pathname: decodeURIComponent(pathname), search, hash };
  } catch {
    return { pathname: null, search, hash };
  }
};

const createResourcePattern = (pattern) => {
  const [pathnamePatternString, searchPatternString, hashPatternString] =
    resourceToParts(pattern);

  const pathnamePattern = PATTERN.create(pathnamePatternString, {
    namedGroupDelimiter: "/",
  });
  let searchPattern;
  if (searchPatternString) {
    const searchParams = Object.fromEntries(
      new URLSearchParams(searchPatternString),
    );
    searchPattern = PATTERN.createKeyValue(searchParams);
  }
  let hashPattern;
  if (hashPatternString) {
    hashPattern = PATTERN.create(hashPatternString, {
      namedGroupDelimiter: "&",
    });
  }

  // "/docs/*" also answers the directory itself ("/docs/" and "/docs") with an
  // empty star, so one route serves a directory and its index. Only a star
  // widens a pattern: "/docs/" is that one path and "/" the home page.
  const directoryPattern = pathnamePatternString.endsWith("/*")
    ? PATTERN.create(pathnamePatternString.slice(0, -1), {
        namedGroupDelimiter: "/",
      })
    : null;
  // a pattern constraining nothing: every resource matches it, so whoever uses
  // it cannot name the resource that matched
  const matchesEveryResource =
    !searchPattern &&
    !hashPattern &&
    (pathnamePatternString === "*" || pathnamePatternString === "/*");

  return {
    matchesEveryResource,
    // accepts what parseResource returns too
    match: (resource) => {
      const {
        pathname: decodedPathname,
        search,
        hash,
      } = typeof resource === "string" ? parseResource(resource) : resource;
      if (decodedPathname === null) {
        return null;
      }
      let result = pathnamePattern.match(decodedPathname);
      if (!result && directoryPattern) {
        result = directoryPattern.match(
          decodedPathname.endsWith("/")
            ? decodedPathname
            : `${decodedPathname}/`,
        );
        if (result) {
          result.stars = [...(result.stars || []), ""];
        }
      }
      if (!result) {
        return null;
      }

      let searchResult;
      let hashResult;
      if (searchPattern) {
        const searchParams = Object.fromEntries(new URLSearchParams(search));
        searchResult = searchPattern.match(searchParams);
        if (!searchResult) {
          return null;
        }
        if (result.named) {
          Object.assign(result.named, searchResult);
        } else {
          result.named = searchResult;
        }
      }
      if (hashPattern) {
        hashResult = hashPattern.match(hash);
        if (!hashResult) {
          return null;
        }
        result = PATTERN.composeTwoMatchResults(result, hashResult);
      }
      return result;
    },
    generate: (...args) => {
      let resource = "";
      resource += pathnamePattern.generate(...args);
      if (searchPatternString) {
        const generatedSearchParams = searchPattern.generate(args[0]);
        const searchParams = new URLSearchParams();
        for (const key of Object.keys(generatedSearchParams)) {
          searchParams.set(key, generatedSearchParams[key]);
        }
        const search = searchParams.toString();
        resource += `?${search}`;
      }
      if (hashPatternString) {
        resource += `#${hashPattern.generate(args[0])}`;
      }
      return resource;
    },
    generateExample: () => {
      let resourceExample = "";
      resourceExample += pathnamePattern.generateExample();
      if (searchPatternString) {
        resourceExample += `?${searchPattern.generateExample()}`;
      }
      if (hashPatternString) {
        resourceExample += `#${hashPattern.generateExample()}`;
      }
      return resourceExample;
    },
  };
};

// const resourceFromUrl = (url, baseUrl = "http://example.com") => {
//   url = String(url);
//   if (url[0] === "/") {
//     url = url.slice(1);
//   }
//   // if (url[0] !== "/") url = `/${url}`;
//   const urlObject = new URL(url, baseUrl);
//   const resource = urlObject.href.slice(urlObject.origin.length);
//   return resource;
// };

/**
 * Pick, among the encodings the server can produce, the one the request
 * prefers according to its `accept-encoding` header (`br` and `brotli` are
 * synonyms).
 *
 * @param {{ headers: Object }} request - Anything carrying lowercased `headers`.
 * @param {Array<string>} availableEncodings - In order of server preference: on a tie the first one wins.
 * @returns {string|null} The encoding to respond with, `null` when the request
 *   accepts none of them or has no `accept-encoding` header.
 */
const pickContentEncoding = (request, availableEncodings) => {
  const { headers = {} } = request;
  const requestAcceptEncodingHeader = headers["accept-encoding"];
  if (!requestAcceptEncodingHeader) {
    return null;
  }

  const encodingsAccepted = parseAcceptEncodingHeader(
    requestAcceptEncodingHeader,
  );
  return pickAcceptedContent({
    accepteds: encodingsAccepted,
    availables: availableEncodings,
    getAcceptanceScore: getEncodingAcceptanceScore,
  });
};

const parseAcceptEncodingHeader = (acceptEncodingHeaderString) => {
  const acceptEncodingHeader = parseMultipleHeader(acceptEncodingHeaderString, {
    validateProperty: ({ name }) => {
      // read only q, anything else is ignored
      return name === "q";
    },
  });

  const encodingsAccepted = [];
  Object.keys(acceptEncodingHeader).forEach((key) => {
    const { q = 1 } = acceptEncodingHeader[key];
    const value = key;
    encodingsAccepted.push({
      value,
      quality: q,
    });
  });
  encodingsAccepted.sort((a, b) => {
    return b.quality - a.quality;
  });
  return encodingsAccepted;
};

const getEncodingAcceptanceScore = ({ value, quality }, availableEncoding) => {
  if (value === "*") {
    return quality;
  }

  // normalize br to brotli
  if (value === "br") value = "brotli";
  if (availableEncoding === "br") availableEncoding = "brotli";

  if (value === availableEncoding) {
    return quality;
  }

  return -1;
};

/**
 * Pick, among the languages the server can produce, the one the request
 * prefers according to its `accept-language` header. An exact match
 * (`fr-FR`) scores higher than a primary language match (`fr` for `fr-CA`).
 *
 * @param {{ headers: Object }} request - Anything carrying lowercased `headers`.
 * @param {Array<string>} availableLanguages - In order of server preference: on a tie the first one wins.
 * @returns {string|null} The language to respond with, `null` when the request
 *   accepts none of them or has no `accept-language` header.
 */
const pickContentLanguage = (request, availableLanguages) => {
  const { headers = {} } = request;
  const requestAcceptLanguageHeader = headers["accept-language"];
  if (!requestAcceptLanguageHeader) {
    return null;
  }

  const languagesAccepted = parseAcceptLanguageHeader(
    requestAcceptLanguageHeader,
  );
  return pickAcceptedContent({
    accepteds: languagesAccepted,
    availables: availableLanguages,
    getAcceptanceScore: getLanguageAcceptanceScore,
  });
};

const parseAcceptLanguageHeader = (acceptLanguageHeaderString) => {
  const acceptLanguageHeader = parseMultipleHeader(acceptLanguageHeaderString, {
    validateProperty: ({ name }) => {
      // read only q, anything else is ignored
      return name === "q";
    },
  });

  const languagesAccepted = [];
  Object.keys(acceptLanguageHeader).forEach((key) => {
    const { q = 1 } = acceptLanguageHeader[key];
    const value = key;
    languagesAccepted.push({
      value,
      quality: q,
    });
  });
  languagesAccepted.sort((a, b) => {
    return b.quality - a.quality;
  });
  return languagesAccepted;
};

const getLanguageAcceptanceScore = ({ value, quality }, availableLanguage) => {
  const [acceptedPrimary, acceptedVariant] = decomposeLanguage(value);
  const [availablePrimary, availableVariant] =
    decomposeLanguage(availableLanguage);

  const primaryAccepted =
    acceptedPrimary === "*" ||
    acceptedPrimary.toLowerCase() === availablePrimary.toLowerCase();
  const variantAccepted =
    acceptedVariant === "*" ||
    compareVariant(acceptedVariant, availableVariant);

  if (primaryAccepted && variantAccepted) {
    return quality + 1;
  }
  if (primaryAccepted) {
    return quality;
  }
  return -1;
};

const decomposeLanguage = (fullType) => {
  const [primary, variant] = fullType.split("-");
  return [primary, variant];
};

const compareVariant = (left, right) => {
  if (left === right) {
    return true;
  }
  if (left && right && left.toLowerCase() === right.toLowerCase()) {
    return true;
  }
  return false;
};

const pickContentVersion = (request, availableVersions) => {
  const { headers = {} } = request;
  const requestAcceptVersionHeader = headers["accept-version"];
  if (!requestAcceptVersionHeader) {
    return null;
  }

  const versionsAccepted = parseAcceptVersionHeader(requestAcceptVersionHeader);
  return pickAcceptedContent({
    accepteds: versionsAccepted,
    availables: availableVersions,
    getAcceptanceScore: getVersionAcceptanceScore,
  });
};

const parseAcceptVersionHeader = (acceptVersionHeaderString) => {
  const acceptVersionHeader = parseMultipleHeader(acceptVersionHeaderString, {
    validateProperty: ({ name }) => {
      // read only q, anything else is ignored
      return name === "q";
    },
  });

  const versionsAccepted = [];
  for (const key of Object.keys(acceptVersionHeader)) {
    const { q = 1 } = acceptVersionHeader[key];
    const value = key;
    versionsAccepted.push({
      value,
      quality: q,
    });
  }
  versionsAccepted.sort((a, b) => {
    return b.quality - a.quality;
  });
  return versionsAccepted;
};

const getVersionAcceptanceScore = ({ value, quality }, availableVersion) => {
  if (value === "*") {
    return quality;
  }

  if (typeof availableVersion === "function") {
    if (availableVersion(value)) {
      return quality;
    }
    return -1;
  }

  if (typeof availableVersion === "number") {
    availableVersion = String(availableVersion);
  }

  if (value === availableVersion) {
    return quality;
  }

  return -1;
};

const routeInspectorUrl = `/.internal/route_inspector`;

const HTTP_METHODS = [
  "OPTIONS",
  "HEAD",
  "GET",
  "POST",
  "PATCH",
  "PUT",
  "DELETE",
];

const createRouter = (
  routeDescriptionArray,
  { optionsFallback, logLevel } = {},
) => {
  const logger = createLogger({ logLevel });
  const routeSet = new Set();
  let someRouteHasPermissions = false;

  const createResourceOptions = () => {
    const acceptedMediaTypeSet = new Set();
    const postAcceptedMediaTypeSet = new Set();
    const patchAcceptedMediaTypeSet = new Set();
    const allowedMethodSet = new Set();
    return {
      onMethodAllowed: (route, method) => {
        allowedMethodSet.add(method);
        for (const acceptedMediaType of route.acceptedMediaTypes) {
          acceptedMediaTypeSet.add(acceptedMediaType);
          if (method === "POST") {
            postAcceptedMediaTypeSet.add(acceptedMediaType);
          }
          if (method === "PATCH") {
            patchAcceptedMediaTypeSet.add(acceptedMediaType);
          }
        }
      },
      asResponseHeaders: () => {
        const headers = {};
        if (acceptedMediaTypeSet.size) {
          headers["accept"] = Array.from(acceptedMediaTypeSet).join(", ");
        }
        if (postAcceptedMediaTypeSet.size) {
          headers["accept-post"] = Array.from(postAcceptedMediaTypeSet).join(
            ", ",
          );
        }
        if (patchAcceptedMediaTypeSet.size) {
          headers["accept-patch"] = Array.from(patchAcceptedMediaTypeSet).join(
            ", ",
          );
        }
        if (allowedMethodSet.size) {
          headers["allow"] = Array.from(allowedMethodSet).join(", ");
        }
        return headers;
      },
      toJSON: () => {
        return {
          acceptedMediaTypes: Array.from(acceptedMediaTypeSet),
          postAcceptedMediaTypes: Array.from(postAcceptedMediaTypeSet),
          patchAcceptedMediaTypes: Array.from(patchAcceptedMediaTypeSet),
          allowedMethods: Array.from(allowedMethodSet),
        };
      },
    };
  };
  const forEachMethodAllowed = (route, onMethodAllowed) => {
    for (const supportedMethod of route.methods) {
      onMethodAllowed(supportedMethod);
    }
  };
  const inferResourceOPTIONS = (request) => {
    const resourceOptions = createResourceOptions();
    const resourceParsed = parseResource(request.resource);
    for (const route of routeSet) {
      if (!route.matchResource(resourceParsed)) {
        continue;
      }
      const accessControlRequestMethodHeader =
        request.headers["access-control-request-method"];
      if (accessControlRequestMethodHeader) {
        if (route.matchMethod(accessControlRequestMethodHeader)) {
          resourceOptions.onMethodAllowed(
            route,
            accessControlRequestMethodHeader,
          );
        }
      } else {
        forEachMethodAllowed(route, (methodAllowed) => {
          resourceOptions.onMethodAllowed(route, methodAllowed);
        });
      }
    }
    return resourceOptions;
  };
  const inferServerOPTIONS = () => {
    const serverOptions = createResourceOptions();
    const resourceOptionsMap = new Map();

    for (const route of routeSet) {
      const routeResource = route.resource;
      let resourceOptions = resourceOptionsMap.get(routeResource);
      if (!resourceOptions) {
        resourceOptions = createResourceOptions();
        resourceOptionsMap.set(routeResource, resourceOptions);
      }
      forEachMethodAllowed(route, (method) => {
        serverOptions.onMethodAllowed(route, method);
        resourceOptions.onMethodAllowed(route, method);
      });
    }
    return {
      server: serverOptions,
      resourceOptionsMap,
    };
  };

  const router = {};
  for (const routeDescription of routeDescriptionArray) {
    const route = createRoute(routeDescription);
    routeSet.add(route);
    if (
      route.permissionsRequired !== undefined ||
      route.permissionsToSee !== undefined
    ) {
      someRouteHasPermissions = true;
    }
  }

  const match = async (request, fetchSecondArg) => {
    fetchSecondArg.router = router;

    let currentServerPlugin;
    let currentRoutingTiming;
    const onRouteMatchStart = (route) => {
      const { serverPlugin } = route;
      if (serverPlugin === currentServerPlugin) {
        return;
      }
      onRouteGroupEnd();
      currentRoutingTiming = fetchSecondArg.timing(
        serverPlugin && serverPlugin.name
          ? `${serverPlugin.name.replace("jsenv:", "")}.routing`
          : "routing",
      );
      currentServerPlugin = serverPlugin;
    };
    const onRouteGroupEnd = () => {
      if (currentRoutingTiming) {
        currentRoutingTiming.end();
      }
    };
    const onRouteMatch = (route) => {
      logger.debug(`Matched route: ${route}`);
      onRouteGroupEnd();
    };

    const checkResponseContentHeader = (route, responseHeaders, name) => {
      const routePropertyName = {
        type: "availableMediaTypes",
        language: "availableLanguages",
        version: "availableVersions",
        encoding: "availableEncodings",
      }[name];
      const availableValues = route[routePropertyName];
      if (availableValues.length === 0) {
        return;
      }
      const responseHeaderName = {
        type: "content-type",
        language: "content-language",
        version: "content-version",
        encoding: "content-encoding",
      }[name];
      let responseHeaderValue = responseHeaders[responseHeaderName];
      if (!responseHeaderValue) {
        request.logger.warn(
          `The response header ${responseHeaderName} is missing.
It should be set to one of route.${routePropertyName}: ${availableValues.join(", ")}.`,
        );
        return;
      }
      if (responseHeaderName === "content-type") {
        responseHeaderValue = CONTENT_TYPE.asMediaType(responseHeaderValue);
      }
      if (
        responseHeaderName === "content-version" &&
        isFinite(responseHeaderValue)
      ) {
        responseHeaderValue = parseFloat(responseHeaderValue);
      }
      let matchesAnAvailableValue = false;
      for (const availableValue of availableValues) {
        if (responseHeaderValue === availableValue) {
          matchesAnAvailableValue = true;
          break;
        }
        if (
          typeof availableValue === "function" &&
          availableValue(responseHeaderValue)
        ) {
          matchesAnAvailableValue = true;
          break;
        }
      }
      if (!matchesAnAvailableValue) {
        request.logger.warn(
          `The value "${responseHeaderValue}" found in response header ${responseHeaderName} is strange.
It should be should be one of route.${routePropertyName}: ${availableValues.join(", ")}.`,
        );
        return;
      }
    };
    const onResponseHeaders = (request, route, responseHeaders) => {
      checkResponseContentHeader(route, responseHeaders, "type");
      checkResponseContentHeader(route, responseHeaders, "language");
      checkResponseContentHeader(route, responseHeaders, "version");
      checkResponseContentHeader(route, responseHeaders, "encoding");
    };

    const resolveResponse = async (fetchReturnValue, { request, route }) => {
      let status;
      let statusText;
      let statusMessage;
      let headers;
      let body;
      // measures the route hands back, merged into the server-timing header
      // when serverTiming is enabled (see finalizeResponseProperties)
      let timing;

      if (fetchReturnValue instanceof Response) {
        status = fetchReturnValue.status;
        // a Response built without statusText has an empty one: the standard
        // phrase for that status is used instead
        statusText = fetchReturnValue.statusText || undefined;
        headers = Object.fromEntries(fetchReturnValue.headers);
        body = fetchReturnValue.body;
      } else if (
        fetchReturnValue !== null &&
        typeof fetchReturnValue === "object"
      ) {
        status = fetchReturnValue.status || 404;
        statusText =
          fetchReturnValue.statusText === undefined
            ? undefined
            : asReasonPhrase(fetchReturnValue.statusText);
        statusMessage = fetchReturnValue.statusMessage;
        headers = fetchReturnValue.headers || {};
        body = fetchReturnValue.body;
        timing = fetchReturnValue.timing;
      } else {
        throw new TypeError(
          `response must be a Response, or an Object, received ${fetchReturnValue}`,
        );
      }

      onRouteMatch(route);
      onResponseHeaders(request, route, headers);
      return { status, statusText, statusMessage, headers, body, timing };
    };

    const matchRoutes = async (request) => {
      // in case nothing matches we can produce a response with Allow: GET, POST, PUT for example
      const wouldHaveMatched = {
        methodSet: new Set(),
        requestMediaTypeSet: new Set(),
        responseMediaTypeSet: new Set(),
        responseLanguageSet: new Set(),
        responseVersionSet: new Set(),
        responseEncodingSet: new Set(),
        upgrade: false,
      };

      const resourceParsed = parseResource(request.resource);
      for (const route of routeSet) {
        onRouteMatchStart(route);
        const resourceMatchResult = route.matchResource(resourceParsed);
        if (!resourceMatchResult) {
          continue;
        }
        // permissions check — done before method/media-type/upgrade checks so that
        // a hidden route does not leak its existence via 405/415/426 responses.
        // If the route's method would not have matched anyway we skip silently (no
        // wouldHaveMatched contribution). If the method would have matched we return
        // the denied response so the caller gets 404 or 403.
        if (someRouteHasPermissions) {
          const { permissionsRequired, permissionsToSee } = route;
          const denied = await checkRouteAccess(
            permissionsRequired,
            permissionsToSee,
            request,
            fetchSecondArg,
          );
          if (denied) {
            if (route.matchMethod(request.method)) {
              return denied;
            }
            continue;
          }
        }
        if (!route.matchMethod(request.method)) {
          // a 405 asserts the resource exists with other methods: a route
          // matching every resource ("GET *", "GET /*") names no resource, so
          // it cannot make that assertion and an unknown address stays a 404
          if (!route.isFallback && !route.matchesEveryResource) {
            for (const routeMethod of route.methods) {
              wouldHaveMatched.methodSet.add(routeMethod);
            }
          }
          continue;
        }
        if (
          request.method === "POST" ||
          request.method === "PATCH" ||
          request.method === "PUT"
        ) {
          const { acceptedMediaTypes } = route;
          if (
            acceptedMediaTypes.length &&
            !isRequestBodyMediaTypeSupported(request, { acceptedMediaTypes })
          ) {
            for (const acceptedMediaType of acceptedMediaTypes) {
              wouldHaveMatched.requestMediaTypeSet.add(acceptedMediaType);
            }
            continue;
          }
        }
        const headersMatchResult = route.matchHeaders(request.headers);
        if (!headersMatchResult) {
          continue;
        }
        if (
          route.isForWebSocket &&
          request.headers["upgrade"] !== "websocket"
        ) {
          wouldHaveMatched.upgrade = true;
          continue;
        }
        // now we are "good", let's try to generate a response
        const contentNegotiationResult = {};
        {
          // when content nego fails
          // we will check the remaining accept headers to properly inform client of all the things are failing
          // Example:
          // client says "I want text in french"
          // but server only provide json in english
          // we want to tell client both text and french are not available
          let hasFailed = false;
          const { availableMediaTypes } = route;
          if (availableMediaTypes.length) {
            fetchSecondArg.injectResponseHeader("vary", "accept");
            if (request.headers["accept"]) {
              const mediaTypeNegotiated = pickContentType(
                request,
                availableMediaTypes,
              );
              if (!mediaTypeNegotiated) {
                for (const availableMediaType of availableMediaTypes) {
                  wouldHaveMatched.responseMediaTypeSet.add(availableMediaType);
                }
                hasFailed = true;
              }
              contentNegotiationResult.mediaType = mediaTypeNegotiated;
            } else {
              contentNegotiationResult.mediaType = availableMediaTypes[0];
            }
          }
          const { availableLanguages } = route;
          if (availableLanguages.length) {
            fetchSecondArg.injectResponseHeader("vary", "accept-language");
            if (request.headers["accept-language"]) {
              const languageNegotiated = pickContentLanguage(
                request,
                availableLanguages,
              );
              if (!languageNegotiated) {
                for (const availableLanguage of availableLanguages) {
                  wouldHaveMatched.responseLanguageSet.add(availableLanguage);
                }
                hasFailed = true;
              }
              contentNegotiationResult.language = languageNegotiated;
            } else {
              contentNegotiationResult.language = availableLanguages[0];
            }
          }
          const { availableVersions } = route;
          if (availableVersions.length) {
            fetchSecondArg.injectResponseHeader("vary", "accept-version");
            if (request.headers["accept-version"]) {
              const versionNegotiated = pickContentVersion(
                request,
                availableVersions,
              );
              if (!versionNegotiated) {
                for (const availableVersion of availableVersions) {
                  wouldHaveMatched.responseVersionSet.add(availableVersion);
                }
                hasFailed = true;
              }
              contentNegotiationResult.version = versionNegotiated;
            } else {
              contentNegotiationResult.version = availableVersions[0];
            }
          }
          const { availableEncodings } = route;
          if (availableEncodings.length) {
            fetchSecondArg.injectResponseHeader("vary", "accept-encoding");
            if (request.headers["accept-encoding"]) {
              const encodingNegotiated = pickContentEncoding(
                request,
                availableEncodings,
              );
              if (!encodingNegotiated) {
                for (const availableEncoding of availableEncodings) {
                  wouldHaveMatched.responseEncodingSet.add(availableEncoding);
                }
                hasFailed = true;
              }
              contentNegotiationResult.encoding = encodingNegotiated;
            } else {
              contentNegotiationResult.encoding = availableEncodings[0];
            }
          }
          if (hasFailed) {
            continue;
          }
        }
        const { named, stars = [] } = PATTERN.composeTwoMatchResults(
          resourceMatchResult,
          headersMatchResult,
        );
        // the request is shared: what an earlier route captured before
        // declining is not a param of this one
        for (const paramName of Object.keys(request.params)) {
          delete request.params[paramName];
        }
        Object.assign(request.params, named, stars);
        fetchSecondArg.contentNegotiation = contentNegotiationResult;
        let fetchReturnValue = route.fetch(request, fetchSecondArg);
        if (
          fetchReturnValue !== null &&
          typeof fetchReturnValue === "object" &&
          typeof fetchReturnValue.then === "function"
        ) {
          fetchReturnValue = await fetchReturnValue;
        }
        // route decided not to handle in the end
        if (fetchReturnValue === null || fetchReturnValue === undefined) {
          continue;
        }
        return resolveResponse(fetchReturnValue, { request, route });
      }
      // nothing has matched fully
      // if nothing matches at all we'll send 404
      // but if url matched but METHOD was not supported we send 405
      if (wouldHaveMatched.methodSet.size) {
        return createMethodNotAllowedResponse(request, {
          allowedMethods: [...wouldHaveMatched.methodSet],
        });
      }
      if (wouldHaveMatched.requestMediaTypeSet.size) {
        return createUnsupportedMediaTypeResponse(request, {
          acceptedMediaTypes: [...wouldHaveMatched.requestMediaTypeSet],
        });
      }
      if (
        wouldHaveMatched.responseMediaTypeSet.size ||
        wouldHaveMatched.responseLanguageSet.size ||
        wouldHaveMatched.responseVersionSet.size ||
        wouldHaveMatched.responseEncodingSet.size
      ) {
        return createNotAcceptableResponse(request, {
          availableMediaTypes: [...wouldHaveMatched.responseMediaTypeSet],
          availableLanguages: [...wouldHaveMatched.responseLanguageSet],
          availableVersions: [...wouldHaveMatched.responseVersionSet],
          availableEncodings: [...wouldHaveMatched.responseEncodingSet],
        });
      }
      if (wouldHaveMatched.upgrade) {
        return {
          status: 426,
          statusText: "Upgrade Required",
          statusMessage: `The request requires the upgrade to a webSocket connection`,
        };
      }
      return createRouteNotFoundResponse(request);
    }; // end matchRoutes

    return matchRoutes(request);
  };
  const inspect = async ({ canExposeSensitiveData, fetchSecondArg }) => {
    const data = [];
    for (const route of routeSet) {
      if (someRouteHasPermissions) {
        const { permissionsRequired, permissionsToSee } = route;
        // route has no permission config → hidden from inspector
        // (unless canExposeSensitiveData is set, in which case we show it as admin-only visible)
        if (
          permissionsRequired === undefined &&
          permissionsToSee === undefined
        ) {
          if (!canExposeSensitiveData) {
            continue;
          }
          const routeData = route.toJSON({ canExposeSensitiveData });
          routeData.visibleBecauseAdmin = true;
          data.push(routeData);
          continue;
        }
        // anyone can access → always visible
        if (
          permissionsRequired !== undefined &&
          permissionsRequired.length > 0
        ) {
          if (fetchSecondArg) {
            const granted =
              await fetchSecondArg.hasPermissions(permissionsRequired);
            if (!granted) {
              // determine if route is normally visible (permissionsToSee satisfied)
              let normallyCanSee;
              if (permissionsToSee === undefined) {
                normallyCanSee = false;
              } else {
                const permsSet = await fetchSecondArg.getAllPermissions();
                normallyCanSee =
                  permissionsToSee.length === 0 ||
                  permissionsSatisfy(permsSet, permissionsToSee);
              }
              if (!normallyCanSee && !canExposeSensitiveData) {
                continue;
              }
              const routeData = route.toJSON({ canExposeSensitiveData });
              routeData.forbidden = true;
              if (!normallyCanSee) {
                routeData.visibleBecauseAdmin = true;
              }
              data.push(routeData);
              continue;
            }
          } else if (permissionsToSee === undefined) {
            if (!canExposeSensitiveData) {
              // no request context and route is not publicly visible
              continue;
            }
            const routeData = route.toJSON({ canExposeSensitiveData });
            routeData.forbidden = true;
            routeData.visibleBecauseAdmin = true;
            data.push(routeData);
            continue;
          }
        }
      }
      data.push(route.toJSON({ canExposeSensitiveData }));
    }
    return data;
  };

  if (optionsFallback) {
    const optionRouteFallback = createRoute({
      endpoint: "OPTIONS *",
      description:
        "Auto generate an OPTIONS response about a resource or the whole server.",
      declarationSource: import.meta.url,
      fetch: (request, helpers) => {
        const isForAnyRoute = request.resource === "*";
        if (isForAnyRoute) {
          const serverOPTIONS = inferServerOPTIONS();
          return createServerResourceOptionsResponse(request, serverOPTIONS);
        }
        const resourceOPTIONS = inferResourceOPTIONS(request);
        return createResourceOptionsResponse(request, resourceOPTIONS);
      },
      isFallback: true,
    });
    routeSet.add(optionRouteFallback);
  }

  Object.assign(router, {
    match,
    inspect,
  });
  return router;
};

// Turns a route descriptor (documented on startServer's `routes` param) into
// a route: matchers for the method, the resource and the headers, plus what
// the inspector shows. Throws on a malformed descriptor.
const createRoute = ({
  endpoint,
  description,
  headers,
  serverPlugin,
  permissionsRequired,
  permissionsToSee,
  availableMediaTypes = [],
  availableLanguages = [],
  availableVersions = [],
  availableEncodings = [],
  acceptedMediaTypes = [], // useful only for POST/PATCH/PUT
  fetch: routeFetchMethod, // rename because there is global.fetch and we want to be explicit
  clientCodeExample,
  isFallback,
  declarationSource,
}) => {
  if (!endpoint || typeof endpoint !== "string") {
    throw new TypeError(`endpoint must be a string, received ${endpoint}`);
  }
  const [method, resource] =
    endpoint === "*" ? ["*", "*"] : endpoint.split(" ");
  if (method !== "*" && !HTTP_METHODS.includes(method)) {
    throw new TypeError(`"${method}" is not an HTTP method`);
  }
  if (resource[0] !== "/" && resource[0] !== "*") {
    throw new TypeError(`resource must start with /, received ${resource}`);
  }
  if (typeof routeFetchMethod !== "function") {
    throw new TypeError(
      `fetch must be a function, received ${routeFetchMethod} on endpoint "${endpoint}"`,
    );
  }
  const extension = resourceToExtension(resource);
  const extensionWellKnownContentType = extension
    ? CONTENT_TYPE.fromExtension(extension)
    : null;
  if (
    availableMediaTypes.length === 0 &&
    extensionWellKnownContentType &&
    extensionWellKnownContentType !== "application/octet-stream" // this is the default extension
  ) {
    availableMediaTypes.push(extensionWellKnownContentType);
  }
  // HEAD is GET without the body (RFC 9110 §9.3.2): a GET route answers it and
  // the server drops the body when sending
  const methods =
    method === "*"
      ? HTTP_METHODS
      : method === "GET"
        ? ["GET", "HEAD"]
        : [method];
  const resourcePattern = createResourcePattern(resource);
  const headersPattern = headers ? createHeadersPattern(headers) : null;

  const isForWebSocket =
    (headers && headers["upgrade"] === "websocket") ||
    extension === ".websocket";

  const route = {
    method,
    resource,
    description,
    serverPlugin,
    permissionsRequired,
    permissionsToSee,
    availableMediaTypes,
    availableLanguages,
    availableVersions,
    availableEncodings,
    acceptedMediaTypes,
    methods,
    matchMethod:
      method === "*"
        ? () => true
        : (requestMethod) => methods.includes(requestMethod),
    matchResource:
      resource === "*"
        ? () => true
        : (requestResourceParsed) => {
            return resourcePattern.match(requestResourceParsed);
          },
    matchesEveryResource:
      resource === "*" || resourcePattern.matchesEveryResource,
    matchHeaders:
      headers === undefined
        ? () => true
        : (requestHeaders) => {
            return headersPattern.match(requestHeaders);
          },
    fetch: routeFetchMethod,
    toString: () => {
      return `${method} ${resource}`;
    },
    toJSON: ({ canExposeSensitiveData }) => {
      const meta = {};

      if (declarationSource && canExposeSensitiveData) {
        meta.declarationLink = {
          url: `javascript:window.fetch("/.internal/open_file/${encodeURIComponent(declarationSource)}")`,
          text: declarationSource,
        };

        const packageDirectory = lookupPackageDirectory(declarationSource);
        if (packageDirectory) {
          const packageFileUrl = new URL("package.json", packageDirectory);
          try {
            const packageFileText = readFileSync(packageFileUrl, "utf8");
            const packageJson = JSON.parse(packageFileText);
            const packageName = packageJson.name;
            if (packageJson.name) {
              meta.packageName = packageName;
              meta.ownerLink = {
                url: `javascript:window.fetch("/.internal/open_file/${encodeURIComponent(packageFileUrl)}")`,
                text: packageName,
              };
              const declarationUrlRelativeToOwnerPackage = urlToRelativeUrl(
                declarationSource,
                packageFileUrl,
              );
              meta.declarationLink.text = `${packageName}/${declarationUrlRelativeToOwnerPackage}`;
            }
          } catch {}
        }
      }
      return {
        method,
        methods,
        resource,
        description,
        availableMediaTypes,
        availableLanguages,
        availableVersions,
        availableEncodings,
        acceptedMediaTypes,
        isForWebSocket,
        clientCodeExample:
          typeof clientCodeExample === "function"
            ? parseFunction(clientCodeExample).body
            : typeof clientCodeExample === "string"
              ? clientCodeExample
              : undefined,
        declarationSource: canExposeSensitiveData
          ? declarationSource
          : undefined,
        meta,
      };
    },
    resourcePattern,
    isForWebSocket,
    isFallback,
  };
  return route;
};

// Returns a denied response if the request does not satisfy route access/visible config.
// Returns null if access is granted.
const checkRouteAccess = async (
  permissionsRequired,
  permissionsToSee,
  request,
  fetchSecondArg,
) => {
  // No permissionsRequired declared → route is hidden by default
  if (permissionsRequired === undefined) {
    return createRouteNotFoundResponse(request);
  }
  // permissionsRequired: [] → anyone can access
  if (permissionsRequired.length === 0) {
    return null;
  }
  // early-exit permission check (stops as soon as rule is satisfied)
  const granted = await fetchSecondArg.hasPermissions(permissionsRequired);
  if (granted) {
    return null;
  }
  // access denied — decide between 404 and 403
  if (permissionsToSee === undefined) {
    return createRouteNotFoundResponse(request);
  }
  // permissionsToSee check uses full permissions (already accumulated from hasPermissions call above)
  const permsSet = await fetchSecondArg.getAllPermissions();
  if (
    permissionsToSee.length === 0 ||
    permissionsSatisfy(permsSet, permissionsToSee)
  ) {
    return createForbiddenResponse();
  }
  return createRouteNotFoundResponse(request);
};

const createForbiddenResponse = () => {
  return {
    status: 403,
    statusText: "Forbidden",
    headers: {},
  };
};

const isRequestBodyMediaTypeSupported = (request, { acceptedMediaTypes }) => {
  const requestBodyContentType = request.headers["content-type"];
  if (!requestBodyContentType) {
    return false;
  }
  for (const acceptedMediaType of acceptedMediaTypes) {
    if (requestBodyContentType.includes(acceptedMediaType)) {
      return true;
    }
  }
  return false;
};

const createServerResourceOptionsResponse = (
  request,
  { server, resourceOptionsMap },
) => {
  const headers = server.asResponseHeaders();
  const mediaTypeNegotiated = pickContentType(request, [
    "application/json",
    "text/plain",
  ]);
  if (mediaTypeNegotiated === "application/json") {
    const perResource = {};
    for (const [resource, resourceOptions] of resourceOptionsMap) {
      perResource[resource] = resourceOptions.toJSON();
    }
    return Response.json(
      {
        server: server.toJSON(),
        perResource,
      },
      { status: 200, headers },
    );
  }
  // text/plain
  return new Response(
    `The list of endpoints available can be seen at ${routeInspectorUrl}`,
    { status: 200, headers },
  );
};
const createResourceOptionsResponse = (request, resourceOptions) => {
  const headers = resourceOptions.asResponseHeaders();
  return new Response(undefined, { status: 204, headers });
};

/**
 * Creates a 406 Not Acceptable response when content negotiation fails
 *
 * @param {Object} request - The HTTP request object
 * @param {Object} params - Content negotiation parameters
 * @param {Array<string>} params.availableMediaTypes - Content types the server can produce
 * @param {Array<string>} params.availableLanguages - Languages the server can respond with
 * @param {Array<string|number|Function>} params.availableVersions - Versions the server can respond with
 * @param {Array<string>} params.availableEncodings - Encodings the server supports
 * @returns {Object} 406 response properties
 */
const createNotAcceptableResponse = (
  request,
  {
    availableMediaTypes,
    availableLanguages,
    availableVersions,
    availableEncodings,
  },
) => {
  const unsupported = [];
  const headers = {};

  if (availableMediaTypes.length) {
    const requestAcceptHeader = request.headers["accept"];

    // Use a non-standard but semantic header name
    headers["available-media-types"] = availableMediaTypes.join(", ");

    unsupported.push({
      type: "content-type",
      message: `The server cannot produce a response in any of the media types accepted by the request: "${requestAcceptHeader}".
Available media types: ${availableMediaTypes.join(", ")}.`,
    });
  }
  if (availableLanguages.length) {
    const requestAcceptLanguageHeader = request.headers["accept-language"];

    // Use a non-standard but semantic header name
    headers["available-languages"] = availableLanguages.join(", ");

    unsupported.push({
      type: "language",
      message: `The server cannot produce a response in any of the languages accepted by the request: "${requestAcceptLanguageHeader}".
Available languages: ${availableLanguages.join(", ")}.`,
    });
  }
  if (availableVersions.length) {
    const requestAcceptVersionHeader = request.headers["accept-version"];

    // Use a non-standard but semantic header name
    headers["available-versions"] = availableVersions.join(", ");

    unsupported.push({
      type: "version",
      message: `The server cannot produce a response in any of the versions accepted by the request: "${requestAcceptVersionHeader}".
Available versions: ${availableVersions.join(", ")}.`,
    });
  }
  if (availableEncodings.length) {
    const requestAcceptEncodingHeader = request.headers["accept-encoding"];

    // Use a non-standard but semantic header name
    headers["available-encodings"] = availableEncodings.join(", ");

    unsupported.push({
      type: "encoding",
      message: `The server cannot encode the response in any of the encodings accepted by the request: "${requestAcceptEncodingHeader}".
Available encodings: ${availableEncodings.join(", ")}.`,
    });
  }

  // Special case for single negotiation failure
  if (unsupported.length === 1) {
    const [{ message }] = unsupported;
    return {
      status: 406,
      statusText: "Not Acceptable",
      statusMessage: message,
      headers,
    };
  }
  // Handle multiple negotiation failures
  let message = `The server cannot produce a response in a format acceptable to the client:`;
  for (const info of unsupported) {
    message += `\n- ${info.type} ${info.message}`;
  }
  return {
    status: 406,
    statusText: "Not Acceptable",
    statusMessage: message,
    headers,
  };
};
const createMethodNotAllowedResponse = (
  request,
  { allowedMethods = [] } = {},
) => {
  return {
    status: 405,
    statusText: "Method Not Allowed",
    statusMessage: `The HTTP method "${request.method}" is not supported for this resource.
Allowed methods: ${allowedMethods.join(", ")}`,
    headers: {
      allow: allowedMethods.join(", "),
    },
  };
};
const createUnsupportedMediaTypeResponse = (
  request,
  { acceptedMediaTypes },
) => {
  const requestContentType = request.headers["content-type"];
  const methodSpecificHeader =
    request.method === "POST"
      ? "accept-post"
      : request.method === "PATCH"
        ? "accept-patch"
        : "accept";
  const headers = {
    [methodSpecificHeader]: acceptedMediaTypes.join(", "),
  };
  const requestMethod = request.method;

  return {
    status: 415,
    statusText: "Unsupported Media Type",
    statusMessage: requestContentType
      ? `The media type "${requestContentType}" specified in the Content-Type header is not supported for ${requestMethod} requests to this resource.
    Supported media types: ${acceptedMediaTypes.join(", ")}`
      : `The Content-Type header is missing. It must be declared for ${requestMethod} requests to this resource.`,
    headers,
  };
};
const createRouteNotFoundResponse = (request) => {
  return {
    status: 404,
    statusText: "Not Found",
    statusMessage: `The URL ${request.resource} does not exist on this server.
The list of existing endpoints is available at ${routeInspectorUrl}.`,
    headers: {},
  };
};

// to predict order in chrome devtools we should put a,b,c,d,e or something
// because in chrome dev tools they are shown in alphabetic order
// also we should manipulate a timing object instead of a header to facilitate
// manipulation of the object so that the timing header response generation logic belongs to @jsenv/server
// so response can return a new timing object
// yes it's awful, feel free to PR with a better approach :)
const timingToServerTimingResponseHeaders = (timing) => {
  const serverTimingHeader = {};
  Object.keys(timing).forEach((key, index) => {
    // "a".."z" then "aa", "ab", …: names must be unique — they are the keys of
    // the header object, so a shared fallback would overwrite every entry past
    // it with the last one.
    const name =
      index < letters.length
        ? letters[index]
        : letters[Math.floor(index / letters.length) - 1] +
          letters[index % letters.length];
    const dur = timing[key];
    // a non-number duration is a marker ("served from memory cache"): it has
    // something to say (desc) but nothing to measure
    serverTimingHeader[name] =
      typeof dur === "number" ? { desc: key, dur } : { desc: key };
  });
  const serverTimingHeaderString =
    stringifyServerTimingHeader(serverTimingHeader);

  return { "server-timing": serverTimingHeaderString };
};

const stringifyServerTimingHeader = (serverTimingHeader) => {
  return stringifyMultipleHeader(serverTimingHeader, {
    validateName: validateServerTimingName,
  });
};

// (),/:;<=>?@[\]{}" Don't allowed
// Minimal length is one symbol
// Digits, alphabet characters,
// and !#$%&'*+-.^_`|~ are allowed
// https://www.w3.org/TR/2019/WD-server-timing-20190307/#the-server-timing-header-field
// https://tools.ietf.org/html/rfc7230#section-3.2.6
const validateServerTimingName = (name) => {
  const valid = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/i.test(name);
  if (!valid) {
    console.warn(`server timing contains invalid symbols`);
    return false;
  }
  return true;
};

const letters = [
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "i",
  "j",
  "k",
  "l",
  "m",
  "n",
  "o",
  "p",
  "q",
  "r",
  "s",
  "t",
  "u",
  "v",
  "w",
  "x",
  "y",
  "z",
];

const createReason = (reasonString) => {
  return {
    toString: () => reasonString,
  };
};

const STOP_REASON_INTERNAL_ERROR = createReason("Internal error");
const STOP_REASON_PROCESS_SIGHUP = createReason("process SIGHUP");
const STOP_REASON_PROCESS_SIGTERM = createReason("process SIGTERM");
const STOP_REASON_PROCESS_SIGINT = createReason("process SIGINT");
const STOP_REASON_PROCESS_BEFORE_EXIT = createReason(
  "process before exit",
);
const STOP_REASON_PROCESS_EXIT = createReason("process exit");
const STOP_REASON_NOT_SPECIFIED = createReason("not specified");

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
const startServer = async ({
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
  {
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

  {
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

  {
    // https://github.com/websockets/ws/blob/master/doc/ws.md#class-websocket
    const webSocketOrigin = https
      ? `wss://${hostname}:${port}`
      : `ws://${hostname}:${port}`;
    server.webSocketOrigin = webSocketOrigin;
    const webSocketSet = new Set();
    const loadUpgradeRequestToWebSocket = memoize(async () => {
      const { WebSocketServer } = await import("./ws/ws.js");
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

const internalErrorHtmlFileUrl = import.meta.resolve("./client/error_handler/500.html");
let internalErrorHtmlTemplate;
const readInternalErrorHtmlTemplate = () => {
  if (internalErrorHtmlTemplate === undefined) {
    internalErrorHtmlTemplate = readFileSync(
      new URL(internalErrorHtmlFileUrl),
      "utf8",
    );
  }
  return internalErrorHtmlTemplate;
};

/**
 * Server plugin turning an error thrown while handling a request into a 500
 * response (html, text or json depending on what the request accepts).
 * Without a plugin handling errors, a route that throws makes the process
 * exit. Put it last: it catches every error, so plugins handling a subset of
 * them must come before. (An error exposing `asResponse()` never reaches it:
 * the server answers it directly.)
 *
 * @param {Object} [params]
 * @param {boolean} [params.sendErrorDetails=false] - Put the error stack (and
 *   its own properties for json) in the response. Development only: a stack
 *   reveals file paths and code.
 */
const serverPluginErrorHandler = ({ sendErrorDetails = false } = {}) => {
  return {
    name: "jsenv:error_handler",
    handleError: (serverInternalError, { request }) => {
      const serverInternalErrorIsAPrimitive =
        serverInternalError === null ||
        (typeof serverInternalError !== "object" &&
          typeof serverInternalError !== "function");
      const dataToSend = serverInternalErrorIsAPrimitive
        ? {
            code: "VALUE_THROWED",
            value: serverInternalError,
          }
        : {
            code: serverInternalError.code || "UNKNOWN_ERROR",
            ...(sendErrorDetails
              ? {
                  stack: serverInternalError.stack,
                  ...serverInternalError,
                }
              : {}),
          };

      const availableContentTypes = {
        "text/html": () => {
          const renderHtmlForErrorWithoutDetails = () => {
            return `<p>Details not available: to enable them use serverPluginErrorHandler({ sendErrorDetails: true }).</p>`;
          };
          const renderHtmlForErrorWithDetails = () => {
            return errorToHTML(serverInternalError);
          };

          const internalErrorHtml = replacePlaceholdersInHtml(
            readInternalErrorHtmlTemplate(),
            {
              errorMessage: serverInternalErrorIsAPrimitive
                ? `Code inside server has thrown a literal.`
                : `Code inside server has thrown an error.`,
              errorDetailsContent: sendErrorDetails
                ? renderHtmlForErrorWithDetails()
                : renderHtmlForErrorWithoutDetails(),
            },
          );

          return {
            headers: {
              "content-type": "text/html",
              "content-length": Buffer.byteLength(internalErrorHtml),
            },
            body: internalErrorHtml,
          };
        },
        "text/plain": () => {
          let internalErrorMessage = serverInternalErrorIsAPrimitive
            ? `Code inside server has thrown a literal:`
            : `Code inside server has thrown an error:`;
          if (sendErrorDetails) {
            if (serverInternalErrorIsAPrimitive) {
              internalErrorMessage += `\n${JSON.stringify(
                serverInternalError,
                null,
                "  ",
              )}`;
            } else {
              internalErrorMessage += `\n${serverInternalError.stack}`;
            }
          } else {
            internalErrorMessage += `\nDetails not available: to enable them use serverPluginErrorHandler({ sendErrorDetails: true }).`;
          }

          return {
            headers: {
              "content-type": "text/plain",
              "content-length": Buffer.byteLength(internalErrorMessage),
            },
            body: internalErrorMessage,
          };
        },
        "application/json": () => {
          const body = JSON.stringify(dataToSend);
          return {
            headers: {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body),
            },
            body,
          };
        },
      };
      const bestContentType = pickContentType(
        request,
        Object.keys(availableContentTypes),
      );
      return availableContentTypes[bestContentType || "application/json"]();
    },
  };
};

/**
 * A response whose body is written over time (long polling, progress
 * reporting). Return it from a route `fetch`: the headers are sent right away
 * and the handler writes the body chunks whenever it wants.
 *
 * @param {(body: { write: (chunk: string|Uint8Array) => void, end: () => void }) => void | (() => void)} responseBodyHandler
 *   Receives `write` and `end`. If it returns a function, that function runs
 *   once the response is over: after `end()`, or when the client disconnects.
 * @param {Object} [init]
 * @param {number} [init.status=200]
 * @param {string} [init.statusText]
 * @param {Object} [init.headers] - `content-type` decides whether the first
 *   (empty) chunk is text or binary; defaults to text/plain.
 *
 * @example
 * {
 *   endpoint: "GET /progress",
 *   fetch: () => new ProgressiveResponse(({ write, end }) => {
 *     const interval = setInterval(() => write("."), 100);
 *     setTimeout(() => { clearInterval(interval); end(); }, 1000);
 *     return () => clearInterval(interval);
 *   }),
 * }
 */
class ProgressiveResponse {
  constructor(responseBodyHandler, { status = 200, statusText, headers } = {}) {
    const contentType = headers ? headers["content-type"] : "text/plain";
    const progressiveResponse = {
      status,
      statusText,
      headers,
      body: createObservable(({ next, complete, addTeardown }) => {
        // we must write something for fetch promise to resolve
        // this is conform to HTTP spec where client expect body to starts writing
        // before resolving response promise client side
        if (CONTENT_TYPE.isTextual(contentType)) {
          next("");
        } else {
          next(new Uint8Array());
        }
        const returnValue = responseBodyHandler({
          write: (data) => {
            next(data);
          },
          end: () => {
            complete();
          },
        });
        if (typeof returnValue === "function") {
          addTeardown(() => {
            returnValue();
          });
        }
      }),
    };
    // eslint-disable-next-line no-constructor-return
    return progressiveResponse;
  }
}

/**
 * @jsenv/server is already registering a route to handle OPTIONS request
 * so here we just need to add the CORS headers to the response
 */

const TIMING_ALLOW_ORIGIN_DISABLED = () => false;
const TIMING_ALLOW_ORIGIN_ENABLED = () => true;

const jsenvAccessControlAllowedHeaders = ["x-requested-with"];

const jsenvAccessControlAllowedMethods = [
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "OPTIONS",
];

/**
 * Server plugin adding the CORS response headers to every response, including
 * errors (a browser treats a 500 without them as a CORS failure). Disabled
 * (returns no plugin) unless `accessControlAllowRequestOrigin` is true or
 * `accessControlAllowedOrigins` is non empty.
 *
 * @param {Object} [params]
 * @param {Array<string>} [params.accessControlAllowedOrigins=[]] - Origins allowed to
 *   read responses. `*` stands for any run of characters except "/":
 *   `"https://pr-*-my-app.fly.dev"` matches every preview deployment.
 * @param {Array<string>} [params.accessControlAllowedMethods] - Defaults to
 *   GET, POST, PUT, DELETE, OPTIONS.
 * @param {Array<string>} [params.accessControlAllowedHeaders] - Defaults to `["x-requested-with"]`.
 * @param {boolean} [params.accessControlAllowRequestOrigin=false] - Reflect any request
 *   origin, whatever `accessControlAllowedOrigins` says.
 * @param {boolean} [params.accessControlAllowRequestMethod=false] - Also allow the method a
 *   preflight asks for (`access-control-request-method`).
 * @param {boolean} [params.accessControlAllowRequestHeaders=false] - Also allow the headers a
 *   preflight asks for (`access-control-request-headers`).
 * @param {boolean} [params.accessControlAllowCredentials=false] - Send
 *   `access-control-allow-credentials: true`.
 * @param {number} [params.accessControlMaxAge=600] - Seconds a browser may cache the preflight.
 * @param {boolean|Function} [params.timingAllowOrigin=false] - Send `timing-allow-origin`
 *   so the allowed origin can read resource timing (the `server-timing` header included).
 *   A `(request) => boolean` is asked once per request, so it can be the very test that
 *   decides `startServer({ serverTiming })`.
 * @returns {Object|Array} The plugin, or `[]` when CORS stays disabled.
 */
const serverPluginCORS = ({
  accessControlAllowedOrigins = [],
  accessControlAllowedMethods = jsenvAccessControlAllowedMethods,
  accessControlAllowedHeaders = jsenvAccessControlAllowedHeaders,
  accessControlAllowRequestOrigin = false,
  accessControlAllowRequestMethod = false,
  accessControlAllowRequestHeaders = false,
  accessControlAllowCredentials = false,
  // by default OPTIONS request can be cache for a long time, it's not going to change soon ?
  // we could put a lot here, see https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Access-Control-Max-Age
  accessControlMaxAge = 600,
  timingAllowOrigin = false,
} = {}) => {
  // TODO: we should check access control params and throw/warn if we find strange values

  const corsEnabled =
    accessControlAllowRequestOrigin || accessControlAllowedOrigins.length;

  if (!corsEnabled) {
    return [];
  }

  const allowedOriginChecker = createAllowedOriginChecker(
    accessControlAllowedOrigins,
  );
  const timingAllowOriginEnabled =
    typeof timingAllowOrigin === "function"
      ? timingAllowOrigin
      : timingAllowOrigin
        ? TIMING_ALLOW_ORIGIN_ENABLED
        : TIMING_ALLOW_ORIGIN_DISABLED;

  return {
    name: "jsenv:cors",
    injectResponseProperties: (request) => {
      const accessControlHeaders = generateAccessControlHeaders({
        request,
        allowedOriginChecker,
        accessControlAllowRequestOrigin,
        accessControlAllowedMethods,
        accessControlAllowRequestMethod,
        accessControlAllowedHeaders,
        accessControlAllowRequestHeaders,
        accessControlAllowCredentials,
        accessControlMaxAge,
        timingAllowOriginEnabled,
      });
      return {
        headers: accessControlHeaders,
      };
    },
  };
};

/**
 * An origin ("scheme://host:port") can never contain "*", so it is free to be
 * used as a wildcard standing for any run of characters except "/":
 * "https://pr-*-my-app.fly.dev" matches "https://pr-12-my-app.fly.dev".
 */
const createAllowedOriginChecker = (allowedOrigins) => {
  const literalOrigins = [];
  const originRegExps = [];
  for (const allowedOrigin of allowedOrigins) {
    if (allowedOrigin.includes("*")) {
      originRegExps.push(originPatternToRegExp(allowedOrigin));
    } else {
      literalOrigins.push(allowedOrigin);
    }
  }

  return {
    // sent when the request origin cannot be reflected back: a single valid
    // origin, never a pattern, and never "*" which would allow every origin.
    // With only patterns there is nothing to send.
    defaultOrigin: literalOrigins[0] ?? null,
    isAllowed: (origin) => {
      if (literalOrigins.includes(origin)) {
        return true;
      }
      for (const originRegExp of originRegExps) {
        if (originRegExp.test(origin)) {
          return true;
        }
      }
      return false;
    },
  };
};

const originPatternToRegExp = (originPattern) => {
  const source = originPattern
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[^/]*");
  return new RegExp(`^${source}$`);
};

// https://www.w3.org/TR/cors/
// https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS
const generateAccessControlHeaders = ({
  request,
  allowedOriginChecker,
  accessControlAllowRequestOrigin,
  accessControlAllowedMethods,
  accessControlAllowRequestMethod,
  accessControlAllowedHeaders,
  accessControlAllowRequestHeaders,
  accessControlAllowCredentials,
  // by default OPTIONS request can be cache for a long time, it's not going to change soon ?
  // we could put a lot here, see https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Access-Control-Max-Age
  accessControlMaxAge = 600,
  timingAllowOriginEnabled,
} = {}) => {
  const { headers } = request;
  const vary = [];

  // Access-Control-Allow-Origin must be a single value (not a list).
  // We reflect back the request's origin if it is in the allowed list.
  let allowOrigin = null;

  const requestOrigin = readRequestOrigin(headers);

  if (requestOrigin) {
    if (allowedOriginChecker.isAllowed(requestOrigin)) {
      allowOrigin = requestOrigin;
      vary.push("origin");
    } else if (accessControlAllowRequestOrigin) {
      allowOrigin = requestOrigin;
      vary.push("origin");
    }
  } else if (accessControlAllowRequestOrigin) {
    allowOrigin = "*";
  }

  if (allowOrigin === null) {
    allowOrigin = allowedOriginChecker.defaultOrigin;
  }

  const allowedMethodArray = [...accessControlAllowedMethods];
  if (
    accessControlAllowRequestMethod &&
    "access-control-request-method" in headers
  ) {
    const requestMethodName = headers["access-control-request-method"];
    if (!allowedMethodArray.includes(requestMethodName)) {
      allowedMethodArray.push(requestMethodName);
      vary.push("access-control-request-method");
    }
  }

  const allowedHeaderArray = [...accessControlAllowedHeaders];
  if (
    accessControlAllowRequestHeaders &&
    "access-control-request-headers" in headers
  ) {
    const requestHeaderNameArray =
      headers["access-control-request-headers"].split(", ");
    requestHeaderNameArray.forEach((headerName) => {
      const headerNameLowerCase = headerName.toLowerCase();
      if (!allowedHeaderArray.includes(headerNameLowerCase)) {
        allowedHeaderArray.push(headerNameLowerCase);
        if (!vary.includes("access-control-request-headers")) {
          vary.push("access-control-request-headers");
        }
      }
    });
  }

  return {
    ...(allowOrigin === null
      ? {}
      : { "access-control-allow-origin": allowOrigin }),
    "access-control-allow-methods": allowedMethodArray.join(", "),
    "access-control-allow-headers": allowedHeaderArray.join(", "),
    ...(accessControlAllowCredentials
      ? { "access-control-allow-credentials": true }
      : {}),
    "access-control-max-age": accessControlMaxAge,
    ...(allowOrigin !== null && timingAllowOriginEnabled(request)
      ? { "timing-allow-origin": allowOrigin }
      : {}),
    ...(vary.length ? { vary: vary.join(", ") } : {}),
  };
};

// the referer is a fallback for clients not sending "origin"; it comes from
// the network and may not be a url at all
const readRequestOrigin = (headers) => {
  if ("origin" in headers && headers.origin !== "null") {
    return headers.origin;
  }
  if ("referer" in headers && URL.canParse(headers.referer)) {
    return new URL(headers.referer).origin;
  }
  return null;
};

const ETAG_FOR_EMPTY_CONTENT = '"0-2jmj7l5rSw0yVb/vlWAYkK/YBwk"';

const bufferToEtag = (buffer) => {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError(`buffer expect,got ${buffer}`);
  }

  if (buffer.length === 0) {
    return ETAG_FOR_EMPTY_CONTENT;
  }

  const hash = createHash("sha1");
  hash.update(buffer, "utf8");

  return hashToEtag(hash, buffer.length);
};

const hashToEtag = (hash, length) => {
  const hashBase64String = hash.digest("base64");
  const hashBase64StringSubset = hashBase64String.slice(0, 27);

  return `"${length.toString(16)}-${hashBase64StringSubset}"`;
};

/**
 * Response listing a directory, as json (an array of names) or as an html
 * page of links depending on what the request accepts (json by default).
 *
 * @param {string|URL} url - The directory.
 * @param {Object} [params]
 * @param {Object} [params.headers={}] - Request headers, read for `accept`.
 * @param {string|URL} [params.rootDirectoryUrl] - Directory served at "/", so
 *   that the html links are relative to the server.
 * @returns {{ status: number, headers: Object, body: string }}
 */
const fetchDirectory = (
  url,
  { headers = {}, rootDirectoryUrl } = {},
) => {
  url = String(url);
  url = url[url.length - 1] === "/" ? url : `${url}/`;
  const directoryContentArray = readdirSync(new URL(url));
  const responseProducers = {
    "application/json": () => {
      const directoryContentJson = JSON.stringify(
        directoryContentArray,
        null,
        "  ",
      );
      return {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(directoryContentJson),
        },
        body: directoryContentJson,
      };
    },
    "text/html": () => {
      const directoryAsHtml = `<!DOCTYPE html>
<html>
  <head>
    <title>Directory explorer</title>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
  </head>

  <body>
    <h1>Content of directory ${escapeHtml(url)}</h1>
    <ul>
      ${directoryContentArray.map((filename) => {
        const fileUrlObject = new URL(filename, url);
        const fileUrl = String(fileUrlObject);
        let fileUrlRelativeToServer = fileUrl.slice(
          String(rootDirectoryUrl).length,
        );
        if (lstatSync(fileUrlObject).isDirectory()) {
          fileUrlRelativeToServer += "/";
        }
        const linkHtml = escapeHtml(fileUrlRelativeToServer);
        return `<li>
        <a href="/${linkHtml}">${linkHtml}</a>
      </li>`;
      }).join(`
      `)}
    </ul>
  </body>
</html>`;

      return {
        status: 200,
        headers: {
          "content-type": "text/html",
          "content-length": Buffer.byteLength(directoryAsHtml),
        },
        body: directoryAsHtml,
      };
    },
  };
  const bestContentType = pickContentType(
    { headers },
    Object.keys(responseProducers),
  );
  return responseProducers[bestContentType || "application/json"]();
};

// The file path belongs to the server machine: it joins the status text only
// when the server was started with canExposeSensitiveData.
const convertFileSystemErrorToResponseProperties = (
  error,
  { canExposeSensitiveData },
) => {
  const location = canExposeSensitiveData ? ` at ${error.path}` : "";
  // https://iojs.org/api/errors.html#errors_eacces_permission_denied
  if (isErrorWithCode(error, "EACCES")) {
    return {
      status: 403,
      statusText: `EACCES: No permission to read file${location}`,
    };
  }
  if (isErrorWithCode(error, "EPERM")) {
    return {
      status: 403,
      statusText: `EPERM: No permission to read file${location}`,
    };
  }
  if (isErrorWithCode(error, "ENOENT")) {
    return {
      status: 404,
      statusText: `ENOENT: File not found${location}`,
    };
  }
  // file access may be temporarily blocked
  // (by an antivirus scanning it because recently modified for instance)
  if (isErrorWithCode(error, "EBUSY")) {
    return {
      status: 503,
      statusText: `EBUSY: File is busy${location}`,
      headers: {
        "retry-after": 0.01, // retry in 10ms
      },
    };
  }
  // emfile means there is too many files currently opened
  if (isErrorWithCode(error, "EMFILE")) {
    return {
      status: 503,
      statusText: "EMFILE: too many file opened",
      headers: {
        "retry-after": 0.1, // retry in 100ms
      },
    };
  }
  if (isErrorWithCode(error, "EISDIR")) {
    return {
      status: 500,
      statusText: `EISDIR: Unexpected directory operation${location}`,
    };
  }
  return null;
};

const isErrorWithCode = (error, code) => {
  return typeof error === "object" && error.code === code;
};

const isFileSystemPath = (value) => {
  if (typeof value !== "string") {
    throw new TypeError(
      `isFileSystemPath first arg must be a string, got ${value}`,
    );
  }

  if (value[0] === "/") {
    return true;
  }

  return startsWithWindowsDriveLetter(value);
};

const startsWithWindowsDriveLetter = (string) => {
  const firstChar = string[0];
  if (!/[a-zA-Z]/.test(firstChar)) return false;

  const secondChar = string[1];
  if (secondChar !== ":") return false;

  return true;
};

const fileSystemPathToUrl = (value) => {
  if (!isFileSystemPath(value)) {
    throw new Error(`received an invalid value for fileSystemPath: ${value}`);
  }
  return String(pathToFileURL(value));
};

/*
 * Turns a request for a file into response properties: content type, client
 * cache (etag or mtime), compression, partial content (range requests), directory listing or main file. The
 * response is a plain object so that it composes with what the router and
 * the plugins add.
 */


/**
 * A route `fetch` serving the files of a directory. The part of the url
 * captured by the endpoint `*` (or the whole resource when there is none) is
 * resolved inside `directoryUrl`; a url escaping it is answered with 403.
 *
 * @param {string|URL} directoryUrl - `file://` url (or filesystem path) of the directory to serve.
 * @param {Object} [options] - See {@link fetchFileSystem}.
 * @returns {(request: Object, helpers: Object) => Promise<Object|null>}
 *
 * @example
 * {
 *   endpoint: "GET /assets/*",
 *   fetch: createFileSystemFetch(import.meta.resolve("./assets/"), { etagEnabled: true }),
 * }
 */
const createFileSystemFetch = (directoryUrl, options) => {
  return (request, helpers) => {
    return fetchFileSystem(request, helpers, directoryUrl, options);
  };
};

/**
 * Serve a file of `directoryUrl` for `request`. Declines (`null`) any method
 * other than GET and HEAD. File paths appear in the status text only when the
 * server runs with `canExposeSensitiveData`.
 *
 * @param {Object} request - The request given to a route `fetch`.
 * @param {Object} [helpers] - The helpers given to a route `fetch` (used for `timing` and `canExposeSensitiveData`).
 * @param {string|URL} directoryUrl - `file://` url (or filesystem path) of the directory to serve.
 * @param {Object} [options]
 * @param {string} [options.mainFileRelativeUrl] - File served for the root of `directoryUrl`
 *   and, as a fallback, for extension-less urls that do not exist (client side routing).
 *   A subdirectory still gets 403 unless `canReadDirectory`.
 * @param {boolean} [options.etagEnabled=false] - Send an `etag` (hash of the content) and
 *   answer 304 to a matching `if-none-match`.
 * @param {boolean} [options.etagMemory=true] - Remember etags per file (invalidated when the
 *   file stats change) so that a file is hashed once.
 * @param {number} [options.etagMemoryMaxSize=1000] - Files remembered at most.
 * @param {boolean} [options.mtimeEnabled=false] - Send `last-modified` and answer 304 to
 *   `if-modified-since` (second precision). Ignored when `etagEnabled` is set.
 * @param {boolean} [options.compressionEnabled=false] - Compress textual files with brotli,
 *   gzip or deflate according to `accept-encoding`.
 * @param {number} [options.compressionSizeThreshold=1024] - Files smaller than that (bytes) are not compressed.
 * @param {boolean} [options.precompressionEnabled=false] - Send `main.js.br`, when it exists and
 *   `accept-encoding` allows brotli, for a request to `main.js`. These files are written by
 *   `precompression` in the build of @jsenv/core; one left from an other version of the file
 *   would be sent all the same.
 * @param {string|((request: Object) => string)} [options.cacheControl] - The `cache-control`
 *   response header. Defaults to 30 days immutable for versioned urls (see `isVersioned`) and
 *   `private,max-age=0,must-revalidate` otherwise. `"no-store"` disables etag and mtime.
 * @param {(request: Object) => boolean} [options.isVersioned] - Tells if a url is versioned
 *   (its content never changes). Defaults to "has a `v` search param".
 * @param {boolean} [options.canReadDirectory=false] - Answer a directory with its listing
 *   (json or html, see {@link fetchDirectory}) instead of 403.
 * @param {() => string|URL|null} [options.ENOENTFallback] - Called when the file does not exist;
 *   the file url it returns is served instead.
 * @returns {Promise<Object|null>} Response properties, `null` when the method is not GET/HEAD.
 */
const fetchFileSystem = async (
  request,
  helpers,
  directoryUrl,
  {
    mainFileRelativeUrl = null,
    etagEnabled = false,
    etagMemory = true,
    etagMemoryMaxSize = 1000,
    mtimeEnabled = false,
    compressionEnabled = false,
    compressionSizeThreshold = 1024,
    precompressionEnabled = false,
    cacheControl,
    isVersioned = defaultIsVersioned,
    canReadDirectory = false,
    ENOENTFallback = () => null,
  } = {},
) => {
  let directoryUrlString = asUrlString(directoryUrl);
  if (!directoryUrlString) {
    throw new TypeError(
      `directoryUrl must be a string or an url, got ${directoryUrl}`,
    );
  }
  if (!directoryUrlString.startsWith("file://")) {
    throw new Error(
      `directoryUrl must start with "file://", got ${directoryUrlString}`,
    );
  }
  if (!directoryUrlString.endsWith("/")) {
    directoryUrlString = `${directoryUrlString}/`;
  }
  const canExposeSensitiveData = Boolean(
    helpers && helpers.canExposeSensitiveData,
  );
  let resource;
  if (request.params && "0" in request.params) {
    // the router decodes params: "a%23b.txt" is "a#b.txt" here, and must be
    // encoded again to be resolved as a url
    resource = request.params["0"].split("/").map(encodeURIComponent).join("/");
  } else {
    resource = request.resource;
  }
  // the resource is resolved against the served directory, so it must stay a
  // relative reference: a leading slash would resolve to the filesystem root
  resource = resource.replace(/^\/+/, "");
  const filesystemUrl = new URL(resource, directoryUrlString);
  const urlString = asUrlString(filesystemUrl);
  if (!urlIsOrIsInsideOf(urlString, directoryUrlString)) {
    return {
      status: 403,
      statusText: "not allowed to read outside root directory",
    };
  }

  if (cacheControl === undefined) {
    cacheControl = isVersioned(request)
      ? `private,max-age=${SECONDS_IN_30_DAYS},immutable`
      : "private,max-age=0,must-revalidate";
  } else if (typeof cacheControl === "function") {
    cacheControl = cacheControl(request);
  }

  // here you might be tempted to add || cacheControl === 'no-cache'
  // but no-cache means resource can be cached but must be revalidated (yeah naming is strange)
  // https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control#Cacheability
  if (cacheControl === "no-store") {
    if (etagEnabled) {
      console.warn(`cannot enable etag when cache-control is ${cacheControl}`);
      etagEnabled = false;
    }
    if (mtimeEnabled) {
      console.warn(`cannot enable mtime when cache-control is ${cacheControl}`);
      mtimeEnabled = false;
    }
  }
  if (etagEnabled && mtimeEnabled) {
    console.warn(
      `cannot enable both etag and mtime, mtime disabled in favor of etag.`,
    );
    mtimeEnabled = false;
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return null;
  }

  const serveFile = async (fileUrl) => {
    try {
      const readStatTiming = helpers?.timing("file service>read file stat");
      const fileStat = await stat(new URL(fileUrl));
      readStatTiming?.end();

      if (fileStat.isDirectory()) {
        if (canReadDirectory) {
          return fetchDirectory(fileUrl, {
            headers: request.headers,
            rootDirectoryUrl: directoryUrlString,
          });
        }
        if (mainFileRelativeUrl && fileUrl === directoryUrlString) {
          return serveFile(new URL(mainFileRelativeUrl, directoryUrl).href);
        }
        return {
          status: 403,
          statusText: "not allowed to read directory",
        };
      }
      // not a file, give up
      if (!fileStat.isFile()) {
        return {
          status: 404,
        };
      }

      const clientCacheResponse = await getClientCacheResponse({
        headers: request.headers,
        helpers,
        etagEnabled,
        etagMemory,
        etagMemoryMaxSize,
        mtimeEnabled,
        fileStat,
        fileUrl,
      });

      const isTextual = CONTENT_TYPE.isTextual(
        CONTENT_TYPE.fromUrlExtension(fileUrl),
      );
      const canCompress =
        compressionEnabled &&
        fileStat.size >= compressionSizeThreshold &&
        isTextual;
      const precompressedFile =
        precompressionEnabled && isTextual
          ? await findPrecompressedFile(fileUrl)
          : null;
      // whatever this response ends up being, a cache must know that another
      // request can get the file encoded differently
      const varyHeaders =
        canCompress || precompressedFile ? { vary: "accept-encoding" } : {};

      // send 304 (redirect response to client cache)
      // because the response body does not have to be transmitted
      if (clientCacheResponse.status === 304) {
        return composeTwoResponses(
          {
            headers: {
              ...(cacheControl ? { "cache-control": cacheControl } : {}),
              ...varyHeaders,
            },
          },
          clientCacheResponse,
        );
      }

      const withBody = request.method !== "HEAD";
      let response;
      if (precompressedFile) {
        response = await getPrecompressedResponse({
          headers: request.headers,
          fileUrl,
          precompressedFile,
          withBody,
        });
      }
      if (!response && canCompress) {
        response = await getCompressedResponse({
          headers: request.headers,
          fileUrl,
          withBody,
        });
      }
      if (!response) {
        // A range is a range of the file: it is ignored, as http allows, when
        // the response is compressed.
        const range =
          request.method === "GET"
            ? readRange(request.headers, {
                size: fileStat.size,
                validators: clientCacheResponse.headers,
              })
            : null;
        if (range === RANGE_NOT_SATISFIABLE) {
          return {
            status: 416,
            headers: {
              "accept-ranges": "bytes",
              "content-range": `bytes */${fileStat.size}`,
            },
          };
        }
        response = await getRawResponse({
          fileStat,
          fileUrl,
          withBody,
          range,
        });
      }

      const intermediateResponse = composeTwoResponses(
        {
          headers: {
            ...(cacheControl ? { "cache-control": cacheControl } : {}),
            ...varyHeaders,
            // even if client cache is disabled, server can still
            // send his own cache control but client should just ignore it
            // and keep sending cache-control: 'no-store'
            // if not, uncomment the line below to preserve client
            // desire to ignore cache
            // ...(headers["cache-control"] === "no-store" ? { "cache-control": "no-store" } : {}),
          },
        },
        response,
      );
      return composeTwoResponses(intermediateResponse, {
        headers: clientCacheResponse.headers || {},
      });
    } catch (e) {
      if (e.code === "ENOENT") {
        if (mainFileRelativeUrl) {
          if (
            !urlToExtension(fileUrl) &&
            !urlToPathname(fileUrl).endsWith("/")
          ) {
            const mainFileUrl = new URL(mainFileRelativeUrl, directoryUrl);
            return serveFile(mainFileUrl);
          }
        }
        const fallbackFileUrl = ENOENTFallback();
        if (fallbackFileUrl) {
          return serveFile(fallbackFileUrl);
        }
      }
      return composeTwoResponses(
        {
          headers: {
            ...(cacheControl ? { "cache-control": cacheControl } : {}),
          },
        },
        convertFileSystemErrorToResponseProperties(e, {
          canExposeSensitiveData,
        }) || {},
      );
    }
  };

  return serveFile(`file://${new URL(urlString).pathname}`);
};

const getClientCacheResponse = async ({
  headers,
  helpers,
  etagEnabled,
  etagMemory,
  etagMemoryMaxSize,
  mtimeEnabled,
  fileStat,
  fileUrl,
}) => {
  // here you might be tempted to add || headers["cache-control"] === "no-cache"
  // but no-cache means resource can be cache but must be revalidated (yeah naming is strange)
  // https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cache-Control#Cacheability

  if (
    headers["cache-control"] === "no-store" ||
    // let's disable it on no-cache too
    headers["cache-control"] === "no-cache"
  ) {
    return { status: 200 };
  }

  if (etagEnabled) {
    return getEtagResponse({
      headers,
      helpers,
      etagMemory,
      etagMemoryMaxSize,
      fileStat,
      fileUrl,
    });
  }

  if (mtimeEnabled) {
    return getMtimeResponse({
      headers,
      fileStat,
    });
  }

  return { status: 200 };
};

const getEtagResponse = async ({
  headers,
  helpers,
  etagMemory,
  etagMemoryMaxSize,
  fileUrl,
  fileStat,
}) => {
  const etagTiming = helpers?.timing("file service>generate file etag");
  const fileContentEtag = await computeEtag({
    etagMemory,
    etagMemoryMaxSize,
    fileUrl,
    fileStat,
  });
  etagTiming?.end();

  if (
    "if-none-match" in headers &&
    ifNoneMatchIncludesEtag(headers["if-none-match"], fileContentEtag)
  ) {
    return {
      status: 304,
      headers: {
        etag: fileContentEtag,
      },
    };
  }

  return {
    status: 200,
    headers: {
      etag: fileContentEtag,
    },
  };
};

// "*", or a list of etags compared without their weakness (RFC 9110 section
// 13.1.2): a proxy compressing a response turns its etag into a weak one,
// W/"...", that the client then sends back.
const ifNoneMatchIncludesEtag = (ifNoneMatch, etag) => {
  if (ifNoneMatch === etag || ifNoneMatch.trim() === "*") {
    return true;
  }
  for (const candidate of ifNoneMatch.split(",")) {
    const candidateTrimmed = candidate.trim();
    const candidateStrong = candidateTrimmed.startsWith("W/")
      ? candidateTrimmed.slice(2)
      : candidateTrimmed;
    if (candidateStrong === etag) {
      return true;
    }
  }
  return false;
};

const ETAG_MEMORY_MAP = new Map();
const computeEtag = async ({
  etagMemory,
  etagMemoryMaxSize,
  fileUrl,
  fileStat,
}) => {
  if (etagMemory) {
    const etagMemoryEntry = ETAG_MEMORY_MAP.get(fileUrl);
    if (
      etagMemoryEntry &&
      fileStatAreTheSame(etagMemoryEntry.fileStat, fileStat)
    ) {
      return etagMemoryEntry.eTag;
    }
  }
  const eTag =
    fileStat.size <= FILE_SIZE_READ_AT_ONCE
      ? bufferToEtag(await readFile(new URL(fileUrl)))
      : await computeEtagOfBigFile(fileUrl);
  if (etagMemory) {
    if (ETAG_MEMORY_MAP.size >= etagMemoryMaxSize) {
      // a Map iterates in insertion order: the first key is the oldest entry
      const oldestKey = ETAG_MEMORY_MAP.keys().next().value;
      ETAG_MEMORY_MAP.delete(oldestKey);
    }
    ETAG_MEMORY_MAP.set(fileUrl, { fileStat, eTag });
  }
  return eTag;
};

const computeEtagOfBigFile = async (fileUrl) => {
  const hash = createHash("sha1");
  const fileReadableStream = createReadStream(new URL(fileUrl));
  await pipeline$1(fileReadableStream, hash);
  return hashToEtag(hash, fileReadableStream.bytesRead);
};

// https://nodejs.org/api/fs.html#fs_class_fs_stats
const fileStatAreTheSame = (leftFileStat, rightFileStat) => {
  return fileStatKeysToCompare.every((keyToCompare) => {
    const leftValue = leftFileStat[keyToCompare];
    const rightValue = rightFileStat[keyToCompare];
    return leftValue === rightValue;
  });
};
const fileStatKeysToCompare = [
  // mtime the the most likely to change, check it first
  "mtimeMs",
  "size",
  "ctimeMs",
  "ino",
  "mode",
  "uid",
  "gid",
  "blksize",
];

const getMtimeResponse = async ({ headers, fileStat }) => {
  if ("if-modified-since" in headers) {
    let cachedModificationDate;
    try {
      cachedModificationDate = new Date(headers["if-modified-since"]);
    } catch {
      return {
        status: 400,
        statusText: "if-modified-since header is not a valid date",
      };
    }

    const actualModificationDate = dateToSecondsPrecision(fileStat.mtime);
    if (Number(cachedModificationDate) >= Number(actualModificationDate)) {
      return {
        status: 304,
      };
    }
  }

  return {
    status: 200,
    headers: {
      "last-modified": dateToUTCString(fileStat.mtime),
    },
  };
};

const PRECOMPRESSION_FORMAT = "br";
const findPrecompressedFile = async (fileUrl) => {
  const precompressedFileUrl = `${fileUrl}.${PRECOMPRESSION_FORMAT}`;
  try {
    const precompressedFileStat = await stat(new URL(precompressedFileUrl));
    return precompressedFileStat.isFile()
      ? { url: precompressedFileUrl, stat: precompressedFileStat }
      : null;
  } catch (e) {
    if (e.code === "ENOENT") {
      return null;
    }
    throw e;
  }
};
const getPrecompressedResponse = async ({
  headers,
  fileUrl,
  precompressedFile,
  withBody,
}) => {
  if (!pickContentEncoding({ headers }, [PRECOMPRESSION_FORMAT])) {
    return null;
  }
  const response = await getRawResponse({
    fileUrl: precompressedFile.url,
    fileStat: precompressedFile.stat,
    withBody,
  });
  return {
    status: response.status,
    headers: {
      "content-type": CONTENT_TYPE.fromUrlExtension(fileUrl),
      "content-encoding": PRECOMPRESSION_FORMAT,
      "content-length": response.headers["content-length"],
    },
    body: response.body,
  };
};

const getCompressedResponse = async ({ fileUrl, headers, withBody }) => {
  const acceptedCompressionFormat = pickContentEncoding(
    { headers },
    COMPRESSION_FORMATS,
  );
  if (!acceptedCompressionFormat) {
    return null;
  }

  return {
    status: 200,
    headers: {
      "content-type": CONTENT_TYPE.fromUrlExtension(fileUrl),
      "content-encoding": acceptedCompressionFormat,
    },
    body: withBody
      ? pipeline(
          await openFileReadableStream(fileUrl),
          compressorFactories[acceptedCompressionFormat](),
          // errors are emitted on the returned stream, where whoever sends the
          // body listens; destroying it closes the file
          () => {},
        )
      : undefined,
  };
};

// Opening the file before responding is what lets a file that cannot be read
// (permissions, too many open files) be answered 403 or 503: once the headers
// are sent the response can only be cut.
const openFileReadableStream = async (fileUrl, options) => {
  const fileHandle = await open(new URL(fileUrl));
  return fileHandle.createReadStream(options);
};

// Brotli's default quality (11) is meant for compressing assets once, ahead
// of time: it is an order of magnitude slower than gzip. For compression at
// request time, quality 4 costs about as much cpu as gzip while still
// compressing better.
const BROTLI_QUALITY_FOR_ON_THE_FLY_COMPRESSION = 4;

const compressorFactories = {
  br: () => {
    return createBrotliCompress({
      params: {
        [constants.BROTLI_PARAM_QUALITY]:
          BROTLI_QUALITY_FOR_ON_THE_FLY_COMPRESSION,
      },
    });
  },
  deflate: () => createDeflate(),
  gzip: () => createGzip(),
};
const COMPRESSION_FORMATS = Object.keys(compressorFactories);

// Up to that size a file is read in memory rather than streamed: one read
// costs much less than setting up a stream.
const FILE_SIZE_READ_AT_ONCE = 64 * 1024;

const RANGE_NOT_SATISFIABLE = {};

// https://www.rfc-editor.org/rfc/rfc9110#section-14
// Returns null when the whole file must be sent: no range, one that cannot be
// read, several of them (allowed by http, a client asking for several must
// handle the whole file), or a file that changed since the client got the
// beginning ("if-range").
const readRange = (headers, { size, validators = {} }) => {
  const rangeHeader = headers["range"];
  if (!rangeHeader) {
    return null;
  }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }
  const ifRange = headers["if-range"];
  if (
    ifRange &&
    ifRange !== validators["etag"] &&
    ifRange !== validators["last-modified"]
  ) {
    return null;
  }
  const [, startString, endString] = match;
  if (startString === "") {
    if (endString === "") {
      return null;
    }
    // "bytes=-500": the last 500 bytes
    const length = Number(endString);
    if (length === 0 || size === 0) {
      return RANGE_NOT_SATISFIABLE;
    }
    return { start: length > size ? 0 : size - length, end: size - 1 };
  }
  const start = Number(startString);
  const lastByte = size - 1;
  const endRequested = endString === "" ? lastByte : Number(endString);
  if (endString !== "" && endRequested < start) {
    return null;
  }
  if (start > lastByte) {
    return RANGE_NOT_SATISFIABLE;
  }
  return { start, end: endRequested > lastByte ? lastByte : endRequested };
};

const getRawResponse = async ({ fileUrl, fileStat, withBody, range }) => {
  if (range) {
    const { start, end } = range;
    return {
      status: 206,
      headers: {
        "content-type": CONTENT_TYPE.fromUrlExtension(fileUrl),
        "content-length": end - start + 1,
        "content-range": `bytes ${start}-${end}/${fileStat.size}`,
        "accept-ranges": "bytes",
      },
      body: await openFileReadableStream(fileUrl, { start, end }),
    };
  }
  let contentLength = fileStat.size;
  let body;
  if (withBody) {
    if (fileStat.size <= FILE_SIZE_READ_AT_ONCE) {
      body = await readFile(new URL(fileUrl));
      contentLength = body.length;
    } else {
      body = await openFileReadableStream(fileUrl, {
        // a file growing meanwhile must not exceed the announced length
        end: fileStat.size - 1,
      });
    }
  }
  return {
    status: 200,
    headers: {
      "content-type": CONTENT_TYPE.fromUrlExtension(fileUrl),
      "content-length": contentLength,
      "accept-ranges": "bytes",
    },
    body,
  };
};

// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date/toUTCString
const dateToUTCString = (date) => date.toUTCString();

const dateToSecondsPrecision = (date) => {
  const dateWithSecondsPrecision = new Date(date);
  dateWithSecondsPrecision.setMilliseconds(0);
  return dateWithSecondsPrecision;
};

const asUrlString = (value) => {
  if (value instanceof URL) {
    return value.href;
  }
  if (typeof value === "string") {
    if (isFileSystemPath(value)) {
      return fileSystemPathToUrl(value);
    }
    try {
      const urlObject = new URL(value);
      return String(urlObject);
    } catch {
      return null;
    }
  }
  return null;
};

const SECONDS_IN_30_DAYS = 60 * 60 * 24 * 30;

const defaultIsVersioned = (request) => {
  if (!request.url) {
    return false;
  }
  return new URL(request.url).searchParams.has("v");
};

/**
 * Server plugin logging a warning when a response does not honor what the
 * request accepts (`accept`, `accept-language`, `accept-encoding`). A
 * development aid: it changes nothing in the response.
 */
const serverPluginResponseAcceptanceCheck = () => {
  return {
    name: "jsenv:response_acceptance_check",
    inspectResponse: (request, { response, warn }) => {
      checkResponseAcceptance(request, response, { warn });
    },
  };
};

const checkResponseAcceptance = (request, response, { warn }) => {
  const requestAcceptHeader = request.headers.accept;
  const responseContentTypeHeader = response.headers["content-type"];
  if (
    requestAcceptHeader &&
    responseContentTypeHeader &&
    !pickContentType(request, [responseContentTypeHeader])
  ) {
    warn(`response content type is not in the request accepted content types.
--- response content-type header ---
${responseContentTypeHeader}
--- request accept header ---
${requestAcceptHeader}`);
  }

  const requestAcceptLanguageHeader = request.headers["accept-language"];
  const responseContentLanguageHeader = response.headers["content-language"];
  if (
    requestAcceptLanguageHeader &&
    responseContentLanguageHeader &&
    !pickContentLanguage(request, [responseContentLanguageHeader])
  ) {
    warn(`response language is not in the request accepted language.
--- response content-language header ---
${responseContentLanguageHeader}
--- request accept-language header ---
${requestAcceptLanguageHeader}`);
  }

  const requestAcceptEncodingHeader = request.headers["accept-encoding"];
  const responseContentEncodingHeader = response.headers["content-encoding"];
  if (
    requestAcceptEncodingHeader &&
    responseContentEncodingHeader &&
    !pickContentEncoding(request, [responseContentEncodingHeader])
  ) {
    warn(`response encoding is not in the request accepted encoding.
--- response content-encoding header ---
${responseContentEncodingHeader}
--- request accept-encoding header ---
${requestAcceptEncodingHeader}`);
  }
};

/**
 * Server plugin rewriting request resources before routing, from url
 * patterns to their replacement: `{ "/old/*": "/new/*", "/index": "/" }`
 * (patterns as in @jsenv/url-meta). The search params of the request are
 * kept unless the replacement has its own.
 *
 * @param {Object<string, string>} resourceAliases
 */
const serverPluginRequestAliases = (resourceAliases) => {
  const aliases = {};
  Object.keys(resourceAliases).forEach((key) => {
    aliases[asFileUrl(key)] = asFileUrl(resourceAliases[key]);
  });
  return {
    name: "jsenv:request_aliases",
    redirectRequest: (request) => {
      const resourceBeforeAlias = request.resource;
      const urlAfterAliasing = URL_META.applyAliases({
        url: asFileUrl(request.pathname),
        aliases,
      });
      const resourceAfterAlias = urlAfterAliasing.slice("file://".length);
      if (resourceBeforeAlias === resourceAfterAlias) {
        return null;
      }
      const resource = replaceResource(resourceBeforeAlias, resourceAfterAlias);
      return { resource };
    },
  };
};

const asFileUrl = (specifier) => new URL(specifier, "file:///").href;

const replaceResource = (resourceBeforeAlias, newValue) => {
  const urlObject = new URL(resourceBeforeAlias, "file:///");
  const searchSeparatorIndex = newValue.indexOf("?");
  if (searchSeparatorIndex > -1) {
    return newValue; // let new value override search params
  }
  urlObject.pathname = newValue;
  const resource = `${urlObject.pathname}${urlObject.search}`;
  return resource;
};

export { LazyServerEvents, ProgressiveResponse, STOP_REASON_INTERNAL_ERROR, STOP_REASON_NOT_SPECIFIED, STOP_REASON_PROCESS_BEFORE_EXIT, STOP_REASON_PROCESS_EXIT, STOP_REASON_PROCESS_SIGHUP, STOP_REASON_PROCESS_SIGINT, STOP_REASON_PROCESS_SIGTERM, ServerEvents, WebSocketResponse, composeTwoResponses, createFileSystemFetch, createPluginsController, fetchDirectory, fetchFileSystem, findFreePort, jsenvAccessControlAllowedHeaders, jsenvAccessControlAllowedMethods, pickContentEncoding, pickContentLanguage, pickContentType, serverPluginCORS, serverPluginErrorHandler, serverPluginRequestAliases, serverPluginResponseAcceptanceCheck, startServer };
