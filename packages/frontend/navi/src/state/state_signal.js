import { createValidity } from "@jsenv/validity";
import { batch, computed, effect, signal, untracked } from "@preact/signals";

import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import { warnUnknownOptions } from "../utils/warn_unknown_options.js";
import {
  listLocalStorageKeys,
  readLocalStorage,
  writeLocalStorage,
} from "./guarded_local_storage.js";

// Global signal registry for route template detection
export const globalSignalRegistry = new Map();

// The values some states are about to hold, answered in place of what they
// hold for the length of one readStateAsIf.
let valuesAsIf = null;
/**
 * Runs `read` as if each state in `values` held the value given for it: the
 * address a press is about to write, read before it is written. Nothing is
 * written, so whoever watches those states hears nothing, and `read`
 * subscribes to nothing.
 *
 * Only a read of the state itself is answered this way. A `computed` derived
 * from one answers what it last computed — or, evaluated for the first time
 * inside `read`, caches a value derived from this answer: `read` reads the
 * states it depends on directly (a route action's params do).
 *
 * @param {Map<import("@preact/signals").Signal, any>} values
 * @param {() => any} read
 */
export const readStateAsIf = (values, read) => {
  const previous = valuesAsIf;
  valuesAsIf = values;
  try {
    return untracked(read);
  } finally {
    valuesAsIf = previous;
  }
};
/**
 * Makes a signal that is not a state answer readStateAsIf too: read as the
 * value given for it for the length of one readStateAsIf, as a state is. What
 * a route says about itself — that it matches, its params — is read this way
 * when it is preloaded (see statesAt in route.js): the params of a route
 * action read the route's own params as often as its states.
 *
 * @param {import("@preact/signals").Signal} preactSignal
 */
export const answerAsIf = (preactSignal) => {
  const valueDescriptor = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(preactSignal),
    "value",
  );
  Object.defineProperty(preactSignal, "value", {
    get() {
      if (valuesAsIf !== null && valuesAsIf.has(preactSignal)) {
        return valuesAsIf.get(preactSignal);
      }
      return valueDescriptor.get.call(preactSignal);
    },
    set(newValue) {
      valueDescriptor.set.call(preactSignal, newValue);
    },
    enumerable: true,
    configurable: true,
  });
  return preactSignal;
};
let signalIdCounter = 0;
const generateSignalId = () => {
  const id = signalIdCounter++;
  return id;
};

// While a partial reload re-executes app modules, a stateSignal call site
// re-registering its ID is a re-execution, not a genuine duplicate — the ID
// conflict check must not throw in that window (see the conflict check below).
let hotReloading = false;
if (import.meta.hot) {
  // events is jsenv-specific; other tooling may inject a different import.meta.hot
  const hotEvents = import.meta.hot.events;
  if (hotEvents) {
    hotEvents.beforePartialReload.addCallback(() => {
      hotReloading = true;
    });
    hotEvents.afterPartialReload.addCallback(() => {
      hotReloading = false;
    });
  }
  import.meta.hot.dispose(() => {
    globalSignalRegistry.clear();
    signalIdCounter = 0;
  });
}

// Read by stateSignal, or off the options it stores by route_pattern.js
// (itemType).
const STATE_SIGNAL_OPTIONS = new Set([
  "id",
  "type",
  "itemType",
  "min",
  "max",
  "step",
  "oneOf",
  "localStorageRepresentation",
  "persists",
  "debug",
  "default",
  "ignoreArrayOrder",
  "autoFix",
  "weak",
  "history",
  "debounceUrl",
  "version",
  "owner",
]);
// The types "" is a value of: an empty text is still a text.
const TEXT_TYPE_SET = new Set(["string", "email", "url"]);
// Each state's own write, which says what the write asks of the address (see
// askOfWrite in stateSignal).
const writeBySignal = new WeakMap();
// Each state's write of what the address says (see writeStateFromAddress).
const writeFromAddressBySignal = new WeakMap();
// A write the address itself makes: what it writes is what the address says
// already, so it is not carried back there.
const ASK_OF_ADDRESS = { history: "replace" };

