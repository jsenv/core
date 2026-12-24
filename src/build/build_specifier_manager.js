import {
  createHtmlNode,
  findHtmlNode,
  getHtmlNodeAttribute,
  insertHtmlNodeAfter,
  parseHtml,
  removeHtmlNode,
  setHtmlNodeAttributes,
  stringifyHtmlAst,
  visitHtmlNodes,
} from "@jsenv/ast";
import { comparePathnames } from "@jsenv/filesystem";
import { createDetailedMessage, UNICODE } from "@jsenv/humanize";
import { createMagicSource, generateSourcemapFileUrl } from "@jsenv/sourcemap";
import {
  ensurePathnameTrailingSlash,
  injectQueryParamIntoSpecifierWithoutEncoding,
  renderUrlOrRelativeUrlFilename,
  urlIsOrIsInsideOf,
  urlToBasename,
  urlToRelativeUrl,
} from "@jsenv/urls";
import { CONTENT_TYPE } from "@jsenv/utils/src/content_type/content_type.js";
import { escapeRegexpSpecialChars } from "@jsenv/utils/src/string/escape_regexp_special_chars.js";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  prependContent,
  prependImportInJsModule,
} from "../kitchen/prepend_content.js";
import { GRAPH_VISITOR } from "../kitchen/url_graph/url_graph_visitor.js";
import { isWebWorkerUrlInfo } from "../kitchen/web_workers.js";
import {
  generateGlobalMappingsFileContent,
  injectGlobalMappings,
  injectImportmapMappings,
} from "./mappings_injection.js";

