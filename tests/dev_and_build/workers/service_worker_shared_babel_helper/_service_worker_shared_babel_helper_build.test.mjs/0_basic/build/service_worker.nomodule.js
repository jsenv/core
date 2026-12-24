self.resourcesFromJsenvBuild = {
  "/main.html": {
    "version": "22786ad3",
    "contentVersion": "e3dfb3c7"
  },
  "/js/app_loader.nomodule.js": {
    "version": "8988849e",
    "versionedUrl": "/js/app_loader.nomodule.js?v=8988849e"
  },
  "/js/app.nomodule.js": {
    "version": "c9dbc65d",
    "versionedUrl": "/js/app.nomodule.js?v=c9dbc65d"
  },
  "/js/objectSpread2.nomodule.js": {
    "version": "7fbbab4b",
    "versionedUrl": "/js/objectSpread2.nomodule.js?v=7fbbab4b"
  },
  "/js/defineProperty.nomodule.js": {
    "version": "0bff9fa8",
    "versionedUrl": "/js/defineProperty.nomodule.js?v=0bff9fa8"
  },
  "/js/toPropertyKey.nomodule.js": {
    "version": "0c871ea1",
    "versionedUrl": "/js/toPropertyKey.nomodule.js?v=0c871ea1"
  },
  "/js/toPrimitive.nomodule.js": {
    "version": "f8b4c10f",
    "versionedUrl": "/js/toPrimitive.nomodule.js?v=f8b4c10f"
  },
  "/js/slicedToArray.nomodule.js": {
    "version": "9065233c",
    "versionedUrl": "/js/slicedToArray.nomodule.js?v=9065233c"
  },
  "/js/iterableToArrayLimit.nomodule.js": {
    "version": "0ef218e3",
    "versionedUrl": "/js/iterableToArrayLimit.nomodule.js?v=0ef218e3"
  },
  "/js/unsupportedIterableToArray.nomodule.js": {
    "version": "014bfe11",
    "versionedUrl": "/js/unsupportedIterableToArray.nomodule.js?v=014bfe11"
  },
  "/js/arrayLikeToArray.nomodule.js": {
    "version": "7ec08ad1",
    "versionedUrl": "/js/arrayLikeToArray.nomodule.js?v=7ec08ad1"
  },
  "/js/nonIterableRest.nomodule.js": {
    "version": "af5b5914",
    "versionedUrl": "/js/nonIterableRest.nomodule.js?v=af5b5914"
  }
};


;(function() {
  var __versionMappings__ = {
    "/js/app_loader.nomodule.js": "/js/app_loader.nomodule.js?v=8988849e",
    "/js/objectSpread2.nomodule.js": "/js/objectSpread2.nomodule.js?v=7fbbab4b",
    "/js/slicedToArray.nomodule.js": "/js/slicedToArray.nomodule.js?v=9065233c",
    "/js/app.nomodule.js": "/js/app.nomodule.js?v=c9dbc65d",
    "/js/defineProperty.nomodule.js": "/js/defineProperty.nomodule.js?v=0bff9fa8",
    "/js/toPropertyKey.nomodule.js": "/js/toPropertyKey.nomodule.js?v=0c871ea1",
    "/js/toPrimitive.nomodule.js": "/js/toPrimitive.nomodule.js?v=f8b4c10f",
    "/js/iterableToArrayLimit.nomodule.js": "/js/iterableToArrayLimit.nomodule.js?v=0ef218e3",
    "/js/unsupportedIterableToArray.nomodule.js": "/js/unsupportedIterableToArray.nomodule.js?v=014bfe11",
    "/js/nonIterableRest.nomodule.js": "/js/nonIterableRest.nomodule.js?v=af5b5914",
    "/js/arrayLikeToArray.nomodule.js": "/js/arrayLikeToArray.nomodule.js?v=7ec08ad1"
  };
  self.__v__ = function (specifier) {
    return __versionMappings__[specifier] || specifier
  };
})();