/**
 * A signal that knows more about its value: a default, a type, rules, a copy in
 * localStorage, and what writing it is worth in the browser's history once a route binds
 * it to the url.
 *
 * The default may be a signal: the state follows it until a value is written, and follows
 * it again once set to `undefined`.
 *
 * Beside `value`, the signal has `validity` (the rules the value breaks), `validSignal`
 * (the value repaired) and `set(value, { history })` (one write saying its own `history`).
 *
 * @param {any|import("@preact/signals").Signal} defaultValue - the default, or a signal
 *   holding it
 * @param {Object} [options]
 * @param {string|number} [options.id] - The localStorage key, and the name a route
 *   recognizes the state by. Generated when left out; required by `persists`.
 * @param {any} [options.default] - Static fallback used while a `defaultValue` signal holds
 *   `undefined`
 * @param {string} [options.type] - Type the value is coerced to, and read back as from
 *   localStorage and the url: any @jsenv/validity type (`"string"`, `"number"`, `"boolean"`,
 *   `"array"`, `"object"`, `"integer"`, `"date"`, `"time"`…). Without it the value is not
 *   coerced. On a type that is not text, `""` (a cleared control) is absence.
 * @param {"string" | "number" | "boolean"} [options.itemType] - For `"array"`: the type of its
 *   items when read from the url (`?level=3,4` is `["3", "4"]` without it).
 * @param {number} [options.min]
 * @param {number} [options.max]
 * @param {number} [options.step] - For numbers: the value is a multiple of it.
 * @param {Array} [options.oneOf] - The values accepted.
 * @param {boolean} [options.autoFix=false] - Hold the repaired value instead of the refused
 *   one: a number clamped to `min`/`max` and rounded to `step`, a value outside `oneOf`
 *   replaced by the default (which must be one of `oneOf`) or made absent. Without it the
 *   refused value is held and marked invalid.
 * @param {boolean} [options.persists=false] - Keep the value in localStorage, for this device:
 *   every account signed in on this browser shares it, unless `owner` is given.
 * @param {"string"|"number"} [options.localStorageRepresentation="string"] - How the value is
 *   written in localStorage. `"number"`: a date or a datetime as its timestamp, a boolean as 0
 *   or 1. Requires a `type` with that other form.
 * @param {string} [options.version] - What makes a stored copy unusable (the deployed version, a
 *   schema number). The copies of other versions are removed.
 * @param {import("@preact/signals").ReadonlySignal<string | number | null | undefined> | (() => string | number | null | undefined)} [options.owner] -
 *   Whose copy this is, for a state kept per account: a signal, or a function reading some.
 *   When the owner changes, the state starts again as at creation, for that owner; the
 *   previous owner's value is never carried across. `undefined` or `null` is an owner not known
 *   yet: nothing is read or kept. `forgetOwner(owner)` removes the copies of an owner gone for
 *   good. Requires `persists`.
 * @param {"replace"|"push"} [options.history="replace"] - What writing this state is worth in the
 *   history once bound to a url. `"push"` is for a state whose values ARE places one came
 *   from (the photo looked at in a gallery).
 *   Every write reaches the address, and browsers refuse too many (Safari: 100 per 10 s).
 *   Write a dragged value on release, or see `debounceUrl`.
 * @param {number} [options.debounceUrl=0] - Milliseconds the browser's address waits for this
 *   state to settle, for one legitimately written per frame (the centre of a panned map).
 *   Renders and routes still follow every write; a push is never debounced.
 * @param {boolean} [options.weak=false] - The param qualifies one visit, not the screen: links
 *   to the page do not inherit it, and it goes back to the default when the route stops
 *   matching. For an "edit this one" id, or a draft (docs/create_and_edit.md). Incompatible
 *   with `persists`.
 * @param {boolean} [options.ignoreArrayOrder=false] - For an array that is a set of choices: the
 *   items of the default in another order are still the default, so the url does not carry them.
 * @param {boolean} [options.debug=false] - Log this signal's operations
 * @returns {import("@preact/signals").Signal}
 *
 * @example
 * const tabSignal = stateSignal("overview", {
 *   id: "tab",
 *   oneOf: ["overview", "details", "settings"],
 *   autoFix: true,
 *   persists: true,
 * });
 *
 * @example
 * // A default that moves without overriding the user's choice
 * const themeSignal = stateSignal(backendThemeSignal, {
 *   id: "theme",
 *   default: "light",
 *   persists: true,
 * });
 * themeSignal.value = "dark"; // kept whatever backendThemeSignal does
 * themeSignal.value = undefined; // follows it again
 */
