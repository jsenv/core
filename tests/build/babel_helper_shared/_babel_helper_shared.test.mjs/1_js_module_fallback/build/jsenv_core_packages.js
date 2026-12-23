System.register([], function (_export, _context) {
  "use strict";

  var nonIterableRest, defineProperty;
  function _iterableToArrayLimit(arr, i) {
    var iterator = arr == null ? null : typeof Symbol !== "undefined" && arr[Symbol.iterator] || arr["@@iterator"];
    if (Array.isArray(arr) && (iterator == null || iterator === (typeof Symbol !== "undefined" && [][Symbol.iterator]) || iterator === []["@@iterator"])) {
      return arr;
    }
    if (iterator == null) return;
    var _arr = [];
    var iteratorNormalCompletion = true;
    var didIteratorError = false;
    var step, iteratorError, next, _return;
    try {
      next = (iterator = iterator.call(arr)).next;
      if (i === 0) {
        if (Object(iterator) !== iterator) return;
        iteratorNormalCompletion = false;
      } else {
        for (; !(iteratorNormalCompletion = (step = next.call(iterator)).done); iteratorNormalCompletion = true) {
          _arr.push(step.value);
          if (_arr.length === i) break;
        }
      }
    } catch (err) {
      didIteratorError = true;
      iteratorError = err;
    } finally {
      try {
        if (!iteratorNormalCompletion && (_return = iterator["return"]) != null) {
          _return = _return.call(iterator);
          if (Object(_return) !== _return) return;
        }
      } finally {
        if (didIteratorError) throw iteratorError;
      }
    }
    return _arr;
  }
  function arrayLikeToArray(arr, len) {
    if (len == null || len > arr.length) len = arr.length;
    var arr2 = new Array(len);
    for (var i = 0; i < len; i++) arr2[i] = arr[i];
    return arr2;
  }
  function unsupportedIterableToArray(o, minLen) {
    if (!o) return;
    if (typeof o === "string") return arrayLikeToArray(o, minLen);
    var n = Object.prototype.toString.call(o).slice(8, -1);
    if (n === "Object" && o.constructor) n = o.constructor.name;
    if (n === "Map" || n === "Set") return Array.from(o);
    if (n === "Arguments" || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(n)) return arrayLikeToArray(o, minLen);
  }
  function _slicedToArray(arr, i) {
    return _iterableToArrayLimit(arr, i) || unsupportedIterableToArray(arr, i) || nonIterableRest();
  }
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
  _export({
    _objectSpread2: _objectSpread2,
    _slicedToArray: _slicedToArray
  });
  return {
    setters: [],
    execute: function () {
      nonIterableRest = () => {
        throw new TypeError("Invalid attempt to destructure non-iterable instance.\\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.");
      };
      defineProperty = (obj, key, value) => {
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
    }
  };
});