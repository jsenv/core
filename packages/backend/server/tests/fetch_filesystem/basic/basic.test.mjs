import { assert } from "@jsenv/assert";
import {
  readEntryModificationTime,
  writeEntryModificationTime,
  writeFileStructureSync,
  writeFileSync,
} from "@jsenv/filesystem";
import { fetchFileSystem } from "@jsenv/server";
import { bufferToEtag } from "@jsenv/server/src/plugins/filesystem/etag.js";
import { unlinkSync } from "node:fs";

if (process.platform === "win32") {
  process.exit(0);
}

const gitIgnoredDirectoryUrl = import.meta.resolve("./git_ignored/");

// a response body is a file stream: it is read to the end before the directory
// is reset, a stream whose file disappears before it opens emits an error
const consumeBody = (body) => {
  if (Buffer.isBuffer(body)) {
    return undefined;
  }
  return new Promise((resolve, reject) => {
    body.on("error", reject);
    body.on("close", resolve);
    body.resume();
  });
};

// 200 on file
{
  writeFileStructureSync(gitIgnoredDirectoryUrl, {});
  const fileUrl = new URL("./file.js", gitIgnoredDirectoryUrl).href;
  const fileBuffer = Buffer.from(`const a = true`);
  writeFileSync(fileUrl, fileBuffer);

  const actual = await fetchFileSystem(
    {
      method: "GET",
      resource: "/file.js?ok=true",
      url: `${fileUrl}?ok=true`,
      headers: {
        "cache-control": "no-store",
        "content-type": "text/javascript",
        "content-length": fileBuffer.length,
      },
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      cacheControl: "no-store",
    },
  );
  const expect = {
    status: 200,
    statusText: undefined,
    statusMessage: undefined,
    headers: {
      "cache-control": "no-store",
      "content-length": 14,
      "accept-ranges": "bytes",
      "content-type": "text/javascript",
    },
    body: actual.body,
    timing: undefined,
  };
  assert({ actual, expect });
  await consumeBody(actual.body);
}

// 404 if file is missing
// (skipped on windows due to EPERM failing the test)
// should likely be fixed by something like https://github.com/electron/get/pull/145/files
{
  writeFileStructureSync(gitIgnoredDirectoryUrl, {});
  const fileUrl = new URL("./toto", gitIgnoredDirectoryUrl).href;
  const actual = await fetchFileSystem(
    {
      method: "HEAD",
      resource: "/toto",
      url: fileUrl,
      headers: {},
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      canReadDirectory: true,
      etagEnabled: true,
      compressionEnabled: true,
      compressionSizeThreshold: 1,
    },
  );
  const expect = {
    status: 404,
    statusText: `ENOENT: File not found`,
    statusMessage: undefined,
    headers: {
      "cache-control": "private,max-age=0,must-revalidate",
    },
    body: undefined,
    timing: undefined,
  };
  assert({ actual, expect });
}

// 304 if file not modified (using etag)
{
  writeFileStructureSync(gitIgnoredDirectoryUrl, {});
  const fileUrl = new URL("./file.js", gitIgnoredDirectoryUrl).href;
  const fileBuffer = Buffer.from(`const a = true`);
  const fileBufferModified = Buffer.from(`const a = false`);

  writeFileSync(fileUrl, fileBuffer);
  const response = await fetchFileSystem(
    {
      method: "GET",
      resource: "/file.js",
      url: fileUrl,
      headers: {},
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      etagEnabled: true,
    },
  );

  {
    const actual = {
      status: response.status,
      headers: response.headers,
      body: response.body,
    };
    const expect = {
      status: 200,
      headers: {
        "cache-control": "private,max-age=0,must-revalidate",
        "content-type": "text/javascript",
        "content-length": fileBuffer.length,
        "accept-ranges": "bytes",
        "etag": bufferToEtag(fileBuffer),
      },
      body: actual.body,
    };
    assert({ actual, expect });
  }

  // do an other request with if-none-match
  const secondResponse = await fetchFileSystem(
    {
      method: "GET",
      resource: "/file.js",
      url: fileUrl,
      headers: {
        "if-none-match": response.headers.etag,
      },
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      etagEnabled: true,
    },
  );
  {
    const actual = {
      status: secondResponse.status,
      headers: secondResponse.headers,
    };
    const expect = {
      status: 304,
      headers: {
        "cache-control": "private,max-age=0,must-revalidate",
        "etag": bufferToEtag(fileBuffer),
      },
    };
    assert({ actual, expect });
  }

  // modifiy the file content, then third request
  writeFileSync(fileUrl, fileBufferModified);
  const thirdResponse = await fetchFileSystem(
    {
      method: "GET",
      resource: "/file.js",
      url: fileUrl,
      headers: {
        "if-none-match": response.headers.etag,
      },
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      etagEnabled: true,
    },
  );
  {
    const actual = {
      status: thirdResponse.status,
      headers: thirdResponse.headers,
    };
    const expect = {
      status: 200,
      headers: {
        "cache-control": "private,max-age=0,must-revalidate",
        "content-type": "text/javascript",
        "content-length": fileBufferModified.length,
        "accept-ranges": "bytes",
        "etag": bufferToEtag(fileBufferModified),
      },
    };
    assert({ actual, expect });
  }
  await consumeBody(response.body);
  await consumeBody(thirdResponse.body);
}

