/*
 * In dev a module's css is one CSSStyleSheet for as long as the page lives,
 * whichever version of the module assigned it. A hot reload evaluates a new
 * version of the module (a new import.meta, its url carrying ?hot=): that
 * version takes over the sheet the previous one adopted and updates it in
 * place at its first assignment.
 *
 * Removing the sheet when the old version is disposed, and adopting a new one
 * at the new version's first assignment, must not come back. In between the
 * page has none of the module's rules: for as long as fetching the new version
 * takes and, when the assignment is made in a render, until that render. A
 * layout that feeds back into itself (a ResizeObserver sizing content from a
 * size) runs away in that window. The new sheet would also land last in
 * document.adoptedStyleSheets, and win ties the module lost before the reload.
 *
 * A disposed version hands its sheet over. The sheet goes once the reload is
 * applied if no version took it: the module was pruned, or its new version
 * assigns no css at all.
 */

const IMPORT_META_CSS_DEV = "jsenv_import_meta_css_dev";
const moduleCssMap = new Map();
let removalOfUnclaimedSheetsInstalled = false;

const installImportMetaCssDev = (importMeta, importMetaHot) => {
  const moduleUrl = asUrlWithoutHotSearchParam(importMeta.url);
  const moduleCssFromPreviousVersion = moduleCssMap.get(moduleUrl);
  if (moduleCssFromPreviousVersion) {
    moduleCssFromPreviousVersion.version = importMeta;
    moduleCssFromPreviousVersion.handedOver = false;
  } else {
    moduleCssMap.set(moduleUrl, {
      version: importMeta,
      handedOver: false,
      stylesheet: null,
      cssSource: undefined,
    });
  }

  // useless today but browser might catch up to display it in devtools
  const addUrlInfo = (cssText) => {
    let cssTextWithUrlInfo = cssText;
    cssTextWithUrlInfo += `
/* sourceURL=${importMeta.url} */
/* inlined from ${importMeta.url} */`;
    return cssTextWithUrlInfo;
  };

  Object.defineProperty(importMeta, "css", {
    configurable: true,
    get() {
      return IMPORT_META_CSS_DEV;
    },
    set(value) {
      const moduleCss = moduleCssMap.get(moduleUrl);
      if (!moduleCss || moduleCss.version !== importMeta) {
        // a newer version of this module holds its sheet, or the module was
        // pruned: what this version still assigns styles nothing
        return;
      }
      if (value === undefined) {
        removeStylesheet(moduleCss);
        return;
      }
      if (!moduleCss.stylesheet) {
        const stylesheet = new CSSStyleSheet({ baseUrl: importMeta.url });
        stylesheet.replaceSync(addUrlInfo(value));
        document.adoptedStyleSheets.push(stylesheet);
        moduleCss.stylesheet = stylesheet;
        moduleCss.cssSource = value;
        return;
      }
      if (moduleCss.cssSource !== value) {
        moduleCss.stylesheet.replaceSync(addUrlInfo(value));
        moduleCss.cssSource = value;
      }
    },
  });

  if (!importMetaHot) {
    return;
  }
  importMetaHot.dispose(() => {
    const moduleCss = moduleCssMap.get(moduleUrl);
    if (moduleCss && moduleCss.version === importMeta) {
      moduleCss.handedOver = true;
    }
  });
  if (!removalOfUnclaimedSheetsInstalled) {
    removalOfUnclaimedSheetsInstalled = true;
    importMetaHot.events.afterPartialReload.addCallback(() => {
      for (const [url, moduleCss] of moduleCssMap) {
        if (moduleCss.handedOver) {
          removeStylesheet(moduleCss);
          moduleCssMap.delete(url);
        }
      }
    });
  }
};

const removeStylesheet = (moduleCss) => {
  const { stylesheet } = moduleCss;
  if (!stylesheet) {
    return;
  }
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
    (s) => s !== stylesheet,
  );
  moduleCss.stylesheet = null;
  moduleCss.cssSource = undefined;
};

const asUrlWithoutHotSearchParam = (url) => {
  const urlObject = new URL(url);
  if (!urlObject.searchParams.has("hot")) {
    return url;
  }
  urlObject.searchParams.delete("hot");
  return urlObject.href;
};

export { installImportMetaCssDev };
