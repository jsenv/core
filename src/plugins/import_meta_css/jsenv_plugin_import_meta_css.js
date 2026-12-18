/**
 * Inline CSS would force to write the following boilerplate all the time:
 * ```js
 * const css = `body { color: red; }`;
 * const stylesheet = new CSSStyleSheet();
 * stylesheet.replaceSync(css);
 * document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet];
 * if (import.meta.hot) {
 *   import.meta.hot.dispose(() => {
 *       document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
 *           (s) => s !== stylesheet,
 *       );
 *   });
 * }
 * ```
 *
 * It would be nice to have a plugin that does this automatically with the following syntax
 *
 * ```js
 * const css = `body { color: red; }`;
 * import.meta.css = css;
 * ```
 *
 * "jsenv:js_reference_analysis" reads the css assigned here as an inline css and
 * sends it through the css pipeline: transpilation, url() resolution, minification,
 * comments. A "${}" standing where a css value stands is swapped for a placeholder
 * and put back afterwards; anywhere else it makes the template unreadable and the
 * css is shipped exactly as written, with everything the pipeline does lost.
 *
 */

import {
  getImportMetaPropertyName,
  visitJsAst,
  visitJsAstUntil,
} from "@jsenv/ast";
import { createMagicSource } from "@jsenv/sourcemap";

export const jsenvPluginImportMetaCss = () => {
  const importMetaCssDevClientFileUrl = import.meta
    .resolve("./client/import_meta_css_dev.js");
  const importMetaCssBuildClientFileUrl = import.meta
    .resolve("./client/import_meta_css_build.js");

  return {
    name: "jsenv:import_meta_css",
    appliesDuring: "*",
    transformUrlContent: {
      js_module: async (urlInfo) => {
        // Do not scan node modules for import.meta.css
        // - unlikely to be there
        // - we don't watch node modules (too expensive)
        // They would be discarded by content.includes detection
        // but it's cheaper to detect by URL than to scan potentially large files
        if (urlInfo.url.includes("/node_modules/")) {
          return null;
        }
        if (!urlInfo.content.includes("import.meta.css")) {
          return null;
        }
        const importMetaCssNode = visitJsAstUntil(urlInfo.contentAst, {
          MemberExpression: (node) => getImportMetaPropertyName(node) === "css",
        });
        if (!importMetaCssNode) {
          return null;
        }
        if (urlInfo.context.build) {
          if (hasModuleScopeAssignment(urlInfo.contentAst)) {
            urlInfo.contentSideEffects.push({
              has: true,
              reason: "import.meta.css assigned at module scope",
            });
          }
          const packageName = urlInfo.packageName;
          const packageDirectoryUrl =
            urlInfo.packageDirectoryUrl || urlInfo.context.rootDirectoryUrl;
          const relativePathInPackage = urlInfo.originalUrl.slice(
            packageDirectoryUrl.length - 1,
          );
          const relativeUrl = packageName
            ? `${packageName}${relativePathInPackage}`
            : relativePathInPackage;
          // wrap each `import.meta.css = X` right-hand side into
          // [X, relativeUrl]: two insertions around the existing expression,
          // so content and sourcemap stay untouched everywhere else
          const assignmentsToWrap = [];
          visitJsAst(urlInfo.contentAst, {
            AssignmentExpression: (node) => {
              if (node.operator !== "=") {
                return;
              }
              if (getImportMetaPropertyName(node.left) !== "css") {
                return;
              }
              if (node.right.type === "ArrayExpression") {
                // already in array form (pre-built file)
                return;
              }
              assignmentsToWrap.push(node);
            },
          });
          if (assignmentsToWrap.length === 0) {
            return null;
          }
          const magicSource = createMagicSource(urlInfo.content);
          for (const assignment of assignmentsToWrap) {
            const { right } = assignment;
            magicSource.insert({ position: right.start, text: "[" });
            magicSource.insert({
              position: right.end,
              text: `, ${JSON.stringify(relativeUrl)}]`,
            });
          }
          return injectImportMetaCss(urlInfo, {
            magicSource,
            importFrom: importMetaCssBuildClientFileUrl,
            importName: "installImportMetaCssBuild",
            importAs: "__installImportMetaCssBuild__",
          });
        }
        return injectImportMetaCss(urlInfo, {
          magicSource: createMagicSource(urlInfo.content),
          importFrom: importMetaCssDevClientFileUrl,
          importName: "installImportMetaCssDev",
          importAs: "__installImportMetaCssDev__",
          hot: true,
        });
      },
    },
  };
};

// A stylesheet assigned at module scope is adopted when the module runs: that
// assignment IS the module's side effect. It has to be told, because a
// package.json "sideEffects" list is authoritative once it exists — a module
// it does not name is dropped whole when it is imported for nothing else, and
// its css silently leaves the build.
const hasModuleScopeAssignment = (ast) => {
  for (const node of ast.body) {
    if (node.type !== "ExpressionStatement") {
      continue;
    }
    const { expression } = node;
    if (
      expression.type === "AssignmentExpression" &&
      expression.operator === "=" &&
      getImportMetaPropertyName(expression.left) === "css"
    ) {
      return true;
    }
  }
  return false;
};

const injectImportMetaCss = (
  urlInfo,
  { magicSource, importFrom, importName, importAs, hot },
) => {
  const importMetaCssClientFileReference = urlInfo.dependencies.inject({
    parentUrl: urlInfo.url,
    type: "js_import",
    expectedType: "js_module",
    specifier: importFrom,
  });
  let importVariableName;
  let importBeforeFrom;
  if (importAs && importAs !== importName) {
    importBeforeFrom = `{ ${importName} as ${importAs} }`;
    importVariableName = importAs;
  } else {
    importBeforeFrom = `{ ${importName} } }`;
    importVariableName = importName;
  }

  // The dev installer keeps a module's sheet across its hot-reloaded versions
  // through import.meta.hot; naming it here is also what makes
  // "jsenv:import_meta_hot" (which runs after this plugin) give the module one.
  const prelude = hot
    ? `import ${importBeforeFrom} from ${importMetaCssClientFileReference.generatedSpecifier};

${importVariableName}(import.meta, import.meta.hot);

`
    : `import ${importBeforeFrom} from ${importMetaCssClientFileReference.generatedSpecifier};

${importVariableName}(import.meta);

`;

  magicSource.prepend(prelude);
  return magicSource.toContentAndSourcemap();
};
