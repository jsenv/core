import { computed, effect, signal, untracked } from "@preact/signals";

import {
  createAction,
  setActionDependenciesRegistrar,
} from "../../action/actions.js";
import {
  NetworkPolicyError,
  peekNetworkPolicy,
} from "../../action/network_policy.js";
import { SYMBOL_OBJECT_SIGNAL } from "../../action/symbol_object_signal.js";
import {
  compareTwoJsValues,
  SYMBOL_IDENTITY,
} from "../../utils/compare_two_js_values.js";
import { warnUnknownOptions } from "../../utils/warn_unknown_options.js";
import {
  arraySignalStore,
  primitiveCanBeId,
  syncStoreToSignals,
} from "./array_signal_store.js";
import {
  createResourceLifecycleManager,
  recordGetResultProperties,
  resolveRerunOn,
} from "./item_lifecycle_manager.js";
import {
  getKeptReadKey,
  isKeepableRead,
  markKeepableRead,
  markRelationshipRead,
  takeKeptRead,
  upsertKeptItem,
} from "./kept_reads.js";
import {
  groupCarriesByKey,
  parseCarries,
  setUpCarryingProperties,
} from "./carried_rows.js";
import {
  createOptimisticFields,
  pickOptimisticProps,
  settlingWrite,
  showBeforeAnswer,
} from "./optimistic_write.js";
import { createResourcePersistence } from "./resource_persist.js";
import { createRangeReader } from "./resource_range_reader.js";

const resourceLifecycleManager = createResourceLifecycleManager();
// A plain action following writes (createAction's `dependencies`) is followed
// by the same manager the resources are.
setActionDependenciesRegistrar(
  resourceLifecycleManager.registerActionDependencies,
);

/*
 * REST resources backed by signal stores: `resource()` creates one, and the
 * relationship methods on it (.one/.many/.scopedOne/.scopedMany) model
 * parent/child relations. Each method carries its own JSDoc — read those, and
 * docs/resource.md for how to choose between them.
 *
 * How the file is organized:
 * - `resource()` sets up the shared store then delegates to `createResource`.
 * - `createResource` builds the "stateFacade" (the object users interact
 *   with): one action per REST callback plus the relationship methods. Each
 *   relationship method calls `createResource` again for the child, injecting
 *   its own `createRestAction` — the strategy deciding how an action result is
 *   applied to the store(s). This recursion is what makes relationship
 *   resources chainable: a relation declared on one attaches to its items.
 *   Those of a `.one()`/`.many()` resource are the child resource's own, so it
 *   is handed the child's store and `addItemSetup`; a scoped child is handed
 *   an `addItemSetup` applied to each per-owner child item. A scoped child has
 *   no single store of its items (its `store` is the owner's), and its item
 *   ids are unique only inside their owner, so a relation chained on it is
 *   refused the callbacks whose result names the parent item — that result
 *   cannot say which owner holds the item (see
 *   refuseCallbacksNamingScopedItem) — and a scoped relation on it keeps one
 *   scope per item rather than per id. `withParams()` recurses with the
 *   resource's own `createRestAction`: a scope of a relation writes as that
 *   relation does.
 * - Relationships make item properties reactive: `addItemSetup` registers a
 *   callback that defines a getter/setter on each item. The setter upserts
 *   plain values into the child store, the getter reads a computed signal, so
 *   `item.child = {...}` and `item.child` always go through the store.
 *
 * Naming conventions used throughout this file:
 * - verb:            one of GET / POST / PUT / PATCH / DELETE
 * - restCallbackKey: one of GET / GET_MANY / GET_RANGE / POST / POST_MANY / PUT / PUT_MANY / PATCH / PATCH_MANY / DELETE / DELETE_MANY
 *                    (GET_RANGE is the odd one out: a reader, not an action — see resource_range_reader.js)
 * - restCallback:    the user-provided callback function associated with a restCallbackKey
 * - restCallbacks:   object mapping { [restCallbackKey]: restCallback }
 * - isMany:          true when the action operates on a collection (restCallbackKey ends with _MANY)
 * - declarationSite: where the user code declared the callbacks, read as
 *                    "file:line:column" by invalid-result errors
 */

let DEBUG = false;
const debug = (...args) => {
  if (!DEBUG) {
    return;
  }
  console.debug(...args);
};

