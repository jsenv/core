import { createDetailedMessage, generateContentFrame } from "@jsenv/humanize";
import { stringifyUrlSite } from "@jsenv/urls";
import { pathToFileURL } from "node:url";

import {
  packageNameFromSpecifier,
  readDependencyStatus,
} from "./package_dependencies.js";

export const createResolveUrlError = ({
  jsenvPluginsController,
  reference,
  error,
}) => {
  const createFailedToResolveUrlError = ({
    name = "RESOLVE_URL_ERROR",
    code = error.code || "RESOLVE_URL_ERROR",
    reason,
    ...details
  }) => {
    const resolveError = new Error(
      createDetailedMessage(
        `Failed to resolve url reference
${reference.trace.message}
${reason}`,
        {
          ...detailsFromFirstReference(reference),
          ...details,
          ...detailsFromPluginController(jsenvPluginsController),
        },
      ),
    );
    defineNonEnumerableProperties(resolveError, {
      isJsenvCookingError: true,
      name,
      code,
      reason,
      asResponse: error.asResponse,
      trace: error.trace || reference.trace,
    });
    return resolveError;
  };
  if (error.message === "NO_RESOLVE") {
    return createFailedToResolveUrlError({
      reason: `no plugin has handled the specifier during "resolveUrl" hook`,
    });
  }
  if (error.code === "MODULE_NOT_FOUND") {
    const notInstalledStatus = readNotInstalledStatus(reference);
    if (notInstalledStatus) {
      const { packageName, declaredVersion, declaredBy, isProjectDependency } =
        notInstalledStatus;
      return createFailedToResolveUrlError({
        "reason": isProjectDependency
          ? `"${packageName}" is declared in package.json but not installed`
          : `"${packageName}" is declared by "${declaredBy}" but not installed`,
        "declared version": declaredVersion,
        "suggestion": `run npm install, the page will reload once "${packageName}" is installed`,
      });
    }
    const bareSpecifierError = createFailedToResolveUrlError({
      reason: `"${reference.specifier}" is a bare specifier but cannot be remapped to a package`,
    });
    return bareSpecifierError;
  }
  if (error.code === "DIRECTORY_REFERENCE_NOT_ALLOWED") {
    error.message = createDetailedMessage(error.message, {
      "reference trace": reference.trace.message,
      ...detailsFromFirstReference(reference),
    });
    return error;
  }
  if (error.code === "PROTOCOL_NOT_SUPPORTED") {
    const notSupportedError = createFailedToResolveUrlError({
      reason: error.message,
    });
    return notSupportedError;
  }
  return createFailedToResolveUrlError({
    reason: `An error occured during specifier resolution`,
    ...detailsFromInjectionsOnOwner(reference),
    ...detailsFromValueThrown(error),
  });
};

export const createFetchUrlContentError = ({
  jsenvPluginsController,
  urlInfo,
  error,
}) => {
  const createFailedToFetchUrlContentError = ({
    code = error.code || "FETCH_URL_CONTENT_ERROR",
    reason,
    parseErrorSourceType,
    ...details
  }) => {
    const reference = urlInfo.firstReference;
    const fetchError = new Error(
      createDetailedMessage(
        `Failed to fetch url content
${reference.trace.message}
${reason}`,
        {
          ...detailsFromFirstReference(reference),
          ...details,
          ...detailsFromPluginController(jsenvPluginsController),
        },
      ),
    );
    defineNonEnumerableProperties(fetchError, {
      isJsenvCookingError: true,
      name: "FETCH_URL_CONTENT_ERROR",
      code,
      reason,
      parseErrorSourceType,
      url: urlInfo.url,
      trace: code === "PARSE_ERROR" ? error.trace : reference.trace,
      asResponse: error.asResponse,
    });
    return fetchError;
  };
  if (error.code === "EPERM") {
    return createFailedToFetchUrlContentError({
      code: "NOT_ALLOWED",
      reason: `not allowed to read entry on filesystem`,
    });
  }
  if (error.code === "DIRECTORY_REFERENCE_NOT_ALLOWED") {
    return createFailedToFetchUrlContentError({
      code: "DIRECTORY_REFERENCE_NOT_ALLOWED",
      reason: `found a directory on filesystem`,
    });
  }
  if (error.code === "ENOENT") {
    const urlTried = pathToFileURL(error.path).href;
    // ensure ENOENT is caused by trying to read the urlInfo.url
    // any ENOENT trying to read an other file should display the error.stack
    // because it means some side logic has failed
    if (urlInfo.url.startsWith(urlTried)) {
      return createFailedToFetchUrlContentError({
        code: "NOT_FOUND",
        reason: "no entry on filesystem",
        ...detailsFromHtmlUrlNotFound(urlInfo.firstReference),
      });
    }
  }
  if (error.code === "PARSE_ERROR") {
    return createFailedToFetchUrlContentError({
      "code": "PARSE_ERROR",
      "reason": error.reasonCode,
      "parseErrorSourceType": error.parseErrorSourceType,
      ...(error.cause ? { "parse error message": error.cause.message } : {}),
      "parse error trace": error.trace?.message,
    });
  }
  return createFailedToFetchUrlContentError({
    reason: `An error occured during "fetchUrlContent"`,
    ...detailsFromValueThrown(error),
  });
};

