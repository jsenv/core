import { createPubSub, findAfter, findBefore } from "@jsenv/dom";
import { createContext } from "preact";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";
import { useStableCallback } from "../../utils/use_stable_callback.js";

const DEBUG = {
  registration: false, // Element registration/unregistration
  interaction: false, // Click and keyboard interactions
  selection: false, // Selection state changes (set, add, remove, toggle)
  navigation: false, // Arrow key navigation and element finding
  valueExtraction: false, // Value extraction from elements
};

const debug = (category, ...args) => {
  if (DEBUG[category]) {
    console.debug(`[selection:${category}]`, ...args);
  }
};

export const SelectionContext = createContext();

export const useSelectionController = ({
  elementRef,
  layout,
  value,
  onChange,
  multiple,
  selectAllName,
  // Another way than its elements to know what is selectable (see
  // createBaseSelectionController).
  createController,
}) => {
  if (!elementRef) {
    throw new Error("useSelectionController: elementRef is required");
  }

  onChange = useStableCallback(onChange);

  const currentValueRef = useRef(value);
  currentValueRef.current = value;

  // The controller outlives the render it is made in, onChange may come later.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const selectionController = useMemo(() => {
    const callOnChange = (newValue, event) => {
      onChangeRef.current?.(newValue, event);
    };
    const getCurrentValue = () => currentValueRef.current;

    if (createController) {
      return createController({
        getCurrentValue,
        onChange: callOnChange,
        enabled: Boolean(onChange),
        multiple,
      });
    }
    if (layout === "grid") {
      return createGridSelectionController({
        getCurrentValue,
        onChange: callOnChange,
        enabled: Boolean(onChange),
        multiple,
        selectAllName,
      });
    }
    return createLinearSelectionController({
      getCurrentValue,
      onChange: callOnChange,
      layout,
      elementRef,
      multiple,
      enabled: Boolean(onChange),
      selectAllName,
    });
  }, [layout, multiple, elementRef]);

  useEffect(() => {
    selectionController.element = elementRef.current;
  }, [selectionController]);

  useLayoutEffect(() => {
    selectionController.enabled = Boolean(onChange);
  }, [selectionController, onChange]);

  return selectionController;
};
/**
 * What every selection controller shares. It works on items: the elements
 * themselves by default. A controller whose items can be selected without being
 * in the page (the cells of a table) says what an item is instead.
 *
 * @param {object} options
 * @param {(element: Element) => any} [options.getItem] The item of an element.
 * @param {(item: any) => any} [options.getItemValue]
 * @param {() => (item: any) => boolean} [options.createGoneReader] Made once for
 *   all the items whose element left the page together: true takes the value of
 *   an item out of the selection.
 * @param {() => any[]} [options.readSelectAllValues]
 * @param {() => (value: any) => any[]} [options.createImpactReader] Made once per
 *   change; answers with the values a value brings along.
 * @param {object} options.navigationMethods They take items and answer with items,
 *   `getElementRange` excepted: it answers with values.
 */
