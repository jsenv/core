import { createContext } from "preact";
import { useMemo } from "preact/hooks";

export const TableSelectionContext = createContext();
export const useTableSelectionContextValue = (
  selection,
  selectionController,
) => {
  const selectionContextValue = useMemo(() => {
    const selectedColumnIds = [];
    const selectedRowIds = [];
    const columnIdWithSomeSelectedCellSet = new Set();
    const rowIdWithSomeSelectedCellSet = new Set();
    for (const selectedValue of selection) {
      const selectionValueInfo = parseTableSelectionValue(selectedValue);
      if (selectionValueInfo.type === "row") {
        const { rowId } = selectionValueInfo;
        selectedRowIds.push(rowId);
        continue;
      }
      if (selectionValueInfo.type === "column") {
        const { columnId } = selectionValueInfo;
        selectedColumnIds.push(columnId);
        continue;
      }
      if (selectionValueInfo.type === "cell") {
        const { columnId, rowId } = selectionValueInfo;
        columnIdWithSomeSelectedCellSet.add(columnId);
        rowIdWithSomeSelectedCellSet.add(rowId);
        continue;
      }
    }
    return {
      selection,
      selectionController,
      selectedColumnIds,
      selectedRowIds,
      columnIdWithSomeSelectedCellSet,
      rowIdWithSomeSelectedCellSet,
    };
  }, [selection]);

  return selectionContextValue;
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
