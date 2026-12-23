/* @minVersion 7.0.0-beta.0 */

import iterableToArrayLimit from "../iterableToArrayLimit/iterableToArrayLimit.js";
import unsupportedIterableToArray from "../unsupportedIterableToArray/unsupportedIterableToArray.js";
import nonIterableRest from "../nonIterableRest/nonIterableRest.js";

export default function _slicedToArray(arr, i) {
  return (
    iterableToArrayLimit(arr, i) ||
    unsupportedIterableToArray(arr, i) ||
    nonIterableRest()
  );
}