// 304 if file not mofified (using mtime)
{
  writeFileStructureSync(gitIgnoredDirectoryUrl, {});
  const fileUrl = new URL("./file.js", gitIgnoredDirectoryUrl).href;
  const fileBuffer = Buffer.from(`const a = true`);
  writeFileSync(fileUrl, fileBuffer);
  const response = await fetchFileSystem(
    {
      method: "GET",
      resource: "/file.js",
      url: fileUrl,
      headers: {},
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      mtimeEnabled: true,
    },
  );
  {
    const actual = {
      status: response.status,
      headers: response.headers,
      body: response.body,
    };
    const expect = {
      status: 200,
      headers: {
        "cache-control": "private,max-age=0,must-revalidate",
        "content-type": "text/javascript",
        "content-length": fileBuffer.length,
        "accept-ranges": "bytes",
        "last-modified": new Date(
          await readEntryModificationTime(fileUrl),
        ).toUTCString(),
      },
      body: actual.body,
    };
    assert({ actual, expect });
  }

  // do an other request with if-modified-since
  const secondResponse = await fetchFileSystem(
    {
      method: "GET",
      resource: "/file.js",
      url: fileUrl,
      headers: {
        "if-modified-since": response.headers["last-modified"],
      },
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      mtimeEnabled: true,
    },
  );
  {
    const actual = {
      status: secondResponse.status,
      headers: secondResponse.headers,
    };
    const expect = {
      status: 304,
      headers: {
        "cache-control": "private,max-age=0,must-revalidate",
      },
    };
    assert({ actual, expect });
  }

  // modifiy the file content, then third request
  await new Promise((resolve) => setTimeout(resolve, 1500)); // wait more than 1s
  await writeEntryModificationTime(fileUrl, Date.now());

  const thirdResponse = await fetchFileSystem(
    {
      method: "GET",
      resource: "/file.js",
      url: fileUrl,
      headers: {
        "if-modified-since": response.headers["last-modified"],
      },
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      mtimeEnabled: true,
    },
  );
  {
    const actual = {
      status: thirdResponse.status,
      headers: thirdResponse.headers,
    };
    const expect = {
      status: 200,
      headers: {
        "cache-control": "private,max-age=0,must-revalidate",
        "content-type": "text/javascript",
        "content-length": fileBuffer.length,
        "accept-ranges": "bytes",
        "last-modified": new Date(
          await readEntryModificationTime(fileUrl),
        ).toUTCString(),
      },
    };
    assert({ actual, expect });
  }
  await consumeBody(response.body);
  await consumeBody(thirdResponse.body);
}

// 403 on directory
{
  writeFileStructureSync(gitIgnoredDirectoryUrl, {});
  const actual = await fetchFileSystem(
    {
      method: "GET",
      resource: "/",
      url: gitIgnoredDirectoryUrl,
      headers: {},
    },
    null,
    gitIgnoredDirectoryUrl,
  );
  const expect = {
    status: 403,
    statusText: "not allowed to read directory",
  };
  assert({ actual, expect });
}

// 200 on directory when allowed
{
  const actual = await fetchFileSystem(
    {
      method: "GET",
      resource: "/",
      url: gitIgnoredDirectoryUrl,
      headers: {},
    },
    null,
    gitIgnoredDirectoryUrl,
    {
      canReadDirectory: true,
    },
  );
  const expect = {
    status: 200,
    headers: {
      "content-type": "application/json",
      "content-length": actual.headers["content-length"],
    },
    body: actual.body,
  };
  assert({ actual, expect });
}

// 403 on path traversal (percent-encoded)
{
  writeFileStructureSync(gitIgnoredDirectoryUrl, {});
  const secretFileUrl = new URL("../secret.txt", gitIgnoredDirectoryUrl).href;
  writeFileSync(secretFileUrl, Buffer.from("secret"));
  try {
    const actual = await fetchFileSystem(
      {
        method: "GET",
        resource: "/%2e%2e/secret.txt",
        url: secretFileUrl,
        headers: {},
      },
      null,
      gitIgnoredDirectoryUrl,
    );
    const expect = {
      status: 403,
      statusText: "not allowed to read outside root directory",
    };
    assert({ actual, expect });
  } finally {
    unlinkSync(new URL(secretFileUrl));
  }
}

// 403 on path traversal (unencoded)
{
  writeFileStructureSync(gitIgnoredDirectoryUrl, {});
  const secretFileUrl = new URL("../secret.txt", gitIgnoredDirectoryUrl).href;
  writeFileSync(secretFileUrl, Buffer.from("secret"));
  try {
    const actual = await fetchFileSystem(
      {
        method: "GET",
        resource: "/../secret.txt",
        url: secretFileUrl,
        headers: {},
      },
      null,
      gitIgnoredDirectoryUrl,
    );
    const expect = {
      status: 403,
      statusText: "not allowed to read outside root directory",
    };
    assert({ actual, expect });
  } finally {
    unlinkSync(new URL(secretFileUrl));
  }
}

// directory url missing
try {
  await fetchFileSystem({});
  throw new Error("should throw");
} catch (e) {
  const actual = e;
  const expect = new TypeError(
    `directoryUrl must be a string or an url, got undefined`,
  );
  assert({ actual, expect });
}

// directory url starts with http
try {
  await fetchFileSystem(
    {
      resource: "/toto.js",
    },
    null,
    "https://example.com/file.js",
  );
  throw new Error("should throw");
} catch (e) {
  const actual = e;
  const expect = new Error(
    `directoryUrl must start with "file://", got https://example.com/file.js`,
  );
  assert({ actual, expect });
}

// null on POST
{
  const actual = await fetchFileSystem(
    { resource: "/", method: "POST" },
    null,
    gitIgnoredDirectoryUrl,
  );
  const expect = null;
  assert({ actual, expect });
}
