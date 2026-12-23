var executionOrder = [];

/* eslint-enable import-x/no-cycle */

executionOrder.push("index");

/* eslint-enable import-x/no-cycle */

executionOrder.push("tag");
function Tag() {
  return "Tag ".concat(data());
}

/* eslint-enable import-x/no-cycle */

executionOrder.push("data");
var data = function data() {
  return "data";
};
var Data = function Data() {
  return "Tag: ".concat(Tag());
};

// tslint:disable:ordered-imports

executionOrder.push("main: ".concat(Data(), " ").concat(Tag()));

export { executionOrder };
