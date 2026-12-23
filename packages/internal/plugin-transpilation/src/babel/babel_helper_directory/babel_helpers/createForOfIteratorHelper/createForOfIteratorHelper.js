/* @minVersion 7.9.0 */

import unsupportedIterableToArray from "../unsupportedIterableToArray/unsupportedIterableToArray.js";

export default function _createForOfIteratorHelper(o, allowArrayLike) {
  var it =
    (typeof Symbol !== "undefined" && o[Symbol.iterator]) || o["@@iterator"];

  if (!it) {
    // Fallback for engines without symbol support
    if (
      Array.isArray(o) ||
      (it = unsupportedIterableToArray(o)) ||
      (allowArrayLike && o && typeof o.length === "number")
    ) {
      if (it) o = it;
      var i = 0;
      var F = function () {};
      return {
        s: F,
        n: function () {
          // After "Array.isArray" check, unsupportedIterableToArray to array, and allow arraylike
          if (i >= o.length) {
            // explicit missing the "value" (undefined) to reduce the bundle size
            return { done: true };
          }
          return { done: false, value: o[i++] };
        },
        e: function (e) {
          throw e;
        },
        f: F,
      };
    }

    throw new TypeError(
      "Invalid attempt to iterate non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.",
    );
  }

  var normalCompletion = true,
    // Left undefined (falsy) instead of false to reduce the bundle size
    didErr,
    err;

  // "it" is being reassigned multiple times to reduce the variables (bundle size)
  return {
    s: function () {
      it = it.call(o);
    },
    n: function () {
      normalCompletion = true;
      var step = it.next();
      return step.done
        ? // Return a fresh object so that the caller doesn't call the done getter again
          { done: true }
        : { value: step.value, done: (normalCompletion = false) };
    },
    e: function (e) {
      didErr = true;
      err = e;
    },
    f: function () {
      try {
        if (!normalCompletion) {
          var result = it["return"];
          if (result != null) {
            result = result.call(it);
            if (Object(result) !== result) {
              throw TypeError("iterator result is not an object");
            }
          }
        }
      } finally {
        if (didErr) throw err;
      }
    },
  };
}
