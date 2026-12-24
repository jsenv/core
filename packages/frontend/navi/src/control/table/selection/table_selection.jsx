import { useLayoutEffect, useRef } from "preact/hooks";

import {
  createBaseSelectionController,
  useSelectionController,
} from "../../selection/selection.jsx";
import { ARROW_MOVES } from "./table_grid.js";

const css = /* css */ `
  @layer navi {
    .navi_table {
      --selection-border-color: var(--navi-selection-border-color, #0078d4);
      --selection-background-color: var(
        --navi-selection-background-color,
        #eaf1fd
      );
    }
  }

  .navi_table_cell[aria-selected="true"] {
    background-color: var(--selection-background-color);
  }

  /* One border */
  .navi_table_cell[data-selection-border-top]::after {
    box-shadow: inset 0 1px 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-right]::after {
    box-shadow: inset -1px 0 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-bottom]::after {
    box-shadow: inset 0 -1px 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-left]::after {
    box-shadow: inset 1px 0 0 0 var(--selection-border-color);
  }

  /* Two border combinations */
  .navi_table_cell[data-selection-border-top][data-selection-border-right]::after {
    box-shadow:
      inset 0 1px 0 0 var(--selection-border-color),
      inset -1px 0 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-top][data-selection-border-bottom]::after {
    box-shadow:
      inset 0 1px 0 0 var(--selection-border-color),
      inset 0 -1px 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-top][data-selection-border-left]::after {
    box-shadow:
      inset 0 1px 0 0 var(--selection-border-color),
      inset 1px 0 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-right][data-selection-border-bottom]::after {
    box-shadow:
      inset -1px 0 0 0 var(--selection-border-color),
      inset 0 -1px 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-right][data-selection-border-left]::after {
    box-shadow:
      inset -1px 0 0 0 var(--selection-border-color),
      inset 1px 0 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-bottom][data-selection-border-left]::after {
    box-shadow:
      inset 0 -1px 0 0 var(--selection-border-color),
      inset 1px 0 0 0 var(--selection-border-color);
  }

  /* Three border combinations */
  .navi_table_cell[data-selection-border-top][data-selection-border-right][data-selection-border-bottom]::after {
    box-shadow:
      inset 0 1px 0 0 var(--selection-border-color),
      inset -1px 0 0 0 var(--selection-border-color),
      inset 0 -1px 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-top][data-selection-border-bottom][data-selection-border-left]::after {
    box-shadow:
      inset 0 1px 0 0 var(--selection-border-color),
      inset 0 -1px 0 0 var(--selection-border-color),
      inset 1px 0 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-top][data-selection-border-right][data-selection-border-left]::after {
    box-shadow:
      inset 0 1px 0 0 var(--selection-border-color),
      inset -1px 0 0 0 var(--selection-border-color),
      inset 1px 0 0 0 var(--selection-border-color);
  }
  .navi_table_cell[data-selection-border-right][data-selection-border-bottom][data-selection-border-left]::after {
    box-shadow:
      inset -1px 0 0 0 var(--selection-border-color),
      inset 0 -1px 0 0 var(--selection-border-color),
      inset 1px 0 0 0 var(--selection-border-color);
  }

  /* Four border combinations (full selection) */
  .navi_table_cell[data-selection-border-top][data-selection-border-right][data-selection-border-bottom][data-selection-border-left]::after {
    box-shadow:
      inset 0 1px 0 0 var(--selection-border-color),
      inset -1px 0 0 0 var(--selection-border-color),
      inset 0 -1px 0 0 var(--selection-border-color),
      inset 1px 0 0 0 var(--selection-border-color);
  }
`;

export const useTableSelectionController = ({
  tableRef,
  readGrid,
  selection,
  onSelectionChange,
  selectionColor,
}) => {
  import.meta.css = css;

  const selectionController = useSelectionController({
    elementRef: tableRef,
    value: selection,
    onChange: onSelectionChange,
    createController: (options) =>
      createTableSelectionController(options, readGrid, tableRef),
  });

  const borderedCellsRef = useRef([]);
  const updateBorders = () => {
    const table = tableRef.current;
    if (!table) {
      return;
    }
    borderedCellsRef.current = updateSelectionBorders(
      table,
      selectionController,
      readGrid,
      borderedCellsRef.current,
    );
  };
  useLayoutEffect(updateBorders, [selection]);

  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) {
      return;
    }
    if (selectionColor) {
      table.style.setProperty("--selection-border-color", selectionColor);
    } else {
      table.style.removeProperty("--selection-border-color");
    }
  }, [selectionColor]);

  return [selectionController, updateBorders];
};

