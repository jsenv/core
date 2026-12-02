import { minifyCss } from "./css/css_minification.js";
import { minifyHtml } from "./html/html_minification.js";
import { minifyJs } from "./js/js_minification.js";
import { stripJsComments } from "./js/js_strip_comments.js";
import { minifyJson } from "./json/json_minification.js";

export const jsenvPluginMinification = (options, { preserveComments }) => {
  if (options === false) {
    options = {
      html: null,
      css: null,
      js_classic: null,
      js_module: null,
      json: null,
      svg: null,
    };
  }

  const {
    html = {},
    css = {},
    js_classic = {},
    js_module = {},
    json = {},
    svg = {},
  } = options;
  const htmlMinifier = html
    ? (urlInfo) => minifyHtml(urlInfo, html === true ? {} : html)
    : null;
  const svgMinifier = svg
    ? (urlInfo) => minifyHtml(urlInfo, svg === true ? {} : svg)
    : null;
  const cssMinifier = css
    ? (urlInfo) => minifyCss(urlInfo, css === true ? {} : css)
    : null;
  const jsClassicMinifier = js_classic
    ? (urlInfo) => minifyJs(urlInfo, js_classic === true ? {} : js_classic)
    : preserveComments
      ? null
      : (urlInfo) => stripJsComments(urlInfo);
  const jsModuleMinifier = js_module
    ? (urlInfo) => minifyJs(urlInfo, js_module === true ? {} : js_module)
    : preserveComments
      ? null
      : (urlInfo) => stripJsComments(urlInfo);
  const jsonMinifier = json
    ? (urlInfo) => minifyJson(urlInfo, json === true ? {} : html)
    : null;

  return {
    name: "jsenv:minification",
    appliesDuring: "build",
    // Only the types minified here are written: metas merge with the last
    // plugin winning, and this one comes after the entry's plugins, so a
    // `false` would overwrite a plugin saying it minifies that type itself.
    meta: {
      ...(html ? { willMinifyHtml: true } : {}),
      ...(svg ? { willMinifySvg: true } : {}),
      ...(css ? { willMinifyCss: true } : {}),
      ...(js_classic ? { willMinifyJsClassic: true } : {}),
      ...(js_module ? { willMinifyJsModule: true } : {}),
      ...(json ? { willMinifyJson: true } : {}),
    },
    optimizeBuildUrlContent: {
      html: htmlMinifier,
      svg: svgMinifier,
      css: cssMinifier,
      js_classic: jsClassicMinifier,
      js_module: jsModuleMinifier,
      json: jsonMinifier,
      importmap: jsonMinifier,
      webmanifest: jsonMinifier,
    },
  };
};