export const stateSignal = (defaultValue, options = {}) => {
  const {
    id,
    // NOTE: when adding support for a new type here, also update route_pattern.js
    // (buildQueryString for encoding, extractSearchParams for decoding)
    type,
    min,
    max,
    step,
    oneOf,
    localStorageRepresentation,
    persists = false,
    debug,
    default: staticFallback,
    ignoreArrayOrder,
    autoFix,
    weak = false,
    history = "replace",
    debounceUrl = 0,
    version,
    owner,
  } = options;
  if (import.meta.dev) {
    warnUnknownOptions(`stateSignal "${id}"`, options, STATE_SIGNAL_OPTIONS);
  }

  if (history !== "replace" && history !== "push") {
    throw new TypeError(
      `stateSignal "${id}": history must be "replace" or "push", got ${history}.`,
    );
  }
  if (typeof debounceUrl !== "number" || debounceUrl < 0) {
    throw new TypeError(
      `stateSignal "${id}": debounceUrl must be a number of milliseconds, got ${debounceUrl}.`,
    );
  }
  if (weak && persists) {
    throw new TypeError(
      `stateSignal "${id}": weak and persists are contradictory — a weak param qualifies one visit, it cannot be restored from a previous session.`,
    );
  }
  if (id === undefined && (persists || version !== undefined || owner)) {
    // The id is the storage key. Generated, it is the order the signals were
    // created in, which a lazy route or a reordered import changes: values
    // would be restored into each other.
    const optionName = persists
      ? "persists"
      : version !== undefined
        ? "version"
        : "owner";
    throw new TypeError(
      `stateSignal: ${optionName} needs an id, the key the value is kept under.`,
    );
  }

  // Check if defaultValue is a signal (dynamic default) or static value
  const isDynamicDefault = isSignal(defaultValue);
  const dynamicDefaultSignal = isDynamicDefault ? defaultValue : null;
  const staticDefaultValue = isDynamicDefault ? staticFallback : defaultValue;
  const signalId = id || generateSignalId();
  // Convert numeric IDs to strings for consistency
  const signalIdString = String(signalId);
  let valueFromPreviousExecution;
  if (globalSignalRegistry.has(signalIdString)) {
    const existingEntry = globalSignalRegistry.get(signalIdString);
    if (!hotReloading) {
      throw new Error(
        `Signal ID conflict: A signal with ID "${signalIdString}" already exists (existing default: ${existingEntry.options.getDefaultValue()}). If this is the same stateSignal() call site running twice, the module was evaluated twice — check the network tab for the same file requested both bare and with "?hot=".`,
      );
    }
    // Same call site re-executing during a partial reload: replace the entry.
    // Carry over the value only if the user had set a custom one, so a default
    // changed in code takes effect on signals still following their default.
    const existingValue = existingEntry.signal.peek();
    if (existingEntry.options.isCustomValue(existingValue)) {
      valueFromPreviousExecution = existingValue;
    }
    globalSignalRegistry.delete(signalIdString);
  }

  let ownerSignal = null;
  if (owner !== undefined) {
    if (isSignal(owner)) {
      ownerSignal = owner;
    } else if (typeof owner === "function") {
      ownerSignal = computed(owner);
    } else {
      // `owner: me.id` is read once: the owner of the first page, for good.
      throw new TypeError(
        `stateSignal "${signalIdString}": owner must be a signal or a function naming the owner, got ${typeof owner} ${String(owner)}.`,
      );
    }
  }
  const versionKey =
    version === undefined ? signalIdString : `${signalIdString}@${version}`;
  const storageKeyOf = (ownerValue) => {
    if (!ownerSignal) {
      return versionKey;
    }
    if (ownerValue === undefined || ownerValue === null) {
      return undefined;
    }
    if (typeof ownerValue !== "string" && typeof ownerValue !== "number") {
      // an object would be "[object Object]": one copy shared by every owner
      throw new TypeError(
        `stateSignal "${signalIdString}": owner names the owner with a string or a number, got ${typeof ownerValue}.`,
      );
    }
    return `${versionKey}#${ownerValue}`;
  };
  // The key the value is kept under. Undefined while the owner is not known:
  // what is written then belongs to no one, and is not kept.
  const storageKeySignal = signal(storageKeyOf(ownerSignal?.peek()));
  if (persists) {
    if (version !== undefined || ownerSignal) {
      removeStaleCopies(signalIdString, versionKey, Boolean(ownerSignal));
    }
  } else if (import.meta.dev) {
    if (version !== undefined) {
      console.warn(
        `stateSignal "${signalIdString}": version names the copy kept in localStorage, and without persists nothing is kept.`,
      );
    }
    if (ownerSignal) {
      console.warn(
        `stateSignal "${signalIdString}": owner says whose copy is kept in localStorage, and without persists nothing is kept.`,
      );
    }
  }
  const [validity, updateValidity, clearValidity] = createValidity({
    type,
    min,
    max,
    step,
    oneOf,
    localStorageRepresentation,
    autoFix,
    // What a value no rule can repair falls back to: the default is what the
    // state is when nothing says otherwise, read at repair time (from
    // processValue, below) so a dynamic default is read where it stands.
    fallback: () => getDefaultValue(false),
  });
  if (import.meta.dev && autoFix && staticDefaultValue !== undefined) {
    const [defaultValidity, validateDefault] = createValidity({
      type,
      min,
      max,
      step,
      oneOf,
    });
    validateDefault(staticDefaultValue);
    if (!defaultValidity.valid) {
      console.warn(
        `stateSignal "${signalIdString}": autoFix has nothing to repair to, the default ${JSON.stringify(staticDefaultValue)} is refused by the signal's own rules. Declare a default they accept (one of oneOf), or none.`,
      );
    }
  }
  const readFromLocalStorage = () => {
    const storageKey = storageKeySignal.peek();
    if (storageKey === undefined) {
      return undefined;
    }
    const text = readLocalStorage(storageKey);
    if (text !== undefined && localStorageRepresentation === "number") {
      // localStorage holds text only, and a date reads a timestamp from a
      // number.
      const number = Number(text);
      return isNaN(number) ? text : number;
    }
    return text;
  };
  const keepInLocalStorage = (storageKey) => {
    writeLocalStorage(storageKey, validity.representations.localStorage.value);
  };

  /**
   * Returns the current default value from code logic only (static or dynamic).
   * NEVER considers localStorage - used for URL building and route matching.
   *
   * @returns {any} The current code default value, undefined if no default
   */
  const getDefaultValue = (internalCall) => {
    if (dynamicDefaultSignal) {
      const dynamicValue = dynamicDefaultSignal.peek();
      if (dynamicValue === undefined) {
        if (staticDefaultValue === undefined) {
          return undefined;
        }
        if (debug && internalCall) {
          console.debug(
            `[stateSignal:${signalIdString}] dynamic default is undefined, using static default=${staticDefaultValue}`,
          );
        }
        return staticDefaultValue;
      }
      if (debug && internalCall) {
        console.debug(
          `[stateSignal:${signalIdString}] using value from dynamic default signal=${dynamicValue}`,
        );
      }
      return dynamicValue;
    }
    if (debug && internalCall) {
      console.debug(
        `[stateSignal:${signalIdString}] using static default value=${staticDefaultValue}`,
      );
    }
    return staticDefaultValue;
  };

  // What the state holds where nothing is written, when it was given a value
  // before: the stored one. Otherwise it holds its default.
  const readStoredValue = () => {
    if (!persists) {
      return undefined;
    }
    const valueFromLocalStorage = readFromLocalStorage();
    if (valueFromLocalStorage !== undefined && debug) {
      console.debug(
        `[stateSignal:${signalIdString}] using value from localStorage "${storageKeySignal.peek()}"=${valueFromLocalStorage}`,
      );
    }
    return valueFromLocalStorage;
  };
  const isCustomValue = (value) => {
    if (value === undefined) {
      return false;
    }
    if (dynamicDefaultSignal) {
      const dynamicValue = dynamicDefaultSignal.peek();
      if (dynamicValue === undefined) {
        return !compareTwoJsValues(value, staticDefaultValue, {
          ignoreArrayOrder,
        });
      }
      return !compareTwoJsValues(value, dynamicValue, {
        ignoreArrayOrder,
      });
    }
    return !compareTwoJsValues(value, staticDefaultValue, {
      ignoreArrayOrder,
    });
  };

  // Create signal with initial value: use stored value, or undefined to indicate no explicit value
  // Whether "" says nothing at all: on a type that is not text, it is what a
  // cleared control writes (an empty field, a picker's cross) — no number, no
  // date — and kept, it would be an invalid value the address carries.
  const emptyStringIsAbsence = type !== undefined && !TEXT_TYPE_SET.has(type);
  const processValue = (value) => {
    if (value === undefined || (value === "" && emptyStringIsAbsence)) {
      // Absence is never validated, and the verdict on the previous value
      // (validSignal, validity.valid) must not outlive it.
      clearValidity();
      return undefined;
    }
    updateValidity(value);
    // A state without a default is repaired to absent. validity cannot suggest
    // it: `undefined` is "no suggestion" there and its rules refuse it.
    if (autoFix && !validity.valid && getDefaultValue(false) === undefined) {
      clearValidity();
      validity.autoFixed = true;
      return undefined;
    }
    // Always return the coerced value (type coercion applies), even if invalid.
    // Invalid values are preserved as-is so the UI can display them and the URL
    // can reflect the current input state without silently correcting it.
    return validity.value;
  };
  const valueGivenBefore =
    valueFromPreviousExecution === undefined
      ? readStoredValue()
      : valueFromPreviousExecution;
  const initialValue = processValue(
    valueGivenBefore === undefined ? getDefaultValue(true) : valueGivenBefore,
  );
  // Whether the state holds its default because nothing gave it a value: only
  // then does a dynamic default carry it along as it moves. The value cannot
  // say it — a value given (the hour a link names) may equal the default of
  // the moment, and must stay when the default moves away from it.
  const followsDefaultSignal = signal(
    valueGivenBefore === undefined || initialValue === undefined,
  );
  const preactSignal = signal(initialValue);

  const signalProto = Object.getPrototypeOf(preactSignal);
  const valueDescriptor = Object.getOwnPropertyDescriptor(signalProto, "value");
  // What the last write asks of the address, beside the value it wrote: a
  // history (`set`), a share of a move (writeStatesAsOne), or nothing to write
  // there at all (ASK_OF_ADDRESS). Kept with the state rather than around the
  // write: the effect carrying the value to the address (route.js) runs when
  // the outermost batch ends — inside the write, or after the effect, the
  // render or the batch that made it — and reads it there. The next write
  // replaces it, so it never answers for another value.
  let askOfWrite = null;
  // Whether the value held is one the address gave (an arrival, a link, a
  // back), rather than one this state wrote there itself: an address carrying
  // back what the state already held leaves it as it was. Read at an owner
  // switch (see readAddress in route.js).
  let heldFromAddress = false;
  // `isDefault`: the value written is the default, put there because nothing
  // gives one. Any other write gives the state its value, absence aside.
  const write = (newValue, ask, isDefault = false) => {
    askOfWrite = ask;
    heldFromAddress = ask === ASK_OF_ADDRESS;
    const processedValue = processValue(newValue);
    // const currentValue = valueDescriptor.get.call(preactSignal);
    // if (compareTwoJsValues(processedValue, currentValue)) {
    //   return;
    // }
    batch(() => {
      followsDefaultSignal.value = isDefault || processedValue === undefined;
      valueDescriptor.set.call(preactSignal, processedValue);
    });
  };
  const writeFromAddress = (value, isDefault) => {
    if (compareTwoJsValues(value, preactSignal.peek())) {
      followsDefaultSignal.value = isDefault || value === undefined;
      return false;
    }
    write(value, ASK_OF_ADDRESS, isDefault);
    return true;
  };
  // Override the value setter on the instance to intercept writes and apply processValue.
  // We do this on the instance (not the prototype) so preactSignal remains a real Signal
  // instance — Preact's JSX integration requires instanceof Signal to render signals as children.
  Object.defineProperty(preactSignal, "value", {
    get() {
      if (valuesAsIf !== null && valuesAsIf.has(preactSignal)) {
        return valuesAsIf.get(preactSignal);
      }
      return valueDescriptor.get.call(preactSignal);
    },
    set(newValue) {
      write(newValue, null);
    },
    enumerable: true,
    configurable: true,
  });

  const facadeSignal = preactSignal;
  writeBySignal.set(facadeSignal, write);
  writeFromAddressBySignal.set(facadeSignal, writeFromAddress);
  /**
   * Write the state, saying what this ONE write is worth in the history.
   *
   * The state says which of the two it usually is (`history` above); a writer
   * that knows THIS move is not one of them says so here — a slide reached by
   * dragging inside a container whose slides are places one came from. Said
   * from anywhere: an effect, a render, a batch, an action's callback.
   *
   * @param {any} value
   * @param {{history?: "replace"|"push"}} [options]
   */
  facadeSignal.set = (value, { history: historyAsked } = {}) => {
    write(value, historyAsked === undefined ? null : { history: historyAsked });
  };
  const takeHistoryOfWrite = () => {
    if (askOfWrite === null) {
      return history;
    }
    const { move } = askOfWrite;
    if (!move) {
      // Spent by the url write that carries it: a later navigation carrying
      // the same value again (another state's write) is worth what the state
      // declares, not what this write asked for its own move.
      const historyAsked = askOfWrite.history;
      askOfWrite = null;
      return historyAsked;
    }
    if (move.taken) {
      return "replace";
    }
    move.taken = true;
    return move.history;
  };
  facadeSignal.validity = validity;
  facadeSignal.validSignal = computed(() => {
    // Reading facadeSignal.value establishes the reactive dependency.
    // eslint-disable-next-line no-unused-expressions
    facadeSignal.value;
    return validity.representations.valid?.value;
  });
  facadeSignal.__signalId = signalIdString;
  facadeSignal.toString = () => `{navi_state_signal:${signalIdString}}`;
  // 1. when signal value changes to undefined, it needs to fallback to default value
  // 2. when dynamic default changes and signal value is not custom, it needs to update
  undefined_effect: {
    let isFirstRun = true;
    effect(() => {
      const value = preactSignal.value;
      if (isFirstRun) {
        isFirstRun = false;
        return;
      }
      if (value !== undefined) {
        return;
      }
      const defaultValue = getDefaultValue(true);
      if (defaultValue === value) {
        return;
      }
      if (debug) {
        console.debug(
          `[stateSignal:${signalIdString}] becomes undefined, reset to ${defaultValue}`,
        );
      }
      // The end of the write that emptied the state, asking what it asked.
      write(defaultValue, askOfWrite, true);
    });
  }
  dynamic_signal_effect: {
    if (!dynamicDefaultSignal) {
      break dynamic_signal_effect;
    }
    // here we listen only on the dynamic default signal
    let isFirstRun = true;
    effect(() => {
      // eslint-disable-next-line no-unused-expressions
      dynamicDefaultSignal.value;
      if (isFirstRun) {
        isFirstRun = false;
        return;
      }
      if (!followsDefaultSignal.peek()) {
        return;
      }
      const newDefaultValue = getDefaultValue(true);
      if (newDefaultValue === preactSignal.peek()) {
        return;
      }
      if (debug) {
        console.debug(
          `[stateSignal:${signalIdString}] dynamic default updated, update to ${newDefaultValue}`,
        );
      }
      write(newDefaultValue, null, true);
    });
  }
  persist_in_local_storage: {
    if (!persists) {
      break persist_in_local_storage;
    }
    effect(() => {
      // The key, the value and how it came are read together: an owner
      // switch writes them in one batch (below), so a value is never kept
      // under another owner.
      const storageKey = storageKeySignal.value;
      const value = preactSignal.value;
      const followsDefault = followsDefaultSignal.value;
      if (storageKey === undefined) {
        return;
      }

      if (dynamicDefaultSignal) {
        // A value given is kept, even one equal to the default of the moment:
        // the default may move. A state following its default keeps nothing,
        // so that it follows it again next time.
        if (followsDefault) {
          writeLocalStorage(storageKey, undefined);
          return;
        }
        if (debug) {
          console.debug(
            `[stateSignal:${signalIdString}] dynamic default: writing to localStorage "${storageKey}"=${value}`,
          );
        }
        keepInLocalStorage(storageKey);
        return;
      }
      // Static defaults: only persist custom values
      if (isCustomValue(value)) {
        if (debug) {
          console.debug(
            `[stateSignal:${signalIdString}] writing into localStorage "${storageKey}"=${value}`,
          );
        }
        keepInLocalStorage(storageKey);
      } else {
        if (debug) {
          console.debug(
            `[stateSignal:${signalIdString}] removing "${storageKey}" from localStorage (value=${value})`,
          );
        }
        writeLocalStorage(storageKey, undefined);
      }
    });
  }
  // What the address says this state holds, one reader per route binding it
  // (see route.js): an owner switch starts the state again as creation does,
  // and at creation the routing pass applies the address after the storage.
  const addressReaderSet = new Set();
  owner_switch: {
    if (!ownerSignal || !persists) {
      break owner_switch;
    }
    effect(() => {
      const storageKey = storageKeyOf(ownerSignal.value);
      if (storageKey === storageKeySignal.peek()) {
        return;
      }
      untracked(() => {
        let valueFromAddress;
        for (const readAddress of addressReaderSet) {
          valueFromAddress = readAddress();
          if (valueFromAddress) {
            break;
          }
        }
        if (debug) {
          console.debug(
            `[stateSignal:${signalIdString}] owner changed, kept under "${storageKey}"`,
          );
        }
        batch(() => {
          storageKeySignal.value = storageKey;
          if (valueFromAddress) {
            // eslint-disable-next-line signals/no-conditional-value-read -- a plain { value } from an address reader, not a signal
            write(valueFromAddress.value, null, valueFromAddress.isDefault);
            heldFromAddress = true;
            return;
          }
          // read once the key is the new owner's
          const storedValue = readStoredValue();
          if (storedValue === undefined) {
            write(getDefaultValue(true), null, true);
          } else {
            facadeSignal.value = storedValue;
          }
        });
      });
    });
  }
  // The other side of isCustomValue, read the same way: an array the url
  // hands back equal to the default is the default, whatever its order.
  const isDefaultValue = (value) => {
    return compareTwoJsValues(value, getDefaultValue(false), {
      ignoreArrayOrder,
    });
  };

  // Store signal with its options (used by route_pattern.js)
  const effectiveOptions = {
    staticDefaultValue,
    getDefaultValue,
    dynamicDefaultSignal,
    isCustomValue,
    isDefaultValue,
    type,
    step,
    min,
    max,
    persists,
    addressReaderSet: ownerSignal && persists ? addressReaderSet : undefined,
    debug,
    ...options,
    history,
    // What the url write the last write causes is worth in the history: what
    // that write asked, or what the state declares. A move's push goes to the
    // first url write of the move, taking it.
    takeHistoryOfWrite,
    // Whether the last write is the address's own (see writeStateFromAddress).
    isWrittenByAddress: () => askOfWrite === ASK_OF_ADDRESS,
    isHeldFromAddress: () => heldFromAddress,
    debounceUrl,
  };
  globalSignalRegistry.set(signalIdString, {
    signal: facadeSignal,
    options: effectiveOptions,
  });
  facadeSignal.options = effectiveOptions;
  if (debug) {
    console.debug(
      `[stateSignal:${signalIdString}] created with initial value=${facadeSignal.value}`,
      {
        staticDefaultValue,
        hasDynamicDefault: Boolean(dynamicDefaultSignal),
        hasStoredValue: persists && readFromLocalStorage() !== undefined,
        persists,
        localStorageKey: persists ? storageKeySignal.peek() : undefined,
      },
    );
  }

  return facadeSignal;
};

