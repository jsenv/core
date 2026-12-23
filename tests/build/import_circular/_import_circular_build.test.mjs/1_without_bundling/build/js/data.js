import { executionOrder } from "./execution_order.js";
/* eslint-disable import-x/no-cycle */
import { Tag } from "./tag.js";
import "./index.js";
/* eslint-enable import-x/no-cycle */

executionOrder.push("data");
export var data = function data() {
  return "data";
};
export var Data = function Data() {
  return "Tag: ".concat(Tag());
};