function _slicedToArray(e, i) { return _iterableToArrayLimit(e, i) || _unsupportedIterableToArray(e, i) || _nonIterableRest(); }
function _nonIterableRest() { throw new TypeError("Invalid attempt to destructure non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method."); }
function _unsupportedIterableToArray(t, e) { if (t) { if ("string" == typeof t) return _arrayLikeToArray(t, e); var o = {}.toString.call(t).slice(8, -1); return "Object" === o && t.constructor && (o = t.constructor.name), "Map" === o || "Set" === o ? Array.from(t) : "Arguments" === o || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(o) ? _arrayLikeToArray(t, e) : void 0; } }
function _arrayLikeToArray(r, a) { (null == a || a > r.length) && (a = r.length); for (var e = 0, n = Array(a); e < a; e++) n[e] = r[e]; return n; }
function _iterableToArrayLimit(r, l) { var t = null == r ? null : "undefined" != typeof Symbol && r[Symbol.iterator] || r["@@iterator"]; if (Array.isArray(r) && (null == t || t === ("undefined" != typeof Symbol && [][Symbol.iterator]) || t === []["@@iterator"])) return r; if (null != t) { var e, n, i, a, o = [], u = !0, f = !1; try { if (i = (t = t.call(r)).next, 0 === l) { if (Object(t) !== t) return; u = !1; } else for (; !(u = (e = i.call(t)).done) && (o.push(e.value), o.length !== l); u = !0); } catch (r) { f = !0, n = r; } finally { try { if (!u && null != (a = t.return) && (a = a.call(t), Object(a) !== a)) return; } finally { if (f) throw n; } } return o; } }
function _regenerator() {                                                                                                                                                                    var r, e, o = "function" == typeof Symbol ? Symbol : {}, n = o.iterator || "@@iterator", a = o.toStringTag || "@@toStringTag"; function i(o, n, a, i) { var u = n && n.prototype instanceof Generator ? n : Generator, f = Object.create(u.prototype); return _regeneratorDefine2(f, "_invoke", function (t, o, n) { var a, i, u, f = 0, p = n || [], y = !1, G = { p: 0, n: 0, v: r, a: l, f: l.bind(r, 4), d: function d(t, e) { return a = t, i = 0, u = r, G.n = e, c; } }; function l(t, o) { for (i = t, u = o, e = 0; !y && f && !n && e < p.length; e++) { var n, a = p[e], l = G.p, F = a[2]; t > 3 ? (n = F === o) && (u = a[(i = a[4]) ? 5 : (i = 3, 3)], a[4] = a[5] = r) : a[0] <= l && ((n = t < 2 && l < a[1]) ? (i = 0, G.v = o, G.n = a[1]) : l < F && (n = t < 3 || a[0] > o || o > F) && (a[4] = t, a[5] = o, G.n = F, i = 0)); } if (n || t > 1) return c; throw y = !0, o; } return function (n, p, F) { if (f > 1) throw TypeError("Generator is already running"); for (y && 1 === p && l(p, F), i = p, u = F; (e = i < 2 ? r : u) || !y;) { a || (i ? (i > 1 && (G.n = i < 3 ? -1 : u), l(i, u)) : G.v = u); try { if (f = 2, a) { if (i || (n = "next"), e = a[n]) { if (!(e = e.call(a, u))) throw TypeError("iterator result is not an object"); if (!e.done) return e; u = e.value, i < 2 && (i = 0); } else 1 === i && (e = a.return) && e.call(a), i < 2 && (u = TypeError("The iterator does not provide a '" + n + "' method"), i = 1); a = r; } else if ((e = (y = G.n < 0) ? u : t.call(o, G)) !== c) break; } catch (t) { a = r, i = 1, u = t; } finally { f = 1; } } return { value: e, done: y }; }; }(o, a, i), !0), f; } var c = {}; function Generator() {} function GeneratorFunction() {} function GeneratorFunctionPrototype() {} e = Object.getPrototypeOf; var u = [][n] ? e(e([][n]())) : (_regeneratorDefine2(e = {}, n, function () { return this; }), e), f = GeneratorFunctionPrototype.prototype = Generator.prototype = Object.create(u); function p(r) { return Object.setPrototypeOf ? Object.setPrototypeOf(r, GeneratorFunctionPrototype) : (r.__proto__ = GeneratorFunctionPrototype, _regeneratorDefine2(r, a, "GeneratorFunction")), r.prototype = Object.create(f), r; } return GeneratorFunction.prototype = GeneratorFunctionPrototype, _regeneratorDefine2(f, "constructor", GeneratorFunctionPrototype), _regeneratorDefine2(GeneratorFunctionPrototype, "constructor", GeneratorFunction), GeneratorFunction.displayName = "GeneratorFunction", _regeneratorDefine2(GeneratorFunctionPrototype, a, "GeneratorFunction"), _regeneratorDefine2(f), _regeneratorDefine2(f, a, "Generator"), _regeneratorDefine2(f, n, function () { return this; }), _regeneratorDefine2(f, "toString", function () { return "[object Generator]"; }), (_regenerator = function _regenerator() { return { w: i, m: p }; })(); }
function _regeneratorDefine2(e, r, n, t) { var i = Object.defineProperty; try { i({}, "", {}); } catch (e) { i = 0; } _regeneratorDefine2 = function _regeneratorDefine(e, r, n, t) { function o(r, n) { _regeneratorDefine2(e, r, function (e) { return this._invoke(r, n, e); }); } r ? i ? i(e, r, { value: n, enumerable: !t, configurable: !t, writable: !t }) : e[r] = n : (o("next", 0), o("throw", 1), o("return", 2)); }, _regeneratorDefine2(e, r, n, t); }
function asyncGeneratorStep(n, t, e, r, o, a, c) { try { var i = n[a](c), u = i.value; } catch (n) { return void e(n); } i.done ? t(u) : Promise.resolve(u).then(r, o); }
function _asyncToGenerator(n) { return function () { var t = this, e = arguments; return new Promise(function (r, o) { var a = n.apply(t, e); function _next(n) { asyncGeneratorStep(a, r, o, _next, _throw, "next", n); } function _throw(n) { asyncGeneratorStep(a, r, o, _next, _throw, "throw", n); } _next(void 0); }); }; }