export const createBuildSpecifierManager = ({
  rawKitchen,
  finalKitchen,
  logger,
  sourceDirectoryUrl,
  buildDirectoryUrl,
  assetsDirectory,
  buildUrlsGenerator,
  entryKey,
  base,
  length = 8,

  versioning,
  versioningMethod,
  versionLength,
  canUseImportmap,
}) => {
  const placeholderAPI = createPlaceholderAPI({
    length,
  });
  const placeholderToReferenceMap = new Map();
  const urlInfoToBuildUrlMap = new Map();
  const buildUrlToUrlInfoMap = new Map();
  // A specifier is written for one file to read: base "./" makes it relative
  // to that file, so the same build url has as many specifiers as there are
  // directories referencing it, and the same specifier found in two directories
  // leads to two files.
  const specifiersAreRelative = base === "./";
  const getBuildSpecifier = (buildUrl, parentBuildUrl) => {
    if (specifiersAreRelative) {
      const urlRelativeToParent = urlToRelativeUrl(buildUrl, parentBuildUrl);
      if (urlRelativeToParent[0] === ".") {
        return urlRelativeToParent;
      }
      // ensure "./" on relative url (otherwise it could be a "bare specifier")
      return `./${urlRelativeToParent}`;
    }
    const urlRelativeToBuildDirectory = urlToRelativeUrl(
      buildUrl,
      buildDirectoryUrl,
    );
    return `${base}${urlRelativeToBuildDirectory}`;
  };
  // the build url of the file where a specifier written by "urlInfo" is read
  const getParentBuildUrl = (urlInfo) => {
    if (urlInfo.isRoot) {
      return buildDirectoryUrl;
    }
    return urlInfoToBuildUrlMap.get(
      urlInfo.isInline ? urlInfo.findParentIfInline() : urlInfo,
    );
  };

  // references to "/", the root of the website
  const websiteRootReferenceSet = new Set();

  const generateReplacement = (reference) => {
    if (websiteRootReferenceSet.has(reference)) {
      const buildSpecifier = getBuildSpecifier(
        buildDirectoryUrl,
        getParentBuildUrl(reference.ownerUrlInfo),
      );
      const searchAndHash = reference.url.slice("ignore:/".length);
      return `${buildSpecifier}${searchAndHash}`;
    }
    let buildUrl;
    const buildUrlInfo = reference.urlInfo;
    if (reference.type === "sourcemap_comment") {
      const parentBuildUrl = urlInfoToBuildUrlMap.get(reference.ownerUrlInfo);
      buildUrl = generateSourcemapFileUrl(parentBuildUrl);
      reference.generatedSpecifier = buildUrl;
    } else {
      const rawUrlInfo = rawKitchen.graph.getUrlInfo(reference.url);
      let urlInfo;
      if (rawUrlInfo) {
        urlInfo = rawUrlInfo;
      } else {
        buildUrlInfo.type = reference.expectedType || "asset";
        buildUrlInfo.subtype = reference.expectedSubtype;
        urlInfo = buildUrlInfo;
      }
      const url = reference.generatedUrl;
      buildUrl = buildUrlsGenerator.generate(url, {
        urlInfo,
        ownerUrlInfo: reference.ownerUrlInfo,
        assetsDirectory,
        entryKey,
      });
    }

    urlInfoToBuildUrlMap.set(reference.urlInfo, buildUrl);
    buildUrlToUrlInfoMap.set(buildUrl, reference.urlInfo);
    return generateSpecifier(reference, buildUrl);
  };
  const internalRedirections = new Map();
  const bundleInfoMap = new Map();

  const applyBundling = async ({ bundler, urlInfosToBundle }) => {
    const urlInfosBundled =
      await rawKitchen.jsenvPluginsController.callAsyncHook(
        {
          plugin: bundler.plugin,
          hookName: "bundle",
          value: bundler.bundleFunction,
        },
        urlInfosToBundle,
      );
    for (const url of Object.keys(urlInfosBundled)) {
      const urlInfoBundled = urlInfosBundled[url];
      const contentSideEffects = [];
      if (urlInfoBundled.sourceUrls) {
        for (const sourceUrl of urlInfoBundled.sourceUrls) {
          const rawUrlInfo = rawKitchen.graph.getUrlInfo(sourceUrl);
          if (rawUrlInfo) {
            rawUrlInfo.data.bundled = true;
            contentSideEffects.push(...rawUrlInfo.contentSideEffects);
          }
        }
      }
      urlInfoBundled.contentSideEffects = contentSideEffects;
      bundleInfoMap.set(url, urlInfoBundled);
    }
  };

  const jsenvPluginMoveToBuildDirectory = {
    name: "jsenv:move_to_build_directory",
    appliesDuring: "build",
    // reference resolution is split in 2
    // the redirection to build directory is done in a second phase (redirectReference)
    // to let opportunity to others plugins (js_module_fallback)
    // to mutate reference (inject ?js_module_fallback)
    // before it gets redirected to build directory
    resolveReference: (reference) => {
      if (/^ignore:\/(?:$|[?#])/.test(reference.specifier)) {
        const { specifier } = reference;
        const placeholder = placeholderAPI.generate();
        placeholderToReferenceMap.set(placeholder, reference);
        websiteRootReferenceSet.add(reference);
        reference.specifier = `ignore:${placeholder}`;
        return specifier;
      }
      const { ownerUrlInfo } = reference;
      if (ownerUrlInfo.remapReference && !reference.isInline) {
        if (reference.specifier.startsWith("file:")) {
          const rawUrlInfo = rawKitchen.graph.getUrlInfo(reference.specifier);
          if (rawUrlInfo && rawUrlInfo.type === "entry_build") {
            return reference.specifier; // we want to ignore it
          }
        }
        const newSpecifier = ownerUrlInfo.remapReference(reference);
        reference.specifier = newSpecifier;
      }
      const referenceFromPlaceholder = placeholderToReferenceMap.get(
        reference.specifier,
      );
      if (referenceFromPlaceholder) {
        return referenceFromPlaceholder.url;
      }
      if (reference.type === "filesystem") {
        const ownerRawUrl = ensurePathnameTrailingSlash(ownerUrlInfo.url);
        const url = new URL(reference.specifier, ownerRawUrl).href;
        return url;
      }
      if (reference.specifierPathname[0] === "/") {
        const url = new URL(reference.specifier.slice(1), sourceDirectoryUrl)
          .href;
        return url;
      }
      if (reference.injected) {
        // js_module_fallback
        const url = new URL(
          reference.specifier,
          reference.baseUrl || ownerUrlInfo.url,
        ).href;
        return url;
      }
      const parentUrl = reference.baseUrl || ownerUrlInfo.url;
      const url = new URL(reference.specifier, parentUrl).href;
      return url;
    },
    redirectReference: (reference) => {
      // don't think this is needed because we'll find the rawUrlInfo
      // which contains the filenameHint
      // const otherEntryBuildInfo = getOtherEntryBuildInfo(reference.url);
      // if (otherEntryBuildInfo) {
      //   reference.filenameHint = otherEntryBuildInfo.entryUrlInfo.filenameHint;
      //   return null;
      // }

      let referenceBeforeInlining = reference;
      if (
        referenceBeforeInlining.isInline &&
        referenceBeforeInlining.prev &&
        !referenceBeforeInlining.prev.isInline
      ) {
        referenceBeforeInlining = referenceBeforeInlining.prev;
      }
      const rawUrl = referenceBeforeInlining.url;
      const rawUrlInfo = rawKitchen.graph.getUrlInfo(rawUrl);
      if (rawUrlInfo) {
        reference.filenameHint = rawUrlInfo.filenameHint;
        return null;
      }
      if (referenceBeforeInlining.injected) {
        return null;
      }
      if (
        referenceBeforeInlining.isInline &&
        referenceBeforeInlining.ownerUrlInfo.url ===
          referenceBeforeInlining.ownerUrlInfo.originalUrl
      ) {
        const rawUrlInfo = findRawUrlInfoWhenInline(
          referenceBeforeInlining,
          rawKitchen,
        );
        if (rawUrlInfo) {
          reference.rawUrl = rawUrlInfo.url;
          reference.filenameHint = rawUrlInfo.filenameHint;
          return null;
        }
      }
      reference.filenameHint = referenceBeforeInlining.filenameHint;
      return null;
    },
    transformReferenceSearchParams: () => {
      // those search params are reflected into the build file name
      // moreover it create cleaner output
      // otherwise output is full of ?js_module_fallback search param
      return {
        js_module_fallback: undefined,
        as_json_module: undefined,
        as_css_module: undefined,
        as_text_module: undefined,
        as_js_module: undefined,
        as_js_classic: undefined,
        cjs_as_js_module: undefined,
        js_classic: undefined, // TODO: add comment to explain who is using this
        entry_point: undefined,
        dynamic_import: undefined,
        // dynamic_import_id: undefined,
      };
    },
    formatReference: (reference) => {
      const generatedUrl = reference.generatedUrl;
      if (!generatedUrl.startsWith("file:")) {
        return null;
      }
      if (reference.isWeak && reference.expectedType !== "directory") {
        return null;
      }
      if (reference.type === "sourcemap_comment") {
        return null;
      }
      const placeholder = placeholderAPI.generate();
      if (generatedUrl !== reference.url) {
        internalRedirections.set(generatedUrl, reference.url);
      }
      placeholderToReferenceMap.set(placeholder, reference);
      return placeholder;
    },
    fetchUrlContent: async (finalUrlInfo) => {
      // not need because it will be inherit from rawUrlInfo
      // if (urlIsInsideOf(finalUrlInfo.url, buildDirectoryUrl)) {
      //   finalUrlInfo.type = "asset";
      // }
      let { firstReference } = finalUrlInfo;
      if (
        firstReference.isInline &&
        firstReference.prev &&
        !firstReference.prev.isInline
      ) {
        firstReference = firstReference.prev;
      }
      const rawUrl = firstReference.rawUrl || firstReference.url;
      const bundleInfo = bundleInfoMap.get(rawUrl);
      if (bundleInfo) {
        finalUrlInfo.remapReference = bundleInfo.remapReference;
        if (!finalUrlInfo.filenameHint && bundleInfo.data.bundleRelativeUrl) {
          finalUrlInfo.filenameHint = bundleInfo.data.bundleRelativeUrl;
        }
        finalUrlInfo.sourceUrls = bundleInfo.sourceUrls;
        return {
          // url: bundleInfo.url,
          originalUrl: bundleInfo.originalUrl,
          type: bundleInfo.type,
          content: bundleInfo.content,
          contentType: bundleInfo.contentType,
          sourcemap: bundleInfo.sourcemap,
          data: bundleInfo.data,
          contentSideEffects: bundleInfo.contentSideEffects,
        };
      }
      const rawUrlInfo = rawKitchen.graph.getUrlInfo(rawUrl);
      if (rawUrlInfo) {
        // if the rawUrl info had
        if (rawUrlInfo.type === "entry_build") {
          const otherEntryBuildInfo = rawUrlInfo.otherEntryBuildInfo;
          if (
            // we need to wait ONLY if we are versioning
            // and only IF the reference can't be remapped globally or by importmap
            // otherwise we can reference the file right away
            versioning &&
            getReferenceVersioningInfo(firstReference).type === "inline"
          ) {
            await otherEntryBuildInfo.promise;
          }
          finalUrlInfo.otherEntryBuildInfo = otherEntryBuildInfo;
        }
        return rawUrlInfo;
      }
      // reference injected during "shape":
      // - "js_module_fallback" using getWithoutSearchParam to obtain source
      //   url info that will be converted to systemjs/UMD
      // - "js_module_fallback" injecting "s.js"
      if (firstReference.injected) {
        const reference = firstReference.original || firstReference;
        const rawReference = rawKitchen.graph.rootUrlInfo.dependencies.inject({
          type: reference.type,
          expectedType: reference.expectedType,
          specifier: reference.specifier,
          specifierLine: reference.specifierLine,
          specifierColumn: reference.specifierColumn,
          specifierStart: reference.specifierStart,
          specifierEnd: reference.specifierEnd,
          isInline: reference.isInline,
          filenameHint: reference.filenameHint,
          content: reference.content,
          contentType: reference.contentType,
        });
        const rawUrlInfo = rawReference.urlInfo;
        await rawUrlInfo.cook();
        return {
          type: rawUrlInfo.type,
          content: rawUrlInfo.content,
          contentType: rawUrlInfo.contentType,
          originalContent: rawUrlInfo.originalContent,
          originalUrl: rawUrlInfo.originalUrl,
          sourcemap: rawUrlInfo.sourcemap,
          contentSideEffects: rawUrlInfo.contentSideEffects,
        };
      }
      if (firstReference.isInline) {
        if (
          firstReference.ownerUrlInfo.url ===
          firstReference.ownerUrlInfo.originalUrl
        ) {
          if (rawUrlInfo) {
            return rawUrlInfo;
          }
        }
        return {
          originalContent: finalUrlInfo.originalContent,
          content: firstReference.content,
          contentType: firstReference.contentType,
        };
      }
      throw new Error(createDetailedMessage(`${rawUrl} not found in graph`));
    },
  };

  const versionMap = new Map();
  // build urls with at least one reference carrying a version
  const versionedBuildUrlSet = new Set();
  const injectVersion = (buildSpecifier, urlInfo) =>
    injectVersionIntoBuildSpecifier({
      buildSpecifier,
      versioningMethod,
      version: versionMap.get(urlInfo),
    });

  // The version of a file leaves out what the build writes in it to resolve the
  // versions of other files (importmap, global mappings). Its url says nothing
  // about them when it is not versioned: this one identifies the exact bytes.
  const contentVersionMap = new Map();
  const getContentVersion = (urlInfo) => {
    const contentVersionFromMap = contentVersionMap.get(urlInfo);
    if (contentVersionFromMap) {
      return contentVersionFromMap;
    }
    const contentVersion = generateVersion([urlInfo.content], versionLength);
    contentVersionMap.set(urlInfo, contentVersion);
    return contentVersion;
  };
  const hasContentVersion = (urlInfo) => {
    if (!versioning) {
      return false;
    }
    if (urlInfo.type === "directory" || urlInfo.type === "entry_build") {
      return false;
    }
    return !versionedBuildUrlSet.has(urlInfoToBuildUrlMap.get(urlInfo));
  };

  const referenceInSeparateContextSet = new Set();
  const referenceVersioningInfoMap = new Map();
  const _getReferenceVersioningInfo = (reference) => {
    if (!shouldApplyVersioningOnReference(reference)) {
      return {
        type: "not_versioned",
      };
    }
    const ownerUrlInfo = reference.ownerUrlInfo;
    if (ownerUrlInfo.jsQuote) {
      // here we use placeholder as specifier, so something like
      // "/other/file.png" becomes "!~{0001}~" and finally "__v__("/other/file.png")"
      // this is to support cases like CSS inlined in JS
      // CSS minifier must see valid CSS specifiers like background-image: url("!~{0001}~");
      // that is finally replaced by invalid css background-image: url("__v__("/other/file.png")")
      return {
        type: "global",
        render: (buildUrl) => {
          return placeholderAPI.markAsCode(
            `${ownerUrlInfo.jsQuote}+${generateGlobalMappingCall(reference, buildUrl)}+${
              ownerUrlInfo.jsQuote
            }`,
          );
        },
      };
    }
    if (reference.type === "js_url") {
      return {
        type: "global",
        render: (buildUrl) => {
          return placeholderAPI.markAsCode(
            generateGlobalMappingCall(reference, buildUrl),
          );
        },
      };
    }
    if (reference.type === "js_import") {
      if (reference.subtype === "import_dynamic") {
        return {
          type: "global",
          render: (buildUrl) => {
            return placeholderAPI.markAsCode(
              generateGlobalMappingCall(reference, buildUrl),
            );
          },
        };
      }
      if (reference.subtype === "import_meta_resolve") {
        return {
          type: "global",
          render: (buildUrl) => {
            return placeholderAPI.markAsCode(
              generateGlobalMappingCall(reference, buildUrl),
            );
          },
        };
      }
      if (canUseImportmap && !isInsideSeparateContext(reference)) {
        return {
          type: "importmap",
          render: (buildUrl) => {
            return getBuildSpecifier(
              buildUrl,
              getParentBuildUrl(reference.ownerUrlInfo),
            );
          },
        };
      }
    }
    return {
      type: "inline",
      render: (buildUrl) => {
        const buildSpecifier = getBuildSpecifier(
          buildUrl,
          getParentBuildUrl(reference.ownerUrlInfo),
        );
        return injectVersion(buildSpecifier, reference.urlInfo);
      },
    };
  };
  const getReferenceVersioningInfo = (reference) => {
    const infoFromCache = referenceVersioningInfoMap.get(reference);
    if (infoFromCache) {
      return infoFromCache;
    }
    const info = _getReferenceVersioningInfo(reference);
    referenceVersioningInfoMap.set(reference, info);
    return info;
  };
  const isInsideSeparateContext = (reference) => {
    if (referenceInSeparateContextSet.has(reference)) {
      return true;
    }
    const referenceOwnerUrllInfo = reference.ownerUrlInfo;
    let is = false;
    if (isWebWorkerUrlInfo(referenceOwnerUrllInfo)) {
      is = true;
    } else {
      GRAPH_VISITOR.findDependent(
        referenceOwnerUrllInfo,
        (dependentUrlInfo) => {
          if (isWebWorkerUrlInfo(dependentUrlInfo)) {
            is = true;
            return true;
          }
          return false;
        },
      );
    }
    if (is) {
      referenceInSeparateContextSet.add(reference);
      return true;
    }
    return false;
  };
  const canUseVersionedUrl = (urlInfo) => {
    if (urlInfo.isRoot) {
      return false;
    }
    if (urlInfo.isEntryPoint) {
      // if (urlInfo.subtype === "worker") {
      //   return true;
      // }
      return false;
    }
    return urlInfo.type !== "webmanifest";
  };
  const shouldApplyVersioningOnReference = (reference) => {
    if (websiteRootReferenceSet.has(reference)) {
      return false;
    }
    if (reference.isInline) {
      return false;
    }
    if (reference.next && reference.next.isInline) {
      return false;
    }
    if (reference.type === "sourcemap_comment") {
      return false;
    }
    if (reference.expectedType === "directory") {
      return true;
    }
    // specifier comes from "normalize" hook done a bit earlier in this file
    // we want to get back their build url to access their infos
    const referencedUrlInfo = reference.urlInfo;
    if (!canUseVersionedUrl(referencedUrlInfo)) {
      return false;
    }
    return true;
  };

  const prepareVersioning = () => {
    const contentOnlyVersionMap = new Map();
    const urlInfoToContainedPlaceholderSetMap = new Map();
    const directoryUrlInfoSet = new Set();
    generate_content_only_versions: {
      GRAPH_VISITOR.forEachUrlInfoStronglyReferenced(
        finalKitchen.graph.rootUrlInfo,
        (urlInfo) => {
          // ignore:
          // - inline files and data files:
          //   they are already taken into account in the file where they appear
          // - ignored files:
          //   we don't know their content
          // - unused files without reference
          //   File updated such as style.css -> style.css.js or file.js->file.nomodule.js
          //   Are used at some point just to be discarded later because they need to be converted
          //   There is no need to version them and we could not because the file have been ignored
          //   so their content is unknown
          if (urlInfo.type === "sourcemap") {
            return;
          }
          if (urlInfo.isInline) {
            return;
          }
          if (urlInfo.url.startsWith("data:")) {
            // urlInfo became inline and is not referenced by something else
            return;
          }
          if (urlInfo.url.startsWith("ignore:")) {
            return;
          }
          if (urlInfo.type === "entry_build") {
            const otherEntryBuildInfo = urlInfo.otherEntryBuildInfo;
            const entryUrlInfoVersion =
              otherEntryBuildInfo.buildFileVersions[
                otherEntryBuildInfo.buildRelativeUrl
              ];
            contentOnlyVersionMap.set(urlInfo, entryUrlInfoVersion);
            return;
          }
          let content = urlInfo.content;
          if (urlInfo.type === "html") {
            content = stringifyHtmlAst(
              parseHtml({
                html: urlInfo.content,
                url: urlInfo.url,
                storeOriginalPositions: false,
              }),
              {
                cleanupJsenvAttributes: true,
                cleanupPositionAttributes: true,
              },
            );
          }
          const containedPlaceholderSet = new Set();
          if (mayUsePlaceholder(urlInfo)) {
            const contentWithPredictibleVersionPlaceholders =
              placeholderAPI.replaceWithDefault(content, (placeholder) => {
                containedPlaceholderSet.add(placeholder);
              });
            content = contentWithPredictibleVersionPlaceholders;
          }
          urlInfoToContainedPlaceholderSetMap.set(
            urlInfo,
            containedPlaceholderSet,
          );
          const contentParts = [content];
          if (containedPlaceholderSet.size > 0 && base !== "/") {
            // placeholders hide how references are written in this file,
            // which depends on "base"
            contentParts.push(base);
          }
          const contentVersion = generateVersion(contentParts, versionLength);
          contentOnlyVersionMap.set(urlInfo, contentVersion);
        },
        {
          directoryUrlInfoSet,
        },
      );
    }

    generate_versions: {
      const getSetOfUrlInfoInfluencingVersion = (urlInfo) => {
        const placeholderInfluencingVersionSet = new Set();
        const visitContainedPlaceholders = (urlInfo) => {
          if (urlInfo.type === "entry_build") {
            return;
          }
          const referencedContentVersion = contentOnlyVersionMap.get(urlInfo);
          if (!referencedContentVersion) {
            // ignored while traversing graph (not used anymore, inline, ...)
            return;
          }
          const containedPlaceholderSet =
            urlInfoToContainedPlaceholderSetMap.get(urlInfo);
          for (const containedPlaceholder of containedPlaceholderSet) {
            if (placeholderInfluencingVersionSet.has(containedPlaceholder)) {
              continue;
            }
            const reference =
              placeholderToReferenceMap.get(containedPlaceholder);
            const referenceVersioningInfo =
              getReferenceVersioningInfo(reference);
            if (
              referenceVersioningInfo.type === "global" ||
              referenceVersioningInfo.type === "importmap"
            ) {
              // when versioning is dynamic no need to take into account
              continue;
            }
            if (referenceVersioningInfo.type === "not_versioned") {
              // the specifier is emitted bare (entry point, webmanifest, ...):
              // the referencing file's bytes cannot change with that file's content
              continue;
            }
            placeholderInfluencingVersionSet.add(containedPlaceholder);
            const referencedUrlInfo = reference.urlInfo;
            visitContainedPlaceholders(referencedUrlInfo);
          }
        };
        visitContainedPlaceholders(urlInfo);

        const setOfUrlInfluencingVersion = new Set();
        for (const placeholderInfluencingVersion of placeholderInfluencingVersionSet) {
          const reference = placeholderToReferenceMap.get(
            placeholderInfluencingVersion,
          );
          const referencedUrlInfo = reference.urlInfo;
          setOfUrlInfluencingVersion.add(referencedUrlInfo);
        }
        return setOfUrlInfluencingVersion;
      };

      for (const [
        contentOnlyUrlInfo,
        contentOnlyVersion,
      ] of contentOnlyVersionMap) {
        const versionPartSet = new Set();
        if (contentOnlyUrlInfo.type === "entry_build") {
          versionPartSet.add(contentOnlyVersion);
        } else {
          const setOfUrlInfoInfluencingVersion =
            getSetOfUrlInfoInfluencingVersion(contentOnlyUrlInfo);
          versionPartSet.add(contentOnlyVersion);
          for (const urlInfoInfluencingVersion of setOfUrlInfoInfluencingVersion) {
            const otherUrlInfoContentVersion = contentOnlyVersionMap.get(
              urlInfoInfluencingVersion,
            );
            if (!otherUrlInfoContentVersion) {
              throw new Error(
                `cannot find content version for ${urlInfoInfluencingVersion.url} (used by ${contentOnlyUrlInfo.url})`,
              );
            }
            versionPartSet.add(otherUrlInfoContentVersion);
          }
        }
        const version = generateVersion(versionPartSet, versionLength);
        versionMap.set(contentOnlyUrlInfo, version);
      }
    }

    generate_directory_versions: {
      // we should grab all the files inside this directory
      // they will influence his versioning
      for (const directoryUrlInfo of directoryUrlInfoSet) {
        const directoryUrl = directoryUrlInfo.url;
        // const urlInfoInsideThisDirectorySet = new Set();
        const versionsInfluencingThisDirectorySet = new Set();
        for (const [url, urlInfo] of finalKitchen.graph.urlInfoMap) {
          if (!urlIsOrIsInsideOf(url, directoryUrl)) {
            continue;
          }
          // ideally we should exclude eventual directories as the are redundant
          // with the file they contains
          const version = versionMap.get(urlInfo);
          if (version !== undefined) {
            versionsInfluencingThisDirectorySet.add(version);
          }
        }
        const contentVersion =
          versionsInfluencingThisDirectorySet.size === 0
            ? "empty"
            : generateVersion(
                versionsInfluencingThisDirectorySet,
                versionLength,
              );
        versionMap.set(directoryUrlInfo, contentVersion);
      }
    }
  };

  const importmapUrlInfoSet = new Set();
  const globalMappings = {};

  // The key given to __v__ must designate a single file whoever calls it.
  // When specifiers are relative the key is relative to the build directory,
  // and the path leading there from the caller is given apart.
  const getGlobalMappingKey = (buildUrl) => {
    if (specifiersAreRelative) {
      return urlToRelativeUrl(buildUrl, buildDirectoryUrl);
    }
    return getBuildSpecifier(buildUrl);
  };
  const generateGlobalMappingCall = (reference, buildUrl) => {
    const key = JSON.stringify(getGlobalMappingKey(buildUrl));
    if (specifiersAreRelative) {
      const pathToBuildDirectory = getBuildSpecifier(
        buildDirectoryUrl,
        getParentBuildUrl(reference.ownerUrlInfo),
      );
      return `__v__(${key}, ${JSON.stringify(pathToBuildDirectory)})`;
    }
    return `__v__(${key})`;
  };

  const generateSpecifier = (reference, buildUrl) => {
    if (versioning) {
      const versioningInfo = getReferenceVersioningInfo(reference);
      if (
        versioningInfo.type !== "not_versioned" &&
        versionMap.get(reference.urlInfo) !== undefined
      ) {
        versionedBuildUrlSet.add(buildUrl);
        return versioningInfo.render(buildUrl);
      }
    }
    return getBuildSpecifier(
      buildUrl,
      getParentBuildUrl(reference.ownerUrlInfo),
    );
  };
  const finishVersioning = () => {
    for (const [reference, versioningInfo] of referenceVersioningInfoMap) {
      const urlInfo = reference.urlInfo;
      const buildUrl = urlInfoToBuildUrlMap.get(urlInfo);
      if (!versionedBuildUrlSet.has(buildUrl)) {
        continue;
      }
      if (versioningInfo.type === "global") {
        const key = getGlobalMappingKey(buildUrl);
        globalMappings[key] = injectVersion(key, urlInfo);
      }
      if (versioningInfo.type === "importmap") {
        importmapUrlInfoSet.add(urlInfo);
      }
    }
  };
  // browsers resolve what is inside an importmap against the html url
  const getImportMappings = (htmlUrlInfo) => {
    const importMappings = {};
    const htmlBuildUrl = getParentBuildUrl(htmlUrlInfo);
    for (const urlInfo of importmapUrlInfoSet) {
      const buildUrl = urlInfoToBuildUrlMap.get(urlInfo);
      const buildSpecifier = getBuildSpecifier(buildUrl, htmlBuildUrl);
      importMappings[buildSpecifier] = injectVersion(buildSpecifier, urlInfo);
    }
    return importMappings;
  };

  const getBuildGeneratedSpecifier = (urlInfo, parentUrlInfo) => {
    const buildUrl = urlInfoToBuildUrlMap.get(urlInfo);
    if (!buildUrl) {
      return undefined;
    }
    const buildSpecifier = getBuildSpecifier(
      buildUrl,
      getParentBuildUrl(parentUrlInfo),
    );
    return versionedBuildUrlSet.has(buildUrl)
      ? injectVersion(buildSpecifier, urlInfo)
      : buildSpecifier;
  };

  // The imports of a js module are executed before its body: mappings written
  // there come too late for them. They go into a file of their own, imported first.
  const importGlobalMappingsFile = (jsModuleUrlInfo) => {
    const reference = jsModuleUrlInfo.dependencies.inject({
      type: "side_effect_file",
      expectedType: "js_module",
      specifier: `${buildDirectoryUrl}${assetsDirectory}js/${urlToBasename(entryKey)}.version_mappings.js`,
    });
    const mappingsUrlInfo = reference.urlInfo;
    if (mappingsUrlInfo.content === undefined) {
      const content = generateGlobalMappingsFileContent(
        jsModuleUrlInfo,
        globalMappings,
        { specifiersAreRelative },
      );
      mappingsUrlInfo.type = "js_module";
      mappingsUrlInfo.contentType = "text/javascript";
      mappingsUrlInfo.content = content;
      mappingsUrlInfo.contentSideEffects.push({
        has: true,
        reason: "defines what the build uses to version urls",
      });
      versionMap.set(
        mappingsUrlInfo,
        generateVersion([content], versionLength),
      );
    }
    prependImportInJsModule(jsModuleUrlInfo, generateReplacement(reference));
  };

  return {
    jsenvPluginMoveToBuildDirectory,
    applyBundling,

    remapPlaceholder: (specifier) => {
      const reference = placeholderToReferenceMap.get(specifier);
      if (reference) {
        return reference.specifier;
      }
      return specifier;
    },

    replacePlaceholders: async () => {
      if (versioning) {
        prepareVersioning();
      }
      const urlInfoSet = new Set();
      GRAPH_VISITOR.forEachUrlInfoStronglyReferenced(
        finalKitchen.graph.rootUrlInfo,
        (urlInfo) => {
          urlInfoSet.add(urlInfo);
          if (urlInfo.isEntryPoint) {
            generateReplacement(urlInfo.firstReference);
          }
          if (urlInfo.type === "sourcemap") {
            const { referenceFromOthersSet } = urlInfo;
            let lastRef;
            for (const ref of referenceFromOthersSet) {
              lastRef = ref;
            }
            generateReplacement(lastRef);
          }
          if (urlInfo.isInline) {
            generateReplacement(urlInfo.firstReference);
          }
          if (urlInfo.firstReference.type === "side_effect_file") {
            // side effect stuff must be generated too
            generateReplacement(urlInfo.firstReference);
          }
          if (mayUsePlaceholder(urlInfo)) {
            const contentBeforeReplace = urlInfo.content;
            const replaceResult = placeholderAPI.replaceAll(
              contentBeforeReplace,
              (placeholder) => {
                const reference = placeholderToReferenceMap.get(placeholder);
                const value = generateReplacement(reference);
                return value;
              },
            );
            urlInfo.mutateContent(replaceResult);
          }
        },
      );
      referenceInSeparateContextSet.clear();
      if (versioning) {
        finishVersioning();
      }
      const actions = [];
      const visitors = [];
      if (Object.keys(globalMappings).length > 0) {
        visitors.push((urlInfo) => {
          if (urlInfo.isRoot) {
            return;
          }
          if (!urlInfo.isEntryPoint) {
            return;
          }
          if (!urlInfoSet.has(urlInfo)) {
            // not part of the build, replaced by an other version of itself
            // (worker.js by worker.nomodule.js for instance)
            return;
          }
          actions.push(async () => {
            if (urlInfo.type === "js_module" && hasStaticImport(urlInfo)) {
              importGlobalMappingsFile(urlInfo);
              return;
            }
            await injectGlobalMappings(urlInfo, globalMappings, {
              specifiersAreRelative,
            });
          });
        });
      }
      sync_importmap: {
        visitors.push((urlInfo) => {
          if (urlInfo.isRoot) {
            return;
          }
          if (!urlInfo.isEntryPoint) {
            return;
          }
          if (urlInfo.type !== "html") {
            return;
          }

          actions.push(async () => {
            const importMappings = getImportMappings(urlInfo);
            await injectImportmapMappings(urlInfo, (topLevelMappings) => {
              if (!topLevelMappings) {
                return importMappings;
              }
              const topLevelMappingsToKeep = {};
              for (const topLevelMappingKey of Object.keys(topLevelMappings)) {
                const topLevelMappingValue =
                  topLevelMappings[topLevelMappingKey];
                const urlInfo = finalKitchen.graph.getUrlInfo(
                  `ignore:${topLevelMappingKey}`,
                );
                if (urlInfo) {
                  topLevelMappingsToKeep[topLevelMappingKey] =
                    topLevelMappingValue;
                }
              }
              return {
                ...topLevelMappingsToKeep,
                ...importMappings,
              };
            });
          });
        });
      }

      if (visitors.length) {
        GRAPH_VISITOR.forEach(finalKitchen.graph, (urlInfo) => {
          for (const visitor of visitors) {
            visitor(urlInfo);
          }
        });
        if (actions.length) {
          await Promise.all(actions.map((action) => action()));
        }
      }

      for (const urlInfo of urlInfoSet) {
        urlInfo.kitchen.urlInfoTransformer.applySourcemapOnContent(
          urlInfo,
          (source) => {
            const buildUrl = urlInfoToBuildUrlMap.get(urlInfo);
            if (buildUrl) {
              return urlToRelativeUrl(source, buildUrl);
            }
            return source;
          },
        );
      }
      urlInfoSet.clear();
    },

    prepareResyncResourceHints: ({ registerHtmlRefine }) => {
      registerHtmlRefine((htmlAst, { registerHtmlMutation, htmlUrlInfo }) => {
        const hintToInjectMap = new Map();
        visitHtmlNodes(htmlAst, {
          link: (node) => {
            if (getHtmlNodeAttribute(node, "jsenv-ignore") !== undefined) {
              // reference analysis skipped this node, so it has no urlInfo in the graph
              // and there is nothing to resync
              return;
            }
            const href = getHtmlNodeAttribute(node, "href");
            if (href === undefined || href.startsWith("data:")) {
              return;
            }
            const rel = getHtmlNodeAttribute(node, "rel");
            const isResourceHint = [
              "preconnect",
              "dns-prefetch",
              "prefetch",
              "preload",
              "modulepreload",
            ].includes(rel);
            if (!isResourceHint) {
              return;
            }
            const rawUrl = href;
            if (targetsAFileThatDoesNotExist(rawUrl)) {
              // this hint never designated anything, so nothing can explain its
              // removal; taking away markup written by hand on a guess is worse
              // than leaving it there
              logger.warn(
                createDetailedMessage(
                  `${UNICODE.WARNING} resource hint kept as is: "${href}" cannot be resolved`,
                  {
                    "html file": htmlUrlInfo.url,
                    ...(rawKitchen.context.hasInjections
                      ? {
                          suggestion: `when that url is written by an injection, jsenv resolves it in html attributes before analyzing references; check the placeholder spelling`,
                        }
                      : {}),
                  },
                ),
              );
              // the build url means nothing for something jsenv could not resolve,
              // and it would leak a local path into the build
              registerHtmlMutation(() => {
                setHtmlNodeAttributes(node, {
                  href: urlToRelativeUrl(rawUrl, htmlUrlInfo.url),
                });
              });
              return;
            }
            const finalUrl = internalRedirections.get(rawUrl) || rawUrl;
            const urlInfo = finalKitchen.graph.getUrlInfo(finalUrl);
            if (!urlInfo) {
              if (!href.startsWith("file:")) {
                // the hint designates a resource jsenv does not own: an origin for
                // preconnect/dns-prefetch, a remote file for the others. The author
                // knows what the page will request at runtime, keep it as-is.
                return;
              }
              logger.warn(
                `${UNICODE.WARNING} remove resource hint because cannot find "${href}" in the graph`,
              );
              registerHtmlMutation(() => {
                removeHtmlNode(node);
              });
              return;
            }
            if (!urlInfo.isUsed()) {
              const rawUrlInfo = rawKitchen.graph.getUrlInfo(rawUrl);
              if (rawUrlInfo && rawUrlInfo.data.bundled) {
                logger.warn(
                  `${UNICODE.WARNING} remove resource hint on "${href}" because it was bundled`,
                );
                registerHtmlMutation(() => {
                  removeHtmlNode(node);
                });
                return;
              }
              logger.warn(
                `${UNICODE.WARNING} remove resource hint on "${href}" because it is not used anymore`,
              );
              registerHtmlMutation(() => {
                removeHtmlNode(node);
              });
              return;
            }
            const buildGeneratedSpecifier = getBuildGeneratedSpecifier(
              urlInfo,
              htmlUrlInfo,
            );
            registerHtmlMutation(() => {
              setHtmlNodeAttributes(node, {
                href: buildGeneratedSpecifier,
                ...(urlInfo.type === "js_classic"
                  ? { crossorigin: undefined }
                  : {}),
              });
            });
            for (const referenceToOther of urlInfo.referenceToOthersSet) {
              if (referenceToOther.isWeak) {
                continue;
              }
              const referencedUrlInfo = referenceToOther.urlInfo;
              if (referencedUrlInfo.data.generatedToShareCode) {
                hintToInjectMap.set(referencedUrlInfo, { node });
              }
            }
          },
        });
        for (const [referencedUrlInfo, { node }] of hintToInjectMap) {
          const buildGeneratedSpecifier = getBuildGeneratedSpecifier(
            referencedUrlInfo,
            htmlUrlInfo,
          );
          const found = findHtmlNode(htmlAst, (htmlNode) => {
            return (
              htmlNode.nodeName === "link" &&
              getHtmlNodeAttribute(htmlNode, "href") === buildGeneratedSpecifier
            );
          });
          if (found) {
            continue;
          }
          registerHtmlMutation(() => {
            const nodeToInsert = createHtmlNode({
              tagName: "link",
              rel: getHtmlNodeAttribute(node, "rel"),
              href: buildGeneratedSpecifier,
              as: getHtmlNodeAttribute(node, "as"),
              type: getHtmlNodeAttribute(node, "type"),
              crossorigin: getHtmlNodeAttribute(node, "crossorigin"),
            });
            insertHtmlNodeAfter(nodeToInsert, node);
          });
        }
      });
    },

    prepareServiceWorkerUrlInjection: () => {
      const serviceWorkerEntryUrlInfos = GRAPH_VISITOR.filter(
        finalKitchen.graph,
        (finalUrlInfo) => {
          return (
            finalUrlInfo.subtype === "service_worker" &&
            finalUrlInfo.isEntryPoint &&
            finalUrlInfo.isUsed()
          );
        },
      );
      if (serviceWorkerEntryUrlInfos.length === 0) {
        return null;
      }
      return async () => {
        const resourceUrlInfoSet = new Set();
        GRAPH_VISITOR.forEachUrlInfoStronglyReferenced(
          finalKitchen.graph.rootUrlInfo,
          (urlInfo) => {
            if (!urlInfo.url.startsWith("file:")) {
              return;
            }
            if (urlInfo.isInline) {
              return;
            }

            resourceUrlInfoSet.add(urlInfo);
          },
        );
        for (const serviceWorkerEntryUrlInfo of serviceWorkerEntryUrlInfos) {
          const resourcesFromJsenvBuild = {};
          const serviceWorkerBuildUrl = urlInfoToBuildUrlMap.get(
            serviceWorkerEntryUrlInfo,
          );
          for (const urlInfo of resourceUrlInfoSet) {
            const buildUrl = urlInfoToBuildUrlMap.get(urlInfo);
            if (buildUrl === serviceWorkerBuildUrl) {
              continue;
            }
            const buildSpecifier = getBuildSpecifier(
              buildUrl,
              serviceWorkerBuildUrl,
            );
            const version = versionMap.get(urlInfo);
            if (hasContentVersion(urlInfo)) {
              // when url is not versioned we compute a "version" for that url anyway
              // so that service worker source still changes and navigator
              // detect there is a change
              resourcesFromJsenvBuild[buildSpecifier] = {
                version,
                contentVersion: getContentVersion(urlInfo),
              };
              continue;
            }
            if (!canUseVersionedUrl(urlInfo)) {
              resourcesFromJsenvBuild[buildSpecifier] = { version };
              continue;
            }
            let versionedUrl;
            if (!versioning) {
              versionedUrl = null;
            } else if (versionedBuildUrlSet.has(buildUrl)) {
              versionedUrl = injectVersion(buildSpecifier, urlInfo);
            }
            resourcesFromJsenvBuild[buildSpecifier] = { version, versionedUrl };
          }
          await prependContent(serviceWorkerEntryUrlInfo, {
            type: "js_classic",
            content: `self.resourcesFromJsenvBuild = ${JSON.stringify(
              resourcesFromJsenvBuild,
              null,
              "  ",
            )};\n`,
          });
        }
      };
    },

    getBuildUrl: (urlInfo) => urlInfoToBuildUrlMap.get(urlInfo),

    getBuildInfo: () => {
      const buildManifest = {};
      const buildContents = {};
      const buildInlineRelativeUrlSet = new Set();
      const buildFileVersions = {};
      GRAPH_VISITOR.forEachUrlInfoStronglyReferenced(
        finalKitchen.graph.rootUrlInfo,
        (urlInfo) => {
          const buildUrl = urlInfoToBuildUrlMap.get(urlInfo);
          if (!buildUrl) {
            return;
          }
          if (
            urlInfo.type === "asset" &&
            urlIsOrIsInsideOf(urlInfo.url, buildDirectoryUrl)
          ) {
            return;
          }
          if (urlInfo.type === "entry_build") {
            return;
          }
          const buildRelativeUrl = urlToRelativeUrl(
            buildUrl,
            buildDirectoryUrl,
          );
          buildFileVersions[buildRelativeUrl] = hasContentVersion(urlInfo)
            ? getContentVersion(urlInfo)
            : versionMap.get(urlInfo);

          let contentKey;
          // if to guard for html, never referenced by a versioned url
          if (versionedBuildUrlSet.has(buildUrl)) {
            // The version goes on the build url, not on a specifier: base
            // "https://cdn…" makes specifiers absolute elsewhere, they say
            // nothing about where the file lands.
            const buildUrlVersioned = injectVersion(buildUrl, urlInfo);
            const buildRelativeUrlVersioned = urlToRelativeUrl(
              buildUrlVersioned,
              buildDirectoryUrl,
            );
            buildManifest[buildRelativeUrl] = buildRelativeUrlVersioned;
            contentKey = buildRelativeUrlVersioned;
          } else {
            contentKey = buildRelativeUrl;
          }
          if (urlInfo.type !== "directory") {
            buildContents[contentKey] = urlInfo.content;
          }
          if (urlInfo.isInline) {
            buildInlineRelativeUrlSet.add(buildRelativeUrl);
          }
        },
      );
      const buildFileContents = {};
      const buildInlineContents = {};
      Object.keys(buildContents)
        .sort((a, b) => comparePathnames(a, b))
        .forEach((buildRelativeUrl) => {
          if (buildInlineRelativeUrlSet.has(buildRelativeUrl)) {
            buildInlineContents[buildRelativeUrl] =
              buildContents[buildRelativeUrl];
          } else {
            buildFileContents[buildRelativeUrl] =
              buildContents[buildRelativeUrl];
          }
        });

      return {
        buildFileContents,
        buildInlineContents,
        buildManifest,
        buildFileVersions,
      };
    },
  };
};

const findRawUrlInfoWhenInline = (reference, rawKitchen) => {
  const rawUrlInfo = GRAPH_VISITOR.find(
    rawKitchen.graph,
    (rawUrlInfoCandidate) => {
      const { inlineUrlSite } = rawUrlInfoCandidate;
      if (!inlineUrlSite) {
        return false;
      }
      if (
        inlineUrlSite.url === reference.ownerUrlInfo.url &&
        inlineUrlSite.line === reference.specifierLine &&
        inlineUrlSite.column === reference.specifierColumn &&
        rawUrlInfoCandidate.contentType === reference.contentType
      ) {
        return true;
      }
      if (rawUrlInfoCandidate.content === reference.content) {
        return true;
      }
      if (rawUrlInfoCandidate.originalContent === reference.content) {
        return true;
      }
      return false;
    },
  );
  return rawUrlInfo;
};

// see https://github.com/rollup/rollup/blob/ce453507ab8457dd1ea3909d8dd7b117b2d14fab/src/utils/hashPlaceholders.ts#L1
// see also "New hashing algorithm that "fixes (nearly) everything"
// at https://github.com/rollup/rollup/pull/4543
const placeholderLeft = "!~{";
const placeholderRight = "}~";
const placeholderOverhead = placeholderLeft.length + placeholderRight.length;

const createPlaceholderAPI = ({ length }) => {
  const chars =
    "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$";
  const toBase64 = (value) => {
    let outString = "";
    do {
      const currentDigit = value % 64;
      value = (value / 64) | 0;
      outString = chars[currentDigit] + outString;
    } while (value !== 0);
    return outString;
  };

  let nextIndex = 0;
  const generate = () => {
    nextIndex++;
    const id = toBase64(nextIndex);
    let placeholder = placeholderLeft;
    placeholder += id.padStart(length - placeholderOverhead, "0");
    placeholder += placeholderRight;
    return placeholder;
  };

  const replaceFirst = (code, value) => {
    let replaced = false;
    return code.replace(PLACEHOLDER_REGEX, (match) => {
      if (replaced) return match;
      replaced = true;
      return value;
    });
  };

  const extractFirst = (string) => {
    const match = string.match(PLACEHOLDER_REGEX);
    return match ? match[0] : null;
  };

  const defaultPlaceholder = `${placeholderLeft}${"0".repeat(
    length - placeholderOverhead,
  )}${placeholderRight}`;
  const replaceWithDefault = (code, onPlaceholder) => {
    const transformedCode = code.replace(PLACEHOLDER_REGEX, (placeholder) => {
      onPlaceholder(placeholder);
      return defaultPlaceholder;
    });
    return transformedCode;
  };

  const PLACEHOLDER_REGEX = new RegExp(
    `${escapeRegexpSpecialChars(placeholderLeft)}[0-9a-zA-Z_$]{1,${
      length - placeholderOverhead
    }}${escapeRegexpSpecialChars(placeholderRight)}`,
    "g",
  );

  const markAsCode = (string) => {
    return {
      __isCode__: true,
      toString: () => string,
      value: string,
    };
  };

  const replaceAll = (string, replacer) => {
    const magicSource = createMagicSource(string);

    string.replace(PLACEHOLDER_REGEX, (placeholder, index) => {
      const replacement = replacer(placeholder, index);
      if (!replacement) {
        return;
      }
      let value;
      let isCode = false;
      if (replacement && replacement.__isCode__) {
        value = replacement.value;
        isCode = true;
      } else {
        value = replacement;
      }

      let start = index;
      let end = start + placeholder.length;
      if (
        isCode &&
        // when specifier is wrapper by quotes
        // we remove the quotes to transform the string
        // into code that will be executed
        isWrappedByQuote(string, start, end)
      ) {
        start = start - 1;
        end = end + 1;
      }
      magicSource.replace({
        start,
        end,
        replacement: value,
      });
    });
    return magicSource.toContentAndSourcemap();
  };

  return {
    generate,
    replaceFirst,
    replaceAll,
    extractFirst,
    markAsCode,
    replaceWithDefault,
  };
};

const mayUsePlaceholder = (urlInfo) => {
  if (urlInfo.referenceToOthersSet.size === 0) {
    return false;
  }
  if (!CONTENT_TYPE.isTextual(urlInfo.contentType)) {
    return false;
  }
  return true;
};

const hasStaticImport = (urlInfo) => {
  for (const reference of urlInfo.referenceToOthersSet) {
    if (
      reference.type === "js_import" &&
      ["import_static", "export_named", "export_all"].includes(
        reference.subtype,
      )
    ) {
      return true;
    }
  }
  return false;
};

const isWrappedByQuote = (content, start, end) => {
  const previousChar = content[start - 1];
  const nextChar = content[end];
  if (previousChar === `'` && nextChar === `'`) {
    return true;
  }
  if (previousChar === `"` && nextChar === `"`) {
    return true;
  }
  if (previousChar === "`" && nextChar === "`") {
    return true;
  }
  return false;
};

// https://github.com/rollup/rollup/blob/19e50af3099c2f627451a45a84e2fa90d20246d5/src/utils/FileEmitter.ts#L47
// https://github.com/rollup/rollup/blob/5a5391971d695c808eed0c5d7d2c6ccb594fc689/src/Chunk.ts#L870
const generateVersion = (parts, length) => {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
  }
  return hash.digest("hex").slice(0, length);
};

const injectVersionIntoBuildSpecifier = ({
  buildSpecifier,
  version,
  versioningMethod,
}) => {
  if (versioningMethod === "search_param") {
    return injectQueryParamIntoSpecifierWithoutEncoding(
      buildSpecifier,
      "v",
      version,
    );
  }
  return renderUrlOrRelativeUrlFilename(
    buildSpecifier,
    ({ basename, extension }) => {
      return `${basename}-${version}${extension}`;
    },
  );
};

const targetsAFileThatDoesNotExist = (url) => {
  if (!url.startsWith("file:")) {
    return false;
  }
  const urlObject = new URL(url);
  urlObject.search = "";
  urlObject.hash = "";
  return !existsSync(urlObject);
};

// export for unit tests
export { generateVersion };
