import {
  readDirectorySync,
  readEntryStatSync,
  writeFileSync,
} from "@jsenv/filesystem";
import { lintMarkdown } from "./lint_markdown.js";
import {
  generateDirectoryTableOfContents,
  generatePrevNextNav,
  generateTableOfContents,
  replacePlaceholders,
} from "./replace_md_content.js";
import {
  createMarkdownFile,
  getEntryMarkdownFile,
} from "./resolve_md_entry_file.js";

/**
 * @param {string|URL} markdownFileUrl
 * @param {object} [options]
 * @param {"summary"|"inline"} [options.tocMode="summary"]
 * @param {Array<string>} [options.directoryOrder] Names of the directories next
 *   to the file, in reading order (what "previous" and "next" follow).
 *   Alphabetical order when omitted. Must name every documented directory.
 */
export const syncMarkdown = (
  markdownFileUrl,
  { tocMode = "summary", directoryOrder } = {},
) => {
  const markdownFile = createMarkdownFile(markdownFileUrl);
  if (!markdownFile) {
    return;
  }
  const directoryUrl = new URL("./", markdownFileUrl);
  syncMarkdownFile(markdownFile, { directoryUrl, tocMode, directoryOrder });
};

const syncMarkdownFile = (
  markdownFile,
  { directoryUrl, prevDirectoryUrl, nextDirectoryUrl, tocMode, directoryOrder },
) => {
  let directoryContent = readDirectorySync(directoryUrl);
  if (directoryOrder) {
    for (const name of directoryContent) {
      if (
        !directoryOrder.includes(name) &&
        readEntryStatSync(new URL(name, directoryUrl)).isDirectory() &&
        getEntryMarkdownFile(new URL(`${name}/`, directoryUrl))
      ) {
        throw new Error(`"${name}" is missing from directoryOrder`);
      }
    }
    directoryContent = directoryOrder;
  }
  syncMarkdownContent(markdownFile, {
    TOC_INLINE: () => {
      return generateTableOfContents(markdownFile, { tocMode: "inline" });
    },
    TOC: () => {
      return generateTableOfContents(markdownFile, { tocMode });
    },
    TOC_DIRECTORY: () => {
      return generateDirectoryTableOfContents(
        markdownFile,
        directoryContent,
        directoryUrl,
        { tocMode },
      );
    },
    NAV_PREV_NEXT: () => {
      return generatePrevNextNav(
        markdownFile,
        prevDirectoryUrl,
        nextDirectoryUrl,
      );
    },
  });
  const directoryUrls = [];
  for (const entryName of directoryContent) {
    const entryUrl = new URL(entryName, directoryUrl);
    const statsSync = readEntryStatSync(entryUrl);
    if (!statsSync.isDirectory()) {
      continue;
    }
    entryUrl.pathname += "/";
    directoryUrls.push(entryUrl);
  }
  let i = 0;
  while (i < directoryUrls.length) {
    const directoryUrl = directoryUrls[i];
    const directoryMarkdownFile = getEntryMarkdownFile(directoryUrl);
    if (directoryMarkdownFile) {
      syncMarkdownFile(directoryMarkdownFile, {
        directoryUrl,
        prevDirectoryUrl: directoryUrls[i - 1],
        nextDirectoryUrl: directoryUrls[i + 1],
        tocMode,
      });
    }
    i++;
  }
};
const syncMarkdownContent = (markdownFile, replacers) => {
  const mardownFileContent = markdownFile.content;
  const markdownFileContentReplaced = replacePlaceholders(
    mardownFileContent,
    replacers,
  );
  lintMarkdown(markdownFileContentReplaced, markdownFile.url);
  writeFileSync(markdownFile.url, markdownFileContentReplaced);
};