export const createTransformUrlContentError = ({
  jsenvPluginsController,
  urlInfo,
  error,
}) => {
  if (error.code === "MODULE_NOT_FOUND") {
    return error;
  }
  if (error.code === "PROTOCOL_NOT_SUPPORTED") {
    return error;
  }
  if (error.code === "DIRECTORY_REFERENCE_NOT_ALLOWED") {
    return error;
  }
  if (error.code === "PARSE_ERROR") {
    if (error.isJsenvCookingError) {
      return error;
    }
    const trace = getErrorTrace(error, urlInfo.firstReference);
    const reference = urlInfo.firstReference;
    const suggestion = suggestionForBacktickInImportMetaCss(error);
    const transformError = new Error(
      createDetailedMessage(
        `parse error on "${urlInfo.type}"
${trace.message}
${error.message}`,
        {
          ...(suggestion ? { suggestion } : {}),
          "first reference": reference.trace.url
            ? `${reference.trace.url}:${reference.trace.line}:${reference.trace.column}`
            : reference.trace.message,
          ...detailsFromFirstReference(reference),
          ...detailsFromPluginController(jsenvPluginsController),
        },
      ),
    );
    defineNonEnumerableProperties(transformError, {
      isJsenvCookingError: true,
      name: "TRANSFORM_URL_CONTENT_ERROR",
      code: "PARSE_ERROR",
      reason: error.message,
      reasonCode: error.reasonCode,
      parseErrorSourceType: error.parseErrorSourceType,
      stack: transformError.stack,
      trace,
      asResponse: error.asResponse,
    });
    return transformError;
  }
  const createFailedToTransformError = ({
    code = error.code || "TRANSFORM_URL_CONTENT_ERROR",
    reason,
    ...details
  }) => {
    const reference = urlInfo.firstReference;
    let trace = reference.trace;
    const transformError = new Error(
      createDetailedMessage(
        `"transformUrlContent" error on "${urlInfo.type}"
${trace.message}
${reason}`,
        {
          ...detailsFromFirstReference(reference),
          ...details,
          ...detailsFromPluginController(jsenvPluginsController),
        },
      ),
    );
    defineNonEnumerableProperties(transformError, {
      isJsenvCookingError: true,
      cause: error,
      name: "TRANSFORM_URL_CONTENT_ERROR",
      code,
      reason,
      stack: error.stack,
      url: urlInfo.url,
      trace,
      asResponse: error.asResponse,
    });
    return transformError;
  };
  return createFailedToTransformError({
    reason: `"transformUrlContent" error on "${urlInfo.type}"`,
    ...detailsFromValueThrown(error),
  });
};