// Several states written as one move (see stateSignalGroup): the first url
// write it causes is worth what the move asks of the history, and the ones
// after it replace that entry instead of each pushing their own. The move
// travels with each write, so it holds wherever the writes are made.
export const writeStatesAsOne = (writes, { history }) => {
  const move = { history, taken: false };
  batch(() => {
    for (const [stateSignalToWrite, value] of writes) {
      const writeState = writeBySignal.get(stateSignalToWrite);
      if (writeState) {
        writeState(value, { move });
      } else {
        stateSignalToWrite.value = value;
      }
    }
  });
};

/**
 * Writes into a state what the address it is bound to says (see
 * sync_routes_with_url in route.js). The address already says it: no url write
 * follows, wherever and whenever the effects of this write run.
 *
 * The address either names a value, given: the state keeps it whatever its
 * default does next. Or it names none (`isDefault`): the state holds `value`,
 * its default there, and follows it. Said even when the state holds that value
 * already, since a dynamic default carries along only a state that follows it.
 *
 * @param {import("@preact/signals").Signal} stateSignalToWrite
 * @param {any} value
 * @param {{ isDefault?: boolean }} [options]
 * @returns {boolean} Whether the value was written: false when the state held
 *   it already.
 */
export const writeStateFromAddress = (
  stateSignalToWrite,
  value,
  { isDefault = false } = {},
) => {
  return writeFromAddressBySignal.get(stateSignalToWrite)(value, isDefault);
};

