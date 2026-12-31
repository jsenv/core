/*
 * Turns a request for a file into response properties: content type, client
 * cache (etag or mtime), compression, partial content (range requests), directory listing or main file. The
 * response is a plain object so that it composes with what the router and
 * the plugins add.
 */

import { urlIsOrIsInsideOf, urlToExtension, urlToPathname } from "@jsenv/urls";
import { CONTENT_TYPE } from "@jsenv/utils/src/content_type/content_type.js";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile, stat } from "node:fs/promises";
import { pipeline } from "node:stream";
import { pipeline as pipelineAsync } from "node:stream/promises";
import {
  constants as zlibConstants,
  createBrotliCompress,
  createDeflate,
  createGzip,
} from "node:zlib";

import { pickContentEncoding } from "../../content_negotiation/pick_content_encoding.js";
import { composeTwoResponses } from "../../internal/response_composition.js";
import { bufferToEtag, hashToEtag } from "./etag.js";
import { fetchDirectory } from "./fetch_directory.js";
import { convertFileSystemErrorToResponseProperties } from "./filesystem_error_to_response.js";
import {
  fileSystemPathToUrl,
  isFileSystemPath,
} from "./filesystem_path_and_url.js";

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
export const createFileSystemFetch = (directoryUrl, options) => {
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
export const fetchFileSystem = async (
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
  await pipelineAsync(fileReadableStream, hash);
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
        [zlibConstants.BROTLI_PARAM_QUALITY]:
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