export const createBaseSelectionController = ({
  getCurrentValue,
  registry,
  onChange,
  type,
  enabled,
  multiple,
  selectAllName,
  getItem = (element) => element,
  getItemValue = getElementValue,
  createGoneReader = () => (element) => !registry.has(element),
  readSelectAllValues = () => {
    const values = [];
    for (const element of registry) {
      if (selectAllName && getElementSelectionName(element) !== selectAllName) {
        continue;
      }
      values.push(getElementValue(element));
    }
    return values;
  },
  createImpactReader = () => {
    const allValues = [];
    const elementByValue = new Map();
    for (const element of registry) {
      const value = getElementValue(element);
      allValues.push(value);
      if (!elementByValue.has(value)) {
        elementByValue.set(value, element);
      }
    }
    // A value may have no element: a row filtered out, or gone.
    return (value) => {
      const element = elementByValue.get(value);
      return element?._selectionImpact?.(allValues) || [];
    };
  },
  navigationMethods: {
    getElementRange,
    getElementAfter,
    getElementBefore,
    getElementBelow,
    getElementAbove,
    getElementAtEnd,
  },
}) => {
  const [publishChange, subscribeChange] = createPubSub();

  // When elements unmount (e.g. a row or column is deleted), their cleanup
  // calls unregisterElement, and what is gone leaves the selection.
  // If many elements unmount at once (deleting 100 rows), we don't want to
  // call onSelectionChange 100 times. Instead we accumulate the items and
  // flush them in a single removeFromSelection call.
  // queueMicrotask runs after Preact finishes its current flush, so all
  // unmount cleanups accumulate before we fire the single onSelectionChange.
  const unregisteredItemMap = new Map(); // item → value
  let flushScheduled = false;
  const scheduleFlushRemovals = () => {
    if (flushScheduled) {
      return;
    }
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      const valuesToRemove = [];
      const isItemGone = createGoneReader();
      for (const [item, value] of unregisteredItemMap) {
        if (!isItemGone(item)) {
          continue;
        }
        if (anchorItem === item) {
          anchorItem = null;
        }
        valuesToRemove.push(value);
      }
      unregisteredItemMap.clear();
      removeFromSelection(valuesToRemove);
    });
  };

  // A selection value is a primitive (see getElementValue), so a Set finds it.
  // Built once per selection: asking whether an element is selected is what
  // every element does each time the selection changes.
  let selectedSet;
  let selectedSetSource;
  const getSelectedSet = () => {
    const currentValue = getCurrentValue();
    if (!selectedSet || selectedSetSource !== currentValue) {
      selectedSet = new Set(currentValue);
      selectedSetSource = currentValue;
    }
    return selectedSet;
  };

  /**
   * Some elements stand for others (`_selectionImpact`: a column header, for
   * the cells of its column) and bring them along, in or out.
   *
   * @param {any[]} newValue The selection asked for.
   * @param {Event|null} event
   * @param {object} [options]
   * @param {any[]} [options.entering=newValue] The values that bring along what
   *   they stand for: all of them for a selection replacing the current one, and
   *   only those added when it is amended. What was already there says nothing
   *   again, or a cell could not be taken out of a selected row.
   * @param {any[]} [options.leaving] The values taking out what they stand for.
   */
  const update = (
    newValue,
    event,
    { entering = newValue, leaving = [] } = {},
  ) => {
    if (!baseSelection.enabled) {
      console.warn("cannot change selection: no onChange provided");
      return;
    }
    if (compareTwoJsValues(newValue, getCurrentValue())) {
      return;
    }

    const readImpactedValues = createImpactReader();
    const selectionSet = new Set(newValue);
    for (const value of leaving) {
      for (const impactedValue of readImpactedValues(value)) {
        selectionSet.delete(impactedValue);
      }
    }
    for (const value of entering) {
      for (const impactedValue of readImpactedValues(value)) {
        selectionSet.add(impactedValue);
      }
    }

    const finalValue = Array.from(selectionSet);
    debug(
      "selection",
      `${type} setSelection: calling onChange with:`,
      finalValue,
    );
    onChange(finalValue, event);
    publishChange(finalValue, event);
  };
  // Where a range starts: the last item selected without Shift.
  let anchorItem = null;
  let activeItem = null;

  const registerElement = (element) => {
    const elementValue = getElementValue(element);
    debug(
      "registration",
      `${type} registerElement:`,
      element,
      "value:",
      elementValue,
      "registry size before:",
      registry.size,
    );
    registry.add(element);
    debug(
      "registration",
      `${type} registerElement: registry size after:`,
      registry.size,
    );
  };
  const unregisterElement = (element) => {
    debug("registration", `${type} unregisterElement:`);
    registry.delete(element);
    unregisteredItemMap.set(getItem(element), getElementValue(element));
    scheduleFlushRemovals();
  };
  // For items that may be gone without an element of theirs leaving the page.
  const checkItemsGone = (items) => {
    for (const item of items) {
      unregisteredItemMap.set(item, getItemValue(item));
    }
    scheduleFlushRemovals();
  };
  const setActiveItem = (item) => {
    activeItem = item;
  };
  const setAnchorItem = (item) => {
    debug("selection", `${type} setAnchorItem:`, item);
    anchorItem = item;
  };
  const isElementSelected = (element) => {
    const elementValue = getElementValue(element);
    const valueIsSelected = isValueSelected(elementValue);
    return valueIsSelected;
  };
  const isValueSelected = (value) => {
    return getSelectedSet().has(value);
  };
  // Selection manipulation methods
  const setSelection = (newSelection, event = null) => {
    debug(
      "selection",
      `${type} setSelection called with:`,
      newSelection,
      "current selection:",
      baseSelection.value,
    );
    if (compareTwoJsValues(newSelection, baseSelection.value)) {
      debug("selection", `${type} setSelection: no change, returning early`);
      return;
    }
    update(newSelection, event);
  };
  const addToSelection = (arrayOfValuesToAdd, event = null) => {
    const selectedValues = baseSelection.value;
    debug(
      "selection",
      `${type} addToSelection called with:`,
      arrayOfValuesToAdd,
      "current selection:",
      selectedValues,
    );
    const newValues = [];
    for (const valueToAdd of arrayOfValuesToAdd) {
      if (isValueSelected(valueToAdd)) {
        continue;
      }
      newValues.push(valueToAdd);
      debug("selection", `${type} addToSelection: adding value:`, valueToAdd);
    }
    if (newValues.length === 0) {
      debug("selection", `${type} addToSelection: no changes made`);
      return;
    }
    const selectionWithValues = [...selectedValues, ...newValues];
    update(selectionWithValues, event, { entering: newValues });
  };
  const removeFromSelection = (arrayOfValuesToRemove, event = null) => {
    const toRemoveSet = new Set();
    for (const valueToRemove of arrayOfValuesToRemove) {
      if (isValueSelected(valueToRemove)) {
        toRemoveSet.add(valueToRemove);
      }
    }
    if (toRemoveSet.size === 0) {
      return;
    }
    const selectionWithoutValues = baseSelection.value.filter(
      (value) => !toRemoveSet.has(value),
    );
    update(selectionWithoutValues, event, {
      entering: [],
      leaving: toRemoveSet,
    });
  };
  const toggleItem = (item, event = null) => {
    const value = getItemValue(item);
    if (isValueSelected(value)) {
      baseSelection.removeFromSelection([value], event);
    } else {
      baseSelection.addToSelection([value], event);
    }
  };
  const selectFromAnchorTo = (item, event = null) => {
    if (anchorItem && !createGoneReader()(anchorItem)) {
      const range = getElementRange(anchorItem, item);
      baseSelection.setSelection(range, event);
    } else {
      anchorItem = item;
      baseSelection.setSelection([getItemValue(item)], event);
    }
  };
  const selectAll = (event) => {
    const allValues = readSelectAllValues();
    debug(
      "interaction",
      "Select All - setting selection to all values:",
      allValues,
    );
    baseSelection.setSelection(allValues, event);
  };

  const baseSelection = {
    type,
    multiple,
    enabled,
    get value() {
      return getCurrentValue();
    },
    registry,
    getItem,
    getItemValue,
    get anchorItem() {
      return anchorItem;
    },
    get activeItem() {
      return activeItem;
    },
    channels: {
      change: {
        add: subscribeChange,
      },
    },
    update,

    registerElement,
    unregisterElement,
    checkItemsGone,
    setAnchorItem,
    setActiveItem,
    isElementSelected,
    isValueSelected,
    setSelection,
    addToSelection,
    removeFromSelection,
    toggleItem,
    selectFromAnchorTo,
    selectAll,

    // Navigation methods (will be overridden by specific implementations)
    getElementRange,
    getElementAfter,
    getElementBefore,
    getElementBelow,
    getElementAbove,
    getElementAtEnd,
  };

  return baseSelection;
};
// Grid Selection Provider - for 2D layouts like tables
const createGridSelectionController = ({ ...options }) => {
  const registry = new Set();
  const getElementAt = (element, xMove, yMove) => {
    const position = getElementPosition(element);
    if (!position) {
      return null;
    }
    const { table, x, y } = position;
    return findElementInCell(
      registry,
      table.rows[y + yMove]?.cells[x + xMove],
      getElementSelectionName(element),
    );
  };
  const navigationMethods = {
    getElementRange: (fromElement, toElement) => {
      const fromPos = getElementPosition(fromElement);
      const toPos = getElementPosition(toElement);
      if (!fromPos || !toPos) {
        return [];
      }
      // Only elements of one type are selected together.
      const selectionName = getElementSelectionName(fromElement);
      if (selectionName !== getElementSelectionName(toElement)) {
        return [];
      }
      const [minX, maxX] =
        fromPos.x < toPos.x ? [fromPos.x, toPos.x] : [toPos.x, fromPos.x];
      const [minY, maxY] =
        fromPos.y < toPos.y ? [fromPos.y, toPos.y] : [toPos.y, fromPos.y];
      const { rows } = fromPos.table;
      const valuesInRange = [];
      for (let y = minY; y <= maxY; y++) {
        const { cells } = rows[y];
        for (let x = minX; x <= maxX; x++) {
          for (const element of elementsInCell(registry, cells[x])) {
            if (getElementSelectionName(element) === selectionName) {
              valuesInRange.push(getElementValue(element));
            }
          }
        }
      }
      return valuesInRange;
    },
    getElementAfter: (element) => getElementAt(element, 1, 0),
    getElementBefore: (element) => getElementAt(element, -1, 0),
    getElementBelow: (element) => getElementAt(element, 0, 1),
    getElementAbove: (element) => getElementAt(element, 0, -1),
    getElementAtEnd: (element, key) =>
      getJumpToEndElementGrid(registry, element, key),
  };
  const gridSelectionController = createBaseSelectionController({
    ...options,
    registry,
    type: "grid",
    navigationMethods,
  });
  gridSelectionController.axis = { x: true, y: true };

  return gridSelectionController;
};
// Linear Selection Provider - for 1D layouts like lists
const createLinearSelectionController = ({
  layout = "vertical", // "horizontal" or "vertical"
  elementRef, // Root element to scope DOM traversal
  ...options
}) => {
  if (!["horizontal", "vertical"].includes(layout)) {
    throw new Error(
      `useLinearSelection: Invalid axis "${layout}". Must be "horizontal" or "vertical".`,
    );
  }

  const registry = new Set();

  // Define navigation methods that need access to registry
  const navigationMethods = {
    getElementRange: (fromElement, toElement) => {
      if (!registry.has(fromElement) || !registry.has(toElement)) {
        return [];
      }

      // Check selection types to ensure we only select compatible elements
      const fromSelectionName = getElementSelectionName(fromElement);
      const toSelectionName = getElementSelectionName(toElement);

      // Use compareDocumentPosition to determine order
      const comparison = fromElement.compareDocumentPosition(toElement);
      let startElement;
      let endElement;

      if (comparison & Node.DOCUMENT_POSITION_FOLLOWING) {
        // toElement comes after fromElement
        startElement = fromElement;
        endElement = toElement;
      } else if (comparison & Node.DOCUMENT_POSITION_PRECEDING) {
        // toElement comes before fromElement
        startElement = toElement;
        endElement = fromElement;
      } else {
        // Same element
        return [getElementValue(fromElement)];
      }

      const valuesInRange = [];

      // Check all registered elements to see if they're in the range
      for (const element of registry) {
        // Check if element is between startElement and endElement
        const afterStart =
          startElement.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING;
        const beforeEnd =
          element.compareDocumentPosition(endElement) &
          Node.DOCUMENT_POSITION_FOLLOWING;

        if (
          element === startElement ||
          element === endElement ||
          (afterStart && beforeEnd)
        ) {
          const elementSelectionName = getElementSelectionName(element);

          // Only include elements with matching selection type
          if (
            elementSelectionName === fromSelectionName &&
            elementSelectionName === toSelectionName
          ) {
            valuesInRange.push(getElementValue(element));
          }
        }
      }

      return valuesInRange;
    },
    getElementAfter: (element) => {
      if (!registry.has(element)) {
        return null;
      }

      const currentSelectionName = getElementSelectionName(element);
      let fallbackElement = null;

      const sameTypeElement = findAfter(
        element,
        (candidate) => {
          if (!registry.has(candidate)) {
            return false;
          }
          const candidateSelectionName = getElementSelectionName(candidate);
          // If same selection name, this is our preferred result
          if (candidateSelectionName === currentSelectionName) {
            return true;
          }
          // Different selection name - store as fallback but keep searching
          if (!fallbackElement) {
            fallbackElement = candidate;
          }
          return false;
        },
        {
          root: elementRef.current || document.body,
        },
      );

      return sameTypeElement || fallbackElement;
    },
    getElementBefore: (element) => {
      if (!registry.has(element)) {
        return null;
      }

      const currentSelectionName = getElementSelectionName(element);

      let fallbackElement = null;
      const sameTypeElement = findBefore(
        element,
        (candidate) => {
          if (!registry.has(candidate)) {
            return false;
          }
          const candidateSelectionName = getElementSelectionName(candidate);
          // If same selection name, this is our preferred result
          if (candidateSelectionName === currentSelectionName) {
            return true;
          }
          // Different selection name - store as fallback but keep searching
          if (!fallbackElement) {
            fallbackElement = candidate;
          }
          return false;
        },
        {
          root: elementRef.current || document.body,
        },
      );

      return sameTypeElement || fallbackElement;
    },
    // Add axis-dependent methods
    getElementBelow: (element) => {
      if (layout === "vertical") {
        return navigationMethods.getElementAfter(element);
      }
      return null;
    },
    getElementAbove: (element) => {
      if (layout === "vertical") {
        return navigationMethods.getElementBefore(element);
      }
      return null;
    },
    getElementAtEnd: (element, key) =>
      getJumpToEndElementLinear(registry, element, key),
  };

  // Create base selection with navigation methods
  const linearSelectionController = createBaseSelectionController({
    ...options,
    registry,
    type: "linear",
    navigationMethods,
  });
  linearSelectionController.axis = {
    x: layout === "horizontal",
    y: layout === "vertical",
  };

  return linearSelectionController;
};
// Helper function to extract value from an element
const getElementValue = (element) => {
  const eventAttribute = element.getAttribute("data-value-event");
  if (eventAttribute) {
    let setValueCalled = false;
    let valueSetByEvent;
    element.dispatchEvent(
      new CustomEvent(eventAttribute, {
        detail: {
          setValue: (v) => {
            setValueCalled = true;
            valueSetByEvent = v;
          },
        },
      }),
    );
    if (setValueCalled) {
      if (!isPrimitive(valueSetByEvent)) {
        throw new Error(
          `Value provided by event "${eventAttribute}" must be a primitive (string, number, boolean, null, or undefined). Received: ${valueSetByEvent}`,
        );
      }
      debug(
        element,
        `value retrieved using "${eventAttribute}" event -> `,
        valueSetByEvent,
      );
      return valueSetByEvent;
    }
    console.warn(
      `Element has data-value-event="${eventAttribute}" but the event did not set a value. Falling back to other methods of value retrieval.`,
      element,
    );
  }
  if (element.hasAttribute("data-value")) {
    const valueFromAttribute = element.getAttribute("data-value");
    debug(
      element,
      `value retrieved by attribute [${eventAttribute}] -> `,
      valueFromAttribute,
    );
    return valueFromAttribute;
  }
  if (element.value !== undefined) {
    const valueFromProperty = element.value;
    debug(
      element,
      `value retrieved from .value property -> `,
      valueFromProperty,
    );
    return valueFromProperty;
  }
  debug(element, "value could not be determined, returning undefined");
  return undefined;
};
const getElementSelectionName = (element) => {
  return element.getAttribute("data-selection-name");
};

