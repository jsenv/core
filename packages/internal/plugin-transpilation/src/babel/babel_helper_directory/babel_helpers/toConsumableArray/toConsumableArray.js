/* @minVersion 7.0.0-beta.0 */

import arrayLikeToArray from "../arrayLikeToArray/arrayLikeToArray.js";
import iterableToArray from "../iterableToArray/iterableToArray.js";
import unsupportedIterableToArray from "../unsupportedIterableToArray/unsupportedIterableToArray.js";
import nonIterableSpread from "../nonIterableSpread/nonIterableSpread.js";

export default function _toConsumableArray(arr) {
  var result = iterableToArray(arr);
  // iterableToArray returns the array itself when it has the default
  // iterator, but spread must copy it
  if (result === arr) return arrayLikeToArray(arr);
  return result || unsupportedIterableToArray(arr) || nonIterableSpread();
}
