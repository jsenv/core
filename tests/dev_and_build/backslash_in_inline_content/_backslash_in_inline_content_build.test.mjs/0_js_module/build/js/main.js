const data = JSON.parse("{\"quote\":\"b\\\"c\",\"newline\":\"x\\ny\",\"backslash\":\"a\\\\b\"}");










const globalObject = typeof self === "object" ? self : process;
globalObject.__InlineContent__ = function (content, { type = "text/plain" }) {
  this.text = content;
  this.type = type;
};

const inlineContent$1 = new __InlineContent__('#css_import[data-claims~=\\*]{outline-style:dashed}#css_import:before{content:"—"}', { type: "text/css" });
const stylesheet = new CSSStyleSheet({ baseUrl: "/sheet.css" });
stylesheet.replaceSync(inlineContent$1.text);

const inlineContent = new __InlineContent__("C:\\temp\\new\n", { type: "text/plain"});

const text = inlineContent.text;

const installImportMetaCssBuild = (importMeta) => {
  const IMPORT_META_CSS_BUILD = "jsenv_import_meta_css_build";

  if (importMeta.css === IMPORT_META_CSS_BUILD) {
    return;
  }

  const stylesheetMap = new Map();
  const adopt = (url, value) => {
    const stylesheet = new CSSStyleSheet({ baseUrl: importMeta.url });
    stylesheet.replaceSync(value);
    stylesheetMap.set(url, stylesheet);
    document.adoptedStyleSheets.push(stylesheet);
  };
  const update = (url, value) => {
    stylesheetMap.get(url).replaceSync(value);
  };
  const remove = (url) => {
    const stylesheet = stylesheetMap.get(url);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (s) => s !== stylesheet,
    );
    stylesheetMap.delete(url);
  };

  const currentCssSourceMap = new Map();
  Object.defineProperty(importMeta, "css", {
    configurable: true,
    get() {
      return IMPORT_META_CSS_BUILD;
    },
    set([value, url]) {
      if (value === undefined) {
        if (stylesheetMap.has(url)) {
          remove(url);
          currentCssSourceMap.delete(url);
        }
        return;
      }
      if (!stylesheetMap.has(url)) {
        adopt(url, value);
        currentCssSourceMap.set(url, value);
      } else if (currentCssSourceMap.get(url) !== value) {
        update(url, value);
        currentCssSourceMap.set(url, value);
      }
    },
  });
};

installImportMetaCssBuild(import.meta);


import.meta.css =           [`#import_meta_css[data-claims~=\\*]{outline-style:dashed}#import_meta_css:before{content:"—"}`, "@jsenv/core/tests/dev_and_build/backslash_in_inline_content/client/import_meta_css.js"];




const parsed = JSON.parse('{ "quote": "b\\"c", "newline": "x\\ny" }');

document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet];


await new Promise((resolve) => setTimeout(resolve, 200));

const readStyles = (id) => {
  const element = document.getElementById(id);
  return {
    outlineStyle: window.getComputedStyle(element).outlineStyle,
    beforeContent: window.getComputedStyle(element, "::before").content,
  };
};

window.resolveResultPromise({
  json_import: data,
  json_parse: parsed,
  text_import: text,
  css_import: readStyles("css_import"),
  import_meta_css: readStyles("import_meta_css"),
});