// The furthest element that way in the row or the column, one of the same
// selection name first.
const getJumpToEndElementGrid = (registry, element, key) => {
  const position = getElementPosition(element);
  if (!position) {
    return null;
  }
  const { table, x, y } = position;
  let cells;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    cells = Array.from(table.rows[y].cells);
  } else if (key === "ArrowUp" || key === "ArrowDown") {
    cells = Array.from(table.rows, (row) => row.cells[x]);
  } else {
    return null;
  }
  if (key === "ArrowRight" || key === "ArrowDown") {
    cells.reverse();
  }
  const selectionName = getElementSelectionName(element);
  let fallbackElement = null;
  for (const cell of cells) {
    const candidate = findElementInCell(registry, cell, selectionName);
    if (!candidate) {
      continue;
    }
    if (getElementSelectionName(candidate) === selectionName) {
      return candidate;
    }
    if (!fallbackElement) {
      fallbackElement = candidate;
    }
  }
  return fallbackElement;
};
// The first or the last element of the document order, one of the same
// selection name first.
const getJumpToEndElementLinear = (registry, element, key) => {
  const toLast = key === "ArrowDown" || key === "ArrowRight";
  if (!toLast && key !== "ArrowUp" && key !== "ArrowLeft") {
    return null;
  }
  const isFurther = (candidate, furthest) => {
    if (!furthest) {
      return true;
    }
    const position = furthest.compareDocumentPosition(candidate);
    return Boolean(
      position &
      (toLast
        ? Node.DOCUMENT_POSITION_FOLLOWING
        : Node.DOCUMENT_POSITION_PRECEDING),
    );
  };
  const selectionName = getElementSelectionName(element);
  let furthestElement = null;
  let fallbackElement = null;
  for (const candidate of registry) {
    if (getElementSelectionName(candidate) === selectionName) {
      if (isFurther(candidate, furthestElement)) {
        furthestElement = candidate;
      }
    } else if (isFurther(candidate, fallbackElement)) {
      fallbackElement = candidate;
    }
  }
  return furthestElement || fallbackElement;
};

