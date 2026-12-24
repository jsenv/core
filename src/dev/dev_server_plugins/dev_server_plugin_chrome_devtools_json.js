/**
 * https://docs.google.com/document/d/1rfKPnxsNuXhnF7AiQZhu9kIwdiMS5hnAI05HBwFuBSM/edit?tab=t.0#heading=h.7nki9mck5t64
 * https://chromium.googlesource.com/devtools/devtools-frontend/+/main/docs/ecosystem/automatic_workspace_folders.md
 * https://github.com/ChromeDevTools/vite-plugin-devtools-json
 */

import { urlToFileSystemPath } from "@jsenv/urls";
import { createHash } from "node:crypto";

export const devServerPluginChromeDevToolsJson = ({ sourceDirectoryUrl }) => {
  const root = urlToFileSystemPath(sourceDirectoryUrl);
  const uuid = generateUUIDFromString(root);

  return {
    name: "jsenv:chrome_devtools_json",
    routes: [
      {
        endpoint: "GET /.well-known/appspecific/com.chrome.devtools.json",
        declarationSource: import.meta.url,
        fetch: () => {
          return Response.json({ workspace: { root, uuid } });
        },
      },
    ],
  };
};

// Chrome asks to connect the workspace again when its uuid changes.
// Derived from the directory, it is the same for every run and every browser
// without having to be stored somewhere.
const generateUUIDFromString = (string) => {
  const hex = createHash("sha256").update(string).digest("hex");
  // version and variant bits of a uuid v4, the only one Chrome documents
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
};