/**
 * Removes every copy kept for `owner` by the states declaring an `owner`: an
 * account erased, a trial account that ended. Each state keeps one copy per
 * owner it has met, and only the app knows when an owner is gone for good.
 *
 * Only the storage is emptied: a state whose owner is `owner` right now keeps
 * what it holds, and keeps it again at its next write. Call it once the app
 * has left that owner.
 *
 * @param {string | number} owner
 */
export const forgetOwner = (owner) => {
  const ownerSuffix = `#${owner}`;
  for (const key of listLocalStorageKeys()) {
    if (key.endsWith(ownerSuffix)) {
      writeLocalStorage(key, undefined);
    }
  }
};

// The copies an older deploy or an older declaration left: under
// `${id}@<another version>`, under the bare id from before the signal declared
// a version or an owner, under the owners of another version. Read once, at
// creation: they are what a previous document wrote, nothing of this one writes
// there. With an owner, every owner's copy of this version stays: another
// owner's copy is not stale, it is someone else's.
const removeStaleCopies = (id, versionKey, byOwner) => {
  const versionPrefix = `${id}@`;
  const ownerPrefix = `${id}#`;
  const ownersOfVersionPrefix = `${versionKey}#`;
  for (const key of listLocalStorageKeys()) {
    const isCopyOfId =
      key === id ||
      key.startsWith(versionPrefix) ||
      key.startsWith(ownerPrefix);
    if (!isCopyOfId) {
      continue;
    }
    const kept = byOwner
      ? key.startsWith(ownersOfVersionPrefix)
      : key === versionKey;
    if (kept) {
      continue;
    }
    writeLocalStorage(key, undefined);
  }
};

const isSignal = (value) =>
  Boolean(value) &&
  typeof value === "object" &&
  "value" in value &&
  "peek" in value;
