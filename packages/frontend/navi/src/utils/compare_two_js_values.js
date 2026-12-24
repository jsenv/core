/*
 * Deep structural equality for arbitrary JS values — what `===` can't do but this
 * codebase constantly needs: memoization cache keys ({ id: 1 } equal to { id: 1 }),
 * effect/memo dependency checks, signal/store change detection, and action
 * parameter deduplication.
 *
 * Beyond recursive object/array comparison it covers the edge cases `===` gets
 * "wrong" for equality purposes: NaN equals NaN, Date compared by time value,
 * cycles don't loop (a set of the pairs being compared guards circular refs),
 * and same-type is required
 * before descending. Functions, signals, and objects with nothing enumerable to
 * compare (a Set, a Map, an element, a URL), are equal by reference only —
 * nothing in them says whether two are "the same". Cheap paths run first: reference
 * equality, then the identity short-circuit below, then array length before
 * element-by-element.
 *
 * SYMBOL_IDENTITY. Two *different* object instances can be declared "conceptually
 * the same" by sharing a SYMBOL_IDENTITY value; the comparison then treats them as
 * equal with no deep walk. This is what lets a spread copy ({ ...params, extra })
 * still count as the same params as the original, and lets objects reconstructed
 * across a serialization boundary be recognized as one entity — the cases where a
 * content comparison would be too slow, or too strict to see them as equal. Use
 * Symbol.for() so the marker is the same symbol across modules/contexts:
 *
 *   const id = Symbol.for("params");
 *   a[SYMBOL_IDENTITY] = id;
 *   b[SYMBOL_IDENTITY] = id;
 *   compareTwoJsValues(a, b); // true immediately, no property walk
 */

import { SYMBOL_OBJECT_SIGNAL } from "../action/symbol_object_signal.js";
import { isSignal } from "./is_signal.js";

// Marks objects with a conceptual identity that transcends reference equality —
// see the file comment. Symbol.for keeps it one shared symbol across modules.
export const SYMBOL_IDENTITY = Symbol.for("navi_object_identity");

/**
 * Deeply compares two values for structural equality.
 *
 * @param {any} rootA - First value.
 * @param {any} rootB - Second value.
 * @param {object} [options]
 * @param {(a: any, b: any, keyOrIndex: any, recurse: (a: any, b: any) => boolean) => boolean} [options.keyComparator]
 *   Custom comparator for object properties / array elements. Receives the internal
 *   `compare` as its last argument so it can defer to the default behavior.
 * @param {boolean} [options.ignoreArrayOrder=false] - Compare arrays as multisets:
 *   equal when they contain the same elements regardless of order.
 * @param {Iterable<string>} [options.lightKeySet] - Object keys to compare first —
 *   cheaper or likelier-to-differ ones — to short-circuit before the remaining keys.
 * @returns {boolean} true if the values are deeply equal.
 */
