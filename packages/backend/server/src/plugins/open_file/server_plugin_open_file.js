import { urlToFileSystemPath } from "@jsenv/urls";

export const serverPluginOpenFile = () => {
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
