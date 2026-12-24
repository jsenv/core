import { useLayoutEffect, useRef } from "preact/hooks";

import { useSelectionController } from "../../selection/selection.jsx";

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
  selection,
  onSelectionChange,
  selectionColor,
}) => {
  import.meta.css = css;

  const selectionController = useSelectionController({
    elementRef: tableRef,
    layout: "grid",
    value: selection,
    onChange: onSelectionChange,
    selectAllName: "cell",
  });

  const borderedCellsRef = useRef([]);
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) {
      return;
    }
    borderedCellsRef.current = updateSelectionBorders(
      table,
      selection,
      borderedCellsRef.current,
    );
  }, [selection]);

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

  return selectionController;
};

const SELECTION_BORDERS = [
  ["data-selection-border-top", 0, -1],
  ["data-selection-border-right", 1, 0],
  ["data-selection-border-bottom", 0, 1],
  ["data-selection-border-left", -1, 0],
];
// A selected cell draws a border on each side where its neighbour is not
// selected, so any shape gets its own outline. Returns the selected cells, the
// only ones the next update has borders to take from.
const updateSelectionBorders = (tableElement, selection, borderedCells) => {
  const selectedCells = [];
  if (selection.length > 0) {
    const valueSet = new Set(selection);
    for (const row of tableElement.rows) {
      for (const cell of row.cells) {
        if (valueSet.has(cell.getAttribute("data-value"))) {
          selectedCells.push(cell);
        }
      }
    }
  }
  const selectedCellSet = new Set(selectedCells);
  for (const cell of borderedCells) {
    if (selectedCellSet.has(cell)) {
      continue;
    }
    for (const [attribute] of SELECTION_BORDERS) {
      cell.removeAttribute(attribute);
    }
  }
  for (const cell of selectedCells) {
    const { rows } = tableElement;
    const x = cell.cellIndex;
    const y = cell.parentElement.rowIndex;
    for (const [attribute, xMove, yMove] of SELECTION_BORDERS) {
      const neighbour = rows[y + yMove]?.cells[x + xMove];
      cell.toggleAttribute(attribute, !selectedCellSet.has(neighbour));
    }
  }
  return selectedCells;
};