export const createFinalizeUrlContentError = ({
  jsenvPluginsController,
  urlInfo,
  error,
}) => {
  const reference = urlInfo.firstReference;
  const finalizeError = new Error(
    createDetailedMessage(
      `"finalizeUrlContent" error on "${urlInfo.type}"
${reference.trace.message}`,
      {
        ...detailsFromFirstReference(reference),
        ...detailsFromValueThrown(error),
        ...detailsFromPluginController(jsenvPluginsController),
      },
    ),
  );
  defineNonEnumerableProperties(finalizeError, {
    isJsenvCookingError: true,
    ...(error && error instanceof Error ? { cause: error } : {}),
    name: "FINALIZE_URL_CONTENT_ERROR",
    reason: `"finalizeUrlContent" error on "${urlInfo.type}"`,
    asResponse: error.asResponse,
  });
  return finalizeError;
};

// A backtick in the css of an import.meta.css template ends the template, even
// inside a css comment or a css string. The css after it is then read as js,
// and the parser stops at once: right after that backtick (babel), or after
// the token following it (acorn), on a line that looks innocent.
const suggestionForBacktickInImportMetaCss = (error) => {
  const { content, line, column } = error;
  if (typeof content !== "string" || !content.includes("import.meta.css")) {
    return null;
  }
  let lineStartIndex = 0;
  for (let i = 1; i < line; i++) {
    lineStartIndex = content.indexOf("\n", lineStartIndex) + 1;
    if (lineStartIndex === 0) {
      return null;
    }
  }
  const errorIndex = lineStartIndex + column;
  const backtickIndex = content.lastIndexOf("`", errorIndex - 1);
  if (backtickIndex === -1) {
    return null;
  }
  const textBetween = content.slice(backtickIndex + 1, errorIndex);
  if (!/^\s*[^\s`]*$/.test(textBetween)) {
    return null;
  }
  return `the last backtick before this position ends a template literal: if it belongs to the css of an import.meta.css template, the css ends there, even when the backtick sits in a css comment. Write that css without a backtick.`;
};

const getErrorTrace = (error, reference) => {
  const urlInfo = reference.urlInfo;
  let trace = reference.trace;
  let line = error.line;
  let column = error.column;
  if (urlInfo.isInline) {
    line = trace.line + line;
    line = line - 1;
    return {
      ...trace,
      line,
      column,
      codeFrame: generateContentFrame({
        line,
        column,
        content: urlInfo.inlineUrlSite.content,
      }),
      message: stringifyUrlSite({
        url: urlInfo.inlineUrlSite.url,
        line,
        column,
        content: urlInfo.inlineUrlSite.content,
      }),
    };
  }
  return {
    url: urlInfo.url,
    line,
    column: error.column,
    codeFrame: generateContentFrame({
      line,
      column: error.column,
      content: urlInfo.content,
    }),
    message: stringifyUrlSite({
      url: urlInfo.url,
      line,
      column: error.column,
      content: urlInfo.content,
    }),
  };
};

// a bare specifier is resolved against the dependencies of the package
// containing the file that imports it, which is the project one for a source
// file but an other one for a file inside node_modules
const readNotInstalledStatus = (reference) => {
  const { ownerUrlInfo } = reference;
  const { packageDirectory } = ownerUrlInfo.context;
  if (!packageDirectory) {
    return null;
  }
  const declaringDirectoryUrl =
    packageDirectory.find(ownerUrlInfo.url) || packageDirectory.url;
  const packageName = packageNameFromSpecifier(reference.specifier);
  const status = readDependencyStatus(
    packageDirectory,
    packageName,
    declaringDirectoryUrl,
  );
  if (!status || status.state !== "missing") {
    return null;
  }
  return {
    ...status,
    isProjectDependency: declaringDirectoryUrl === packageDirectory.url,
  };
};

const detailsFromFirstReference = (reference) => {
  const referenceInProject = getFirstReferenceInProject(reference);
  if (
    referenceInProject === reference ||
    referenceInProject.type === "http_request"
  ) {
    return {};
  }
  if (referenceInProject.type === "entry_point") {
    return {
      "first reference": referenceInProject.trace.message,
    };
  }
  return {
    "first reference in project": `${referenceInProject.trace.url}:${referenceInProject.trace.line}:${referenceInProject.trace.column}`,
  };
};
const getFirstReferenceInProject = (reference) => {
  const ownerUrlInfo = reference.ownerUrlInfo;
  if (ownerUrlInfo.isRoot) {
    return reference;
  }
  if (
    !ownerUrlInfo.url.includes("/node_modules/") &&
    ownerUrlInfo.packageDirectoryUrl ===
      ownerUrlInfo.context.packageDirectory.url
  ) {
    return reference;
  }
  const { firstReference } = ownerUrlInfo;
  return getFirstReferenceInProject(firstReference);
};

// Injections write urls in html attributes before references are analyzed, so an url
// that still cannot be resolved may be a placeholder no injection replaced. Rather than
// guessing what a placeholder looks like (the key is free-form), tell the file it comes
// from: injections are configured for it.
const detailsFromInjectionsOnOwner = (reference) => {
  if (!reference) {
    return {};
  }
  const ownerUrlInfo = reference.ownerUrlInfo;
  if (ownerUrlInfo.type !== "html") {
    // "jsenv-ignore" is an html attribute
    return {};
  }
  const { hasInjections } = ownerUrlInfo.context;
  if (!hasInjections || !hasInjections(ownerUrlInfo.url)) {
    return {};
  }
  const { node, attributeName } = reference.astInfo || {};
  if (!node || !attributeName) {
    return {};
  }
  return {
    suggestion: `injections are configured for this file; when "${reference.specifier}" is meant to be written by one of them, check the placeholder spelling, or add "jsenv-ignore" so jsenv leaves that url alone:
<${node.nodeName} jsenv-ignore ${attributeName}="${reference.specifier}" />`,
  };
};

// An url of an html attribute leading to no file may be meant for a server rather
// than for jsenv: a route of a backend, which "jsenv-ignore" leaves alone. Only the
// build is concerned: in dev the browser requests the url whatever jsenv does with it.
const detailsFromHtmlUrlNotFound = (reference) => {
  const detailsFromInjections = detailsFromInjectionsOnOwner(reference);
  if (detailsFromInjections.suggestion) {
    return detailsFromInjections;
  }
  if (!reference) {
    return {};
  }
  const ownerUrlInfo = reference.ownerUrlInfo;
  if (ownerUrlInfo.type !== "html" || !ownerUrlInfo.context.build) {
    return {};
  }
  const { node, attributeName } = reference.astInfo || {};
  if (!node || !attributeName) {
    return {};
  }
  return {
    suggestion: `when "${reference.specifier}" is answered by a server rather than a file, add "jsenv-ignore" so the build leaves that url alone:
<${node.nodeName} jsenv-ignore ${attributeName}="${reference.specifier}" />`,
  };
};

const detailsFromPluginController = (jsenvPluginsController) => {
  const currentPlugin = jsenvPluginsController.getCurrentPlugin();
  if (!currentPlugin) {
    return null;
  }
  return { "plugin name": `"${currentPlugin.name}"` };
};

const detailsFromValueThrown = (valueThrownByPlugin) => {
  if (valueThrownByPlugin && valueThrownByPlugin instanceof Error) {
    // if (
    //   valueThrownByPlugin.message.includes("Maximum call stack size exceeded")
    // ) {
    //   return {
    //     "error message": valueThrownByPlugin.message,
    //     "error stack": valueThrownByPlugin.stack,
    //   };
    // }
    if (
      valueThrownByPlugin.code === "PARSE_ERROR" ||
      valueThrownByPlugin.code === "MODULE_NOT_FOUND" ||
      valueThrownByPlugin.name === "RESOLVE_URL_ERROR" ||
      valueThrownByPlugin.name === "FETCH_URL_CONTENT_ERROR" ||
      valueThrownByPlugin.name === "TRANSFORM_URL_CONTENT_ERROR" ||
      valueThrownByPlugin.name === "FINALIZE_URL_CONTENT_ERROR"
    ) {
      return {
        "error message": valueThrownByPlugin.message,
      };
    }
    return {
      "error stack": valueThrownByPlugin.stack,
    };
  }
  if (valueThrownByPlugin === undefined) {
    return {
      error: "undefined",
    };
  }
  return {
    error: JSON.stringify(valueThrownByPlugin),
  };
};

export const defineNonEnumerableProperties = (object, properties) => {
  for (const key of Object.keys(properties)) {
    Object.defineProperty(object, key, {
      configurable: true,
      writable: true,
      value: properties[key],
    });
  }
};
