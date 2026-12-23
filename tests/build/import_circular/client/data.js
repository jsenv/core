import { executionOrder } from "./execution_order.js";
/* eslint-disable import-x/no-cycle */
import { Tag } from "./tag.js";
import "./index.js";
/* eslint-enable import-x/no-cycle */

executionOrder.push("data");

export const data = () => "data";
export const Data = () => `Tag: ${Tag()}`;
