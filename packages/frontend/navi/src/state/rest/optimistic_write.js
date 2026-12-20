/*
 * A write shown before its answer: the `optimistic` of a write named in
 * `writes` (see resource() in resource_graph.js) says what its callback will
 * answer, and the rows held show it from the moment the write is called.
 *
 * Followed field by field rather than write by write: several writes can be
 * out at once, on the same row or not, and answer in any order. A field a write
 * shows something on keeps:
 * - `base`: what it holds without them — its value when the first one arrived,
 *   then whatever the server says of it,
 * - a layer per write, in the order they were called.
 * It shows its newest layer, unless the base is the answer of a newer write
 * still. So an answer landing under a newer write is kept in the base, unseen; a
 * refused write takes its layers away and leaves what the newer ones show; and
 * a read landing meanwhile, which may have left before the write, moves the base
 * alone.
 */

import { batch, untracked } from "@preact/signals";

import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";

// The order writes were called in: what tells an answer overtaken by a newer
// one, on the fields they share.
let writeCount = 0;
// The write whose answer is being applied, read by every row that answer
// reaches (see receive).
let writeAnswering = null;
// WeakMap<action, write> — what the last run of an action shows.
const writeOfActionWeakMap = new WeakMap();

/**
 * The callback of a write, showing what `optimistic(params)` returns until it
 * has answered. `show(expected, write)` applies it on what the resource holds.
 * Called under the network policy: a write it holds back shows nothing.
 */
export const showBeforeAnswer = (callback, { name, optimistic, show }) => {
  return (params, context) => {
    const expected = optimistic(params);
    if (expected === undefined || expected === null) {
      return callback(params, context);
    }
    writeCount++;
    const write = {
      name,
      number: writeCount,
      fieldsSet: new Set(),
      settled: false,
    };
    const onRefused = () => settleWrite(write, { confirmed: false });
    let answer;
    try {
      batch(() => untracked(() => show(expected, write)));
      writeOfActionWeakMap.set(context.action, write);
      // A run called off (a reset, the same write called again with the same
      // params) settles without its answer being read.
      context.signal.addEventListener("abort", onRefused, { once: true });
      answer = callback(params, context);
    } catch (e) {
      onRefused();
      throw e;
    }
    if (answer && typeof answer.then === "function") {
      return answer.then(undefined, (e) => {
        onRefused();
        throw e;
      });
    }
    return answer;
  };
};

/**
 * Wraps the `resultToValue` of an action: the answer of a write that shows
 * something is applied as that write's, then what it showed is let go of.
 */
export const settlingWrite = (resultToValue) => {
  return (result, action) => {
    const write = writeOfActionWeakMap.get(action);
    if (!write || write.settled) {
      return resultToValue(result, action);
    }
    const writeAnsweringBefore = writeAnswering;
    writeAnswering = write;
    let confirmed = false;
    try {
      const value = resultToValue(result, action);
      confirmed = true;
      return value;
    } finally {
      writeAnswering = writeAnsweringBefore;
      settleWrite(write, { confirmed });
    }
  };
};

const settleWrite = (write, { confirmed }) => {
  if (write.settled) {
    return;
  }
  write.settled = true;
  batch(() => {
    for (const optimisticFields of write.fieldsSet) {
      optimisticFields.settle(write, { confirmed });
    }
  });
  write.fieldsSet.clear();
};

/**
 * The fields of one row the writes out show something on. `applyProps` writes
 * on the row the values to show.
 */
