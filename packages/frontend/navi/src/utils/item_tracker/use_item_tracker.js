import { batch, signal } from "@preact/signals";
import { useLayoutEffect, useRef } from "preact/hooks";

/*
 * useItemTracker() — hook that creates a stable item tracker for the lifetime
 * of the host component.
 *
 * USAGE:
 * ```jsx
 * function ListControlled({ items }) {
 *   const tracker = useItemTracker({
 *     onChange: () => console.log("items changed"),
 *   });
 *
 *   return (
 *     <ul>
 *       {items.map((item, i) => (
 *         <Row key={item.id} id={item.id} index={i} hidden={item.hidden} value={item.value} tracker={tracker} />
 *       ))}
 *       <Count tracker={tracker} />
 *     </ul>
 *   );
 * }
 *
 * function Row({ id, index, hidden, value, tracker }) {
 *   const visibleIndex = tracker.useTrackItem({ id, index, hidden, value });
 *   if (visibleIndex === -1) return null;
 *   return <li>{value}</li>;
 * }
 *
 * function Count({ tracker }) {
 *   const count = tracker.visibleCountSignal.value; // re-renders only when count changes
 *   return <span>{count} items</span>;
 * }
 * ```
 *
 * INTERNALS:
 *   - registrations: Map key → data, contains only visible items
 *   - idToKey: Map id → key, stable across renders
 *   - orderedKeys: number[] of visible item keys sorted by explicit order
 *   - keyToOrderedIndex: Map key → orderedKeys index, gives O(1) indexOf equivalent
 *   - keyToExplicitOrder: Map key → explicitly passed index, used to maintain sort order
 *   - itemsSignal: signal(array), all items including hidden, ordered by explicit index
 *   - visibleItemsSignal: signal(array), items neither hidden nor filtered
 *   - countSignal: signal(number), count of all items including hidden
 *   - visibleCountSignal: signal(number), updated in microtask batch, only when count changes
 *   - noMatchCountSignal: signal(number), items registered with `match: false`
 *   - onChangeRef: holds the latest onChange callback, called once per microtask batch
 *
 *   useTrackItem(data): registers the item under `data.id`, at the position
 *   `data.index` gives it among its siblings. The caller (e.g. items.map) knows
 *   the correct order and passes it directly — no render-sequence deduction
 *   needed. `data.role === "presentation"` keeps it out entirely.
 *   Returns the visible rank (position among visible items), or -1 when hidden
 *   or filtered.
 *   An item rendered without an index keeps the position it has, and a new one
 *   goes last: for a host that cannot know the order at render and gives it
 *   afterwards with setOrder.
 *   Signals and onChange are deferred to a microtask so multiple items updating
 *   in one commit cause only one notification.
 *
 *   getTrackedItemByIndex(index): synchronous O(1) lookup of a visible item by
 *   its visible rank. Returns undefined when index is out of range.
 *
 *   setOrder(ids): gives each tracked item its position from its rank in
 *   `ids`, the ones not in it going last.
 *
 *   peekItems(): the items as they stand right now, without waiting for the
 *   deferred notification — what a sibling rendering after the items must read
 *   to paint them in the same commit.
 */

export const useItemTracker = ({ onChange } = {}) => {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const trackerRef = useRef(null);
  let tracker = trackerRef.current;
  if (!tracker) {
    trackerRef.current = tracker = createItemTracker((items) => {
      onChangeRef.current?.(items);
    });
  }
  // When code in useLayoutEffect of the caller wants to run the tracker must be in sync
  // without this layout effect the tracker might not have been synced yet and preact would call layout effect
  // before we had time to sync
  useLayoutEffect(() => {
    tracker._flushSync();
  });
  return tracker;
};

