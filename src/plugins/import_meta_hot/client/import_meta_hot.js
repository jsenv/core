/*
 * https://vitejs.dev/guide/api-hmr.html#hot-accept-deps-cb
 * https://modern-web.dev/docs/dev-server/plugins/hmr/
 */

export const urlHotMetas = {};

const createEvent = () => {
  const callbackSet = new Set();
  const addCallback = (callback) => {
    callbackSet.add(callback);
    return () => {
      callbackSet.delete(callback);
    };
  };
  const dispatch = () => {
    for (const callback of callbackSet) {
      callback();
    }
  };
  return [{ addCallback }, dispatch];
};
const [beforePartialReload, dispatchBeforePartialReload] = createEvent();
const [afterPartialReload, dispatchAfterPartialReload] = createEvent();
const [beforeFullReload, dispatchBeforeFullReload] = createEvent();
const [beforePrune, dispatchBeforePrune] = createEvent();
export {
  dispatchAfterPartialReload,
  dispatchBeforeFullReload,
  dispatchBeforePartialReload,
  dispatchBeforePrune,
};

const hotEvents = {
  beforePartialReload,
  afterPartialReload,
  beforeFullReload,
  beforePrune,
};

export const createImportMetaHot = (importMetaUrl) => {
  const data = {};
  const url = asUrlWithoutHotSearchParam(importMetaUrl);

  // What the previous execution of the file accepts stays in place until this
  // one accepts something: were this execution to throw before that, the file
  // could still be hot reloaded once fixed.
  let acceptArray = null;
  const addAccept = (accept) => {
    if (!acceptArray) {
      acceptArray = [];
      addUrlMeta(url, { acceptArray });
    }
    acceptArray.push(accept);
  };

  return {
    data,
    events: hotEvents,
    accept: (firstArg, secondArg) => {
      if (!firstArg) {
        addAccept({ self: true });
        return;
      }
      if (typeof firstArg === "function") {
        addAccept({ self: true, callback: firstArg });
        return;
      }
      if (typeof firstArg === "string") {
        addAccept({ specifiers: [firstArg], callback: secondArg });
        return;
      }
      if (Array.isArray(firstArg)) {
        addAccept({ specifiers: firstArg, callback: secondArg });
        return;
      }
      throw new Error(
        `invalid call to import.meta.hot.accept(), received ${firstArg}`,
      );
    },
    dispose: (callback) => {
      addUrlMeta(url, {
        disposeCallback: () => {
          return callback(data);
        },
      });
    },
    decline: () => {
      addUrlMeta(url, {
        declined: true,
      });
    },
    invalidate: () => {
      window.location.reload(true);
      addUrlMeta(url, {
        invalidated: true,
      });
    },
  };
};

const addUrlMeta = (url, meta) => {
  urlHotMetas[url] = {
    ...urlHotMetas[url],
    ...meta,
  };
};

const asUrlWithoutHotSearchParam = (url) => {
  const urlObject = new URL(url);
  if (urlObject.searchParams.has("hot")) {
    urlObject.searchParams.delete("hot");
    return urlObject.href;
  }
  return url;
};
