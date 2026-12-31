/*
 * The brotli version of the build files, for a server to send as is
 * ("precompressionEnabled" in @jsenv/server).
 *
 * What compresses during a request favours speed: a proxy or a cdn sends files a
 * third to a half bigger than what brotli does at its best. That takes seconds,
 * paid here once per build.
 *
 * Only brotli: every browser running js modules accepts it. A client that does
 * not gets the file itself, compressed or not by whatever is in front of it.
 */

import {
  asUrlWithoutSearch,
  urlToExtension,
  urlToRelativeUrl,
} from "@jsenv/urls";
import { CONTENT_TYPE } from "@jsenv/utils/src/content_type/content_type.js";
import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants } from "node:zlib";

const brotliCompressAsync = promisify(brotliCompress);

// under that size the response headers weigh as much as what is saved
const PRECOMPRESSION_SIZE_THRESHOLD = 1024;

/**
 * @param {Object} buildFileContents - Content of each build file, by build relative url.
 * @param {{ buildDirectoryUrl: string }} options
 * @returns {Promise<Object>} The compressed files only, by build relative url.
 */
export const precompressBuildFiles = async (
  buildFileContents,
  { buildDirectoryUrl },
) => {
  const compressedFileContents = {};
  await Promise.all(
    Object.keys(buildFileContents).map(async (buildRelativeUrl) => {
      // the version of a file can be in its url, "main.js?v=abc": the name on
      // disk is what comes before
      const fileUrl = asUrlWithoutSearch(
        new URL(buildRelativeUrl, buildDirectoryUrl).href,
      );
      // read by devtools only
      if (urlToExtension(fileUrl) === ".map") {
        return;
      }
      if (!CONTENT_TYPE.isTextual(CONTENT_TYPE.fromUrlExtension(fileUrl))) {
        return;
      }
      const buffer = Buffer.from(buildFileContents[buildRelativeUrl]);
      if (buffer.length < PRECOMPRESSION_SIZE_THRESHOLD) {
        return;
      }
      const compressedBuffer = await brotliCompressAsync(buffer, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]:
            zlibConstants.BROTLI_MAX_QUALITY,
          [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: buffer.length,
        },
      });
      if (compressedBuffer.length < buffer.length) {
        const compressedFileRelativeUrl = urlToRelativeUrl(
          `${fileUrl}.br`,
          buildDirectoryUrl,
        );
        compressedFileContents[compressedFileRelativeUrl] = compressedBuffer;
      }
    }),
  );
  return compressedFileContents;
};
