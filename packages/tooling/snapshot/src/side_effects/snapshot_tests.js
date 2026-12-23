import { writeFileSync } from "@jsenv/filesystem";
import { urlToBasename, urlToFilename, urlToRelativeUrl } from "@jsenv/urls";
import { takeDirectorySnapshot } from "../filesystem_snapshot.js";
import { getCallerLocation } from "../get_caller_location.js";
import {
  createCaptureSideEffects,
  ignoreSideEffects,
} from "./create_capture_side_effects.js";
import { renderSideEffects, renderSmallLink } from "./render_side_effects.js";

let preconfiguredOptions = null;

/**
 * Generate a markdown file describing test(s) side effects. When executed in CI throw if there is a diff.
 *
 * Options can be passed inline as the third argument or pre-configured with
 * {@link snapshotTests.prefConfigure} to keep the call site formatting clean.
 *
 * @param {URL} sourceFileUrl
 * @param {Function} fnRegisteringTest
 * @param {Object} snapshotTestsOptions
 * @param {string} [snapshotTestsOptions.outFilePattern="./_[source_filename]/[filename]"]
 *        Where files are written, relative to @sourceFileUrl. Can contain
 *        [source_filename], [source_basename], [source_name] and [filename]
 * @param {string|url} [snapshotTestsOptions.rootDirectoryUrl]
 *        Urls inside this directory are written "[root]" in the snapshot
 * @param {boolean} [snapshotTestsOptions.throwWhenDiff=process.env.CI]
 *        Throw when what is generated differs from the files on disk
 * @param {Object} [snapshotTestsOptions.executionEffects]
 * @param {boolean} [snapshotTestsOptions.executionEffects.catch=true]
 *        Any error thrown by test function is detected and added to side effects
 * @param {boolean} [snapshotTestsOptions.executionEffects.return=true]
 *        Test function return value is added to side effects
 * @param {Object} [snapshotTestsOptions.logEffects]
 *        Control how console outputs are captured and included in side effects
 * @param {"debug"|"trace"|"info"|"warn"|"error"|"off"} [snapshotTestsOptions.logEffects.level="info"]
 *        Logs below this level are not captured
 * @param {boolean} [snapshotTestsOptions.logEffects.group=true]
 *        Put consecutive logs in a single section
 * @param {boolean} [snapshotTestsOptions.logEffects.prevent=false]
 *        Do not write to the real console while capturing
 * @param {"debug"|"trace"|"info"|"warn"|"error"} [snapshotTestsOptions.logEffects.onlyIfLevel="debug"]
 *        Drop all logs unless one of them reaches this level
 * @param {Object} [snapshotTestsOptions.filesystemActions]
 *        What to do with files, by url pattern: "compare",
 *        "compare_presence_only", "undo" (undone and not reported), "ignore".
 *        Svg files are "compare_presence_only" unless told otherwise
 * @param {Object} [snapshotTestsOptions.png]
 *        How to compare ".png" files, see comparePngFilesDetailed
 * @param {Object|boolean} [snapshotTestsOptions.filesystemEffects]
 * @param {boolean} [snapshotTestsOptions.filesystemEffects.textualFilesInline=false]
 *        Put textual files content in the markdown (instead of separate files).
 *        Big files will still be put in dedicated files.
 * @param {boolean} [snapshotTestsOptions.filesystemEffects.preserve=false]
 *        Preserve filesystem side effect when function ends. By default
 *        filesystem effects are undone when function ends
 * @param {url} [snapshotTestsOptions.filesystemEffects.baseDirectory]
 *        Urls of filesystem side effects will be relative to this base directory
 *        Default to the directory containing @sourceFileUrl
 * @param {boolean} [snapshotTestsOptions.preserveDurations=false]
 *        When true, duration-like values (e.g. "30s", "1.2 seconds") are kept as-is
 *        in the snapshot instead of being replaced with "<X>s". Useful when the
 *        test output intentionally contains duration strings.
 * @param {boolean} [snapshotTestsOptions.sourceLocation=false]
 *        Add the line of each test to the links towards its source
 * @param {boolean} [snapshotTestsOptions.generatedBy=true]
 *        End the index with a link to @jsenv/snapshot
 */