const RESOURCE_OPTIONS = new Set([
  "idKey",
  "uniqueKeys",
  "rerunOn",
  "keep",
  "dependencies",
  "persist",
  "carries",
  "writes",
  "GET",
  "GET_MANY",
  "GET_RANGE",
  "POST",
  "POST_MANY",
  "PUT",
  "PUT_MANY",
  "PATCH",
  "PATCH_MANY",
  "DELETE",
  "DELETE_MANY",
]);
const ONE_OPTIONS = new Set([
  "rerunOn",
  "dependencies",
  "onDelete",
  "GET",
  "PUT",
  "DELETE",
]);
const MANY_OPTIONS = new Set([
  "rerunOn",
  "dependencies",
  "GET",
  "GET_MANY",
  "POST",
  "POST_MANY",
  "PUT",
  "PUT_MANY",
  "PATCH",
  "PATCH_MANY",
  "DELETE",
  "DELETE_MANY",
]);
const SCOPED_ONE_OPTIONS = new Set([
  "idKey",
  "rerunOn",
  "dependencies",
  "writes",
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);
const SCOPED_MANY_OPTIONS = new Set([
  "idKey",
  "rerunOn",
  "dependencies",
  "writes",
  "GET",
  "GET_MANY",
  "POST",
  "POST_MANY",
  "PUT",
  "PUT_MANY",
  "PATCH",
  "PATCH_MANY",
  "DELETE",
  "DELETE_MANY",
]);
/**
 * Creates a reactive REST resource backed by a shared signal store.
 * Returns a `stateFacade` exposing one action per REST callback provided
 * (`USER.GET`, `USER.GET_MANY`, `USER.POST`, …) plus `.withParams()` and the
 * relationship methods `.one()`, `.many()`, `.scopedOne()`, `.scopedMany()`.
 *
 * Each REST callback receives the params passed to the action call and must return
 * the data that will be upserted into the store:
 * - GET / POST / PUT / PATCH → the full item object, e.g. `{ id, name }`; renaming its id,
 *   `[oldId, props]` or `[property, value, props]` (the row whose `property` is `value`)
 * - DELETE                   → the id or `{ id }` of the removed item
 * - GET_MANY / POST_MANY / … → an array of item objects
 * - GET_RANGE                 → `{ items, start, count }`, one slice of the collection
 *
 * An action's `data` is `undefined` until its callback has answered once, plural verbs
 * included; `[]` is what an empty answer looks like (see docs/data_states.md).
 *
 * `GET_RANGE` is a reader rather than an action: it keeps no value and has nothing to
 * rerun, so a `<List.Items>` can feed on it slice by slice
 * (`itemsAction={USER.GET_RANGE.bindParams({ team })}`). A mutation listed in
 * `rerunOn.GET_RANGE` (`["POST", "DELETE"]` by default) tells it the collection moved,
 * and whoever holds slices reads them again.
 *
 * A sub-resource of the backend (`/games/:id/candidates`) must be modelled with a
 * relationship method, never as an `op`/`type` discriminator dispatched inside one
 * verb's callback.
 *
 * Bound to a signal, a read of one item starts new params on nothing and a list on
 * the previous list; a binding overrides it with `inheritData` (docs/resource.md,
 * "What a read shows while its params move").
 *
 * @param {string} name - resource name, used in action names and error messages
 * @param {Object} restCallbacks - `{ idKey, uniqueKeys, rerunOn, keep, dependencies, persist, carries, writes, GET, GET_MANY, GET_RANGE, POST, POST_MANY, PUT, PUT_MANY, PATCH, PATCH_MANY, DELETE, DELETE_MANY }`
 * @param {string} [restCallbacks.idKey] - primary key property, defaults to `"id"`
 * @param {string[]} [restCallbacks.uniqueKeys] - alternate keys the store can find an item by (e.g. `"username"`)
 * @param {{ GET?: false | Array<"POST" | "PUT" | "PATCH" | "DELETE" | "*">, GET_MANY?: false | Array<"POST" | "PUT" | "PATCH" | "DELETE" | "*">, GET_RANGE?: false | Array<"POST" | "PUT" | "PATCH" | "DELETE" | "*"> }} [restCallbacks.rerunOn] -
 *   which of this resource's own writes ask its reads again, read by read.
 *   A key left out keeps its default: `GET` none (a write's answer updates
 *   the store, and a `DELETE` resets the `GET` instead), `GET_MANY` `["POST"]`
 *   (only the server knows whether a new item belongs to a list), `GET_RANGE`
 *   `["POST", "DELETE"]` (a list read by slices holds places, which an insert
 *   or a removal shifts). `"*"` is every write; `false`, none. A read never
 *   asks another read again. Why each default: docs/list_refresh.md.
 * @param {Array<Object | { resource: Object, on?: string[], reads?: Array<"GET" | "GET_MANY" | "GET_RANGE"> }> | (() => Array<Object | { resource: Object, on?: string[], reads?: Array<"GET" | "GET_MANY" | "GET_RANGE"> }>)} [restCallbacks.dependencies] -
 *   resources whose writes rerun this one's reads: one listed bare counts every
 *   write, `{ resource, on: ["PATCH_MANY", "DELETE"] }` only the callbacks it
 *   names (`PATCH` is not `PATCH_MANY`), a write named in its `writes`
 *   included. A heard write reruns every `GET` and `GET_MANY` that has run —
 *   completed, still running (its answer would predate the write) or failed —
 *   and invalidates the `GET_RANGE` readers; `reads: ["GET_RANGE"]` narrows that to
 *   the reads it names (with no `on`, after every write). A function returning
 *   that list names resources declared after this one (two resources depending
 *   on each other): it is called before the first request of any resource
 *   leaves, and again before the next one while a resource it names is not
 *   initialized yet (a `run()` at the top level, above that declaration)
 * @param {Record<string, { verb: "POST" | "POST_MANY" | "PUT" | "PUT_MANY" | "PATCH" | "PATCH_MANY" | "DELETE" | "DELETE_MANY", callback: Function, optimistic?: (params: object) => any, rerunOn?: { GET?: boolean, GET_MANY?: boolean, GET_RANGE?: boolean } }>} [restCallbacks.writes] -
 *   the writes on an item that are not its sub-objects — cancel, archive, mark
 *   as seen — one action each, exposed under its name (`ORDER.cancel`) beside
 *   the verbs. Each answers as its `verb` does (a `PATCH` returns the item and
 *   it is upserted, a `DELETE` its id and it is dropped, a `PUT_MANY` an array of
 *   items — a reorder, a bulk archive), is held by the network
 *   policy as that verb, and is a write of its own for a dependent:
 *   `{ resource: ORDER, on: ["cancel"] }`. Its `rerunOn` says which reads of
 *   this resource it reruns (`{ GET_RANGE: true }`); a read it leaves out
 *   follows `rerunOn` for its verb. Its `optimistic` (verbs `PUT`, `PATCH` and
 *   their plurals) returns from the params what the callback will answer, or the
 *   fields of it that change: the items held show it as soon as the write is
 *   called, and go back if it is refused (docs/resource.md, "Shown before the
 *   answer: `optimistic`"). A verb's name in any case (`post`,
 *   `get_many`…), or one the resource already exposes (`withParams`, `store`…),
 *   throws. A `.scopedOne()` or
 *   `.scopedMany()` takes `writes` too, `.scopedOne()` without the plural verbs.
 * @param {{ GET?: { ms?: number, max?: number }, GET_MANY?: { ms?: number, max?: number } }} [restCallbacks.keep] -
 *   how long an answer of a read is trusted, coming back to the same params
 *   within `ms` asking nothing. Left out, the answer is kept warm until the
 *   garbage collector takes its instance: coming back finds it and asks
 *   nothing until then, and asks again after (see docs/actions.md, "Nothing
 *   to ask, and coming back"). Worth declaring
 *   for what barely moves (a description, a finished tournament), and with a
 *   short `ms` for what must be asked at each visit (a count of
 *   registrations). The store keeps the rows either way, and a `GET` draws the row
 *   it holds while its request is out, so a kept answer and a fresh one look
 *   alike: what `keep` saves is the request. Keyed by read, so a list can be
 *   trusted for less time than an item. The rules are createAction's `keep`:
 *   `ms` counts from the moment the answer landed, `max` caps the answers held
 *   at once (the least recently looked-at going first), and past either the
 *   read is asked again. A write that reruns the read (`rerunOn`,
 *   `dependencies`) reruns a kept answer too, and the new one counts its `ms`
 *   again. A `withParams()` scope keeps as its resource does, `max` counted per
 *   scope; the reads of a relation are questions of their own and keep
 *   nothing. `GET_RANGE` throws: a range reader holds no answer to keep.
 * @param {{ signal: import("@preact/signals").Signal, when?: () => boolean }} [restCallbacks.persist] -
 *   mirrors the rows `GET` lands with into `signal` — a `stateSignal` with
 *   `persists: true` and `type: "object"` keeps them across a reload, whose
 *   first `GET` run then draws the last known row while the request is out (a
 *   refresh, not a first load — see docs/data_states.md); the request goes out
 *   as usual and its answer replaces the row. The copy follows the store: a
 *   `PUT`, a list upserting a child, a relation changing rewrite it. Put
 *   whatever makes a stored copy unusable in the signal's `id` (the deployed
 *   version, say): a new id starts clean. `when` is read whenever the copy is
 *   about to be read or written: `false` neither reads it nor writes it, and
 *   empties the signal. Writing `undefined` into the signal (sign-out) forgets
 *   the copy until a `GET` lands again. One row is kept per params the GET was
 *   asked with, so it is meant for a singleton or a handful of rows, not for a
 *   resource whose GET is asked for every id.
 * @param {Object<string, Object>} [restCallbacks.carries] - which objects inside
 *   each row are rows of another resource, by path from the row:
 *   `{ "my_profile.clubs[].place": PLACE }` (a property, `[]` for each entry of an
 *   array, `.` between). Every write of a row writes them into that resource's
 *   store and holds them there while the row carries them, as `.one()` holds its
 *   child; the row keeps them as plain objects. A property of the row that is
 *   itself a row is a relation (`.one()`), not a path here (docs/resource.md, "An
 *   answer carrying rows of a resource").
 * @see docs/resource.md — relationships, callback return contracts, decision table
 *
 * @example
 * const USER = resource("user", {
 *   GET: ({ id }) => fetchJson(`/users/${id}`),
 *   GET_MANY: () => fetchJson(`/users`),
 *   POST: (user) => fetchJson(`/users`, { method: "POST", body: user }),
 *   DELETE: ({ id }) => fetchJson(`/users/${id}`, { method: "DELETE" }),
 * });
 *
 * @example
 * const ORDER = resource("order", {
 *   GET,
 *   writes: {
 *     cancel: { verb: "PATCH", callback: ({ id }) => post(`/orders/${id}/cancel`) },
 *     archive: { verb: "PATCH", callback: archiveOrder, rerunOn: { GET_RANGE: true } },
 *     star: { verb: "PATCH", callback: starOrder, optimistic: ({ id, starred }) => ({ id, starred }) },
 *   },
 * });
 * <Button action={ORDER.cancel.bindParams({ id })}>Cancel</Button>
 */
export const resource = (name, restCallbacks = {}) => {
  const {
    // configuration options
    idKey = "id",
    uniqueKeys = [],
    rerunOn,
    keep,
    dependencies,
    persist,
    carries,
    writes,

    GET,
    GET_MANY,
    GET_RANGE,
    POST,
    POST_MANY,
    PUT,
    PUT_MANY,
    PATCH,
    PATCH_MANY,
    DELETE,
    DELETE_MANY,
  } = restCallbacks;
  if (import.meta.dev) {
    warnUnknownOptions(`resource(${name})`, restCallbacks, RESOURCE_OPTIONS);
  }
  if (keep) {
    assertKeepNamesReads(name, keep);
  }
  const declarationSite = getDeclarationSite();
  const setupCallbackSet = new Set();
  const addItemSetup = (callback) => {
    setupCallbackSet.add(callback);
  };
  if (carries) {
    const carriesLabel = `resource(${name})`;
    const carriedByKey = groupCarriesByKey(
      parseCarries(carries, carriesLabel, { fromRow: true }),
    );
    addItemSetup((item, answer) =>
      setUpCarryingProperties(item, carriedByKey, {
        answer,
        label: carriesLabel,
      }),
    );
  }
  const itemPrototype = {
    [Symbol.toStringTag]: name,
    toString() {
      let string = `${name}`;
      if (uniqueKeys.length) {
        for (const uniqueKey of uniqueKeys) {
          const uniqueId = this[uniqueKey];
          if (uniqueId !== undefined) {
            string += `[${uniqueKey}=${uniqueId}]`;
            return string;
          }
        }
      }
      const id = this[idKey];
      if (id) {
        string += `[${idKey}=${id}]`;
      }
      return string;
    },
  };
  const store = arraySignalStore([], idKey, {
    uniqueKeys,
    name: `${name} store`,
    createItem: (props, answer) => {
      const item = Object.create(itemPrototype);
      Object.assign(item, props);
      Object.defineProperty(item, SYMBOL_IDENTITY, {
        value: item[idKey],
        writable: false,
        enumerable: false,
        configurable: false,
      });
      setUpItem(item, setupCallbackSet, answer);
      return item;
    },
    leaveItem,
    letsGoOfRows: true,
  });
  const persistence = persist
    ? createResourcePersistence(store, { idKey, name, ...persist })
    : null;
  // The row a GET designates, when the store already holds it — by its params:
  // the value under idKey may be the id or any unique key (a route opening a
  // user by id or by slug names both `id`), and a unique key may be given under
  // its own name, or, on a persisted resource, as the row kept for these
  // params (a GET without params has one row). findItemForGet is what a GET
  // draws while its request is in flight (the action's provisionalValue).
  // findItemInStore adds, when the params name no row (a GET without params,
  // or whose params carry no key), the row the action last completed with:
  // that fallback answers a GET under a network policy (see
  // applyNetworkPolicy) and only there — a GET of a row the store lacks must
  // draw its skeleton, never the row read just before.
  const selectByAnyKey = (value) => {
    const item = store.select(value);
    if (item) {
      return item;
    }
    for (const uniqueKey of uniqueKeys) {
      const itemByUniqueKey = store.select(uniqueKey, value);
      if (itemByUniqueKey) {
        return itemByUniqueKey;
      }
    }
    return null;
  };
  const findItemByParams = (params) => {
    if (primitiveCanBeId(params)) {
      return selectByAnyKey(params);
    }
    if (!isProps(params)) {
      return null;
    }
    const idParam = params[idKey];
    if (idParam !== undefined) {
      const item = selectByAnyKey(idParam);
      if (item) {
        return item;
      }
    }
    for (const uniqueKey of uniqueKeys) {
      const uniqueKeyParam = params[uniqueKey];
      if (uniqueKeyParam !== undefined) {
        const item = store.select(uniqueKey, uniqueKeyParam);
        if (item) {
          return item;
        }
      }
    }
    return null;
  };
  const findItemForGet = (params) => {
    const itemByParams = findItemByParams(params);
    if (itemByParams) {
      return itemByParams;
    }
    if (persistence) {
      return persistence.findItem(params);
    }
    return null;
  };
  const findItemInStore = (params, action) => {
    return untracked(() => {
      const itemForGet = findItemForGet(params);
      if (itemForGet) {
        return itemForGet;
      }
      const lastItemId = getLastGetItemId(action);
      if (lastItemId === undefined) {
        return null;
      }
      return store.select(lastItemId) || null;
    });
  };
  const createRestActionForRoot = createRestActionFactoryForRoot(name, {
    idKey,
    store,
    findItemForGet,
    persistence,
    declarationSite,
    keep,
  });
  return createResource(name, {
    idKey,
    uniqueKeys,
    findItemInStore,
    restCallbacks: {
      GET,
      GET_MANY,
      GET_RANGE,
      POST,
      POST_MANY,
      PUT,
      PUT_MANY,
      PATCH,
      PATCH_MANY,
      DELETE,
      DELETE_MANY,
    },
    store,
    addItemSetup,
    createRestAction: createRestActionForRoot,
    showOptimistic: createOptimisticShowForRoot(store),
    rerunOn: resolveRerunOn(rerunOn),
    dependencies,
    writes,
  });
};

const createResource = (
  name,
  {
    idKey,
    uniqueKeys = [],
    findItemInStore,
    restCallbacks,
    store,
    addItemSetup,
    createRestAction,
    // Applies what a write named in `writes` declares as `optimistic`, in the
    // shape its answers have: what createRestAction is to those answers.
    showOptimistic,
    // The params of a withParams() scope, bound onto every action it exposes:
    // undefined for a resource as declared.
    params,
    rerunOn,
    dependencies,
    // The writes named in `writes`: a root resource, a scoped relation and
    // their withParams() scopes have them, a `.one()`/`.many()` does not.
    writes,
    namedWriteVerbs = NAMED_WRITE_VERBS,
    // Set on a scoped child: the resource owning each of its items, which
    // live in one store per owner (`store` is the owner's).
    ownerName,
    // Set on a scopedMany child: its per-owner store looked up by owner key,
    // and the owner whose GET embeds the collection. Options rather than
    // properties added afterwards, so every facade of the relation — the one
    // scopedMany returns and each withParams() of it — carries both.
    getChildStore,
    childStoresVersionSignal,
    ownerDependency,
  },
) => {
  const stateFacade = {
    // public
    name,
    idKey,
    uniqueKeys,

    // Reactive reads, not hooks: nothing hook-shaped inside, so a loop or a
    // condition is fine. Each subscribes the render that calls it to what it
    // returns: the rows asked for, each through the signal of that row (see
    // readItem in array_signal_store.js), or the whole store for `useArray`
    // — a card reading its own row stays still while the page next to it
    // loads rows of its own.
    /**
     * Every row the store holds now, in the order they arrived. The store
     * keeps what something holds: a row the lists let go of leaves it (see
     * mayLeave in array_signal_store.js), so this shrinks as they do. Not a
     * hook: fine in a loop or a condition.
     * @returns {Array<object>}
     */
    useArray: () => store.arraySignal.value,
    /**
     * One row as it is now, followed by the render that reads it, and kept in
     * the store while it is read. `undefined` while the store does not hold
     * it; the render hears when it arrives. Takes the id (one the row was
     * renamed from still reads it), or props naming the row by a unique key,
     * found by reading the whole store. Not a hook.
     * @param {any} idOrProps
     * @returns {object | undefined}
     */
    useById: (idOrProps) => store.select(idOrProps),
    /**
     * The rows as they are now, for ids kept across reads — what was picked out
     * of a search, kept under the next word (docs/resource.md). An id the store
     * does not hold drops out. An entry given by a unique key rather than by id
     * is found by reading the whole store. Not a hook.
     * @param {Array<any>} idArray
     * @returns {Array<object>}
     */
    useAllByIds: (idArray) => {
      const items = [];
      for (const idOrProps of idArray) {
        let id = idOrProps;
        if (isProps(idOrProps) && !Object.hasOwn(idOrProps, idKey)) {
          // Named by a unique key: which row that is can only be read off
          // the whole store.
          const item = store.select(idOrProps);
          id = item ? item[idKey] : undefined;
        } else if (isProps(idOrProps)) {
          id = idOrProps[idKey];
        }
        const item = store.select(id);
        if (item) {
          items.push(item);
        }
      }
      return items;
    },

    withParams: undefined,
    one: undefined,
    many: undefined,
    scopedOne: undefined,
    scopedMany: undefined,

    // private but exposed for convenience
    store,
    addItemSetup,
    ownerName,
    getChildStore,
    childStoresVersionSignal,
  };

  resourceLifecycleManager.registerResource(stateFacade, {
    rerunOn,
    dependencies,
  });
  if (ownerDependency) {
    // A child collection mutated (POST etc.) makes the owner GET re-fetch:
    // the owner embeds the child array and only the backend knows the new
    // ordering. Registered per facade, since the rerun is looked up by the
    // facade whose action completed.
    resourceLifecycleManager.addDependency(
      stateFacade,
      ownerDependency.owner,
      ownerDependency.propertyName,
    );
  }
  const onActionComplete = (actionCompleted) => {
    resourceLifecycleManager.onActionComplete(actionCompleted, {
      resourceScope: stateFacade,
    });
  };

  /**
   * The resource with `params` bound into every action, and a rerun scope of its own: a
   * write through it reruns its own reads and none of the resource's or of another scope,
   * and the other way round. The scope is the object returned, not its params: two calls
   * with equal params make two scopes. The store stays shared, so a row updated through one
   * is updated everywhere (docs/resource.md, "`withParams()`").
   *
   * The actions are the resource's own kind: on a relation they keep its callback return
   * contract and write where it writes (`TABLE_COLUMNS.withParams(…).GET_MANY` returns
   * `[ownerId, items]` and replaces that owner's collection).
   *
   * @param {Object} params - Parameters to bind to all actions of this resource (required)
   * @param {{ rerunOn?: Object, dependencies?: Object[] }} [options] - reruns of that scope; a `rerunOn` key left out keeps the resource's value, and `dependencies` left out are the resource's
   * @returns {Object} A new resource instance with parameter-bound actions and isolated lifecycle
   * @see docs/resource.md — what a scope isolates, and `dependencies`
   *
   * @example
   * const ROLE = resource("role", { GET: (params) => fetchRole(params) });
   * const adminRoles = ROLE.withParams({ canlogin: true });
   * const guestRoles = ROLE.withParams({ canlogin: false });
   * // adminRoles and guestRoles have isolated autorerun behavior
   *
   * @example
   * // Cross-resource dependencies
   * const role = resource("role");
   * const database = resource("database");
   * const tables = resource("tables");
   * const ROLE_WITH_OWNERSHIP = role.withParams({ owners: true }, {
   *   dependencies: [role, database, tables],
   * });
   * // ROLE_WITH_OWNERSHIP.GET_MANY reruns after any write (POST/PUT/PATCH/DELETE) on a role, a database or a table
   */
  const withParams = (
    paramsToInject,
    { dependencies: withParamsDeps, rerunOn: withParamsRerunOn } = {},
  ) => {
    if (!paramsToInject || Object.keys(paramsToInject).length === 0) {
      throw new Error(`resource(${name}).withParams() requires parameters`);
    }
    const resolvedParams = params
      ? { ...params, ...paramsToInject }
      : paramsToInject;
    return createResource(name, {
      idKey,
      uniqueKeys,
      findItemInStore,
      restCallbacks,
      store,
      addItemSetup,
      // The actions of this resource's kind: a relation applies its results to
      // its relation (a scoped child to the per-owner stores), never as root
      // items of `store`.
      createRestAction,
      showOptimistic,
      params: resolvedParams,
      rerunOn: resolveRerunOn(withParamsRerunOn, rerunOn),
      dependencies: withParamsDeps ?? dependencies,
      writes,
      namedWriteVerbs,
      ownerName,
      getChildStore,
      childStoresVersionSignal,
      ownerDependency,
    });
  };
  stateFacade.withParams = withParams;

  /**
   * Links a property on each item to a single item in an independent child store.
   * The property is reactive: updating the child item anywhere propagates immediately.
   * The child resource exists independently — it is not owned by, nor deleted with, the parent.
   *
   * The other way round is declared with `onDelete`. Left out, a parent outlives its
   * child: once the child leaves its store, the property reads an empty object (truthy,
   * `valueOf()` is `null`, no fields) until the parent is read again — a game whose
   * organizer is deleted is still a game. `onDelete: "cascade"` is for a parent that is
   * nothing without its child (an address-book row, the person in it): when the child
   * leaves its store, the parents pointing at it leave theirs in the same write, and
   * with them every list holding them. Which one a relation needs is decided in
   * docs/resource.md, "When the child is deleted".
   *
   * Use it when the child is a first-class entity with its own store, shared across
   * parents (a user referenced by many games). When the child only exists inside its
   * owner, use `.scopedOne()` instead.
   *
   * Callback return contracts:
   * - GET / PUT → the parent object with the relationship nested inside:
   *   `async ({ id }) => ({ id, session: { id: 10, token: "abc" } })`; `null` for no relationship
   * - DELETE → the parent id, or `{ id }`; the property is set to `null`
   *
   * The backend may also embed the child inline in a parent GET/POST response — the
   * setter on the property upserts the nested object into the child store.
   *
   * Returns the relationship resource, itself chainable. Its items are the child
   * resource's own, shared by every parent: `USER_SESSION.one("device", DEVICE)`
   * adds a reactive `.device` property to every session, as
   * `SESSION.one("device", DEVICE)` would.
   *
   * @param {string} propertyName - property holding the child on each parent item
   * @param {Object} childResource - the independent resource created by `resource()`
   * @param {Object} [restCallbacks] - `{ rerunOn, dependencies, onDelete, GET, PUT, DELETE }`
   * @param {"cascade"} [restCallbacks.onDelete] - `"cascade"`: a parent leaves its store
   *   when its child leaves the child's (the child's `DELETE`, `DELETE_MANY`, a write
   *   named with verb `DELETE`, a cascade of its own). Not the relation's own `DELETE`,
   *   which unlinks: the property becomes `null` and the parent stays. Throws on a
   *   relation declared on a scoped child.
   * @see docs/resource.md
   */
  stateFacade.one = (propertyName, childResource, oneOptions = {}) => {
    const relationLabel = `${name}.one("${propertyName}")`;
    if (import.meta.dev) {
      // `writes` and the other verbs belong to the child resource or to a
      // scoped relation: said here, they would do nothing.
      warnUnknownOptions(relationLabel, oneOptions, ONE_OPTIONS);
    }
    const {
      rerunOn: oneRerunOn,
      dependencies: oneDependencies,
      onDelete,

      GET,
      PUT,
      DELETE,
    } = oneOptions;
    const declarationSite = getDeclarationSite();
    if (ownerName) {
      refuseCallbacksNamingScopedItem(
        relationLabel,
        { GET, PUT, DELETE },
        { name, ownerName, propertyName, declarationSite },
      );
    }
    if (onDelete !== undefined && onDelete !== "cascade") {
      throw new TypeError(
        `${relationLabel}: onDelete must be "cascade" or left out, got ${onDelete}.
${relationLabel} source location: ${declarationSite}`,
      );
    }
    const cascade = onDelete === "cascade";
    if (cascade && ownerName) {
      // A scoped item lives in its owner's collection, not in a store this
      // relation could drop it from.
      throw new Error(
        `${relationLabel} cannot declare onDelete: "cascade": a "${name}" item exists only inside its "${ownerName}", and leaves through the "${ownerName}" callbacks.
Read the "${ownerName}" again after the "${childResource.name}" is deleted (dependencies).
${relationLabel} source location: ${declarationSite}`,
      );
    }
    const childName = `${name}.${propertyName}`;
    const childIdKey = childResource.idKey;
    const childStore = childResource.store;
    // The id each parent points at, carried by the parent row (copies of a row
    // keep it, a spread does not): a removal is matched against the parents
    // the store holds at that moment, under the ids they have then.
    const childIdSymbol = cascade ? Symbol(`${childName} id`) : undefined;
    if (cascade) {
      childStore.observeRemovals((removedChildArray) => {
        const removedChildIdSet = new Set();
        for (const removedChild of removedChildArray) {
          removedChildIdSet.add(removedChild[childIdKey]);
        }
        const orphanIdArray = [];
        for (const parentItem of store.arraySignal.peek()) {
          if (removedChildIdSet.has(parentItem[childIdSymbol])) {
            orphanIdArray.push(parentItem[idKey]);
          }
        }
        if (orphanIdArray.length > 0) {
          store.drop(orphanIdArray);
        }
      });
    }
    addItemSetup((item, answer) => {
      const childItemIdSignal = signal();
      // The child a row points at is held in its store (see hold in
      // array_signal_store.js): it stays there while the row points at it,
      // and is let go of when the row points elsewhere or leaves.
      const pointAt = (childItemId) => {
        const childItemIdBefore = childItemIdSignal.peek();
        childItemIdSignal.value = childItemId;
        childStore.hold(childItemId);
        childStore.release(childItemIdBefore);
      };
      const updateChildItemId = (value, answer) => {
        const currentChildItemId = childItemIdSignal.peek();
        let childItemProps;
        if (isProps(value)) {
          childItemProps = value;
        } else if (primitiveCanBeId(value)) {
          childItemProps = { [childIdKey]: value };
        } else {
          if (currentChildItemId === undefined) {
            return false;
          }
          pointAt(undefined);
          return true;
        }
        const childItem = answer
          ? childStore.upsertAnswer(childItemProps)
          : childStore.upsert(childItemProps);
        const childItemId = childItem[childIdKey];
        if (currentChildItemId === childItemId) {
          return false;
        }
        pointAt(childItemId);
        return true;
      };
      updateChildItemId(item[propertyName], answer);
      const childItemSignal = computed(() =>
        childStore.select(childItemIdSignal.value),
      );
      const childItemFacadeSignal = computed(() => {
        const childItem = childItemSignal.value;
        if (childItem) {
          const childItemCopy = Object.create(
            Object.getPrototypeOf(childItem),
            Object.getOwnPropertyDescriptors(childItem),
          );
          Object.defineProperty(childItemCopy, SYMBOL_OBJECT_SIGNAL, {
            value: childItemSignal,
            writable: false,
            enumerable: false,
            configurable: false,
          });
          return childItemCopy;
        }
        return {
          [SYMBOL_OBJECT_SIGNAL]: childItemSignal,
          valueOf: () => null,
        };
      });
      // Enumerable, as the key is when the row arrived holding it: a copy of
      // the row (persist, keepPageOnScreen, a spread) carries its relations
      // whichever write brought the row in first.
      Object.defineProperty(item, propertyName, {
        enumerable: true,
        get: () => childItemFacadeSignal.value,
        set: updateChildItemId,
      });
      if (cascade) {
        Object.defineProperty(item, childIdSymbol, {
          get: () => childStore.resolveId(childItemIdSignal.peek()),
        });
      }
      debug(
        `setup ${item}.${propertyName} is one "${childResource.name}" (current value: ${childItemSignal.peek()})`,
      );
      return () => {
        childStore.release(childItemIdSignal.peek());
      };
    });

    const createRestActionForOne = (verb, callback, { onActionComplete }) => {
      const applyResultToValue =
        verb === "DELETE"
          ? (itemIdOrItemProps) => {
              const item = store.select(itemIdOrItemProps);
              if (!item) {
                // The server unlinked a parent this page does not hold (a
                // range row let go of, a press before its read landed):
                // nothing here points at the child, nothing to unlink.
                return undefined;
              }
              const childItemId = item[propertyName][childIdKey];
              store.upsert({
                [idKey]: item[idKey],
                [propertyName]: null,
              });
              return childItemId;
            }
          : // GET/PUT contract (see .one() JSDoc): the parent object with the
            // relationship nested inside, or null for no relationship.
            (result) => {
              const item = store.upsertAnswer(result);
              const childItem = item[propertyName];
              return childItem ? childItem[childIdKey] : undefined;
            };
      const throwInvalidResult = createInvalidResultThrower(
        `${name}.${verb}`,
        declarationSite,
      );
      const action = createAction(callback, {
        meta: {
          verb,
          isMany: false,
        },
        name: `${name}.${verb}`,
        // Another params' answer is another owner's.
        inheritData: verb !== "GET",
        resultToValue: (result, action) => {
          if (verb === "DELETE") {
            if (!isProps(result) && !primitiveCanBeId(result)) {
              throwInvalidResult(
                action.name,
                `the "${name}" id, or { ${idKey} } (the item whose "${propertyName}" becomes null)`,
                result,
              );
            }
          } else if (!isItemProps(result)) {
            throwInvalidResult(
              action.name,
              `an object (that will be used to upsert "${name}" resource)`,
              result,
            );
          }
          return applyResultToValue(result);
        },
        valueToData: (childItemId) => childStore.select(childItemId),
        completeSideEffect: onActionComplete,
      });
      if (verb === "GET") {
        markRelationshipRead(action);
      }
      return action;
    };

    return createResource(childName, {
      idKey: childIdKey,
      restCallbacks: {
        GET,
        PUT,
        DELETE,
      },
      store: childStore,
      addItemSetup: childResource.addItemSetup,
      createRestAction: createRestActionForOne,
      params,
      rerunOn: resolveRerunOn(oneRerunOn, rerunOn),
      dependencies: oneDependencies ?? dependencies,
    });
  };

  /**
   * Links a property on each item to an array of items in an independent child store.
   * Items in the array are full entries in the shared child store — if the same item is
   * referenced by several parents, a single update propagates to all of them.
   *
   * Use it when children are first-class entities shared across parents (a game's players,
   * who are users). When the children only exist inside their owner, or when the relation
   * itself carries fields (`seen_at`, `slot`), use `.scopedMany()` instead.
   *
   * Callback return contracts:
   * - GET_MANY → the parent object with the array nested inside:
   *   `async ({ id }) => ({ id, friends: [{ id: 2 }, { id: 3 }] })` — a full-parent
   *   response is absorbed as-is; the array replaces the relationship
   * - GET / POST / PUT / PATCH → the child object; it is upserted into the child store
   *   but does NOT join the parent's array
   * - POST → also `[parentId, child]`: the child is upserted AND appended to the
   *   parent's array, once (putting someone in a group). A POST creates, so an array
   *   never renames there, as it does for GET / PUT / PATCH (`[oldId, props]`)
   * - POST_MANY / PUT_MANY / PATCH_MANY → an array of child objects, upserted only; or
   *   `[parentId, [child, …]]`, which also replaces the parent's array, as GET_MANY's
   *   parent does (a route answering the whole membership). A child is an object, never
   *   an array, so the two cannot be confused
   * - DELETE → `[parentId, childId]`
   * - DELETE_MANY → `[parentId, [childId, childId, …]]`
   *
   * A parent the store does not hold is left alone: its array comes with its next read.
   * Declared on a scoped child, the forms naming the parent throw: a scoped item's id
   * does not say which owner holds it.
   *
   * Returns the relationship resource, itself chainable; its items are the child
   * resource's own, as for `.one()`.
   *
   * @param {string} propertyName - property holding the child array on each parent item
   * @param {Object} childResource - the independent resource created by `resource()`
   * @param {Object} [restCallbacks] - `{ rerunOn, dependencies, GET, GET_MANY, POST, POST_MANY, PUT, PUT_MANY, PATCH, PATCH_MANY, DELETE, DELETE_MANY }`
   * @see docs/resource.md
   */
  stateFacade.many = (propertyName, childResource, manyOptions = {}) => {
    if (import.meta.dev) {
      warnUnknownOptions(
        `${name}.many("${propertyName}")`,
        manyOptions,
        MANY_OPTIONS,
      );
    }
    const {
      rerunOn: manyRerunOn,
      dependencies: manyDependencies,

      GET,
      GET_MANY,
      POST,
      POST_MANY,
      PUT,
      PUT_MANY,
      PATCH,
      PATCH_MANY,
      DELETE,
      DELETE_MANY,
    } = manyOptions;
    const declarationSite = getDeclarationSite();
    if (ownerName) {
      refuseCallbacksNamingScopedItem(
        `${name}.many("${propertyName}")`,
        { GET_MANY, DELETE, DELETE_MANY },
        { name, ownerName, propertyName, declarationSite },
      );
    }
    const childStore = childResource.store;
    const childIdKey = childResource.idKey;
    const childName = `${name}.${propertyName}`;
    // Declared on a scoped child, the answers naming the parent cannot say
    // which owner holds it (see refuseCallbacksNamingScopedItem); which form
    // a callback answers is only known once it has.
    const throwJoinOnScopedItem = (actionName) => {
      throw new TypeError(
        `${actionName} returned [itemId, …]: a "${name}" item exists only inside its "${ownerName}", and its id does not say which "${ownerName}" holds it.
Return the child alone, and "${propertyName}" embedded in what the "${name}" callbacks return.
${name}.many("${propertyName}") source location: ${declarationSite}`,
      );
    };
    addItemSetup((item, answer) => {
      const childItemIdArraySignal = signal([]);
      const updateChildItemIdArrayUnheld = createChildIdArrayUpdater(
        childStore,
        childIdKey,
        childItemIdArraySignal,
      );
      // The children a row points at are held in their store, as `.one()`
      // holds its child: taken before the ones left are let go of, so a
      // child the row still points at is never left unheld.
      const updateChildItemIdArray = (valueArray, answer) => {
        const idArrayBefore = childItemIdArraySignal.peek();
        if (!updateChildItemIdArrayUnheld(valueArray, answer)) {
          return false;
        }
        for (const childItemId of childItemIdArraySignal.peek()) {
          childStore.hold(childItemId);
        }
        for (const childItemId of idArrayBefore) {
          childStore.release(childItemId);
        }
        return true;
      };
      updateChildItemIdArray(item[propertyName], answer);
      const childItemArraySignal = computed(() => {
        const idArray = childItemIdArraySignal.value;
        const arr = childStore.selectAll(idArray);
        Object.defineProperty(arr, SYMBOL_OBJECT_SIGNAL, {
          value: childItemArraySignal,
          writable: false,
          enumerable: false,
          configurable: false,
        });
        return arr;
      });
      Object.defineProperty(item, propertyName, {
        enumerable: true,
        get: () => childItemArraySignal.value,
        set: updateChildItemIdArray,
      });
      if (DEBUG) {
        const childItemArray = childItemArraySignal.peek();
        debug(
          `setup ${item}.${propertyName} is many "${childResource.name}" (current value: ${childItemArray.length ? childItemArray.join(",") : "[]"})`,
        );
      }
      return () => {
        for (const childItemId of childItemIdArraySignal.peek()) {
          childStore.release(childItemId);
        }
      };
    });
    const createRestActionForMany = (
      verb,
      callback,
      { isMany, onActionComplete },
    ) => {
      if (!isMany) {
        return createRestActionAffectingOneItem(verb, callback, {
          onActionComplete,
        });
      }
      return createRestActionAffectingManyItems(verb, callback, {
        onActionComplete,
      });
    };
    const createRestActionAffectingOneItem = (
      verb,
      callback,
      { onActionComplete },
    ) => {
      const applyResultToValue =
        verb === "DELETE"
          ? ([itemId, childItemId]) => {
              const item = store.select(itemId);
              if (!item) {
                // A parent this page does not hold: left alone, as a POST
                // leaves it (see joinParentArray).
                return childItemId;
              }
              const childItemArray = item[propertyName];
              const childItemArrayWithoutThisOne = [];
              let found = false;
              for (const childItemCandidate of childItemArray) {
                if (childItemCandidate[childIdKey] === childItemId) {
                  found = true;
                } else {
                  childItemArrayWithoutThisOne.push(childItemCandidate);
                }
              }
              if (found) {
                store.upsert({
                  [idKey]: item[idKey],
                  [propertyName]: childItemArrayWithoutThisOne,
                });
              }
              return childItemId;
            }
          : verb === "POST"
            ? (childData) => {
                if (!Array.isArray(childData)) {
                  return childStore.upsertAnswer(childData)[childIdKey];
                }
                const [itemId, childProps] = childData;
                const childItem = childStore.upsertAnswer(childProps);
                joinParentArray(itemId, childItem);
                return childItem[childIdKey];
              }
            : (childData) => {
                // an array is [property, value, props] or [oldId, props], used to rename the child id
                const childItem = Array.isArray(childData)
                  ? childStore.upsertAnswer(...childData)
                  : childStore.upsertAnswer(childData);
                return childItem[childIdKey];
              };
      const joinParentArray = (itemId, childItem) => {
        const item = store.select(itemId);
        if (!item) {
          return;
        }
        const childItemArray = item[propertyName];
        const childItemId = childItem[childIdKey];
        for (const childItemCandidate of childItemArray) {
          if (childItemCandidate[childIdKey] === childItemId) {
            return;
          }
        }
        store.upsert({
          [idKey]: item[idKey],
          [propertyName]: [...childItemArray, childItem],
        });
      };
      const throwInvalidResult = createInvalidResultThrower(
        `${name}.${verb}`,
        declarationSite,
      );
      const action = createAction(callback, {
        meta: { verb, isMany: false },
        name: `${name}.${verb}`,
        // Another params' answer is another row.
        inheritData: verb !== "GET",
        resultToValue: (result, action) => {
          if (verb === "DELETE") {
            if (!Array.isArray(result) || result.length !== 2) {
              throwInvalidResult(
                action.name,
                `an array [itemId, childItemId] (that will be used to remove relationship)`,
                result,
              );
            }
          } else if (verb === "POST" && Array.isArray(result)) {
            if (
              result.length !== 2 ||
              !isProps(result[1]) ||
              Array.isArray(result[1])
            ) {
              throwInvalidResult(
                action.name,
                `the child object, or an array [itemId, child] (the child joining the "${propertyName}" of that item)`,
                result,
              );
            }
            if (ownerName) {
              throwJoinOnScopedItem(action.name);
            }
          } else if (!isItemProps(result) && !isRenameAnswer(result)) {
            throwInvalidResult(
              action.name,
              `an object (that will be used to upsert child item), or [oldId, props] / [property, value, props] renaming it`,
              result,
            );
          }
          return applyResultToValue(result);
        },
        valueToData: (childItemId) => childStore.select(childItemId),
        completeSideEffect: onActionComplete,
      });
      if (verb === "GET") {
        markRelationshipRead(action);
      }
      return action;
    };
    const createRestActionAffectingManyItems = (
      verb,
      callback,
      { onActionComplete },
    ) => {
      const applyResultToValue =
        verb === "GET"
          ? (result) => {
              // GET_MANY contract (see .many() JSDoc): the parent object with
              // the child array nested inside; the array replaces the relationship.
              const item = store.upsertAnswer(result);
              const childItemArray = item[propertyName];
              return childItemArray.map((childItem) => childItem[childIdKey]);
            }
          : verb === "DELETE"
            ? ([itemIdOrMutableId, childItemIdOrMutableIdArray]) => {
                const item = store.select(itemIdOrMutableId);
                if (!item) {
                  // A parent this page does not hold: left alone, as a POST
                  // leaves it.
                  return childItemIdOrMutableIdArray.map((value) =>
                    isProps(value) ? value[childIdKey] : value,
                  );
                }
                const childItemArray = item[propertyName];
                const deletedChildItemSet = new Set(
                  childStore.selectAll(childItemIdOrMutableIdArray),
                );
                const deletedChildItemIdArray = [];
                const childItemArrayWithoutThose = [];
                for (const childItemCandidate of childItemArray) {
                  if (deletedChildItemSet.has(childItemCandidate)) {
                    deletedChildItemIdArray.push(
                      childItemCandidate[childIdKey],
                    );
                  } else {
                    childItemArrayWithoutThose.push(childItemCandidate);
                  }
                }
                if (deletedChildItemIdArray.length > 0) {
                  store.upsert({
                    [idKey]: item[idKey],
                    [propertyName]: childItemArrayWithoutThose,
                  });
                }
                return deletedChildItemIdArray;
              }
            : (result) => {
                if (!isParentAnswer(result)) {
                  const childItemArray = childStore.upsertAnswer(result);
                  return childItemArray.map(
                    (childItem) => childItem[childIdKey],
                  );
                }
                const [itemId, childDataArray] = result;
                const childItemArray = childStore.upsertAnswer(childDataArray);
                const item = store.select(itemId);
                if (item) {
                  store.upsert({
                    [idKey]: item[idKey],
                    [propertyName]: childItemArray,
                  });
                }
                return childItemArray.map((childItem) => childItem[childIdKey]);
              };
      const throwInvalidResult = createInvalidResultThrower(
        `${name}.${verb}[many]`,
        declarationSite,
      );
      const action = createAction(callback, {
        meta: { verb, isMany: true },
        name: `${name}.${verb}[many]`,
        // A list standing in for the next one beats a skeleton. A screen where
        // the previous owner's list would be false says so on its binding.
        inheritData: true,
        resultToValue: (result, action) => {
          if (verb === "GET") {
            if (!isItemProps(result)) {
              throwInvalidResult(
                action.name,
                `an object (that will be used to upsert "${name}" resource with many relationships)`,
                result,
              );
            }
          } else if (verb === "DELETE") {
            if (
              !Array.isArray(result) ||
              result.length !== 2 ||
              !Array.isArray(result[1])
            ) {
              throwInvalidResult(
                action.name,
                `an array [itemId, childItemIdArray] (that will be used to remove relationships)`,
                result,
              );
            }
          } else if (!Array.isArray(result)) {
            throwInvalidResult(
              action.name,
              `an array of objects (that will be used to upsert child items), or [itemId, childArray] (replacing the "${propertyName}" of that item)`,
              result,
            );
          } else if (ownerName && isParentAnswer(result)) {
            throwJoinOnScopedItem(action.name);
          }
          return applyResultToValue(result);
        },
        // Before the first answer there is no id array; the data is then
        // undefined so a screen can tell "not asked yet" from "answered: none".
        valueToData: (childItemIdArray) =>
          childItemIdArray === undefined
            ? undefined
            : childStore.selectAll(childItemIdArray),
        completeSideEffect: onActionComplete,
      });
      if (verb === "GET") {
        markRelationshipRead(action);
      }
      return action;
    };

    return createResource(childName, {
      idKey: childIdKey,
      restCallbacks: {
        GET,
        GET_MANY,
        POST,
        POST_MANY,
        PUT,
        PUT_MANY,
        PATCH,
        PATCH_MANY,
        DELETE,
        DELETE_MANY,
      },
      store: childStore,
      addItemSetup: childResource.addItemSetup,
      createRestAction: createRestActionForMany,
      params,
      rerunOn: resolveRerunOn(manyRerunOn, rerunOn),
      dependencies: manyDependencies ?? dependencies,
    });
  };

  /**
   * Attaches a single private sub-object to each item. The child has no identity outside
   * its owner and is not shared across items; each owner gets its own private signal.
   *
   * Use it for a sub-resource the backend exposes under the parent (`/users/:id/profile`)
   * whose content is meaningless without that parent.
   *
   * All callbacks must return `[ownerId, props | null]`:
   * - `GET:    async ({ id }) => [id, { bio: "Hello", avatar: "alice.png" }]`
   * - `PATCH:  async ({ id, bio }) => [id, { bio, avatar: "alice.png" }]`
   * - `DELETE: async ({ id }) => [id, null]`
   *
   * `ownerId` may also be `{ [uniqueKey]: value }` when the owner is known by an alternate key.
   * The property is `undefined` until an answer speaks for the owner (its row, or a
   * callback), `null` when that answer holds none; setting it to `null` clears it, and the
   * next child starts from what it receives alone. An owner answer embedding the property
   * is the whole child (a field it lacks becomes `undefined`); a callback's answer, or an
   * app write through the owner, merges into it. A changed child is a new object.
   * Mutations apply directly to the owner's signal, so the parent GET is never rerun; an
   * owner the store does not hold yet is left alone, its child comes with its next read.
   * An action's data is that child, read on its owner (`user.profile`): it follows every
   * later write, as another relation's data follows the store.
   *
   * Returns the child relationship resource, itself chainable:
   * `USER_PROFILE.one("theme", THEME)` adds a reactive `.theme` property on each profile,
   * fed by what this resource's callbacks embed (`[id, { bio, theme: { id: 3 } }]`). A
   * profile exists only inside its user, so the chained relation declares none of the
   * callbacks whose result names a profile (`.one()` GET/PUT/DELETE, `.many()`
   * GET_MANY/DELETE/DELETE_MANY, any `.scopedOne()`/`.scopedMany()` callback): such a
   * result cannot say which user holds it, and the declaration throws.
   *
   * Writes named in `writes` take the root's rules (see `resource()`): one action each
   * under its name, answering `[ownerId, props | null]` as its `verb` does.
   *
   * @param {string} propertyName - property holding the sub-object on each owner item
   * @param {Object} [restCallbacks] - `{ idKey, rerunOn, dependencies, writes, GET, POST, PUT, PATCH, DELETE }`
   * @see docs/resource.md
   */
  stateFacade.scopedOne = (propertyName, scopedOneOptions = {}) => {
    const relationLabel = `${name}.scopedOne("${propertyName}")`;
    if (import.meta.dev) {
      warnUnknownOptions(relationLabel, scopedOneOptions, SCOPED_ONE_OPTIONS);
    }
    const {
      idKey: childIdKey = "id",
      rerunOn: scopedOneRerunOn,
      dependencies: scopedOneDependencies,
      writes: scopedOneWrites,

      GET,
      POST,
      PUT,
      PATCH,
      DELETE,
    } = scopedOneOptions;
    const declarationSite = getDeclarationSite();
    if (ownerName) {
      refuseCallbacksNamingScopedItem(
        relationLabel,
        { GET, POST, PUT, PATCH, DELETE, ...scopedOneWrites },
        { name, ownerName, propertyName, declarationSite },
      );
    }
    const childName = `${name}.${propertyName}`;

    // Callbacks added by chained .one()/.many() on the child resource,
    // applied to each child object as it is created.
    const childSetupCallbackSet = new Set();
    const childAddItemSetup = (callback) => childSetupCallbackSet.add(callback);
    const scopedChildMap = new Map(); // ownerId → { applyProps, showOptimistic }
    addItemSetup((ownerItem, answer) => {
      const ownerId = ownerItem[idKey];
      // The child held: `undefined` until something answers for this owner,
      // `null` once an answer says it holds none — a screen tells « not read
      // yet » from « nothing » as it does with an action's data.
      const childSignal = signal(undefined);
      // What the writes still out show on it (see showOptimistic below).
      let optimisticFields = null;
      // Returns whether the child changed — what the store asks a relation
      // (see assign in array_signal_store.js). `answer`: the props come from
      // an answer, and a value equal in depth to the one held is no change
      // (see upsertAnswer). `whole`: the props are the whole child (see
      // toWholeScopedChild), merged into it otherwise. `shown`: they are what
      // the writes out show, or give back.
      const applyProps = (props, { answer, whole, shown }) => {
        if (props === undefined) {
          return false;
        }
        const childItem = childSignal.peek();
        if (props === null) {
          if (childItem === null) {
            return false;
          }
          // The owner holds none: the child leaves, letting go of what its
          // relations hold, and the next one starts from its own props alone,
          // as a row created again after a delete does.
          if (childItem) {
            leaveItem(childItem);
          }
          if (optimisticFields) {
            optimisticFields.forget();
          }
          childSignal.value = null;
          return true;
        }
        if (!childItem) {
          const newChildItem = {};
          Object.assign(newChildItem, props);
          setUpItem(newChildItem, childSetupCallbackSet, answer);
          childSignal.value = newChildItem;
          return true;
        }
        // A changed child is another object, as a changed row is in the store
        // (assign in array_signal_store.js): a component handed the child as
        // a prop receives a new value, and renders. A copy of the descriptors
        // carries the getters/setters of the relations chained on it, and its
        // leave callbacks.
        const nextChildItem = Object.create(
          Object.getPrototypeOf(childItem),
          Object.getOwnPropertyDescriptors(childItem),
        );
        let propsToApply = whole ? toWholeScopedChild(childItem, props) : props;
        if (optimisticFields && !shown) {
          propsToApply = optimisticFields.receive(propsToApply, answer);
        }
        let changed = false;
        // Reactive setters (from chained .one() etc.) fire, and say whether
        // their relation changed.
        for (const [key, value] of Object.entries(propsToApply)) {
          const descriptor = Object.getOwnPropertyDescriptor(
            nextChildItem,
            key,
          );
          if (descriptor && descriptor.set) {
            if (descriptor.set.call(nextChildItem, value, answer)) {
              changed = true;
            }
            continue;
          }
          const held = nextChildItem[key];
          if (held === value) {
            continue;
          }
          if (answer && compareTwoJsValues(held, value)) {
            continue;
          }
          nextChildItem[key] = value;
          changed = true;
        }
        if (!changed) {
          return false;
        }
        childSignal.value = nextChildItem;
        return true;
      };
      // What the owner's row brings: in an answer, the whole child, as its
      // collection is to a scopedMany child; written by the app, the part it
      // sets, merged as a write of a row is.
      const applyOwnerProps = (props, answer) =>
        applyProps(props, { answer, whole: answer });
      // On a child held only: the fields a write changes do not make one.
      const showOptimistic = (props, write) => {
        const childItem = childSignal.peek();
        if (!childItem) {
          return;
        }
        if (!optimisticFields) {
          optimisticFields = createOptimisticFields((propsToShow) => {
            applyProps(propsToShow, { answer: true, shown: true });
          });
        }
        optimisticFields.show(
          write,
          pickOptimisticProps(props, childItem, { idKey: childIdKey, write }),
          childItem,
        );
      };
      const scopedChild = { applyProps, showOptimistic };
      if (!ownerName) {
        // Declared on a scoped child, an owner id is only unique inside its
        // own owner and no callback addresses it (see
        // refuseCallbacksNamingScopedItem): nothing is looked up by it.
        scopedChildMap.set(ownerId, scopedChild);
      }

      applyOwnerProps(ownerItem[propertyName], answer);

      Object.defineProperty(ownerItem, propertyName, {
        enumerable: true,
        get: () => childSignal.value,
        set: applyOwnerProps,
      });
      // The child lives inside its owner: it leaves with it, and a write for
      // that owner id finds no child to update, as for an owner not loaded.
      return () => {
        if (scopedChildMap.get(ownerId) === scopedChild) {
          scopedChildMap.delete(ownerId);
        }
        const childItem = childSignal.peek();
        if (childItem) {
          leaveItem(childItem);
        }
      };
    });
    const createRestActionForScopedOne = (
      verb,
      callback,
      { onActionComplete, writeName, writeRerunOn },
    ) => {
      const childActionName = `${childName}.${writeName || verb}`;
      const action = createAction(callback, {
        name: childActionName,
        meta: writeName
          ? { verb, isMany: false, writeName, writeRerunOn }
          : { verb, isMany: false },
        // Another params' answer is another owner's.
        inheritData: verb !== "GET",
        resultToValue: settlingWrite((result) => {
          if (!Array.isArray(result) || result.length !== 2) {
            throw new TypeError(
              `${childActionName} callback must return [ownerId, props], received ${result}`,
            );
          }
          const [rawOwnerId, props] = result;
          const ownerId = resolveOwnerId(
            rawOwnerId,
            store,
            idKey,
            uniqueKeys,
            childActionName,
          );
          // An owner the store does not hold yet is left alone, as `.many()`
          // leaves a parent: the server wrote, and the owner's next read
          // brings its child.
          // Merged: a write may answer only the part it wrote, and the child
          // keeps the rest.
          const scopedChild = scopedChildMap.get(ownerId);
          if (scopedChild) {
            scopedChild.applyProps(props, { answer: true });
          }
          return [ownerId, props];
        }),
        // The owner's child, read where it lives — the owner's row, which
        // every later write of this relation updates — as every other
        // relation's data is the store's item. The answer's props stand in
        // for an owner the store does not hold.
        valueToData: (value) => {
          if (value === undefined) {
            return undefined;
          }
          const [ownerId, props] = value;
          const owner = store.select(ownerId);
          return owner ? owner[propertyName] : props;
        },
        completeSideEffect: onActionComplete,
      });
      if (verb === "GET") {
        markRelationshipRead(action);
      }
      return action;
    };

    const showOptimisticForScopedOne = (expected, write) => {
      if (
        !Array.isArray(expected) ||
        expected.length !== 2 ||
        !isItemProps(expected[1])
      ) {
        throwInvalidOptimistic(write, "[ownerId, props]", expected);
      }
      const [rawOwnerId, props] = expected;
      const ownerId = resolveOwnerId(
        rawOwnerId,
        store,
        idKey,
        uniqueKeys,
        write.name,
      );
      const scopedChild = scopedChildMap.get(ownerId);
      if (scopedChild) {
        scopedChild.showOptimistic(props, write);
      }
    };

    return createResource(childName, {
      idKey: childIdKey,
      restCallbacks: {
        GET,
        POST,
        PUT,
        PATCH,
        DELETE,
      },
      store,
      addItemSetup: childAddItemSetup,
      createRestAction: createRestActionForScopedOne,
      showOptimistic: showOptimisticForScopedOne,
      params,
      rerunOn: resolveRerunOn(scopedOneRerunOn, rerunOn),
      dependencies: scopedOneDependencies ?? dependencies,
      writes: scopedOneWrites,
      namedWriteVerbs: NAMED_WRITE_VERBS_OF_SCOPED_ONE,
      ownerName: name,
    });
  };

  /**
   * Attaches a private ordered collection of sub-objects to each item. The child objects
   * have no identity outside their owner — two owners can hold items with the same id that
   * are completely independent. Each owner gets its own private arraySignalStore.
   *
   * This is the shape for a backend sub-route (`/games/:id/candidates`,
   * `…/candidates/:userId/accept`) and for a relation carrying its own fields
   * (`candidate_since`, `seen_at`): those fields belong to the pair, not to a shared child
   * store where they would corrupt the entity for every other reader.
   *
   * All callbacks must return `[ownerId, ...rest]`:
   * - `GET_MANY: async ({ id }) => [id, [{ name: "id", type: "int" }, …]]` — replaces the collection
   * - `POST:     async ({ id, name, type }) => [id, { name, type }]`
   * - `PUT:      async ({ id, oldName, name, type }) => [id, oldName, { name, type }]` (id rename)
   * - `DELETE:   async ({ id, name }) => [id, name]`
   * - `*_MANY:   [ownerId, itemArray]` — any plural verb replaces the whole collection,
   *   which is how a backend answering a sub-route with the refreshed parent is absorbed
   *
   * `ownerId` may also be `{ [uniqueKey]: value }` when the owner is known by an alternate key.
   * The owner's property is `undefined` until its row carries it or a `*_MANY` answers for
   * it, and `[]` when that answer holds none: a row from a list that does not embed it is
   * « not read yet », never « nothing ».
   * A singular POST upserts the child but does not append it to the collection; ordering is
   * the backend's, so the owner's GET is rerun instead (only when its last response embedded
   * `propertyName`), and the child's own GET_MANY reruns per its `rerunOn`. A `*_MANY`
   * answer is the collection: the owner's GET is not rerun.
   *
   * What the collection arrives in — a `*_MANY` answer, an owner answer embedding
   * `propertyName` — sets each child to what it received: a field the held child has and
   * the answer lacks becomes `undefined` (a seat changing hands keeps nothing of whoever sat
   * there), a relation chained on the child is left alone. A singular answer
   * (`[ownerId, props]`) merges into the child, as it may carry a part of it.
   *
   * A sub-collection with several writes (add, move, remove a seat) names them in
   * `writes`, with the root's rules (see `resource()`): one action each under its name,
   * answered as its `verb` is — the plural verbs included, so a write whose route answers
   * the whole owner returns `[ownerId, items]` and replaces the collection without
   * rerunning anything:
   * `writes: { add: { verb: "POST_MANY", callback: async (body) => [ownerId, items] } }`.
   * The `optimistic` of one returns `[ownerId, props]`, or for a plural verb
   * `[ownerId, items]` where an id stands for the child held: a reorder is
   * `optimistic: ({ id, ids }) => [id, ids]`.
   *
   * Returns the child relationship resource, itself chainable:
   * `TABLE_COLUMNS.one("dataType", DATA_TYPE)` adds a reactive `.dataType` property on each column,
   * fed by what this resource's callbacks embed (`[id, [{ name, dataType: { id: 2 } }]]`). A
   * column exists only inside its table — two tables can each have an `email` — so the chained
   * relation declares none of the callbacks whose result names a column (`.one()`
   * GET/PUT/DELETE, `.many()` GET_MANY/DELETE/DELETE_MANY, any `.scopedOne()`/`.scopedMany()`
   * callback): such a result cannot say which table holds it, and the declaration throws.
   * A `.scopedMany()` chained on it keeps one collection per column: `users.email` and
   * `admins.email` never share one.
   *
   * @param {string} propertyName - property holding the collection on each owner item
   * @param {Object} [restCallbacks] - `{ idKey, rerunOn, dependencies, writes, GET, GET_MANY, POST, POST_MANY, PUT, PUT_MANY, PATCH, PATCH_MANY, DELETE, DELETE_MANY }`
   * @see docs/resource.md
   */
  stateFacade.scopedMany = (propertyName, scopedManyOptions = {}) => {
    const relationLabel = `${name}.scopedMany("${propertyName}")`;
    if (import.meta.dev) {
      warnUnknownOptions(relationLabel, scopedManyOptions, SCOPED_MANY_OPTIONS);
    }
    const {
      idKey: childIdKey = "id",
      rerunOn: scopedManyRerunOn,
      dependencies: scopedManyDependencies,
      writes: scopedManyWrites,

      GET,
      GET_MANY,
      POST,
      POST_MANY,
      PUT,
      PUT_MANY,
      PATCH,
      PATCH_MANY,
      DELETE,
      DELETE_MANY,
    } = scopedManyOptions;
    const declarationSite = getDeclarationSite();
    if (ownerName) {
      refuseCallbacksNamingScopedItem(
        relationLabel,
        {
          GET,
          GET_MANY,
          POST,
          POST_MANY,
          PUT,
          PUT_MANY,
          PATCH,
          PATCH_MANY,
          DELETE,
          DELETE_MANY,
          ...scopedManyWrites,
        },
        { name, ownerName, propertyName, declarationSite },
      );
    }
    const childName = `${name}.${propertyName}`;

    // Callbacks added by chained .one()/.many() on the child resource,
    // applied to each child item created in a per-owner store.
    const childSetupCallbackSet = new Set();
    const childAddItemSetup = (callback) => childSetupCallbackSet.add(callback);
    // ownerKey (id or any uniqueKey value) → { childStore, idArraySignal }
    // One owner can be registered under several keys, all pointing to the same scope.
    const scopeMap = new Map();
    // Bumped when an owner key gets its scope: what a reader waiting for the
    // store of an owner not loaded yet follows (syncOwnedResourceToSignals),
    // rather than every write of the owners' store.
    const scopesVersionSignal = signal(0);
    const registerScope = (ownerKey, scope) => {
      if (scopeMap.get(ownerKey) === scope) {
        return;
      }
      scopeMap.set(ownerKey, scope);
      scope.ownerKeySet.add(ownerKey);
      scopesVersionSignal.value = scopesVersionSignal.peek() + 1;
    };
    // A deleted owner takes its scope with it: the keys it was found under
    // stop naming it — a table dropped and created again under the same name
    // starts on nothing of the old one — and its children leave, letting go
    // of what their own relations hold. Deleted, not let go of by the range
    // sweep: a read of the children (its columns, on the page still showing
    // them) would go blank under a row the list just let go.
    const releaseScope = (scope) => {
      if (scope.released) {
        return;
      }
      scope.released = true;
      for (const ownerKey of scope.ownerKeySet) {
        if (scopeMap.get(ownerKey) === scope) {
          scopeMap.delete(ownerKey);
        }
      }
      scope.ownerKeySet.clear();
      scopesVersionSignal.value = scopesVersionSignal.peek() + 1;
      for (const childItem of scope.childStore.arraySignal.peek()) {
        leaveItem(childItem);
      }
    };
    if (!ownerName) {
      store.observeRemovals((removedOwnerArray) => {
        for (const owner of removedOwnerArray) {
          const ownerId = owner[idKey];
          const scope = scopeMap.get(ownerId);
          if (scope && scope.ownerId === ownerId) {
            releaseScope(scope);
          }
        }
      });
    }
    // A read of the children counts on its owner's scope while its answer
    // names it. The range sweep letting the owner row go then leaves the
    // scope to that read — still showing the children — and the scope goes
    // with the last such read: let go of by a newer answer, a reset, or the
    // read itself being collected.
    const stopReadingScope = (scope) => {
      scope.readerCount--;
      if (scope.readerCount === 0 && scope.ownerLeft) {
        releaseScope(scope);
      }
    };
    const scopeReaderFinalization = new FinalizationRegistry(stopReadingScope);
    const readScopeNamedBy = (readAction) => {
      const value = readAction.valueSignal.peek();
      if (!value) {
        return undefined;
      }
      const scope = scopeMap.get(value[0]);
      if (!scope) {
        return undefined;
      }
      scope.readerCount++;
      const token = {};
      scopeReaderFinalization.register(readAction, scope, token);
      return () => {
        scopeReaderFinalization.unregister(token);
        stopReadingScope(scope);
      };
    };
    const createScope = (ownerKey) => {
      // Keeps every child it is given (no `letsGoOfRows`): the scope stays
      // with its owner key, and the owner's collection is what holds them.
      const childStore = arraySignalStore([], childIdKey, {
        name: `${childName}#${ownerKey} store`,
        createItem: (props, answer) => {
          const childItem = {};
          Object.assign(childItem, props);
          setUpItem(childItem, childSetupCallbackSet, answer);
          return childItem;
        },
        leaveItem,
      });
      return {
        childStore,
        // The collection: `undefined` until something answers for this owner
        // — its row carrying the property, or a plural callback — and `[]`
        // once an answer says it holds none, as scopedOne tells « not read
        // yet » from « nothing ».
        idArraySignal: signal(undefined),
        // What the writes still out show as the collection, under `ids` (see
        // showOptimisticForScopedMany). A child dropped meanwhile may still be
        // named there: its store no longer has it, and nothing is drawn for it.
        optimisticFields: null,
        // The owner row it belongs to, once one has taken it (see
        // addItemSetup): undefined for children read by a key before their
        // owner arrived.
        ownerId: undefined,
        ownerKeySet: new Set(),
        // The reads whose answer names it (see readScopeNamedBy), and whether
        // its owner row left the store meanwhile.
        readerCount: 0,
        ownerLeft: false,
        released: false,
      };
    };
    addItemSetup((item, answer) => {
      const ownerId = item[idKey];
      let scope;
      if (ownerName) {
        // The owner is itself a scoped child: its id is only unique inside its
        // own owner, so the scope is the item's alone, never looked up by id
        // (no callback addresses it, see refuseCallbacksNamingScopedItem).
        scope = createScope(ownerId);
      } else {
        // Reuse an existing scope if one was already created under a uniqueKey
        // value (e.g. rows were fetched by tablename before the full table was loaded).
        // Not one another owner took: a table created again under the name of
        // one dropped meanwhile is another table, and the old one's columns
        // are not its own.
        scope = scopeMap.get(ownerId);
        if (!scope) {
          for (const uniqueKey of uniqueKeys) {
            const uniqueKeyValue = item[uniqueKey];
            if (uniqueKeyValue === undefined) {
              continue;
            }
            const scopeUnderKey = scopeMap.get(uniqueKeyValue);
            if (
              scopeUnderKey &&
              (scopeUnderKey.ownerId === undefined ||
                scopeUnderKey.ownerId === ownerId)
            ) {
              scope = scopeUnderKey;
              break;
            }
          }
        }
        if (!scope) {
          scope = createScope(ownerId);
        }
        scope.ownerId = ownerId;
        scope.ownerLeft = false;
        // Register the scope under the id and every uniqueKey value so that
        // resolveOwnerId can address it whichever key a callback returns.
        registerScope(ownerId, scope);
        for (const uniqueKey of uniqueKeys) {
          const uniqueKeyValue = item[uniqueKey];
          if (uniqueKeyValue !== undefined) {
            registerScope(uniqueKeyValue, scope);
          }
        }
      }

      const { childStore, idArraySignal } = scope;
      const updateChildItemIdArray = createChildIdArrayUpdater(
        childStore,
        childIdKey,
        idArraySignal,
        {
          wholeChildren: true,
          receiveIdArray: (idArray, answer) =>
            receiveCollection(scope, idArray, answer),
        },
      );
      // `undefined` says nothing, as for scopedOne: a row that does not carry
      // the property (a list row, a POST that does not embed it) leaves the
      // collection of a reused scope untouched — children may have been
      // fetched by uniqueKey before the parent was loaded — and so does a copy
      // of a row taken before anything was read, written back.
      const applyOwnerCollection = (value, answer) => {
        if (value === undefined) {
          return false;
        }
        return updateChildItemIdArray(value, answer);
      };
      applyOwnerCollection(item[propertyName], answer);

      const childItemArraySignal = computed(() => {
        const idArray = idArraySignal.value;
        if (idArray === undefined) {
          return undefined;
        }
        const childItemArray = childStore.selectAll(idArray);
        Object.defineProperty(childItemArray, SYMBOL_OBJECT_SIGNAL, {
          value: childItemArraySignal,
          writable: false,
          enumerable: false,
          configurable: false,
        });
        return childItemArray;
      });

      Object.defineProperty(item, propertyName, {
        enumerable: true,
        get: () => childItemArraySignal.value,
        set: applyOwnerCollection,
      });
      if (ownerName) {
        // The item's own scope, named by no key and read by no one but it.
        return () => {
          releaseScope(scope);
        };
      }
      // The owner row leaves the store: deleted (its scope is released at
      // once, see the removal observer above), or let go of by the range
      // sweep — then its scope stays for as long as a read of the children
      // names it (see readScopeNamedBy), and goes with the last one.
      return () => {
        if (scope.ownerId !== ownerId) {
          return;
        }
        if (scope.readerCount > 0) {
          scope.ownerLeft = true;
          return;
        }
        releaseScope(scope);
      };
    });
    // The collection to hold when `idArray` arrives: the one a write still out
    // shows, if any.
    const receiveCollection = (scope, idArray, answer) => {
      if (!scope.optimisticFields) {
        return idArray;
      }
      return scope.optimisticFields.receive({ ids: idArray }, answer).ids;
    };
    const showOptimisticForScopedMany = (expected, write, { isMany }) => {
      if (
        !Array.isArray(expected) ||
        expected.length !== 2 ||
        !(isMany ? Array.isArray(expected[1]) : isItemProps(expected[1]))
      ) {
        throwInvalidOptimistic(
          write,
          isMany ? "[ownerId, items or ids]" : "[ownerId, props]",
          expected,
        );
      }
      const [rawOwnerId, propsOrCollection] = expected;
      const ownerId = resolveOwnerId(
        rawOwnerId,
        store,
        idKey,
        uniqueKeys,
        write.name,
      );
      const scope = scopeMap.get(ownerId);
      if (!scope) {
        return;
      }
      const { childStore, idArraySignal } = scope;
      if (!isMany) {
        childStore.showOptimistic(propsOrCollection, write);
        return;
      }
      const idArray = [];
      for (const entry of propsOrCollection) {
        const childItem = isItemProps(entry)
          ? childStore.showOptimistic(entry, write)
          : childStore.select(entry);
        if (childItem) {
          idArray.push(childItem[childIdKey]);
        }
      }
      const idArrayHeld = idArraySignal.peek();
      if (idArrayHeld === undefined) {
        return;
      }
      if (!scope.optimisticFields) {
        scope.optimisticFields = createOptimisticFields(({ ids }) => {
          idArraySignal.value = ids;
        });
      }
      scope.optimisticFields.show(
        write,
        { ids: idArray },
        { ids: idArrayHeld },
      );
    };
    const createRestActionForScopedMany = (
      verb,
      callback,
      { isMany, onActionComplete, writeName, writeRerunOn },
    ) => {
      const childActionName = `${childName}.${writeName || verb}`;
      const throwInvalidResult = createInvalidResultThrower(
        relationLabel,
        declarationSite,
      );
      const action = createAction(callback, {
        name: childActionName,
        meta: writeName
          ? { verb, isMany, writeName, writeRerunOn }
          : { verb, isMany },
        // One item: another params' answer is another row. A list standing in
        // for the next one beats a skeleton, and a screen where the previous
        // owner's list would be false says so on its binding.
        inheritData: isMany || verb !== "GET",
        resultToValue: settlingWrite((result) => {
          if (!Array.isArray(result) || result.length < 2) {
            throwInvalidResult(
              childActionName,
              `an array [ownerId, ...]`,
              result,
            );
          }
          // A plural verb's answer is the owner's whole collection. Anything
          // else — the owner itself, an object around the items — fails further
          // down, in a message that names neither the action nor its callback.
          if (isMany && !Array.isArray(result[1])) {
            throwInvalidResult(
              childActionName,
              `an array [ownerId, items[]] (the whole "${propertyName}" of that owner)`,
              `[${result[0]}, ${describeEntry(result[1])}]`,
            );
          }
          const [rawOwnerId, ...rest] = result;
          const ownerId = resolveOwnerId(
            rawOwnerId,
            store,
            idKey,
            uniqueKeys,
            childActionName,
          );
          // Owner not in store yet: create the scope so actions can run before
          // the parent item has been loaded (e.g. rows fetched before their table).
          let scope = scopeMap.get(ownerId);
          if (!scope) {
            scope = createScope(ownerId);
            registerScope(ownerId, scope);
          }
          const { childStore, idArraySignal } = scope;

          if (verb === "DELETE") {
            // The collection may still name a child by an id it was renamed
            // away from: read through the store, as its rows are. A collection
            // nothing has read yet stays unread: the child leaves the store.
            const collection = idArraySignal.peek();
            if (isMany) {
              const idArray = childStore.drop(rest[0]);
              const toRemoveSet = new Set(idArray);
              if (collection) {
                idArraySignal.value = collection.filter(
                  (id) => !toRemoveSet.has(childStore.resolveId(id)),
                );
              }
              return [ownerId, idArray];
            }
            const childId = childStore.drop(rest[0]);
            if (collection) {
              idArraySignal.value = collection.filter(
                (id) => childStore.resolveId(id) !== childId,
              );
            }
            return [ownerId, childId];
          }

          if (isMany) {
            // GET_MANY, POST_MANY, PUT_MANY etc: rest[0] is the array of items,
            // and it replaces the whole collection, each child included.
            const itemArray = childStore.upsertAnswer(
              rest[0].map((childProps) =>
                isProps(childProps)
                  ? toWholeScopedChildInStore(
                      childStore,
                      childIdKey,
                      childProps,
                    )
                  : childProps,
              ),
            );
            const idArray = itemArray.map((childItem) => childItem[childIdKey]);
            idArraySignal.value = receiveCollection(scope, idArray, true);
            return [ownerId, idArray];
          }

          // GET, POST, PUT, PATCH: rest may be [props] or [oldId, props] for renames
          const childItem =
            rest.length > 1
              ? childStore.upsertAnswer(...rest)
              : childStore.upsertAnswer(rest[0]);
          return [ownerId, childItem[childIdKey]];
        }),
        valueToData: (value) => {
          if (!value) {
            return undefined;
          }
          // A value is produced by resultToValue above, which creates the
          // owner's scope when it is missing; a deleted owner took it away
          // (see releaseScope), and its children with it.
          const [ownerId, idOrIdArray] = value;
          const scope = scopeMap.get(ownerId);
          if (!scope) {
            return isMany ? [] : undefined;
          }
          const { childStore } = scope;
          if (isMany) {
            return childStore.selectAll(idOrIdArray);
          }
          return childStore.select(idOrIdArray);
        },
        completeSideEffect:
          verb === "GET"
            ? (completedAction) => {
                onActionComplete(completedAction);
                return readScopeNamedBy(completedAction);
              }
            : onActionComplete,
      });
      if (verb === "GET") {
        markRelationshipRead(action);
      }
      return action;
    };

    const childResource = createResource(childName, {
      idKey: childIdKey,
      restCallbacks: {
        GET,
        GET_MANY,
        POST,
        POST_MANY,
        PUT,
        PUT_MANY,
        PATCH,
        PATCH_MANY,
        DELETE,
        DELETE_MANY,
      },
      store,
      addItemSetup: childAddItemSetup,
      createRestAction: createRestActionForScopedMany,
      showOptimistic: showOptimisticForScopedMany,
      params,
      rerunOn: resolveRerunOn(scopedManyRerunOn, rerunOn),
      dependencies: scopedManyDependencies ?? dependencies,
      writes: scopedManyWrites,
      ownerName: name,
      // Declared on a scoped child, the scopes are kept per item and never
      // registered by id (see addItemSetup above): there is no owner key to
      // find one by.
      getChildStore: ownerName
        ? undefined
        : (ownerKey) => scopeMap.get(ownerKey)?.childStore,
      childStoresVersionSignal: ownerName ? undefined : scopesVersionSignal,
      // scopedOne needs no such dependency: its mutation result carries the
      // updated object directly.
      ownerDependency: { owner: stateFacade, propertyName },
    });
    return childResource;
  };

  // expose one action (or range reader) per provided rest callback
  for (const [restCallbackKey, restCallback] of Object.entries(restCallbacks)) {
    if (!restCallback) {
      continue;
    }
    if (restCallbackKey === "GET_RANGE") {
      // A range is read, never kept: no action, nothing to rerun — only a
      // signal saying the slices anyone holds are out of date
      // (see resource_range_reader.js).
      stateFacade.GET_RANGE = createRangeReader(
        `${name}.GET_RANGE`,
        readLazyDependenciesFirst(applyNetworkPolicyToRangeReads(restCallback)),
        { store, params },
      );
      resourceLifecycleManager.registerRangeReader(
        stateFacade,
        stateFacade.GET_RANGE,
      );
      continue;
    }
    const isMany = restCallbackKey.endsWith("_MANY");
    const verb = isMany
      ? restCallbackKey.replace("_MANY", "")
      : restCallbackKey;
    const restCallbackUnderPolicy = readLazyDependenciesFirst(
      applyNetworkPolicy(restCallback, {
        verb,
        isMany,
        findItemInStore,
      }),
    );
    let restAction = createRestAction(verb, restCallbackUnderPolicy, {
      isMany,
      onActionComplete,
    });
    if (params) {
      restAction = restAction.bindParams(params);
    }
    stateFacade[restCallbackKey] = restAction;
    resourceLifecycleManager.registerAction(stateFacade, restAction);
  }

  // expose one action per write named in `writes`
  if (writes) {
    const membersExposed = Object.keys(stateFacade).filter(
      (key) => !VERB_KEYS.includes(key),
    );
    for (const [writeName, write] of Object.entries(writes)) {
      assertWriteCanBeNamed(
        name,
        writeName,
        write,
        membersExposed,
        namedWriteVerbs,
      );
      const {
        verb: writeVerb,
        callback,
        rerunOn: writeRerunOn,
        optimistic,
      } = write;
      const isMany = writeVerb.endsWith("_MANY");
      const verb = isMany ? writeVerb.replace("_MANY", "") : writeVerb;
      const writeCallback = optimistic
        ? showBeforeAnswer(callback, {
            name: `${name}.${writeName}`,
            optimistic,
            show: (expected, optimisticWrite) =>
              showOptimistic(expected, optimisticWrite, { isMany }),
          })
        : callback;
      let writeAction = createRestAction(
        verb,
        readLazyDependenciesFirst(
          applyNetworkPolicy(writeCallback, { verb, isMany }),
        ),
        {
          isMany,
          onActionComplete,
          writeName,
          writeRerunOn,
        },
      );
      if (params) {
        writeAction = writeAction.bindParams(params);
      }
      stateFacade[writeName] = writeAction;
      resourceLifecycleManager.registerAction(stateFacade, writeAction);
    }
  }

  return stateFacade;
};

const createRestActionFactoryForRoot = (
  name,
  {
    idKey,
    store, // see array_signal_store.js
    findItemForGet,
    persistence,
    declarationSite,
    keep = {},
  },
) => {
  const createActionForRoot = (
    verb,
    restCallback,
    { isMany, onActionComplete, writeName, writeRerunOn },
  ) => {
    if (!isMany) {
      return createActionAffectingOneItem(verb, restCallback, {
        onActionComplete,
        writeName,
        writeRerunOn,
      });
    }
    return createActionAffectingManyItems(verb, restCallback, {
      onActionComplete,
      writeName,
      writeRerunOn,
    });
  };
  const createActionAffectingOneItem = (
    verb,
    callback,
    { onActionComplete, writeName, writeRerunOn },
  ) => {
    // A write named in `writes` answers as its verb does, under its own name.
    const actionName = writeName ? `${name}.${writeName}` : `${name}.${verb}`;
    const applyResultToValue =
      verb === "DELETE"
        ? (itemIdOrItemProps) => store.drop(itemIdOrItemProps)
        : (result) => {
            // An array result is a rename (see isRenameAnswer):
            // store.upsert("name", "currentName", { name: "newName" })
            const item = Array.isArray(result)
              ? store.upsertAnswer(...result)
              : store.upsertAnswer(result);
            return item[idKey];
          };
    const throwInvalidResult = createInvalidResultThrower(
      actionName,
      declarationSite,
    );
    const action = createAction(callback, {
      name: actionName,
      meta: writeName
        ? { verb, isMany: false, writeName, writeRerunOn }
        : { verb, isMany: false },
      resultToValue: settlingWrite((result, action) => {
        if (verb === "DELETE") {
          if (!isProps(result) && !primitiveCanBeId(result)) {
            throwInvalidResult(
              action.name,
              `an object (that will be used to drop "${name}" resource)`,
              result,
            );
          }
          return applyResultToValue(result);
        }
        const renames = isRenameAnswer(result);
        if (!renames && !isItemProps(result)) {
          throwInvalidResult(
            action.name,
            `an object (that will be used to upsert "${name}" resource), or [oldId, props] / [property, value, props] renaming it`,
            result,
          );
        }
        // Track which top-level properties the GET response contained so that
        // lifecycle rules can detect whether sub-resources were embedded.
        if (verb === "GET") {
          recordGetResultProperties(
            action,
            Object.keys(renames ? result[result.length - 1] : result),
          );
          const itemId = applyResultToValue(result);
          lastGetItemIdWeakMap.set(action, itemId);
          if (persistence) {
            persistence.recordGetItem(action.params, itemId);
          }
          return itemId;
        }
        return applyResultToValue(result);
      }),
      valueToData: (itemId) => store.select(itemId),
      // While the request is out, the row the store already holds for these
      // params is drawn, or the row the page kept from the previous document
      // (kept_reads.js): the action starts on the "refresh over a known
      // answer" line of data_states.md rather than the first-load one.
      provisionalValue:
        verb === "GET"
          ? (params, action) => {
              const item = untracked(() => {
                const itemForGet = findItemForGet(params);
                if (itemForGet) {
                  return itemForGet;
                }
                const keptItem = takeKeptRead(
                  getKeptReadKey(action.name, params),
                );
                return keptItem ? upsertKeptItem(store, keptItem) : null;
              });
              return item ? item[idKey] : undefined;
            }
          : undefined,
      // Another params' answer is another row.
      inheritData: verb !== "GET",
      keep: verb === "GET" ? keep.GET : undefined,
      completeSideEffect: onActionComplete,
    });
    if (verb === "GET") {
      markKeepableRead(action);
    }
    return action;
  };
  const createActionAffectingManyItems = (
    verb,
    callback,
    { onActionComplete, writeName, writeRerunOn },
  ) => {
    const applyResultToValue =
      verb === "DELETE"
        ? (idOrMutableIdArray) => store.drop(idOrMutableIdArray)
        : (dataArray) => {
            const itemArray = store.upsertAnswer(dataArray);
            return itemArray.map((item) => item[idKey]);
          };
    const actionName = writeName
      ? `${name}.${writeName}`
      : `${name}.${verb}_MANY`;
    const throwInvalidResult = createInvalidResultThrower(
      actionName,
      declarationSite,
    );
    const expected =
      verb === "DELETE"
        ? `an array of ids (that will be used to drop "${name}" resources)`
        : `an array of objects (that will be used to upsert "${name}" resources)`;
    const isExpectedEntry =
      verb === "DELETE"
        ? (entry) => isItemProps(entry) || primitiveCanBeId(entry)
        : isItemProps;

    const action = createAction(callback, {
      meta: writeName
        ? { verb, isMany: true, writeName, writeRerunOn }
        : { verb, isMany: true },
      name: actionName,
      resultToValue: settlingWrite((result, action) => {
        if (!Array.isArray(result)) {
          throwInvalidResult(action.name, expected, result);
        }
        // Every entry is checked before the store is written: it would
        // otherwise hold the ones that come before the wrong one.
        const wrongIndex = result.findIndex((entry) => !isExpectedEntry(entry));
        if (wrongIndex !== -1) {
          throwInvalidResult(
            action.name,
            expected,
            `${describeResult(result)} (wrong at index ${wrongIndex})`,
          );
        }
        return applyResultToValue(result);
      }),
      // Before the first answer there is no id array; the data is then
      // undefined so a screen can tell "not asked yet" from "answered: none".
      valueToData: (idArray) =>
        idArray === undefined ? undefined : store.selectAll(idArray),
      // A binding moving to new params hands over the previous answer: a list
      // standing in for the next one beats a skeleton.
      inheritData: true,
      keep: verb === "GET" ? keep.GET_MANY : undefined,
      // The rows the page kept from the previous document (kept_reads.js),
      // drawn while the request is out when nothing was handed over.
      provisionalValue:
        verb === "GET"
          ? (params, action) =>
              untracked(() => {
                const keptItems = takeKeptRead(
                  getKeptReadKey(action.name, params),
                );
                if (!Array.isArray(keptItems)) {
                  return undefined;
                }
                return keptItems.map(
                  (keptItem) => upsertKeptItem(store, keptItem)[idKey],
                );
              })
          : undefined,
      completeSideEffect: onActionComplete,
    });
    if (verb === "GET") {
      markKeepableRead(action);
    }
    return action;
  };

  return createActionForRoot;
};

const createOptimisticShowForRoot = (store) => {
  return (expected, write, { isMany }) => {
    if (!isMany) {
      if (!isItemProps(expected)) {
        throwInvalidOptimistic(write, "an object", expected);
      }
      store.showOptimistic(expected, write);
      return;
    }
    if (!Array.isArray(expected) || !expected.every(isItemProps)) {
      throwInvalidOptimistic(write, "an array of objects", expected);
    }
    for (const props of expected) {
      store.showOptimistic(props, write);
    }
  };
};
// A rename is refused with the rest: the row would move to an id the server
// has yet to accept.
const throwInvalidOptimistic = (write, expected, received) => {
  throw new TypeError(
    `${write.name}: optimistic must return ${expected} — what its callback will answer, without renaming the item — or nothing, received ${describeResult(received)}.`,
  );
};

// Under a network policy a write callback is never called (see
// network_policy.js): there is nothing to answer it with, so it settles with a
// NetworkPolicyError carrying the policy's reason. A read is called or not depending
// on where the policy answers reads from. Answered from the store, a GET of a
// root resource completes with the row the store holds for it (see
// findItemInStore), and a root GET or GET_MANY holding rows for these params
// (the kept page, drawn while the request is out) with those — handing them
// back is an upsert without effect, so the action completes with what it had
// and nothing is asked. A relationship GET has no row of its own to answer
// with and settles with the same error. A completed GET asked to rerun never
// gets here (actions.js holds it).
//
// Whatever answers in place of a callback answers as the request it stands
// for: with a promise. A value or a throw would break `run().catch()`, and
// would settle the action inside the statement that ran it — a listener
// declared further down the same module would find the read already done.
const applyNetworkPolicy = (
  restCallback,
  { verb, isMany, findItemInStore },
) => {
  return (params, context) => {
    const policy = peekNetworkPolicy();
    if (policy === null) {
      return restCallback(params, context);
    }
    if (verb === "GET") {
      if (!policy.readsFromStore) {
        return restCallback(params, context);
      }
      if (isKeepableRead(context.action)) {
        const dataHeld = context.action.dataSignal.peek();
        if (dataHeld !== undefined) {
          return Promise.resolve(dataHeld);
        }
      }
      if (!isMany && findItemInStore) {
        const item = findItemInStore(params, context.action);
        if (item) {
          return Promise.resolve(item);
        }
      }
    }
    // The verb held goes with the error: a control whose function action
    // called this write is told which actionVerb it should declare.
    const error = new NetworkPolicyError(policy.reason);
    error.verb = verb;
    return Promise.reject(error);
  };
};

// A range reader is not an action: it holds no answer and no row of its own
// to answer a slice with. What a list kept of a window is drawn from its
// composition before anything is asked (see readComposition in
// resource_range_reader.js), so under a policy answering reads from the store
// every ask that gets here settles with the policy's reason, and under one
// sending reads out it goes out.
const applyNetworkPolicyToRangeReads = (restCallback) => {
  return (params, context) => {
    const policy = peekNetworkPolicy();
    if (policy === null || !policy.readsFromStore) {
      return restCallback(params, context);
    }
    throw new NetworkPolicyError(policy.reason);
  };
};

// What can never be kept throws, as a rerunOn that never fires does: a range
// reader holds no answer, its lists ask again for the window they draw.
const KEEP_READS = ["GET", "GET_MANY"];
const assertKeepNamesReads = (name, keep) => {
  for (const read of Object.keys(keep)) {
    if (read === "GET_RANGE") {
      throw new Error(
        `resource(${name}): keep.GET_RANGE keeps nothing — a range reader holds no answer, its lists ask again for the window they draw`,
      );
    }
    if (!KEEP_READS.includes(read)) {
      throw new Error(
        `resource(${name}): keep.${read} is not a read that keeps an answer — keep takes GET and GET_MANY`,
      );
    }
  }
};

// A `dependencies` given as a function is read before the first request
// leaves (see item_lifecycle_manager.js).
const readLazyDependenciesFirst = (restCallback) => {
  return (params, context) => {
    resourceLifecycleManager.resolvePendingDependencies();
    return restCallback(params, context);
  };
};

// A write named in `writes` sits on the facade beside the verbs: a name a verb
// takes, or one the facade already holds, would hide what is there. What it
// declares is checked here too, since nothing would ever say a write that
// cannot run or a rerun that cannot fire is wrong. A scopedOne child takes the
// singular verbs only: its owner holds one item, a plural answer has no meaning.
const NAMED_WRITE_VERBS_OF_SCOPED_ONE = ["POST", "PUT", "PATCH", "DELETE"];
const NAMED_WRITE_VERBS = [
  ...NAMED_WRITE_VERBS_OF_SCOPED_ONE,
  "POST_MANY",
  "PUT_MANY",
  "PATCH_MANY",
  "DELETE_MANY",
];
const VERB_KEYS = [
  "GET",
  "GET_MANY",
  "GET_RANGE",
  "POST",
  "POST_MANY",
  "PUT",
  "PUT_MANY",
  "PATCH",
  "PATCH_MANY",
  "DELETE",
  "DELETE_MANY",
];
// What can be shown before its answer is a change of what is held: a creation
// has no id to be found under yet, and a row removed leaves every list holding
// it, where a refusal could not put it back.
const OPTIMISTIC_WRITE_VERBS = ["PUT", "PUT_MANY", "PATCH", "PATCH_MANY"];
const WRITE_RERUN_READS = ["GET", "GET_MANY", "GET_RANGE"];
const assertWriteCanBeNamed = (
  name,
  writeName,
  write,
  membersExposed,
  namedWriteVerbs,
) => {
  const where = `resource(${name}) writes.${writeName}`;
  if (VERB_KEYS.includes(writeName.toUpperCase())) {
    throw new Error(
      `${where}: "${writeName}" is a verb's name — a write named in "writes" takes a name of its own (cancel, archive…)`,
    );
  }
  if (membersExposed.includes(writeName)) {
    throw new Error(
      `${where}: the resource already exposes "${writeName}" — a write takes a name none of its members has: ${membersExposed.join(", ")}`,
    );
  }
  if (!write || typeof write !== "object") {
    throw new Error(`${where}: expects { verb, callback }, received ${write}`);
  }
  const { verb, callback, rerunOn, optimistic } = write;
  if (!namedWriteVerbs.includes(verb)) {
    throw new Error(
      `${where}: "verb" says how its answer is applied, one of ${namedWriteVerbs.join(", ")} — received ${verb}`,
    );
  }
  if (typeof callback !== "function") {
    throw new Error(`${where}: "callback" must be a function`);
  }
  if (optimistic !== undefined) {
    if (typeof optimistic !== "function") {
      throw new Error(
        `${where}: "optimistic" must be a function, called with the params and returning what "callback" will answer — received ${optimistic}`,
      );
    }
    if (!OPTIMISTIC_WRITE_VERBS.includes(verb)) {
      throw new Error(
        `${where}: "optimistic" shows a change on the items held, and takes a verb that changes them: ${OPTIMISTIC_WRITE_VERBS.join(", ")} — received ${verb}`,
      );
    }
  }
  if (rerunOn === undefined) {
    return;
  }
  for (const read of Object.keys(rerunOn)) {
    if (!WRITE_RERUN_READS.includes(read)) {
      throw new Error(
        `${where}: rerunOn.${read} — a write reruns GET, GET_MANY or GET_RANGE`,
      );
    }
    if (typeof rerunOn[read] !== "boolean") {
      throw new Error(
        `${where}: rerunOn.${read} is true or false — the write says whether it reruns that read`,
      );
    }
  }
};

// WeakMap<action, itemId> — the row each GET action last completed with. A
// reset clears the action's value; this survives it, so a GET run again after
// a reset can still be answered from the store under a network policy.
const lastGetItemIdWeakMap = new WeakMap();
const getLastGetItemId = (action) => {
  return lastGetItemIdWeakMap.get(action);
};

// Where the user code invoked the public function (resource(), .one(),
// .many(), .scopedOne(), …), so invalid-result errors can point at where the
// callbacks were declared, not at this file. An app declares hundreds of them
// as it boots, and an error reading one is rare: the frames are captured here,
// three of them (this function, the public one, its caller), and turned into
// "file:line:column" only when an error message reads the site as a string.
// Must be called directly from the public function, for that third frame to be
// the user code.
const getDeclarationSite = () => {
  const { stackTraceLimit } = Error;
  Error.stackTraceLimit = 3;
  const capture = new Error();
  Error.stackTraceLimit = stackTraceLimit;
  let formatted;
  return {
    toString: () => {
      if (formatted === undefined) {
        formatted = formatCallerFrame(capture);
      }
      return formatted;
    },
  };
};
// V8's structured frames (Error.prepareStackTrace): read once, at the first
// `.stack` access, which is here. Elsewhere `.stack` is a string, and the
// site is unknown.
const formatCallerFrame = (capture) => {
  const { prepareStackTrace } = Error;
  try {
    Error.prepareStackTrace = (_, frames) => frames;
    const frames = capture.stack;
    if (!Array.isArray(frames) || !frames[2]) {
      return "unknown";
    }
    const callerFrame = frames[2];
    const file = callerFrame.getFileName();
    const line = callerFrame.getLineNumber();
    const column = callerFrame.getColumnNumber();
    if (file && line && column) {
      return `${file}:${line}:${column}`;
    }
    return callerFrame.toString();
  } finally {
    Error.prepareStackTrace = prepareStackTrace;
  }
};

// What an entry of an answer is, as an error names it: an object's keys say
// which answer came back where another was expected (a route's neighbour).
const describeEntry = (value) => {
  if (value === null || typeof value !== "object") {
    return String(value);
  }
  const keys = Object.keys(value);
  const shown = keys.slice(0, 5).join(", ");
  return `{ ${shown}${keys.length > 5 ? ", …" : ""} }`;
};
const describeResult = (result) => {
  if (!Array.isArray(result)) {
    return describeEntry(result);
  }
  const shown = result
    .slice(0, 3)
    .map((entry) => (Array.isArray(entry) ? "[…]" : describeEntry(entry)))
    .join(", ");
  return `[${shown}${result.length > 3 ? ", …" : ""}]`;
};

// `result` is the callback's answer, or a description of it already written.
const createInvalidResultThrower = (originalActionName, declarationSite) => {
  return (actionLabel, expected, result) => {
    throw new TypeError(
      `${actionLabel} must return ${expected}, received ${describeResult(result)}.
${originalActionName} source location: ${declarationSite}`,
    );
  };
};

// A scoped child's item exists only inside its owner: two owners can each hold
// one with the same id. The callbacks of a relation chained on it whose result
// names that item do so by its id alone — `.one()`/`.many()` as the parent
// object or id, `.scopedOne()`/`.scopedMany()` as the `ownerId` of
// `[ownerId, …]` — so applied they would write the owner's store (`store` of a
// scoped child) or the scope of another owner's item. They are refused rather
// than routed: routing needs the owner in the result, a contract none of them
// has.
const refuseCallbacksNamingScopedItem = (
  relationLabel,
  callbacks,
  { name, ownerName, propertyName, declarationSite },
) => {
  const declaredKeys = [];
  for (const key of Object.keys(callbacks)) {
    if (callbacks[key]) {
      declaredKeys.push(key);
    }
  }
  if (declaredKeys.length === 0) {
    return;
  }
  const declared = declaredKeys.join(", ");
  throw new Error(
    `${relationLabel} cannot declare ${declared}: a "${name}" item exists only inside its "${ownerName}", and the result of ${declared} names it without saying which "${ownerName}" holds it.
Return "${propertyName}" embedded in what the "${name}" callbacks return ([ownerId, { …, ${propertyName} }]): those say which "${ownerName}".
${relationLabel} source location: ${declarationSite}`,
  );
};

// Shared by .many() and .scopedMany(): converts a raw relationship value (an
// array of child props/ids, or anything else meaning "empty") into an array of
// child ids, upserting each entry into the child store. The id array signal is
// only touched when the resulting ids actually differ; `undefined` in it is a
// collection nothing has answered for yet (.scopedMany()), which any value
// replaces.
// Returns whether the children the row points to changed — what the store asks
// a relation (see assign in array_signal_store.js). `answer`: the children come
// from an answer, and are written as one (see upsertAnswer).
// `wholeChildren` (.scopedMany()): each child received is the whole child, see
// toWholeScopedChild. `receiveIdArray` (.scopedMany()): the ids to hold when
// those arrive, see receiveCollection.
const createChildIdArrayUpdater = (
  childStore,
  childIdKey,
  idArraySignal,
  { wholeChildren = false, receiveIdArray = (idArray) => idArray } = {},
) => {
  const writeIdArray = (idArrayReceived, answer, currentIdArray) => {
    const idArray = receiveIdArray(idArrayReceived, answer);
    if (
      currentIdArray !== undefined &&
      currentIdArray.length === idArray.length &&
      currentIdArray.every((id, index) => id === idArray[index])
    ) {
      return false;
    }
    idArraySignal.value = idArray;
    return true;
  };
  return (valueArray, answer) => {
    const currentIdArray = idArraySignal.peek();
    if (!Array.isArray(valueArray)) {
      return writeIdArray([], answer, currentIdArray);
    }
    const idArray = [];
    for (const value of valueArray) {
      let childItemProps;
      if (isProps(value)) {
        childItemProps = wholeChildren
          ? toWholeScopedChildInStore(childStore, childIdKey, value)
          : value;
      } else if (primitiveCanBeId(value)) {
        childItemProps = { [childIdKey]: value };
      } else {
        continue;
      }
      const childItem = answer
        ? childStore.upsertAnswer(childItemProps)
        : childStore.upsert(childItemProps);
      idArray.push(childItem[childIdKey]);
    }
    return writeIdArray(idArray, answer, currentIdArray);
  };
};

// A scoped child has no identity outside its owner, so nothing else holds a
// part of it: received where it lives — its collection, its owner's answer —
// it is the whole child, and a field the held one has and the props lack is
// gone (written undefined) — a slot changing hands keeps nothing of whoever
// sat there. The store merges otherwise, which is right for a shared entity
// (a list row and a profile carry different parts of one person). A relation
// on the child (an accessor) absent from the props is left alone, as an
// owner's is: it has reads of its own.
const toWholeScopedChild = (heldChild, props) => {
  if (!heldChild) {
    return props;
  }
  let wholeProps = props;
  for (const key of Object.keys(heldChild)) {
    if (Object.hasOwn(props, key)) {
      continue;
    }
    const descriptor = Object.getOwnPropertyDescriptor(heldChild, key);
    if (descriptor.get || descriptor.set) {
      continue;
    }
    if (wholeProps === props) {
      wholeProps = { ...props };
    }
    wholeProps[key] = undefined;
  }
  return wholeProps;
};
const toWholeScopedChildInStore = (childStore, childIdKey, props) => {
  const heldChild = untracked(() => childStore.select(props[childIdKey]));
  return toWholeScopedChild(heldChild, props);
};

const isProps = (value) => {
  return value !== null && typeof value === "object";
};
const isItemProps = (value) => {
  return isProps(value) && !Array.isArray(value);
};
// The array a write of one item may answer: a rename, `[oldId, props]` or
// `[property, value, props]` (see upsert in array_signal_store.js). Spread into
// the store, any other array is read as one of its argument forms: `[]` throws
// deep inside it, a list is taken as rows.
const isRenameAnswer = (result) => {
  if (!Array.isArray(result)) {
    return false;
  }
  if (result.length !== 2 && result.length !== 3) {
    return false;
  }
  return isItemProps(result[result.length - 1]);
};

// An item's relations, set up as it enters its store. What a setup returns is
// run when the item leaves (see leaveItem in array_signal_store.js): the
// children its relations hold in their stores are let go of. Kept on the item
// itself, so the copies a write makes of it carry it.
const SYMBOL_ITEM_LEAVE = Symbol("item_leave");
const setUpItem = (item, setupCallbackSet, answer) => {
  let leaveCallbackArray = null;
  for (const setupCallback of setupCallbackSet) {
    const leave = setupCallback(item, answer);
    if (leave) {
      if (!leaveCallbackArray) {
        leaveCallbackArray = [];
      }
      leaveCallbackArray.push(leave);
    }
  }
  if (leaveCallbackArray) {
    Object.defineProperty(item, SYMBOL_ITEM_LEAVE, {
      value: leaveCallbackArray,
    });
  }
};
const leaveItem = (item) => {
  const leaveCallbackArray = item[SYMBOL_ITEM_LEAVE];
  if (!leaveCallbackArray) {
    return;
  }
  for (const leave of leaveCallbackArray) {
    leave();
  }
};

// A `.many()` plural write answering `[parentId, childArray]` rather than the
// children alone: a child is an object, never an array.
const isParentAnswer = (result) => {
  return result.length === 2 && Array.isArray(result[1]);
};

const resolveOwnerId = (rawOwnerId, store, idKey, uniqueKeys, actionName) => {
  if (!isProps(rawOwnerId)) {
    // Already a primitive — use as-is.
    return rawOwnerId;
  }

  const keys = Object.keys(rawOwnerId);

  if (keys.length === 1) {
    const [propName] = keys;
    const propValue = rawOwnerId[propName];

    if (propName === idKey) {
      return propValue;
    }
    if (uniqueKeys.includes(propName)) {
      const item = store.select(propName, propValue);
      if (!item) {
        // Owner not yet in store — the scoped maps may still be keyed by uniqueKey value
        // (registered during addItemSetup). Return the propValue as the owner key directly.
        return propValue;
      }
      return item[idKey];
    }
    throw new TypeError(
      `${actionName}: the first element of the returned array is { ${propName}: "${propValue}" } but "${propName}" is neither the idKey ("${idKey}") nor a declared uniqueKey (${uniqueKeys.length ? uniqueKeys.join(", ") : "none"}).
Return a primitive id or a single-property object whose key is the idKey or a uniqueKey.`,
    );
  }

  // More than one property — try to recover via idKey, warn if successful.
  if (idKey in rawOwnerId) {
    const resolvedId = rawOwnerId[idKey];
    console.warn(
      `${actionName}: the first element of the returned array is an object with multiple properties.
Only "${idKey}" is needed. Consider returning a primitive id or { ${idKey}: value } instead.`,
    );
    return resolvedId;
  }

  throw new TypeError(
    `${actionName}: the first element of the returned array must be a primitive id or a single-property object equal to { [idKey]: value } or { [uniqueKey]: value }.
Received an object with keys: ${keys.join(", ")}.`,
  );
};

/**
 * Keeps signals naming children of a `scopedMany` resource (or of a
 * `withParams()` of one) in step with their renames: a signal holding a
 * child's id or one of its unique keys is written the new value when the child
 * it names at that moment is renamed — which keeps the URL right when the
 * signal is a route parameter.
 *
 * The children live in one store per owner, so the store watched is the one of
 * the owner `ownerSignal` names (by id or by any unique key), switched when the
 * signal changes. Nothing is synced while `ownerSignal` holds `null`/`undefined`
 * or names an owner nothing has been loaded for yet.
 *
 * A `scopedOne` child has no store (each owner holds its one item), and a
 * `scopedMany` declared on a scoped child is kept per item with no owner key to
 * find it by: both are refused.
 *
 * @example
 * // TABLE_COLUMN = TABLE.scopedMany("columns", { idKey: "column_name", … })
 * const columnNameSignal = stateSignal(undefined, { type: "string" });
 * syncOwnedResourceToSignals(TABLE_COLUMN, tablenameSignal, {
 *   column_name: columnNameSignal,
 * });
 * // TABLE_COLUMN.PUT renaming the column the signal names writes the new name
 * // into columnNameSignal, and so into the URL it is a parameter of.
 *
 * @param {Object} resource - a resource made by `.scopedMany()`
 * @param {import("@preact/signals").Signal} ownerSignal - the owner whose children are watched
 * @param {Object} propertyToSignalMap - `{ [propertyName]: signal }`, each property the child's idKey or one of its uniqueKeys
 */
export const syncOwnedResourceToSignals = (
  resource,
  ownerSignal,
  propertyToSignalMap,
) => {
  if (!resource.getChildStore) {
    if (!resource.ownerName) {
      throw new Error(
        `syncOwnedResourceToSignals: "${resource.name}" is not a scoped resource: its children have no store per owner to watch.`,
      );
    }
    throw new Error(
      `syncOwnedResourceToSignals: "${resource.name}" has no store per "${resource.ownerName}" to watch: a scopedOne child is held by each owner, and a scopedMany declared on a scoped child has no owner key to find its store by.`,
    );
  }
  effect(() => {
    // Asked again when an owner key gets its store: the owner may load after
    // this call. Not every write of the owners' store, whose whole array
    // would be rebuilt for it.
    // eslint-disable-next-line no-unused-expressions
    resource.childStoresVersionSignal.value;
    const ownerKey = ownerSignal.value;
    if (ownerKey === null || ownerKey === undefined) {
      return null;
    }
    const childStore = resource.getChildStore(ownerKey);
    if (!childStore) {
      return null;
    }
    const cleanup = syncStoreToSignals(childStore, propertyToSignalMap);
    return cleanup;
  });
};
