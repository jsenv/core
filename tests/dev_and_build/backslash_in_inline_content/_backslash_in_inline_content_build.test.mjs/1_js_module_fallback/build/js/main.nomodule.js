function _async(f) {
  return function () {
    for (var args = [], i = 0; i < arguments.length; i++) {
      args[i] = arguments[i];
    }
    try {
      return Promise.resolve(f.apply(this, args));
    } catch (e) {
      return Promise.reject(e);
    }
  };
}
function _await(value, then, direct) {
  if (direct) {
    return then ? then(value) : value;
  }
  if (!value || !value.then) {
    value = Promise.resolve(value);
  }
  return then ? value.then(then) : value;
}
System.register([__v__("/jsenv_core_packages.js")], function (_export, _context) {
  "use strict";

  var data, globalObject, inlineContent$1, stylesheet, inlineContent, text, installImportMetaCssBuild, parsed, readStyles;
  return {
    setters: [function (_buildJsenv_core_packagesJs) {}],
    execute: async function () {
      data = JSON.parse("{\"quote\":\"b\\\"c\",\"newline\":\"x\\ny\",\"backslash\":\"a\\\\b\"}");
      globalObject = typeof self === "object" ? self : process;
      globalObject.__InlineContent__ = function (content, {
        type = "text/plain"
      }) {
        this.text = content;
        this.type = type;
      };
      inlineContent$1 = new __InlineContent__('#css_import[data-claims~=\\*]{outline-style:dashed}#css_import:before{content:"—"}', {
        type: "text/css"
      });
      stylesheet = new CSSStyleSheet({
        baseUrl: "/sheet.css"
      });
      stylesheet.replaceSync(inlineContent$1.text);
      inlineContent = new __InlineContent__("C:\\temp\\new\n", {
        type: "text/plain"
      });
      text = inlineContent.text;
      installImportMetaCssBuild = importMeta => {
        const IMPORT_META_CSS_BUILD = "jsenv_import_meta_css_build";
        if (importMeta.css === IMPORT_META_CSS_BUILD) {
          return;
        }
        const stylesheetMap = new Map();
        const adopt = (url, value) => {
          const stylesheet = new CSSStyleSheet({
            baseUrl: importMeta.url
          });
          stylesheet.replaceSync(value);
          stylesheetMap.set(url, stylesheet);
          document.adoptedStyleSheets.push(stylesheet);
        };
        const update = (url, value) => {
          stylesheetMap.get(url).replaceSync(value);
        };
        const remove = url => {
          const stylesheet = stylesheetMap.get(url);
          document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== stylesheet);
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
          }
        });
      };
      installImportMetaCssBuild(_context.meta);
      _context.meta.css = [`#import_meta_css[data-claims~=\\*]{outline-style:dashed}#import_meta_css:before{content:"—"}`, "@jsenv/core/tests/dev_and_build/backslash_in_inline_content/client/import_meta_css.js"];
      parsed = JSON.parse('{ "quote": "b\\"c", "newline": "x\\ny" }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet];
      return _await(new Promise(resolve => setTimeout(resolve, 200)), function () {
        readStyles = id => {
          const element = document.getElementById(id);
          return {
            outlineStyle: window.getComputedStyle(element).outlineStyle,
            beforeContent: window.getComputedStyle(element, "::before").content
          };
        };
        window.resolveResultPromise({
          json_import: data,
          json_parse: parsed,
          text_import: text,
          css_import: readStyles("css_import"),
          import_meta_css: readStyles("import_meta_css")
        });
      });
    }
  };
});