export const snapshotTests = async (
  sourceFileUrl,
  fnRegisteringTest,
  options = {},
) => {
  if (!sourceFileUrl) {
    throw new Error(
      "snapshotTests: sourceFileUrl is required, usually in the form of snapshotTests(import.meta.url, ...)",
    );
  }

  if (preconfiguredOptions) {
    options = { ...options, ...preconfiguredOptions };
    preconfiguredOptions = null;
  }
  let {
    outFilePattern = "./_[source_filename]/[filename]",
    filesystemActions,
    rootDirectoryUrl,
    generatedBy = true,
    executionEffects,
    logEffects,
    filesystemEffects,
    throwWhenDiff = process.env.CI,
    sourceLocation = false,
    preserveDurations = false,
    png,
  } = options;
  filesystemActions = {
    "**": "compare",
    // Launching a browser can write DEPENDENCIES_VALIDATED in the playwright
    // cache: once per install, then again every 30 days.
    "**/ms-playwright/**": "ignore",
    "**/*.svg": "compare_presence_only",
    ...options.filesystemActions,
  };

  const sourceName = urlToBasename(sourceFileUrl, true);
  const sourceBasename = urlToBasename(sourceFileUrl);
  const sourceFilename = urlToFilename(sourceFileUrl);
  const generateOutFileUrl = (outFilename) => {
    const outFileRelativeUrl = outFilePattern
      .replaceAll("[source_name]", sourceName)
      .replaceAll("[source_basename]", sourceBasename)
      .replaceAll("[source_filename]", sourceFilename)
      .replaceAll("[filename]", outFilename);
    const outFileUrl = new URL(outFileRelativeUrl, sourceFileUrl).href;
    return outFileUrl;
  };
  const outDirectoryUrl = generateOutFileUrl("");
  const sideEffectMdFileUrl = generateOutFileUrl(`${sourceFilename}.md`);

  const dirUrlMap = new Map();
  const sideEffectsMap = new Map();
  const testArray = [];
  let index = 0;
  let hasOnly = false;
  const scenariosSet = new Set();
  const test = (scenario, fn, options) => {
    if (scenariosSet.has(scenario)) {
      console.warn(`"${scenario}" overrides`);
    }
    scenariosSet.add(scenario);
    testArray.push({
      index,
      scenario,
      fn,
      options,
      callSite: getCallerLocation(2),
    });
    index++;
  };
  test.ONLY = (scenario, fn, options) => {
    if (scenariosSet.has(scenario)) {
      console.warn(`"${scenario}" overrides`);
    }
    scenariosSet.add(scenario);
    hasOnly = true;
    testArray.push({
      index,
      scenario,
      fn,
      options,
      callSite: getCallerLocation(2),
      only: true,
    });
    index++;
  };
  const fnReturnValue = await fnRegisteringTest({ test });
  const captureSideEffects = createCaptureSideEffects({
    sourceFileUrl,
    rootDirectoryUrl,
    executionEffects,
    logEffects,
    filesystemEffects,
    filesystemActions,
  });
  const sourceRelativeUrl = urlToRelativeUrl(
    sourceFileUrl,
    sideEffectMdFileUrl,
    {
      preferRelativeNotation: true,
    },
  );
  let markdown = "";
  markdown += `# [${urlToFilename(sourceFileUrl)}](${sourceRelativeUrl})`;
  markdown += `\n\n`;
  let testMd = "";
  testMd += `\n`;
  let outDirectorySnapshot;
  if (testArray.length === 0) {
    outDirectorySnapshot = takeDirectorySnapshot(
      outDirectoryUrl,
      filesystemActions,
      { png },
    );
    testMd += "No test";
    testMd += "\n";
  } else {
    let allTestMd = "";
    const scenarioDirs = [];
    const scenarioIgnoreActions = {};
    const testToExecuteArray = [];
    let testIndex = 0;
    for (const testRegistered of testArray) {
      const { scenario, only } = testRegistered;
      let scenarioFilename = asValidFilename(scenario);
      scenarioFilename = `${testIndex}_${scenarioFilename}`;
      testIndex++;
      scenarioDirs.push(scenarioFilename);
      const generateScenarioOutFileUrl = (outFilename) => {
        return generateOutFileUrl(`${scenarioFilename}/${outFilename}`);
      };
      const scenarioOutDirectoryUrl = generateScenarioOutFileUrl("");
      dirUrlMap.set(scenario, scenarioOutDirectoryUrl);
      const scenarioMdFileUrl = generateScenarioOutFileUrl(
        `${scenarioFilename}.md`,
      );
      allTestMd += `- [${scenario}](${urlToRelativeUrl(scenarioMdFileUrl, sideEffectMdFileUrl)})`;
      allTestMd += "\n";
      if (hasOnly && !only) {
        scenarioIgnoreActions[scenarioOutDirectoryUrl] = "ignore";
        continue;
      }
      testRegistered.generateScenarioOutFileUrl = generateScenarioOutFileUrl;
      testRegistered.scenarioMdFileUrl = scenarioMdFileUrl;
      testToExecuteArray.push(testRegistered);
    }
    outDirectorySnapshot = takeDirectorySnapshot(
      outDirectoryUrl,
      {
        ...filesystemActions,
        ...scenarioIgnoreActions,
      },
      { png },
    );
    for (const testToExecute of testToExecuteArray) {
      const {
        scenario,
        fn,
        callSite,
        scenarioMdFileUrl,
        generateScenarioOutFileUrl,
      } = testToExecute;
      const sideEffects = await captureSideEffects(fn, {
        baseDirectory: String(new URL("./", callSite.url)),
      });
      sideEffectsMap.set(scenario, sideEffects);
      const sideEffectsMarkdown = renderSideEffects(sideEffects, {
        sourceFileUrl: sourceLocation
          ? `${callSite.url}#L${callSite.line}`
          : callSite.url,
        sideEffectMdFileUrl: scenarioMdFileUrl,
        generateOutFileUrl: generateScenarioOutFileUrl,
        title: scenario,
        sourceLocation,
        preserveDurations,
      });
      writeFileSync(scenarioMdFileUrl, sideEffectsMarkdown);
    }
    testMd += allTestMd;
  }
  if (typeof fnReturnValue === "function") {
    await fnReturnValue();
  }
  // if (sideEffectFilePattern === "./side_effects/[filename]/[filename].md") {
  //   const scenarioParentDirUrl = new URL("./", sideEffectFileUrl);
  //   const dirContent = readDirectorySync(scenarioParentDirUrl);
  //   for (const entry of dirContent) {
  //     const entryUrl = new URL(entry, scenarioParentDirUrl);
  //     if (!readEntryStatSync(entryUrl).isDirectory()) {
  //       continue;
  //     }
  //     if (scenarioDirs.includes(entry)) {
  //       continue;
  //     }
  //     removeDirectorySync(entryUrl, {
  //       recursive: true,
  //     });
  //   }
  // }
  markdown += testMd;
  if (generatedBy) {
    markdown += "\n";
    markdown += "---";
    markdown += "\n\n";
    markdown += renderSmallLink(
      {
        text: "@jsenv/snapshot",
        href: "https://github.com/jsenv/core/tree/main/packages/tooling/snapshot",
      },
      { prefix: "Generated by " },
    );
    markdown += "\n";
  }
  writeFileSync(sideEffectMdFileUrl, markdown);
  outDirectorySnapshot.compare(throwWhenDiff);

  return { dirUrlMap, sideEffectsMap };
};
/**
 * Pre-configure options for the next {@link snapshotTests} call.
 *
 * Useful to avoid options cluttering the call site when options are declared
 * separately or updated frequently. The pre-configured options are merged into
 * the next `snapshotTests` call and then cleared, so they apply exactly once.
 *
 * @param {Object} options - Same options accepted by {@link snapshotTests}.
 *
 * @example
 * // Instead of:
 * snapshotTests(import.meta.url, ({ test }) => { }, options)
 *
 * // Write:
 * snapshotTests.prefConfigure(options)
 * snapshotTests(import.meta.url, ({ test }) => { })
 */
snapshotTests.prefConfigure = (options) => {
  preconfiguredOptions = options;
};

snapshotTests.ignoreSideEffects = ignoreSideEffects;

// see https://github.com/parshap/node-sanitize-filename/blob/master/index.js
const asValidFilename = (string) => {
  return string
    .trim()
    .toLowerCase()
    .replace(/[ ,.]/g, "_")
    .replace(/["/?<>\\:*|]/g, "");
};