export const createOptimisticFields = (applyProps) => {
  const fieldMap = new Map(); // key → { base, baseNumber, layerMap }
  const writesOut = new Set();

  const optimisticFields = {
    show: (write, props, itemHeld) => {
      writesOut.add(write);
      write.fieldsSet.add(optimisticFields);
      for (const key of Object.keys(props)) {
        let field = fieldMap.get(key);
        if (!field) {
          field = { base: itemHeld[key], baseNumber: 0, layerMap: new Map() };
          fieldMap.set(key, field);
        }
        field.layerMap.set(write, props[key]);
      }
      applyProps(props);
    },

    // What is to be written on the row when `props` arrive. `answer`: from the
    // server (see upsertAnswer in array_signal_store.js), otherwise from the
    // app: the field is shown as it says, and a write out refused later has
    // nothing to give back there.
    receive: (props, answer) => {
      let propsToApply = props;
      for (const [key, field] of fieldMap) {
        if (!Object.hasOwn(props, key)) {
          continue;
        }
        const value = props[key];
        if (!answer) {
          if (!compareTwoJsValues(value, readShownValue(field))) {
            fieldMap.delete(key);
          }
          continue;
        }
        if (!writeAnswering) {
          field.base = value;
        } else if (writeAnswering.number >= field.baseNumber) {
          field.base = value;
          // An answer carrying the whole row says of the fields its write did
          // not name what a read would: nothing about their writes.
          if (field.layerMap.has(writeAnswering)) {
            field.baseNumber = writeAnswering.number;
          }
        }
        const shownValue = readShownValue(field);
        if (shownValue !== value) {
          if (propsToApply === props) {
            propsToApply = { ...props };
          }
          propsToApply[key] = shownValue;
        }
      }
      return propsToApply;
    },

    settle: (write, { confirmed }) => {
      const propsToApply = {};
      let hasPropsToApply = false;
      for (const [key, field] of fieldMap) {
        if (!field.layerMap.has(write)) {
          continue;
        }
        // Confirmed by an answer that does not carry the field: it holds what
        // was shown.
        if (confirmed && write.number > field.baseNumber) {
          field.base = field.layerMap.get(write);
          field.baseNumber = write.number;
        }
        field.layerMap.delete(write);
        propsToApply[key] = readShownValue(field);
        hasPropsToApply = true;
      }
      writesOut.delete(write);
      // Kept until every write out on the row has settled, the fields they all
      // let go of included: the answer of an older one still has to be told
      // that a newer one was confirmed.
      if (writesOut.size === 0) {
        fieldMap.clear();
      }
      if (hasPropsToApply) {
        applyProps(propsToApply);
      }
    },

    // The row is gone: what the writes out settle with has nothing to change.
    forget: () => {
      fieldMap.clear();
    },
  };
  return optimisticFields;
};

const readShownValue = ({ base, baseNumber, layerMap }) => {
  let shownValue = base;
  for (const [write, value] of layerMap) {
    if (write.number > baseNumber) {
      shownValue = value;
    }
  }
  return shownValue;
};

/**
 * What a write can show of `props` on `itemHeld`: its own fields. Its id waits
 * for the answer (a rename moves the row), and so does a relation: the row
 * holds which children it points to, the children are rows of their store, and
 * what naming one writes there is not this row's to take back on a refusal.
 */
export const pickOptimisticProps = (props, itemHeld, { idKey, write }) => {
  const optimisticProps = {};
  for (const key of Object.keys(props)) {
    if (key === idKey) {
      continue;
    }
    const descriptor = Object.getOwnPropertyDescriptor(itemHeld, key);
    if (descriptor && descriptor.set) {
      if (import.meta.dev) {
        warnRelationLeftToAnswer(write, key);
      }
      continue;
    }
    optimisticProps[key] = props[key];
  }
  return optimisticProps;
};
const relationWarnedSet = new Set();
const warnRelationLeftToAnswer = (write, key) => {
  const label = `${write.name} "${key}"`;
  if (relationWarnedSet.has(label)) {
    return;
  }
  relationWarnedSet.add(label);
  console.warn(
    `${write.name}: optimistic returns "${key}", which holds rows of another resource (a relation, or "carries"): it is shown once the callback has answered. Leave it out of what optimistic returns.`,
  );
};