// Where an element stands in its table: the cell it is, or the one it is in.
const getElementPosition = (element) => {
  const cell = element?.closest("td, th");
  const table = cell?.closest("table");
  if (!table) {
    return null;
  }
  return { table, x: cell.cellIndex, y: cell.parentElement.rowIndex };
};
// The selectable elements of a cell: itself, or what it holds.
const elementsInCell = (registry, cell) => {
  if (!cell) {
    return [];
  }
  if (registry.has(cell)) {
    return [cell];
  }
  return Array.from(cell.querySelectorAll("[data-selectable]")).filter(
    (element) => registry.has(element),
  );
};
const findElementInCell = (registry, cell, selectionName) => {
  const elements = elementsInCell(registry, cell);
  for (const element of elements) {
    if (getElementSelectionName(element) === selectionName) {
      return element;
    }
  }
  return elements[0] || null;
};

export const useSelectableElement = (
  elementRef,
  { selection, selectionController, selectionImpact },
) => {
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) {
      return;
    }
    element._selectionImpact = selectionImpact;
  }, [selectionImpact]);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) {
      return null;
    }
    if (!selectionController) {
      return null;
    }
    const value = getElementValue(element);
    const selectionName = getElementSelectionName(element);
    debug(
      "registration",
      "useSelectableElement: registering element:",
      element,
      "value:",
      value,
      "selectionName:",
      selectionName,
    );

    selectionController.registerElement(element, { selectionImpact });
    element.setAttribute("data-selectable", "");
    return () => {
      debug(
        "registration",
        "useSelectableElement: unregistering element:",
        element,
        "value:",
        value,
      );
      selectionController.unregisterElement(element);
      element.removeAttribute("data-selectable");
    };
  }, [selectionController]);

  const [selected, setSelected] = useState(false);
  debug("selection", "useSelectableElement: initial selected state:", selected);
  // Update selected state when selection value changes
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!selection) {
      return;
    }
    if (!element) {
      debug(
        "selection",
        "useSelectableElement: no element, setting selected to false",
      );
      setSelected(false);
      return;
    }
    const isSelected = selectionController.isElementSelected(element);
    debug(
      "selection",
      "useSelectableElement: updating selected state",
      element,
      "isSelected:",
      isSelected,
    );
    setSelected(isSelected);
  }, [selection]);

  // Add event listeners directly to the element
  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element) {
      return null;
    }
    if (!selectionController) {
      return null;
    }

    let isDragging = false;
    let dragStartElement = null;
    let cleanup = () => {};

    const handleMouseDown = (e) => {
      if (!selectionController.enabled) {
        return;
      }
      if (e.button !== 0) {
        // Only handle left mouse button
        return;
      }

      // if (e.defaultPrevented) {
      //   // If the event was prevented by another handler, do not interfere
      //   debug("interaction", "mousedown: event already prevented, skipping");
      //   return;
      // }
      const isMultiSelect = e.metaKey || e.ctrlKey;
      const isShiftSelect = e.shiftKey;
      const isSingleSelect = !isMultiSelect && !isShiftSelect;
      const value = getElementValue(element);

      debug("interaction", "mousedown:", {
        element,
        value,
        isMultiSelect,
        isShiftSelect,
        isSingleSelect,
        currentSelection: selectionController.value,
      });

      // Handle immediate selection based on modifier keys
      if (isSingleSelect) {
        // Single select - replace entire selection with just this item
        debug(
          "interaction",
          "mousedown: single select, setting selection to:",
          [value],
        );
        selectionController.setAnchorItem(selectionController.getItem(element));
        selectionController.setSelection([value], e);
      } else if (isMultiSelect && !isShiftSelect) {
        // Multi select without shift - toggle element
        debug("interaction", "mousedown: multi select, toggling element");
        const item = selectionController.getItem(element);
        selectionController.setAnchorItem(item);
        selectionController.toggleItem(item, e);
      } else if (isShiftSelect) {
        e.preventDefault(); // Prevent navigation
        debug(
          "interaction",
          "mousedown: shift select, selecting from anchor to element",
        );
        selectionController.selectFromAnchorTo(
          selectionController.getItem(element),
          e,
        );
      }

      if (!selectionController.dragToSelect) {
        return;
      }

      // Set up for potential drag selection (now works with all modifier combinations)
      dragStartElement = element;
      isDragging = false; // Will be set to true if mouse moves beyond threshold

      // Store initial mouse position for drag threshold
      const startX = e.clientX;
      const startY = e.clientY;
      const dragThreshold = 5; // pixels

      const handleMouseMove = (e) => {
        if (!dragStartElement) {
          return;
        }

        if (!isDragging) {
          // Check if we've exceeded the drag threshold
          const deltaX = Math.abs(e.clientX - startX);
          const deltaY = Math.abs(e.clientY - startY);
          const distance = Math.sqrt(deltaX * deltaX + deltaY * deltaY);

          if (distance < dragThreshold) {
            return; // Don't start dragging yet
          }

          isDragging = true;
          // mark it as drag-selecting
          selectionController.element.setAttribute("data-drag-selecting", "");
        }

        // Find the element under the current mouse position
        const elementUnderMouse = document.elementFromPoint(
          e.clientX,
          e.clientY,
        );
        if (!elementUnderMouse) {
          return;
        }
        // Find the closest selectable element (look for element with data-value or in registry)
        let targetElement = elementUnderMouse;
        while (true) {
          if (selectionController.registry.has(targetElement)) {
            break;
          }
          if (
            targetElement.hasAttribute("data-value") ||
            targetElement.hasAttribute("aria-selected")
          ) {
            break;
          }
          targetElement = targetElement.parentElement;
          if (!targetElement) {
            return;
          }
        }
        if (!selectionController.registry.has(targetElement)) {
          return;
        }
        // Check if we're mixing selection types (like row and cell selections)
        const dragStartSelectionName =
          getElementSelectionName(dragStartElement);
        const targetSelectionName = getElementSelectionName(targetElement);
        // Only allow drag between elements of the same selection type
        if (dragStartSelectionName !== targetSelectionName) {
          debug("interaction", "drag select: skipping mixed selection types", {
            dragStartSelectionName,
            targetSelectionName,
          });
          return;
        }

        // Get the range from anchor to current target
        const rangeValues = selectionController.getElementRange(
          selectionController.getItem(dragStartElement),
          selectionController.getItem(targetElement),
        );

        // Handle different drag behaviors based on modifier keys
        const isShiftSelect = e.shiftKey;
        const isMultiSelect = e.metaKey || e.ctrlKey;

        if (isShiftSelect) {
          // For shift drag, use selectFromAnchorTo behavior (replace selection with range from anchor)
          debug(
            "interaction",
            "shift drag select: selecting from anchor to target",
            rangeValues,
          );
          selectionController.selectFromAnchorTo(
            selectionController.getItem(targetElement),
            e,
          );
          return;
        }
        if (isMultiSelect) {
          // For multi-select drag, add to existing selection
          debug(
            "interaction",
            "multi-select drag: adding range to selection",
            rangeValues,
          );
          selectionController.addToSelection(rangeValues, e);
          return;
        }
        // For normal drag, replace selection
        debug(
          "interaction",
          "drag select: setting selection to range",
          rangeValues,
        );
        selectionController.setSelection(rangeValues, e);
      };

      const handleMouseUp = () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);

        // Remove drag-selecting state from table
        if (isDragging) {
          selectionController.element.removeAttribute("data-drag-selecting");
        }

        // Reset drag state
        dragStartElement = null;
        isDragging = false;
      };

      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      cleanup = () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };
    };

    element.addEventListener("mousedown", handleMouseDown);
    return () => {
      element.removeEventListener("mousedown", handleMouseDown);
      cleanup();
    };
  }, [selectionController]);

  return {
    selected,
  };
};