(function () {
  const loadRegistry = Object.create(null);
  const registerRegistry = Object.create(null);
  let inlineScriptCount = 0;
  const System = {};
  const hasDocument = typeof document === "object";
  const envGlobal = self;
  const isWorker = !hasDocument && typeof envGlobal.WorkerGlobalScope === "function" && envGlobal instanceof envGlobal.WorkerGlobalScope;
  const isServiceWorker = isWorker && typeof self.skipWaiting === "function";
  envGlobal.System = System;
  let baseUrl = envGlobal.location.href.split("#")[0].split("?")[0];
  const lastSlashIndex = baseUrl.lastIndexOf("/");
  if (lastSlashIndex !== -1) {
    baseUrl = baseUrl.slice(0, lastSlashIndex + 1);
  }
  const resolveUrl = (specifier, baseUrl) => new URL(specifier, baseUrl).href;
  if (hasDocument) {
    const baseElement = document.querySelector("base[href]");
    if (baseElement) {
      baseUrl = baseElement.href;
    }
    System.register = (deps, declare) => {
      if (!document.currentScript) {
        throw new Error("unexpected call to System.register (document.currentScript is undefined)");
      }
      if (document.currentScript.__s__) {
        registerRegistry[document.currentScript.src] = [deps, declare];
        return null;
      }
      const url = document.currentScript.src || "".concat(window.location.href, "__inline_script__").concat(++inlineScriptCount);
      registerRegistry[url] = [deps, declare];
      return _import2(url);
    };
    System.instantiate = url => {
      const script = createScript(url);
      return new Promise(function (resolve, reject) {
        let lastWindowErrorUrl;
        let lastWindowError;
        const windowErrorCallback = event => {
          lastWindowErrorUrl = event.filename;
          lastWindowError = event.error;
        };
        window.addEventListener("error", windowErrorCallback);
        script.addEventListener("error", () => {
          window.removeEventListener("error", windowErrorCallback);
          reject("An error occured while loading url with <script> for ".concat(url));
        });
        script.addEventListener("load", () => {
          window.removeEventListener("error", windowErrorCallback);
          document.head.removeChild(script);


          if (lastWindowErrorUrl === url) {
            reject(lastWindowError);
          } else {
            resolve();
          }
        });
        document.head.appendChild(script);
      });
    };
    const createScript = url => {
      const script = document.createElement("script");
      script.async = true;



      if (url.indexOf("".concat(self.location.origin, "/"))) {
        script.crossOrigin = "anonymous";
      }
      script.__s__ = true;
      script.src = url;
      return script;
    };
  }
  if (isWorker) {








    const firstImportCallbacks = [];
    if (isServiceWorker) {


      const eventsToCatch = ["message", "install", "activate", "fetch"];
      const eventCallbackProxies = {};
      const firstImportPromise = new Promise(resolve => {
        firstImportCallbacks.push(resolve);
      });
      eventsToCatch.forEach(eventName => {
        const eventsToDispatch = [];
        const eventCallback = event => {
          const eventCallbackProxy = eventCallbackProxies[event.type];
          if (eventCallbackProxy) {
            eventCallbackProxy(event);
          } else {
            eventsToDispatch.push(event);
            event.waitUntil(firstImportPromise);
          }
        };
        self.addEventListener(eventName, eventCallback);
        firstImportCallbacks.push(() => {
          if (eventsToDispatch.length) {
            const eventCallbackProxy = eventCallbackProxies[eventsToDispatch[0].type];
            if (eventCallbackProxy) {
              eventsToDispatch.forEach(event => {
                eventCallbackProxy(event);
              });
            }
            eventsToDispatch.length = 0;
          }
        });
      });
      const addEventListener = self.addEventListener;
      self.addEventListener = function (eventName, callback, options) {
        if (eventsToCatch.indexOf(eventName) > -1) {
          eventCallbackProxies[eventName] = callback;
          return null;
        }
        return addEventListener.call(self, eventName, callback, options);
      };
    } else {
      const eventsToCatch = ["message"];
      eventsToCatch.forEach(eventName => {
        var eventQueue = [];
        var eventCallback = event => {
          eventQueue.push(event);
        };
        self.addEventListener(eventName, eventCallback);
        firstImportCallbacks.push(() => {
          self.removeEventListener(eventName, eventCallback);
          eventQueue.forEach(function (event) {
            self.dispatchEvent(event);
          });
          eventQueue.length = 0;
        });
      });
    }
    System.register =              function () {
      var _ref = _asyncToGenerator(             _regenerator().m(function _callee(deps, declare) {
        var url, namespace;
        return _regenerator().w(function (_context) {
          while (1) switch (_context.n) {
            case 0:
              System.register = () => {
                throw new Error("unexpected call to System.register (called outside url instantiation)");
              };
              url = self.location.href;
              registerRegistry[url] = [deps, declare];
              _context.n = 1;
              return _import2(url);
            case 1:
              namespace = _context.v;
              firstImportCallbacks.forEach(firstImportCallback => {
                firstImportCallback();
              });
              firstImportCallbacks.length = 0;
              return _context.a(2, namespace);
          }
        }, _callee);
      }));
      return function (_x, _x2) {
        return _ref.apply(this, arguments);
      };
    }();
    System.instantiate =              function () {
      var _ref2 = _asyncToGenerator(             _regenerator().m(function _callee2(url) {
        var response, source, register;
        return _regenerator().w(function (_context2) {
          while (1) switch (_context2.n) {
            case 0:
              _context2.n = 1;
              return self.fetch(url, {
                credentials: "same-origin"
              });
            case 1:
              response = _context2.v;
              if (response.ok) {
                _context2.n = 2;
                break;
              }
              throw Error("Failed to fetch module at ".concat(url));
            case 2:
              _context2.n = 3;
              return response.text();
            case 3:
              source = _context2.v;
              if (source.indexOf("//# sourceURL=") < 0) {
                source += "\n//# sourceURL=".concat(url);
              }
              register = System.register;
              System.register = (deps, declare) => {
                registerRegistry[url] = [deps, declare];
              };
              (0, self.eval)(source);
              System.register = register;
            case 4:
              return _context2.a(2);
          }
        }, _callee2);
      }));
      return function (_x3) {
        return _ref2.apply(this, arguments);
      };
    }();
  }
  const _import2 = (specifier, parentUrl) => {
    const url = resolveUrl(specifier, parentUrl);
    const load = getOrCreateLoad(url, parentUrl);
    if (load.completionPromise) {
      if (load.completionPromise === load.namespace) {
        return Promise.resolve(load.namespace);
      }
      return load.completionPromise;
    }
    return startExecution(load, parentUrl);
  };
  const getOrCreateLoad = (url, firstParentUrl) => {
    const existingLoad = loadRegistry[url];
    if (existingLoad) {
      return existingLoad;
    }
    const namespace = createNamespace();
    const load = {
      url,
      deps: [],
      dependencyLoads: [],
      instantiatePromise: null,
      linkPromise: null,
      executePromise: null,
      completionPromise: null,
      importerSetters: [],
      setters: [],
      execute: null,
      error: null,
      hoistedExports: false,
      namespace
    };
    loadRegistry[url] = load;
    load.instantiatePromise = _asyncToGenerator(             _regenerator().m(function _callee3() {
      var registration, instantiateReturnValue, _export, _registration, _registration2, deps, declare, _declare, setters, _declare$execute, execute, _t;
      return _regenerator().w(function (_context3) {
        while (1) switch (_context3.p = _context3.n) {
          case 0:
            _context3.p = 0;
            registration = registerRegistry[url];
            if (registration) {
              _context3.n = 2;
              break;
            }
            instantiateReturnValue = System.instantiate(url, firstParentUrl);
            if (!instantiateReturnValue) {
              _context3.n = 1;
              break;
            }
            _context3.n = 1;
            return instantiateReturnValue;
          case 1:
            registration = registerRegistry[url];
          case 2:
            if (registration) {
              _context3.n = 3;
              break;
            }
            throw new Error("System.register() not called after executing ".concat(url));
          case 3:
            _export = (firstArg, secondArg) => {
              load.hoistedExports = true;
              let changed = false;
              if (typeof firstArg === "string") {
                const name = firstArg;
                const value = secondArg;
                if (!(name in namespace) || namespace[name] !== value) {
                  namespace[name] = value;
                  changed = true;
                }
              } else {
                Object.keys(firstArg).forEach(name => {
                  const value = firstArg[name];
                  if (!(name in namespace) || namespace[name] !== value) {
                    namespace[name] = value;
                    changed = true;
                  }
                });
                if (firstArg && firstArg.__esModule) {
                  namespace.__esModule = firstArg.__esModule;
                }
              }
              if (changed) {
                load.importerSetters.forEach(importerSetter => {
                  if (importerSetter) {
                    importerSetter(namespace);
                  }
                });
              }
              return secondArg;
            };
            _registration = registration, _registration2 = _slicedToArray(_registration, 2), deps = _registration2[0], declare = _registration2[1];
            _declare = declare(_export, {
              import: importId => _import2(importId, url),
              meta: createMeta(url)
            }), setters = _declare.setters, _declare$execute = _declare.execute, execute = _declare$execute === void 0 ? () => {} : _declare$execute;
            load.deps = deps;
            load.setters = setters;
            load.execute = execute;
            _context3.n = 5;
            break;
          case 4:
            _context3.p = 4;
            _t = _context3.v;
            load.error = _t;
            load.execute = null;
          case 5:
            return _context3.a(2);
        }
      }, _callee3, null, [[0, 4]]);
    }))();
    load.linkPromise = _asyncToGenerator(             _regenerator().m(function _callee5() {
      var dependencyLoads;
      return _regenerator().w(function (_context5) {
        while (1) switch (_context5.n) {
          case 0:
            _context5.n = 1;
            return load.instantiatePromise;
          case 1:
            _context5.n = 2;
            return Promise.all(load.deps.map(             function () {
              var _ref5 = _asyncToGenerator(             _regenerator().m(function _callee4(dep, index) {
                var setter, dependencyUrl, dependencyLoad;
                return _regenerator().w(function (_context4) {
                  while (1) switch (_context4.n) {
                    case 0:
                      setter = load.setters[index];
                      dependencyUrl = resolveUrl(dep, url);
                      dependencyLoad = getOrCreateLoad(dependencyUrl, url);
                      if (!dependencyLoad.instantiatePromise) {
                        _context4.n = 1;
                        break;
                      }
                      _context4.n = 1;
                      return dependencyLoad.instantiatePromise;
                    case 1:
                      if (setter) {
                        dependencyLoad.importerSetters.push(setter);
                        if (dependencyLoad.hoistedExports || !dependencyLoad.instantiatePromise) {
                          setter(dependencyLoad.namespace);
                        }
                      }
                      return _context4.a(2, dependencyLoad);
                  }
                }, _callee4);
              }));
              return function (_x4, _x5) {
                return _ref5.apply(this, arguments);
              };
            }()));
          case 2:
            dependencyLoads = _context5.v;
            load.dependencyLoads = dependencyLoads;
          case 3:
            return _context5.a(2);
        }
      }, _callee5);
    }))();
    return load;
  };
  const startExecution =              function () {
    var _startExecution = _asyncToGenerator(             _regenerator().m(function _callee7(load, importerUrl) {
      return _regenerator().w(function (_context7) {
        while (1) switch (_context7.n) {
          case 0:
            load.completionPromise = _asyncToGenerator(             _regenerator().m(function _callee6() {
              return _regenerator().w(function (_context6) {
                while (1) switch (_context6.n) {
                  case 0:
                    _context6.n = 1;
                    return _instantiateAll(load, load, {});
                  case 1:
                    _context6.n = 2;
                    return postOrderExec(load, importerUrl ? [importerUrl] : []);
                  case 2:
                    return _context6.a(2, load.namespace);
                }
              }, _callee6);
            }))();
            return _context7.a(2, load.completionPromise);
        }
      }, _callee7);
    }));
    function startExecution(_x6, _x7) {
      return _startExecution.apply(this, arguments);
    }
    return startExecution;
  }();
  const _instantiateAll =              function () {
    var _instantiateAll2 = _asyncToGenerator(             _regenerator().m(function _callee8(load, parent, loaded) {
      var _t2;
      return _regenerator().w(function (_context8) {
        while (1) switch (_context8.p = _context8.n) {
          case 0:
            if (!loaded[load.url]) {
              _context8.n = 1;
              break;
            }
            return _context8.a(2);
          case 1:
            loaded[load.url] = true;
            _context8.p = 2;
            if (!load.linkPromise) {
              _context8.n = 3;
              break;
            }
            _context8.n = 3;
            return load.linkPromise;
          case 3:
            _context8.n = 4;
            return Promise.all(load.dependencyLoads.map(dependencyLoad => {
              return _instantiateAll(dependencyLoad, parent, loaded);
            }));
          case 4:
            _context8.n = 7;
            break;
          case 5:
            _context8.p = 5;
            _t2 = _context8.v;
            if (!load.error) {
              _context8.n = 6;
              break;
            }
            throw _t2;
          case 6:
            load.execute = null;
            throw _t2;
          case 7:
            return _context8.a(2);
        }
      }, _callee8, null, [[2, 5]]);
    }));
    function instantiateAll(_x8, _x9, _x0) {
      return _instantiateAll2.apply(this, arguments);
    }
    return instantiateAll;
  }();
  const postOrderExec = (load, importStack) => {
    if (importStack.indexOf(load.url) > -1) {
      return undefined;
    }
    if (!load.execute) {
      if (load.error) {
        throw load.error;
      }
      if (load.executePromise) {
        return load.executePromise;
      }
      return undefined;
    }


    const execute = load.execute;
    load.execute = null;
    const depLoadPromises = [];
    load.dependencyLoads.forEach(dependencyLoad => {
      try {
        const depImportStack = importStack.slice();
        depImportStack.push(load.url);
        const depLoadPromise = postOrderExec(dependencyLoad, depImportStack);
        if (depLoadPromise) {
          depLoadPromises.push(depLoadPromise);
        }
      } catch (err) {
        load.error = err;
        throw err;
      }
    });
    return _asyncToGenerator(             _regenerator().m(function _callee9() {
      var allDepPromise, executeReturnValue, _t3;
      return _regenerator().w(function (_context9) {
        while (1) switch (_context9.p = _context9.n) {
          case 0:
            if (!depLoadPromises.length) {
              _context9.n = 1;
              break;
            }
            allDepPromise = Promise.all(depLoadPromises);
            _context9.n = 1;
            return allDepPromise;
          case 1:
            _context9.p = 1;
            executeReturnValue = execute.call(nullContext);
            if (!executeReturnValue) {
              _context9.n = 2;
              break;
            }
            load.executePromise = executeReturnValue.then(() => {
              load.executePromise = null;
              load.completionPromise = load.namespace;
            }, error => {
              load.executePromise = null;
              load.error = error;
              throw error;
            });
            return _context9.a(2);
          case 2:
            load.instantiatePromise = null;
            load.linkPromise = null;
            load.completionPromise = load.namespace;
            _context9.n = 4;
            break;
          case 3:
            _context9.p = 3;
            _t3 = _context9.v;
            load.error = _t3;
            throw _t3;
          case 4:
            _context9.p = 4;
            load.execute = null;
            return _context9.f(4);
          case 5:
            return _context9.a(2);
        }
      }, _callee9, null, [[1, 3, 4, 5]]);
    }))();
  };


  const nullContext = Object.freeze(Object.create(null));
  const createMeta = url => {
    return {
      url,
      resolve: id => resolveUrl(id, url)
    };
  };
  const createNamespace = typeof Symbol !== "undefined" && Symbol.toStringTag ? () => {
    const namespace = Object.create(null);
    Object.defineProperty(namespace, Symbol.toStringTag, {
      value: "Module"
    });
    return namespace;
  } : () => Object.create(null);
})();

System.register([__v__("/js/objectSpread2.nomodule.js"), __v__("/js/slicedToArray.nomodule.js")], function (_export, _context) {
  "use strict";

  var _objectSpread, _slicedToArray, getResponse, _getResponse, _getResponse2, answer;
  return {
    setters: [function (_packagesInternalPluginTranspilationSrcBabelBabel_helper_directoryBabel_helpersObjectSpread2ObjectSpread2Js) {
      _objectSpread = _packagesInternalPluginTranspilationSrcBabelBabel_helper_directoryBabel_helpersObjectSpread2ObjectSpread2Js.default;
    }, function (_packagesInternalPluginTranspilationSrcBabelBabel_helper_directoryBabel_helpersSlicedToArraySlicedToArrayJs) {
      _slicedToArray = _packagesInternalPluginTranspilationSrcBabelBabel_helper_directoryBabel_helpersSlicedToArraySlicedToArrayJs.default;
    }],
    execute: function () {
      getResponse = () => {
        return [42];
      };
      _getResponse = getResponse(), _getResponse2 = _slicedToArray(_getResponse, 1), answer = _getResponse2[0];
      console.log(_objectSpread({}, {
        answer
      }));
    }
  };
});