const createItemTracker = (onChange) => {
  const registrations = new Map(); // key → data (visible items only)
  const idToKey = new Map(); // id → insertion key (stable, auto-incremented)
  let keyCounter = 0;
  // orderedKeys: visible item keys sorted by their explicitly provided index.
  const orderedKeys = []; // number[]
  // keyToOrderedIndex: O(1) equivalent of orderedKeys.indexOf(key).
  const keyToOrderedIndex = new Map(); // key → index in orderedKeys
  const allKeys = new Set(); // all registered keys including hidden
  const keyToExplicitOrder = new Map(); // key → explicitly passed index

  const allRegistrations = new Map(); // key → data (all items including hidden)
  const allOrderedKeys = []; // all item keys sorted by explicit order
  const keyToAllOrderedIndex = new Map(); // key → index in allOrderedKeys

  const itemsSignal = signal([]);
  const visibleItemsSignal = signal([]);
  const countSignal = signal(0);
  const visibleCountSignal = signal(0);
  const noMatchCountSignal = signal(0);

  let notifyScheduled = false;
  const runNotify = () => {
    batch(() => {
      let someChange = false;

      const newCount = allKeys.size;
      const countModified = countSignal.peek() !== newCount;
      if (countModified) {
        countSignal.value = newCount;
        someChange = true;
      }

      // Build allItems and visibleItems in a single pass over allOrderedKeys.
      // Visible items are those without data.hidden or data.filtered — same
      // relative order as orderedKeys (syncItem already excludes both from
      // orderedKeys; this must match or consumers relying on visibleCountSignal
      // would count filtered-out items as if they still took up space).
      const prevAllItems = itemsSignal.peek();
      const prevVisibleItems = visibleItemsSignal.peek();
      let allItemsChanged = prevAllItems.length !== allOrderedKeys.length;
      let visibleItemsChanged = false;
      const allItems = [];
      const visibleItems = [];
      let newNoMatchCount = 0;
      for (let i = 0; i < allOrderedKeys.length; i++) {
        const key = allOrderedKeys[i];
        const item = allRegistrations.get(key);
        allItems.push(item);
        // Compare by reference: catches any prop change (id, selected, disabled, …)
        if (!allItemsChanged && item !== prevAllItems[i]) {
          allItemsChanged = true;
        }
        if (item.match === false) {
          newNoMatchCount++;
        }
        if (!item.hidden && !item.filtered) {
          const visibleIdx = visibleItems.length;
          visibleItems.push(item);
          if (!visibleItemsChanged && item !== prevVisibleItems[visibleIdx]) {
            visibleItemsChanged = true;
          }
        }
      }

      const newVisibleCount = visibleItems.length;
      const visibleCountModified =
        visibleCountSignal.peek() !== newVisibleCount;
      if (visibleCountModified) {
        visibleCountSignal.value = newVisibleCount;
        someChange = true;
      }
      if (allItemsChanged) {
        itemsSignal.value = allItems;
        someChange = true;
      }
      if (visibleItemsChanged) {
        visibleItemsSignal.value = visibleItems;
        someChange = true;
      }
      const noMatchCountModified =
        noMatchCountSignal.peek() !== newNoMatchCount;
      if (noMatchCountModified) {
        noMatchCountSignal.value = newNoMatchCount;
        someChange = true;
      }
      if (someChange) {
        onChange?.();
      }
    });
  };

  const notify = () => {
    if (notifyScheduled) {
      return;
    }
    notifyScheduled = true;
    queueMicrotask(() => {
      if (!notifyScheduled) {
        return; // was already flushed synchronously
      }
      notifyScheduled = false;
      runNotify();
    });
  };

  const _flushSync = () => {
    if (!notifyScheduled) {
      return;
    }
    notifyScheduled = false;
    runNotify();
  };

  // Insert key into orderedKeys at the correct position based on explicitOrder.
  // Uses binary search for O(log n) insertion.
  const insertKey = (key, explicitOrder) => {
    let lo = 0;
    let hi = orderedKeys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keyToExplicitOrder.get(orderedKeys[mid]) <= explicitOrder) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    orderedKeys.splice(lo, 0, key);
    for (let i = lo; i < orderedKeys.length; i++) {
      keyToOrderedIndex.set(orderedKeys[i], i);
    }
  };

  const insertAllKey = (key, explicitOrder) => {
    let lo = 0;
    let hi = allOrderedKeys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keyToExplicitOrder.get(allOrderedKeys[mid]) <= explicitOrder) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    allOrderedKeys.splice(lo, 0, key);
    for (let i = lo; i < allOrderedKeys.length; i++) {
      keyToAllOrderedIndex.set(allOrderedKeys[i], i);
    }
  };

  const removeAllKey = (key) => {
    const idx = keyToAllOrderedIndex.get(key);
    if (idx !== undefined) {
      allOrderedKeys.splice(idx, 1);
      keyToAllOrderedIndex.delete(key);
      for (let i = idx; i < allOrderedKeys.length; i++) {
        keyToAllOrderedIndex.set(allOrderedKeys[i], i);
      }
    }
  };

  // Register or update an item. data.hidden controls visibility.
  // explicitOrder is the caller-provided index that determines sort position.
  const syncItem = (key, index, data) => {
    if (data.role === "presentation") {
      registrations.delete(key);
      const idx = keyToOrderedIndex.get(key);
      if (idx !== undefined) {
        orderedKeys.splice(idx, 1);
        keyToOrderedIndex.delete(key);
        for (let i = idx; i < orderedKeys.length; i++) {
          keyToOrderedIndex.set(orderedKeys[i], i);
        }
      }
      keyToExplicitOrder.delete(key);
      allRegistrations.delete(key);
      removeAllKey(key);
      allKeys.delete(key);
      return;
    }

    // Maintain allRegistrations and allOrderedKeys for all non-presentation items.
    allRegistrations.set(key, data);
    allKeys.add(key);
    const currentAllIdx = keyToAllOrderedIndex.get(key);
    const previousOrder = keyToExplicitOrder.get(key);
    keyToExplicitOrder.set(key, index);
    if (currentAllIdx === undefined) {
      insertAllKey(key, index);
    } else if (previousOrder !== index) {
      allOrderedKeys.splice(currentAllIdx, 1);
      keyToAllOrderedIndex.delete(key);
      for (let i = currentAllIdx; i < allOrderedKeys.length; i++) {
        keyToAllOrderedIndex.set(allOrderedKeys[i], i);
      }
      insertAllKey(key, index);
    }

    if (data.filtered || data.hidden) {
      registrations.delete(key);
      const idx = keyToOrderedIndex.get(key);
      if (idx !== undefined) {
        orderedKeys.splice(idx, 1);
        keyToOrderedIndex.delete(key);
        for (let i = idx; i < orderedKeys.length; i++) {
          keyToOrderedIndex.set(orderedKeys[i], i);
        }
      }
      return;
    }

    registrations.set(key, data);
    const currentIdx = keyToOrderedIndex.get(key);
    if (currentIdx === undefined) {
      insertKey(key, index);
      return;
    }
    if (previousOrder === index) {
      return;
    }
    orderedKeys.splice(currentIdx, 1);
    keyToOrderedIndex.delete(key);
    for (let i = currentIdx; i < orderedKeys.length; i++) {
      keyToOrderedIndex.set(orderedKeys[i], i);
    }
    insertKey(key, index);
  };

  const unregisterKey = (key) => {
    registrations.delete(key);
    const idx = keyToOrderedIndex.get(key);
    if (idx !== undefined) {
      orderedKeys.splice(idx, 1);
      keyToOrderedIndex.delete(key);
      for (let i = idx; i < orderedKeys.length; i++) {
        keyToOrderedIndex.set(orderedKeys[i], i);
      }
    }
    keyToExplicitOrder.delete(key);
    allRegistrations.delete(key);
    removeAllKey(key);
    allKeys.delete(key);
  };

  const keyForId = (id) => {
    if (!idToKey.has(id)) {
      idToKey.set(id, keyCounter++);
    }
    return idToKey.get(id);
  };

  // Register an item. data.hidden controls visibility.
  // explicitOrder is the caller-provided index (e.g. from items.map((item, i) => ...))
  // that determines this item's position among siblings.
  // Returns the item's visible rank among non-hidden items, or -1 when hidden.
  const useTrackItem = (data) => {
    const { id } = data;
    const key = keyForId(id);
    let { index } = data;
    if (index === undefined) {
      index = keyToExplicitOrder.has(key)
        ? keyToExplicitOrder.get(key)
        : Infinity;
    }

    syncItem(key, index, data);
    notify();

    useLayoutEffect(() => {
      return () => {
        unregisterKey(key);
        notify();
      };
    }, []);

    if (data.filtered || data.hidden || data.role === "presentation") {
      return -1;
    }
    return keyToOrderedIndex.get(key) ?? -1;
  };

  const setOrder = (ids) => {
    const orderById = new Map();
    for (let i = 0; i < ids.length; i++) {
      orderById.set(ids[i], i);
    }
    let changed = false;
    for (const key of allOrderedKeys) {
      const order = orderById.get(allRegistrations.get(key).id) ?? Infinity;
      if (keyToExplicitOrder.get(key) !== order) {
        keyToExplicitOrder.set(key, order);
        changed = true;
      }
    }
    if (!changed) {
      return;
    }
    // Sorted once every order is known: a binary insertion (see insertKey) needs
    // the keys around it to be sorted already.
    sortKeys(allOrderedKeys, keyToAllOrderedIndex);
    sortKeys(orderedKeys, keyToOrderedIndex);
    notify();
  };
  const sortKeys = (keys, keyToIndex) => {
    keys.sort((a, b) => {
      const orderA = keyToExplicitOrder.get(a);
      const orderB = keyToExplicitOrder.get(b);
      return orderA === orderB ? 0 : orderA < orderB ? -1 : 1;
    });
    for (let i = 0; i < keys.length; i++) {
      keyToIndex.set(keys[i], i);
    }
  };

  const getTrackedItemByIndex = (index) => {
    const key = orderedKeys[index];
    if (key === undefined) {
      return undefined;
    }
    return registrations.get(key);
  };

  // The items as they stand right now, notification pending or not — same
  // content as itemsSignal, minus the wait.
  //
  // Items register during their own render, while the signal is only updated
  // on a deferred microtask (see notify): a sibling rendering after them would
  // otherwise paint from an empty list and correct itself a frame later. That
  // frame is visible whenever the painted size feeds a layout decision — a
  // dialog sizing itself on its content measures the empty version and shifts
  // once the real one lands. Reading this instead makes the first paint the
  // right one. Callers must still subscribe to itemsSignal to re-render on
  // LATER changes; this is the value to display, not the notification.
  const peekItems = () => {
    if (!notifyScheduled) {
      return itemsSignal.peek();
    }
    const items = [];
    for (const key of allOrderedKeys) {
      items.push(allRegistrations.get(key));
    }
    return items;
  };

  return {
    useTrackItem,
    getTrackedItemByIndex,
    setOrder,
    peekItems,
    itemsSignal,
    visibleItemsSignal,
    countSignal,
    visibleCountSignal,
    noMatchCountSignal,
    _flushSync,
  };
};
