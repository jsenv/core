/*
 * The cells of a table as ids: its rows in order, its columns in order. What the
 * selection and the keyboard ask (the cell next to this one, those between two,
 * the last of a column, the cells a header stands for) is answered from it, and
 * never from which cells are in the page.
 *
 * A cell is its selection value here, the string made of its column's id and its
 * row's id.
 */

import {
  parseTableSelectionValue,
  stringifyTableSelectionValue,
} from "./table_selection.js";

/**
 * @param {HTMLTableElement|null} table
 * @param {{ id: string }[]} columns
 * @param {{ tbody: HTMLElement, ids: string[] }|null} rowWindow What
 *   <Tbody rows> knows of its rows, those out of the page included.
 */
export const readTableGrid = (table, columns, rowWindow) => {
  return createTableGrid({
    rows: readRows(table, columns, rowWindow),
    columnIds: columns.map((column) => String(column.id)),
  });
};
// Without `rows`, the caller of <Tbody> gives them already made, wrapped in what
// it wants: their order is known once they are in the page.
const readRows = (table, columns, rowWindow) => {
  const rows = [];
  if (!table) {
    return rows;
  }
  let windowRead = false;
  for (const rowElement of table.rows) {
    if (rowWindow && rowElement.parentElement === rowWindow.tbody) {
      if (!windowRead) {
        windowRead = true;
        for (const id of rowWindow.ids) {
          rows.push({ id, inHead: false, cellCount: columns.length });
        }
      }
      continue;
    }
    const id = rowElement.getAttribute("data-row-id");
    if (id === null) {
      continue;
    }
    rows.push({
      id,
      inHead: rowElement.parentElement.tagName === "THEAD",
      cellCount: rowElement.cells.length,
    });
  }
  return rows;
};

const createTableGrid = ({ rows, columnIds }) => {
  const rowIndexById = new Map(rows.map((row, index) => [row.id, index]));
  const columnIndexById = new Map(columnIds.map((id, index) => [id, index]));

  const getValueAt = (x, y) => {
    const row = rows[y];
    if (!row || x < 0 || x >= columnIds.length || x >= row.cellCount) {
      return null;
    }
    return stringifyTableSelectionValue("cell", {
      columnId: columnIds[x],
      rowId: row.id,
    });
  };
  const getPosition = (value) => {
    if (typeof value !== "string") {
      return null;
    }
    const { type, columnId, rowId } = parseTableSelectionValue(value);
    if (type !== "cell") {
      return null;
    }
    const x = columnIndexById.get(columnId);
    const y = rowIndexById.get(rowId);
    if (x === undefined || y === undefined || x >= rows[y].cellCount) {
      return null;
    }
    return { x, y };
  };
  const getValuesBetween = (from, to, isRowIncluded = () => true) => {
    const [minX, maxX] = from.x < to.x ? [from.x, to.x] : [to.x, from.x];
    const [minY, maxY] = from.y < to.y ? [from.y, to.y] : [to.y, from.y];
    const values = [];
    for (let y = minY; y <= maxY; y++) {
      if (!isRowIncluded(rows[y])) {
        continue;
      }
      for (let x = minX; x <= maxX; x++) {
        const value = getValueAt(x, y);
        if (value !== null) {
          values.push(value);
        }
      }
    }
    return values;
  };
  const lastX = columnIds.length - 1;
  const lastY = rows.length - 1;

  return {
    getValueAt,
    getRowIndex: (rowId) => rowIndexById.get(rowId),
    getRowId: (y) => rows[y]?.id,
    has: (value) => getPosition(value) !== null,
    getAllValues: () =>
      getValuesBetween({ x: 0, y: 0 }, { x: lastX, y: lastY }),
    getBodyValues: () =>
      getValuesBetween(
        { x: 0, y: 0 },
        { x: lastX, y: lastY },
        (row) => !row.inHead,
      ),
    // Header cells and the others are not selected together.
    getRange: (fromValue, toValue) => {
      const from = getPosition(fromValue);
      const to = getPosition(toValue);
      if (!from || !to) {
        return [];
      }
      const { inHead } = rows[from.y];
      if (inHead !== rows[to.y].inHead) {
        return [];
      }
      return getValuesBetween(from, to, (row) => row.inHead === inHead);
    },
    getNeighbour: (value, xMove, yMove) => {
      const position = getPosition(value);
      if (!position) {
        return null;
      }
      return getValueAt(position.x + xMove, position.y + yMove);
    },
    /**
     * The last cell that way. With `sameSection`, the last of the headers for a
     * header and of the others for another cell.
     */
    getEnd: (value, xMove, yMove, { sameSection = false } = {}) => {
      const position = getPosition(value);
      if (!position) {
        return null;
      }
      const { inHead } = rows[position.y];
      let { x, y } = position;
      let end = value;
      while (true) {
        x += xMove;
        y += yMove;
        const next = getValueAt(x, y);
        if (next === null) {
          return end;
        }
        if (sameSection && rows[y].inHead !== inHead) {
          return end;
        }
        end = next;
      }
    },
    // The first row and the first column hold the headers: a cell there stands
    // for its column or its row.
    getValuesStoodFor: (value) => {
      const position = getPosition(value);
      if (!position) {
        return [];
      }
      const { x, y } = position;
      if (y === 0) {
        return getValuesBetween({ x, y: 0 }, { x, y: lastY });
      }
      if (x === 0) {
        return getValuesBetween({ x: 0, y }, { x: lastX, y });
      }
      return [];
    },
  };
};

export const ARROW_MOVES = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};
