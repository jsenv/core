// https://oxc.rs/docs/guide/usage/minifier
//
// oxc-minify takes no input sourcemap: it returns a map of this one step, and
// the kitchen composes it onto the map the content already has, as for CSS.
// The compressor writes syntax up to its target ("esnext" when not given:
// `a ||= b`, `a?.b`), so the target comes from the build's runtimeCompat.
// `minify` runs on oxc's own threads: files cooked side by side minify in
// parallel, which `minifySync` would serialize on the main thread.
// oxc reads the source type from the filename, and parses an extension it
// does not know (`main.js?js_module_fallback`, no extension) as a module even
// with `module: false`: a classic script would lose its "use strict". It is
// given a neutral ".js" name so that `module` decides.
// Whatever the target, oxc writes strings as template literals and
// `{ a: a }` as `{ a }`: it cannot produce ES5. A runtime without them
// (ie, android) is refused rather than handed code it cannot parse.

export const minifyJs = async (jsUrlInfo, options) => {
  const { runtimeCompat, isSupportedOnCurrentClients } = jsUrlInfo.context;
  if (
    !isSupportedOnCurrentClients("template_literals") ||
    !isSupportedOnCurrentClients("object_properties_shorthand")
  ) {
    throw new Error(
      `Cannot minify ${jsUrlInfo.url}: the js minifier writes template literals and shorthand properties, not supported by ${JSON.stringify(runtimeCompat)}.
Disable it with minification: { js_classic: false, js_module: false }`,
    );
  }
  const { minify } = await import("oxc-minify");
  const { compress, codegen, ...rest } = options;
  const result = await minify("file.js", jsUrlInfo.content, {
    module: jsUrlInfo.type === "js_module",
    sourcemap: jsUrlInfo.context.sourcemapsEnabled,
    ...rest,
    compress:
      compress === false
        ? false
        : {
            target: runtimeCompatToTarget(runtimeCompat),
            ...compress,
          },
    // a license notice stays, as in js_strip_comments.js
    codegen: { legalComments: "inline", ...codegen },
  });
  if (result.errors.length) {
    throw new Error(
      `Error while minifying ${jsUrlInfo.url}: ${result.errors
        .map((error) => error.message)
        .join("\n")}`,
    );
  }
  const sourcemap = result.map;
  if (sourcemap) {
    sourcemap.sources = [jsUrlInfo.url];
  }
  return {
    content: result.code,
    sourcemap,
  };
};

// oxc's engine names, where they differ from jsenv's runtime names
const OXC_ENGINE_NAMES = {
  ios_safari: "ios",
};
const runtimeCompatToTarget = (runtimeCompat) => {
  const target = [];
  for (const runtimeName of Object.keys(runtimeCompat)) {
    const version = runtimeCompat[runtimeName];
    if (version) {
      const engineName = OXC_ENGINE_NAMES[runtimeName] || runtimeName;
      target.push(`${engineName}${version.split("-")[0]}`);
    }
  }
  return target.length ? target : undefined;
};