export const compareTwoJsValues = (
  rootA,
  rootB,
  { keyComparator, ignoreArrayOrder = false, lightKeySet } = {},
) => {
  const seenSet = new Set();
  const compare = (a, b) => {
    if (a === b) {
      return true;
    }
    const aIsIsTruthy = Boolean(a);
    const bIsTruthy = Boolean(b);
    if (aIsIsTruthy && !bIsTruthy) {
      return false;
    }
    if (!aIsIsTruthy && !bIsTruthy) {
      // null, undefined, 0, 0n, "", false, NaN: not the same one, as reference
      // equality came first, and only NaN is not equal to itself.
      return Number.isNaN(a) && Number.isNaN(b);
    }
    const aType = typeof a;
    const bType = typeof b;
    if (aType !== bType) {
      return false;
    }
    if (aType === "function") {
      // Not the same function (reference equality came first), and nothing in
      // a function says whether two of them do the same thing.
      return false;
    }
    const aIsPrimitive =
      a === null || (aType !== "object" && aType !== "function");
    const bIsPrimitive =
      b === null || (bType !== "object" && bType !== "function");
    if (aIsPrimitive !== bIsPrimitive) {
      return false;
    }
    if (aIsPrimitive && bIsPrimitive) {
      return a === b;
    }
    // Back on something still being compared: a cycle. No loop, and no answer
    // either — equal by a route that never ends is not equal.
    if (seenSet.has(a) || seenSet.has(b)) {
      return false;
    }
    // Held only while a and b are being compared, not for the rest of the
    // walk: the same object is rightly met again elsewhere — in an unordered
    // array every element of a is tried against every element of b.
    seenSet.add(a);
    seenSet.add(b);
    const result = compareComposite(a, b);
    seenSet.delete(a);
    seenSet.delete(b);
    return result;
  };
  const compareComposite = (a, b) => {
    // An object carrying its signal (a resource relation read through
    // `.one()` or `.many()`) is that signal in the costume of its current
    // value: it says "follow this", not "this". Two of them are the same
    // thing when they follow the same signal, whatever they show right now —
    // and neither is ever a plain value that happens to look alike. Without
    // this a params object bound to the relation and one holding the row as
    // data would pass for equal, and the binding would be handed back for the
    // row (see bindParams' child cache in actions.js). Decided ahead of
    // SYMBOL_IDENTITY: the costume is a copy of the row and carries its
    // identity, which is exactly the sameness that must not count here.
    const aObjectSignal = a[SYMBOL_OBJECT_SIGNAL];
    const bObjectSignal = b[SYMBOL_OBJECT_SIGNAL];
    if (aObjectSignal || bObjectSignal) {
      return aObjectSignal === bObjectSignal;
    }
    const aIsArray = Array.isArray(a);
    const bIsArray = Array.isArray(b);
    if (aIsArray !== bIsArray) {
      return false;
    }
    if (aIsArray) {
      // compare arrays
      if (a.length !== b.length) {
        return false;
      }
      if (ignoreArrayOrder) {
        // Unordered array comparison: each element in 'a' must have a match in 'b'
        const usedIndices = new Set();
        for (let i = 0; i < a.length; i++) {
          const aValue = a[i];
          let foundMatch = false;

          for (let j = 0; j < b.length; j++) {
            if (usedIndices.has(j)) {
              continue; // Already matched with another element
            }
            const bValue = b[j];
            if (compareAt(aValue, bValue, i)) {
              foundMatch = true;
              usedIndices.add(j);
              break;
            }
          }
          if (!foundMatch) {
            return false;
          }
        }
        return true;
      }
      // Ordered array comparison
      let i = 0;
      while (i < a.length) {
        const aValue = a[i];
        const bValue = b[i];
        if (!compareAt(aValue, bValue, i)) {
          return false;
        }
        i++;
      }
      return true;
    }
    // compare objects
    const aIdentity = a[SYMBOL_IDENTITY];
    const bIdentity = b[SYMBOL_IDENTITY];
    if (
      aIdentity === bIdentity &&
      SYMBOL_IDENTITY in a &&
      SYMBOL_IDENTITY in b
    ) {
      return true;
    }
    // Date objects must be compared by time value, not by enumerable keys (which are empty)
    const aIsDate = a instanceof Date;
    const bIsDate = b instanceof Date;
    if (aIsDate !== bIsDate) {
      return false;
    }
    if (aIsDate) {
      const aTime = a.getTime();
      const bTime = b.getTime();
      // Two invalid dates hold the same time, NaN.
      return aTime === bTime || (Number.isNaN(aTime) && Number.isNaN(bTime));
    }
    // A signal is a source of truth, not a value: two of them holding the same
    // thing right now say nothing about the next tick, and one may change while
    // the other does not. Their internals (the current value, a version
    // counter) are enumerable, so without this they would be walked and two
    // unrelated signals would pass for one — a params signal owned by one
    // screen would then be handed the action bound to another's.
    if (isSignal(a) || isSignal(b)) {
      return false;
    }
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) {
      return false;
    }
    // The same number of keys is not the same keys, and only a's are walked
    // below. A key b does not have reads as undefined, so { include: undefined }
    // and { search: "a" } would compare "include" (undefined on both sides),
    // never look at "search", and pass for equal.
    for (const bKey of bKeys) {
      if (!Object.hasOwn(a, bKey)) {
        return false;
      }
    }
    if (aKeys.length === 0 && (!isPlainObject(a) || !isPlainObject(b))) {
      // A Set, a Map, an element, a URL: nothing enumerable to tell two of them
      // apart, so they are the same one or they are not — and they are not,
      // reference equality came first.
      return false;
    }
    if (lightKeySet) {
      // compare light keys first, then remaining keys
      // (optimization for cases where some keys are more likely to differ and/or faster to compare)
      const keySet = new Set(aKeys);
      for (const lightKey of lightKeySet) {
        const aValue = a[lightKey];
        const bValue = b[lightKey];
        if (!compareAt(aValue, bValue, lightKey)) {
          return false;
        }
        keySet.delete(lightKey);
      }
      for (const key of keySet) {
        const aValue = a[key];
        const bValue = b[key];
        if (!compareAt(aValue, bValue, key)) {
          return false;
        }
      }
    } else {
      for (const key of aKeys) {
        const aValue = a[key];
        const bValue = b[key];
        if (!compareAt(aValue, bValue, key)) {
          return false;
        }
      }
    }
    return true;
  };
  const compareAt = keyComparator
    ? (a, b, keyOrArrayIndex) => keyComparator(a, b, keyOrArrayIndex, compare)
    : compare;

  return compare(rootA, rootB);
};

const isPlainObject = (value) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
