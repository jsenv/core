/* @minVersion 7.0.0-beta.0 */

import iterableToArray from "../iterableToArray/iterableToArray.js";
import unsupportedIterableToArray from "../unsupportedIterableToArray/unsupportedIterableToArray.js";
import nonIterableRest from "../nonIterableRest/nonIterableRest.js";

export default function _toArray(arr) {
  return (
    iterableToArray(arr) || unsupportedIterableToArray(arr) || nonIterableRest()
  );
}