const ARROW_SHORTCUTS = [
  {
    key: "up",
    axis: "y",
    method: "getElementAbove",
    toEnd: "Extend selection to the first element above",
    extend: "Extend selection to the element above",
    move: "Select element above",
  },
  {
    key: "down",
    axis: "y",
    method: "getElementBelow",
    toEnd: "Extend selection to the last element below",
    extend: "Extend selection to the element below",
    move: "Select element below",
  },
  {
    key: "left",
    axis: "x",
    method: "getElementBefore",
    toEnd: "Extend selection to the first element on the left",
    extend: "Extend selection to the left element",
    move: "Select left element",
  },
  {
    key: "right",
    axis: "x",
    method: "getElementAfter",
    toEnd: "Extend selection to the last element on the right",
    extend: "Extend selection to the right element",
    move: "Select right element",
  },
];
export const createSelectionKeyboardShortcuts = (
  selectionController,
  { toggleEnabled, enabled, toggleKey = "space" } = {},
) => {
  const getSelectableElement = (keydownEvent) => {
    return keydownEvent.target.closest("[data-selectable]");
  };
  const moveSelection = (keyboardEvent, getItemToSelect) => {
    const selectableElement = getSelectableElement(keyboardEvent);
    if (!selectableElement) {
      return false;
    }
    const item = selectionController.getItem(selectableElement);
    const itemToSelect = getItemToSelect(item);
    if (!itemToSelect) {
      return false;
    }

    const { key } = keyboardEvent;
    if (keyboardEvent.shiftKey) {
      debug(
        "interaction",
        `keydownToSelect: ${key} with Shift - selecting from anchor to target item`,
      );
      if (!selectionController.anchorItem) {
        selectionController.setAnchorItem(item);
      }
      selectionController.setActiveItem(itemToSelect);
      selectionController.selectFromAnchorTo(itemToSelect, keyboardEvent);
      return true;
    }
    debug(
      "interaction",
      `keydownToSelect: ${key} - setting selection to target item`,
    );
    selectionController.setAnchorItem(itemToSelect);
    selectionController.setSelection(
      [selectionController.getItemValue(itemToSelect)],
      keyboardEvent,
    );
    return true;
  };

  if (enabled !== undefined && typeof enabled !== "function") {
    const v = enabled;
    enabled = () => v;
  }

  return [
    ...ARROW_SHORTCUTS.flatMap(({ key, axis, method, toEnd, extend, move }) => {
      const arrowEnabled = () => {
        if (!selectionController.enabled) {
          return false;
        }
        if (!selectionController.axis[axis]) {
          return false;
        }
        if (enabled && !enabled()) {
          return false;
        }
        return true;
      };
      const moveByOne = (keyboardEvent) =>
        moveSelection(keyboardEvent, (item) =>
          selectionController[method](item),
        );
      return [
        {
          description: toEnd,
          key: `command+shift+${key}`,
          enabled: arrowEnabled,
          handler: (keyboardEvent) =>
            moveSelection(keyboardEvent, (item) =>
              selectionController.getElementAtEnd(item, keyboardEvent.key),
            ),
        },
        {
          description: extend,
          key: `shift+${key}`,
          enabled: arrowEnabled,
          handler: moveByOne,
        },
        {
          description: move,
          key,
          enabled: arrowEnabled,
          handler: moveByOne,
        },
      ];
    }),
    {
      description: "Select all",
      key: "command+a",
      enabled: () => {
        if (!selectionController.enabled) {
          return false;
        }
        if (enabled && !enabled()) {
          return false;
        }
        return true;
      },
      handler: (keyboardEvent) => {
        selectionController.selectAll(keyboardEvent);
        return true;
      },
    },
    {
      description: "Toggle element selected state",
      enabled: (keyboardEvent) => {
        if (!selectionController.enabled) {
          return false;
        }
        if (!toggleEnabled) {
          return false;
        }
        const elementWithToggleShortcut = keyboardEvent.target.closest(
          "[data-selection-keyboard-toggle]",
        );
        if (!elementWithToggleShortcut) {
          return false;
        }
        if (enabled && !enabled()) {
          return false;
        }
        return true;
      },
      key: toggleKey,
      handler: (keyboardEvent) => {
        const item = selectionController.getItem(
          getSelectableElement(keyboardEvent),
        );
        selectionController.setAnchorItem(item);
        selectionController.toggleItem(item, keyboardEvent);
        return true;
      },
    },
  ];
};

const isComposite = (value) => {
  if (value === null) return false;
  if (typeof value === "object") return true;
  if (typeof value === "function") return true;
  return false;
};
const isPrimitive = (value) => !isComposite(value);
