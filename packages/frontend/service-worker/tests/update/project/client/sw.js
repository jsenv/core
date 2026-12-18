self.importScripts("../../../../src/jsenv_service_worker.js");

// "installing" and "activating" last until a page sends "resolve_install" or
// "resolve_activate": however fast the worker is, the pages show each state
// and the test snapshots it while it holds.
const installInstrumentation = true;
const activateInstrumentation = true;

let _resolveInstallPromise;
let _rejectInstallPromise;
const installPromise = new Promise((resolve, reject) => {
  _resolveInstallPromise = resolve;
  _rejectInstallPromise = reject;
});
self.__sw__.registerActions({
  resolve_install: _resolveInstallPromise,
  reject_install: _rejectInstallPromise,
});
let _resolveActivatePromise;
let _rejectActivatePromise;
const activatePromise = new Promise((resolve, reject) => {
  _resolveActivatePromise = resolve;
  _rejectActivatePromise = reject;
});
self.__sw__.registerActions({
  resolve_activate: _resolveActivatePromise,
  reject_activate: _rejectActivatePromise,
});

self.__sw__.init({
  logLevel: "debug",
  name: self.NAME || "dog",
  resources: {
    "/": {},
    ...(self.resourcesFromJsenvBuild || {}),
  },
  meta: {
    installInstrumentation,
    activateInstrumentation,
  },
  install: () => (installInstrumentation ? installPromise : null),
  activate: () => (activateInstrumentation ? activatePromise : null),
});
