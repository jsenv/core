System.register([], function (_export, _context) {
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
  _export("default", toPrimitive);
  return {
    setters: [],
    execute: function () {}
  };
});