// The items are the values of the cells, found in the grid: a cell can be
// selected, extended to or jumped to without being in the page.
const createTableSelectionController = (options, readGrid, tableRef) => {
  const registry = new Set();
  const controller = createBaseSelectionController({
    ...options,
    registry,
    type: "grid",
    getItem: (element) =>
      element.closest(".navi_table_cell").getAttribute("data-value"),
    getItemValue: (value) => value,
    // A table leaving the page takes its cells with it: they are not gone from
    // what it shows.
    createGoneReader: () => {
      if (!tableRef.current) {
        return () => false;
      }
      const grid = readGrid();
      return (value) => !grid.has(value);
    },
    readSelectAllValues: () => readGrid().getBodyValues(),
    createImpactReader: () => {
      const grid = readGrid();
      const impactByValue = new Map();
      for (const element of registry) {
        const { _selectionImpact } = element;
        if (_selectionImpact !== undefined) {
          impactByValue.set(
            element.getAttribute("data-value"),
            _selectionImpact,
          );
        }
      }
      let allValues;
      return (value) => {
        if (!impactByValue.has(value)) {
          return grid.getValuesStoodFor(value);
        }
        if (!allValues) {
          allValues = grid.getAllValues();
        }
        return impactByValue.get(value)?.(allValues) || [];
      };
    },
    navigationMethods: {
      getElementRange: (from, to) => readGrid().getRange(from, to),
      getElementAfter: (value) => readGrid().getNeighbour(value, 1, 0),
      getElementBefore: (value) => readGrid().getNeighbour(value, -1, 0),
      getElementBelow: (value) => readGrid().getNeighbour(value, 0, 1),
      getElementAbove: (value) => readGrid().getNeighbour(value, 0, -1),
      getElementAtEnd: (value, key) =>
        readGrid().getEnd(value, ...ARROW_MOVES[key], { sameSection: true }),
    },
  });
  controller.axis = { x: true, y: true };
  return controller;
};

const SELECTION_BORDERS = [
  ["data-selection-border-top", 0, -1],
  ["data-selection-border-right", 1, 0],
  ["data-selection-border-bottom", 0, 1],
  ["data-selection-border-left", -1, 0],
];
// A selected cell draws a border on each side where its neighbour is not
// selected, so any shape gets its own outline. The row next to it may not be in
// the page: the selection answers for it. Returns the selected cells, the only
// ones the next update has borders to take from.
const updateSelectionBorders = (
  tableElement,
  selectionController,
  readGrid,
  borderedCells,
) => {
  const selectedCells = new Set();
  if (selectionController.value.length > 0) {
    const cellsByRowId = new Map();
    for (const rowElement of tableElement.rows) {
      const rowId = rowElement.getAttribute("data-row-id");
      if (rowId === null) {
        continue;
      }
      cellsByRowId.set(rowId, rowElement.cells);
      for (const cell of rowElement.cells) {
        if (
          selectionController.isValueSelected(cell.getAttribute("data-value"))
        ) {
          selectedCells.add(cell);
        }
      }
    }
    if (selectedCells.size > 0) {
      const grid = readGrid();
      for (const cell of selectedCells) {
        const rowId = cell.parentElement.getAttribute("data-row-id");
        const x = cell.cellIndex;
        const y = grid.getRowIndex(rowId);
        for (const [attribute, xMove, yMove] of SELECTION_BORDERS) {
          const neighbourCells = cellsByRowId.get(grid.getRowId(y + yMove));
          const neighbourSelected = neighbourCells
            ? selectedCells.has(neighbourCells[x + xMove])
            : selectionController.isValueSelected(
                grid.getValueAt(x + xMove, y + yMove),
              );
          cell.toggleAttribute(attribute, !neighbourSelected);
        }
      }
    }
  }
  for (const cell of borderedCells) {
    if (selectedCells.has(cell)) {
      continue;
    }
    for (const [attribute] of SELECTION_BORDERS) {
      cell.removeAttribute(attribute);
    }
  }
  return selectedCells;
};
