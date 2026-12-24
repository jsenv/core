import { createContext } from "preact";
import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

export const TableSelectionContext = createContext();
// The context says nothing of what is selected: it would render every cell each
// time the selection moves. Rows and cells read their own part of it with
// useTableSelectionPart.
export const useTableSelectionContextValue = (
  selection,
  selectionController,
  selectionEnabled,
) => {
  const parts = useMemo(() => readSelectionParts(selection), [selection]);
  const partsRef = useRef(parts);
  partsRef.current = parts;
  const [subscriberSet] = useState(() => new Set());
  useLayoutEffect(() => {
    for (const subscriber of subscriberSet) {
      subscriber();
    }
  }, [parts]);

  return useMemo(() => {
    return {
      selectionController,
      selectionEnabled,
      partsRef,
      subscriberSet,
    };
  }, [selectionController, selectionEnabled]);
};
const readSelectionParts = (selection) => {
  const valueSet = new Set(selection);
  const rowIdSet = new Set();
  const columnIdWithSomeSelectedCellSet = new Set();
  const rowIdWithSomeSelectedCellSet = new Set();
  for (const selectedValue of selection) {
    const { type, columnId, rowId } = parseTableSelectionValue(selectedValue);
    if (type === "row") {
      rowIdSet.add(rowId);
      continue;
    }
    if (type === "cell") {
      columnIdWithSomeSelectedCellSet.add(columnId);
      rowIdWithSomeSelectedCellSet.add(rowId);
    }
  }
  return {
    valueSet,
    rowIdSet,
    columnIdWithSomeSelectedCellSet,
    rowIdWithSomeSelectedCellSet,
  };
};
/**
 * What `read` answers about the selection. The component renders again when
 * that answer changes, and only then.
 *
 * @param {(parts: object) => boolean} read
 */
export const useTableSelectionPart = (read) => {
  const { partsRef, subscriberSet } = useContext(TableSelectionContext);
  const [, forceRender] = useState(null);
  const part = read(partsRef.current);
  const renderedRef = useRef();
  renderedRef.current = { read, part };
  useLayoutEffect(() => {
    const subscriber = () => {
      const rendered = renderedRef.current;
      if (rendered.read(partsRef.current) !== rendered.part) {
        forceRender({});
      }
    };
    subscriberSet.add(subscriber);
    return () => {
      subscriberSet.delete(subscriber);
    };
  }, [subscriberSet]);
  return part;
};

export const parseTableSelectionValue = (selectionValue) => {
  if (selectionValue.startsWith("column:")) {
    const columnId = selectionValue.slice("column:".length);
    return { type: "column", columnId };
  }
  if (selectionValue.startsWith("row:")) {
    const rowId = selectionValue.slice("row:".length);
    return { type: "row", rowId };
  }
  const cellId = selectionValue.slice("cell:".length);
  const [columnId, rowId] = cellId.split("/").map(decodeURIComponent);
  return { type: "cell", cellId, columnId, rowId };
};
// The cells among the table's values, by column and by row. Read once for a
// given array: selecting every cell asks each row header for its row, and each
// would go through the whole table.
const cellValuesByTableValues = new WeakMap();
export const readCellValues = (allValues) => {
  const known = cellValuesByTableValues.get(allValues);
  if (known) {
    return known;
  }
  const cells = [];
  const byColumnId = new Map();
  const byRowId = new Map();
  const add = (map, id, value) => {
    const values = map.get(id);
    if (values) {
      values.push(value);
    } else {
      map.set(id, [value]);
    }
  };
  for (const value of allValues) {
    const { type, columnId, rowId } = parseTableSelectionValue(value);
    if (type !== "cell") {
      continue;
    }
    cells.push(value);
    add(byColumnId, columnId, value);
    add(byRowId, rowId, value);
  }
  const cellValues = { cells, byColumnId, byRowId };
  cellValuesByTableValues.set(allValues, cellValues);
  return cellValues;
};
export const stringifyTableSelectionValue = (type, value) => {
  if (type === "cell") {
    const { columnId, rowId } = value;
    // Encoded, an id cannot hold the "/" that separates the two.
    return `cell:${encodeURIComponent(columnId)}/${encodeURIComponent(rowId)}`;
  }
  if (type === "column") {
    return `column:${value}`;
  }
  if (type === "row") {
    return `row:${value}`;
  }
  return "";
};

/**
 * Check if a specific cell is selected
 * @param {string[]} selection - The table's `selection` array
 * @param {{columnId: string, rowId: string}} cell - The cell's column and row ids
 * @returns {boolean} True if the cell is selected
 */
export const isCellSelected = (selection, { columnId, rowId }) => {
  const cellSelectionValue = stringifyTableSelectionValue("cell", {
    columnId,
    rowId,
  });
  return selection.includes(cellSelectionValue);
};

/**
 * Check if a specific row is selected
 * @param {string[]} selection - The table's `selection` array
 * @param {string} rowId - The row's id (the `id` of its `<Tr>`)
 * @returns {boolean} True if the row is selected
 */
export const isRowSelected = (selection, rowId) => {
  const rowSelectionValue = stringifyTableSelectionValue("row", rowId);
  return selection.includes(rowSelectionValue);
};

/**
 * Check if a specific column is selected
 * @param {string[]} selection - The table's `selection` array
 * @param {string} columnId - The column's id (the `id` of its `<Col>`)
 * @returns {boolean} True if the column is selected
 */
export const isColumnSelected = (selection, columnId) => {
  const columnSelectionValue = stringifyTableSelectionValue("column", columnId);
  return selection.includes(columnSelectionValue);
};

export const filterTableSelection = (selection, predicate) => {
  let matching = [];
  for (const selectedValue of selection) {
    const selectionValueInfo = parseTableSelectionValue(selectedValue);
    if (predicate(selectionValueInfo)) {
      matching.push(selectionValueInfo);
    }
  }
  return matching;
};
