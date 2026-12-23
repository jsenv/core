(function (global, factory) {
  if (typeof define === "function" && define.amd) {
    define([], factory);
  } else if (typeof exports !== "undefined") {
    factory();
  } else {
    var mod = {
      exports: {}
    };
    factory();
    global.main = mod.exports;
  }
})(typeof globalThis !== "undefined" ? globalThis : typeof self !== "undefined" ? self : this, function () {
  "use strict";




  function toPrimitive(input, hint) {

    if (typeof input !== "object" && typeof input !== "function" || !input) {
      return input;
    }
    var call = toPrimitive.call;
    var method, res;
    var exotic = typeof Symbol !== "undefined" && (method = input[Symbol.toPrimitive]) != null;
    for (var remaining = exotic ? 1 : 2; remaining--;) {
      if (exotic || typeof (method = hint === "string" === !remaining ? input.valueOf : input.toString) === "function") {
        res = exotic ? call.call(method, input, hint || "default") : call.call(method, input);
        if (typeof res !== "object" && typeof res !== "function" || !res) {
          return res;
        }
      }
    }
    throw new TypeError(exotic ? "@@toPrimitive must return a primitive value." : "Cannot convert object to primitive value");
  }



  function toPropertyKey(arg) {
    var key = toPrimitive(arg, "string");
    return typeof key === "symbol" ? key : String(key);
  }
  const defineProperty = (obj, key, value) => {
    key = toPropertyKey(key);





    if (key in obj) {
      Object.defineProperty(obj, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true
      });
    } else {
      obj[key] = value;
    }
    return obj;
  };







  function ownKeys(object, enumerableOnly) {
    var keys = Object.keys(object);
    if (Object.getOwnPropertySymbols) {
      var symbols = Object.getOwnPropertySymbols(object);
      if (enumerableOnly) {
        symbols = symbols.filter(function (sym) {
          return Object.getOwnPropertyDescriptor(object, sym).enumerable;
        });
      }
      keys.push.apply(keys, symbols);
    }
    return keys;
  }
  function _objectSpread2(target) {
    for (var i = 1; i < arguments.length; i++) {
      var source = arguments[i] != null ? arguments[i] : {};
      if (i % 2) {
        ownKeys(Object(source), true).forEach(function (key) {
          defineProperty(target, key, source[key]);
        });
      } else if (Object.getOwnPropertyDescriptors) {
        Object.defineProperties(target, Object.getOwnPropertyDescriptors(source));
      } else {
        ownKeys(Object(source)).forEach(function (key) {
          Object.defineProperty(target, key, Object.getOwnPropertyDescriptor(source, key));
        });
      }
    }
    return target;
  }
  const answer = 42;


  window.ask = () => answer;
  const [value] = [answer];
  console.log(_objectSpread2({}, {
    value
  }));
});