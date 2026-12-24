/**
 * Table Component with Custom Border and Selection System
 *
 * PROBLEM: We want to draw selected table cells with a clear visual perimeter
 *
 * ATTEMPTED SOLUTIONS & THEIR ISSUES:
 *
 * 1. Drawing selection outside the table:
 *    - z-index issues: Hard to ensure selection appears above all table elements
 *    - Performance issues: Constant recalculation during resizing, scrolling, etc.
 *    - Positioning complexity: Managing absolute positioning relative to table cells
 *
 * 2. Using native CSS table cell borders:
 *    - Border rendering artifacts: CSS borders are not rendered as straight lines,
 *      making selection perimeter imperfect (especially with thick borders)
 *    - Border-collapse compatibility: Native border-collapse causes sticky elements
 *      to lose borders while scrolling in some browsers
 *    - Dimension changes: Custom border-collapse (manually disabling adjacent borders)
 *      changes cell dimensions, making selection outline visible and inconsistent
 *
 * SOLUTION: Custom border system using box-shadow
 *
 * KEY PRINCIPLES:
 * - Use inset box-shadow to ensure borders appear above table cell backgrounds
 * - Use ::before pseudo-elements with position: absolute for flexible positioning
 * - Each cell draws its own borders; `borderCollapse` (on by default) keeps only
 *   the right and bottom ones, plus top on the first row and left on the first column
 * - Selection borders override table borders using higher CSS specificity
 * - Sticky borders use thicker box-shadows in an accent color
 *
 * TECHNICAL IMPLEMENTATION:
 * - All borders use inset box-shadow with specific directional mapping:
 *   * Top: inset 0 1px 0 0
 *   * Right: inset -1px 0 0 0
 *   * Bottom: inset 0 -1px 0 0
 *   * Left: inset 1px 0 0 0
 * - Selection borders override table borders in the same pseudo-element
 * - Sticky borders replace regular borders with thicker colored variants
 *
 * Note how border disappear for sticky elements when using border-collapse (https://bugzilla.mozilla.org/show_bug.cgi?id=1727594)
 */

import {
  addActiveElementEffect,
  getKeyboardEventDefaultAction,
  isFocusNavMarked,
  preventFocusNav,
} from "@jsenv/dom";
import { createContext, toChildArray } from "preact";
import { memo } from "preact/compat";
import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";

import { useKeyboardShortcuts } from "../../keyboard/keyboard_shortcuts.js";
import { compareTwoJsValues } from "../../utils/compare_two_js_values.js";
import { useFocusGroup } from "../../utils/focus/use_focus_group.js";
import { createIsolatedItemTracker } from "../../utils/item_tracker/isolated_item_tracker.jsx";
import { useItemTracker } from "../../utils/item_tracker/use_item_tracker.js";
import { useGeneratedId } from "../../utils/use_generated_id.js";
import { useStableCallback } from "../../utils/use_stable_callback.js";
import { withPropsClassName } from "../../utils/with_props_class_name.js";
import { Editable, useEditionController } from "../edition/editable.jsx";
import {
  createSelectionKeyboardShortcuts,
  useSelectableElement,
} from "../selection/selection.jsx";
import {
  initDragTableColumnViaPointer,
  TableColumnDropPreview,
  TableDragCloneContainer,
  TableDragContext,
  useTableDragContextValue,
} from "./drag/table_drag.jsx";
import {
  TableCellColumnResizeHandles,
  TableCellRowResizeHandles,
  TableColumnResizer,
  TableRowResizer,
} from "./resize/table_resize.jsx";
import {
  TableSizeContext,
  useTableSizeContextValue,
} from "./resize/table_size.js";
import { ARROW_MOVES, readTableGrid } from "./selection/table_grid.js";
import {
  parseTableSelectionValue,
  stringifyTableSelectionValue,
  TableSelectionContext,
  useTableSelectionContextValue,
  useTableSelectionPart,
} from "./selection/table_selection.js";
import { useTableSelectionController } from "./selection/table_selection.jsx";
import { useStickyGroup } from "./sticky/sticky_group.js";
import {
  TableStickyContext,
  useTableStickyContextValue,
} from "./sticky/table_sticky.js";
import "./sticky/table_sticky.jsx";
import { TableStickyFrontier } from "./sticky/table_sticky.jsx";
import { installTableCss } from "./table_css.js";
import { TableUI } from "./table_ui.jsx";
import {
  TableRowWindowContext,
  WindowRowContext,
} from "./window/table_row_window.js";
import { TableRowWindow } from "./window/table_row_window.jsx";

const [useColumnTrackerProviders, useRegisterColumn, useColumnByIndex] =
  /*#__PURE__*/ createIsolatedItemTracker();

const TableRowTrackerContext = createContext(null);
const useRegisterRow = (rowItem) => {
  const tracker = useContext(TableRowTrackerContext);
  return tracker.useTrackItem(rowItem);
};
// A row learns its rank by rendering, and the DOM has the last word: a row added
// between two others, sorted or following a removed one rendered with another.
const TableRowRanksContext = createContext(null);
const createRowRanks = (tableRef, rowTracker) => {
  const rankedRowMap = new Map(); // <tr> → { id, rowIndex, render }
  let checkScheduled = false;
  const check = () => {
    checkScheduled = false;
    const table = tableRef.current;
    if (!table) {
      return;
    }
    const rankedRows = [];
    for (const rowElement of table.rows) {
      const rankedRow = rankedRowMap.get(rowElement);
      if (rankedRow) {
        rankedRows.push(rankedRow);
      }
    }
    rowTracker.setOrder(rankedRows.map(({ id }) => id));
    for (let i = 0; i < rankedRows.length; i++) {
      const { id, rowIndex, render } = rankedRows[i];
      if (rowIndex === i) {
        continue;
      }
      // Two rows with the same id cannot both have their rank: rendering would
      // not give it to them.
      if (rowTracker.getTrackedItemByIndex(i)?.id === id) {
        render();
      }
    }
  };
  const scheduleCheck = () => {
    if (checkScheduled) {
      return;
    }
    checkScheduled = true;
    queueMicrotask(check);
  };
  return {
    set: (rowElement, rankedRow) => {
      rankedRowMap.set(rowElement, rankedRow);
      scheduleCheck();
    },
    delete: (rowElement) => {
      rankedRowMap.delete(rowElement);
      scheduleCheck();
    },
  };
};
const useRowRank = (rowRef, id, rowIndex, { enabled }) => {
  const rowRanks = useContext(TableRowRanksContext);
  const [, setRenderCount] = useState(0);
  useLayoutEffect(() => {
    if (enabled) {
      rowRanks.set(rowRef.current, {
        id,
        rowIndex,
        render: () => setRenderCount((count) => count + 1),
      });
    }
  });
  useLayoutEffect(() => {
    const rowElement = rowRef.current;
    return () => {
      rowRanks.delete(rowElement);
    };
  }, []);
};

const ColumnProducerProviderContext = createContext();
const ColumnConsumerProviderContext = createContext();
const RowContext = createContext();
const ColumnIndexContext = createContext();
const RowIndexContext = createContext();

// One array for every render without a selection: a new one says it changed.
const NO_SELECTION = [];

const TableSectionContext = createContext();
const useIsInTableHead = () => useContext(TableSectionContext) === "head";

/**
 * Table — a spreadsheet-like table: cells, rows and columns selected, columns
 * reordered by drag, columns and rows resized, leading ones kept in view. Every
 * piece of state is the caller's: a prop holds it, a callback says how it changes.
 *
 * Its children are a `<Colgroup>` holding one `<Col id>` per column, then `<Thead>`
 * and `<Tbody>` holding `<Tr id>`s of `<TableCell>`s, as many as there are columns.
 *
 * @type {import("preact").FunctionComponent<{
 *   id?: string,
 *   selection?: string[],
 *   onSelectionChange?: (selection: string[]) => void,
 *   selectionColor?: string,
 *   onColumnOrderChange?: (columnIds: string[]) => void,
 *   onColumnSizeChange?: (width: number, columnIndex: number, column: object) => void,
 *   onRowSizeChange?: (height: number, rowIndex: number, row: object) => void,
 *   stickyLeftFrontierColumnIndex?: number,
 *   onStickyLeftFrontierChange?: (columnIndex: number) => void,
 *   stickyTopFrontierRowIndex?: number,
 *   onStickyTopFrontierChange?: (rowIndex: number) => void,
 *   borderCollapse?: boolean,
 *   maxWidth?: number,
 *   maxHeight?: number,
 *   overflow?: string,
 *   children?: import("preact").ComponentChildren,
 * }>}
 * @param {string[]} [props.selection]
 *   What is selected, as the strings `stringifyTableSelectionValue()` makes. Read it
 *   with `isCellSelected`, `isRowSelected`, `isColumnSelected`.
 * @param {(columnIds: string[]) => void} [props.onColumnOrderChange]
 *   Given, columns can be dragged by their header (see `useOrderedColumns` to keep
 *   the order; `<Col immovable>` opts one out).
 * @param {number} [props.stickyLeftFrontierColumnIndex=-1]
 *   The last column that stays in view while the others scroll, -1 for none.
 *   `stickyTopFrontierRowIndex` is the same for rows.
 * @param {number} [props.maxWidth] In px, as `maxHeight`: past it the table scrolls.
 */
export const Table = (props) => {
  installTableCss();
  const tableDefaultRef = useRef();
  const tableDefaultId = `table-${useGeneratedId()}`;
  const {
    id = tableDefaultId,
    selection = NO_SELECTION,
    selectionColor,
    onSelectionChange,
    onColumnSizeChange,
    onRowSizeChange,
    borderCollapse = true,
    stickyLeftFrontierColumnIndex = -1,
    onStickyLeftFrontierChange,
    stickyTopFrontierRowIndex = -1,
    onStickyTopFrontierChange,
    onColumnOrderChange,
    maxWidth,
    maxHeight,
    overflow,
    children,
  } = props;
  const ref = props.ref || tableDefaultRef;
  const tableContainerRef = useRef();
  const tableUIRef = useRef();

  const [ColumnProducerProvider, ColumnConsumerProvider, columns] =
    useColumnTrackerProviders();
  const rowTracker = useItemTracker();
  const [rowRanks] = useState(() => createRowRanks(ref, rowTracker));

  // selection
  const rowWindowRef = useRef(null);
  const readGrid = useStableCallback(() =>
    readTableGrid(ref.current, columns, rowWindowRef.current),
  );
  const [selectionController, updateSelectionBorders] =
    useTableSelectionController({
      tableRef: ref,
      readGrid,
      selection,
      onSelectionChange,
      selectionColor,
    });
  const selectionContextValue = useTableSelectionContextValue(
    selection,
    selectionController,
    Boolean(onSelectionChange),
  );

  const onRowsMounted = useStableCallback(updateSelectionBorders);
  const [rowWindowContextValue] = useState(() => {
    return {
      tableRef: ref,
      rowWindowRef,
      rowTracker,
      columns,
      onRowsMounted,
    };
  });

  useArrowsBetweenCells(ref, readGrid, rowWindowRef);
  useFocusGroup(ref);
  useFocusedCellAttribute(ref);

  // sticky
  useStickyGroup(tableContainerRef, {
    elementSelector: ".navi_table",
    elementReceivingCumulativeStickyPositionRef: tableUIRef,
  });
  const stickyContextValue = useTableStickyContextValue({
    stickyLeftFrontierColumnIndex,
    stickyTopFrontierRowIndex,
    onStickyLeftFrontierChange,
    onStickyTopFrontierChange,
  });

  // drag columns
  const tableRootRef = useRef();
  const setColumnOrder = (columnIdsNewOrder) => {
    // the code below ensures we re-render the selection when column are re-ordered
    // forcing each previously selected <td> to unselect and newly selected <td> to be selected
    // (because the corresponding DOM node is now different)
    onSelectionChange?.([...selection]);
    onColumnOrderChange?.(columnIdsNewOrder);
  };
  const tableDragCloneContainerRef = useRef();
  const tableColumnDropPreviewRef = useRef();
  const dragContextValue = useTableDragContextValue({
    tableDragCloneContainerRef,
    tableColumnDropPreviewRef,
    setColumnOrder,
    columns,
    canChangeColumnOrder: Boolean(onColumnOrderChange),
  });

  // Edition starts from a cell holding the focus itself. Once started, the
  // focus is in the cell's field and its keys are the field's: an Enter there
  // validates, it must not start edition again.
  // Asked of the cell the key was pressed in: by the time it is heard here, the
  // field may have ended its edition and given the focus back to its cell.
  const canStartEditing = (e) =>
    dragContextValue.grabTarget === null && e.target.tagName === "TD";
  // The key starting edition is its first keystroke, typed by Editable
  // (initialValue). Its default is prevented: the browser would type it a
  // second time into the field that takes the focus during this keydown.
  // Only a cell that takes the request does so: any other leaves the key to
  // the browser.
  const startEditingWithKey = (e) => {
    const editRequestedEvent = new CustomEvent("editrequested", {
      bubbles: false,
      cancelable: true,
      detail: { initialValue: e.key },
    });
    document.activeElement.dispatchEvent(editRequestedEvent);
    if (editRequestedEvent.defaultPrevented) {
      e.preventDefault();
    }
    return true;
  };
  useKeyboardShortcuts(ref, [
    ...createSelectionKeyboardShortcuts(selectionController, {
      toggleEnabled: true,
      enabled: () => dragContextValue.grabTarget === null,
    }),
    {
      key: "enter",
      description: "Edit table cell content",
      enabled: canStartEditing,
      handler: () => {
        document.activeElement.dispatchEvent(
          new CustomEvent("editrequested", { bubbles: false }),
        );
        return true;
      },
    },
    {
      key: "character",
      description: "Start editing table cell content",
      enabled: canStartEditing,
      handler: startEditingWithKey,
    },
  ]);

  // resizing
  const columnResizerRef = useRef();
  const rowResizerRef = useRef();
  const tableSizeContextValue = useTableSizeContextValue({
    onColumnSizeChange,
    onRowSizeChange,
    columns,
    rowTracker,
    rowWindowRef,
    columnResizerRef,
    rowResizerRef,
  });

  return (
    <div
      ref={tableRootRef}
      className="navi_table_root"
      style={{
        overflow,
        "--table-max-width": maxWidth ? `${maxWidth}px` : undefined,
        "--table-max-height": maxHeight ? `${maxHeight}px` : undefined,
      }}
    >
      <div ref={tableContainerRef} className="navi_table_container">
        <table
          ref={ref}
          id={id}
          className="navi_table"
          // What aria-selected and aria-multiselectable are valid in, and what
          // the arrow keys walking the cells make of the table.
          role="grid"
          aria-multiselectable={onSelectionChange ? "true" : undefined}
          data-multiselection={selection.length > 1 ? "" : undefined}
          data-border-collapse={borderCollapse ? "" : undefined}
          data-droppable=""
        >
          <TableSizeContext.Provider value={tableSizeContextValue}>
            <TableSelectionContext.Provider value={selectionContextValue}>
              <TableDragContext.Provider value={dragContextValue}>
                <TableStickyContext.Provider value={stickyContextValue}>
                  <ColumnProducerProviderContext.Provider
                    value={ColumnProducerProvider}
                  >
                    <ColumnConsumerProviderContext.Provider
                      value={ColumnConsumerProvider}
                    >
                      <TableRowTrackerContext.Provider value={rowTracker}>
                        <TableRowRanksContext.Provider value={rowRanks}>
                          <TableRowWindowContext.Provider
                            value={rowWindowContextValue}
                          >
                            {children}
                          </TableRowWindowContext.Provider>
                        </TableRowRanksContext.Provider>
                      </TableRowTrackerContext.Provider>
                    </ColumnConsumerProviderContext.Provider>
                  </ColumnProducerProviderContext.Provider>
                </TableStickyContext.Provider>
              </TableDragContext.Provider>
            </TableSelectionContext.Provider>
          </TableSizeContext.Provider>
        </table>
        <TableUI ref={tableUIRef} tableRef={ref} tableId={id}>
          <TableStickyContext.Provider value={stickyContextValue}>
            <TableStickyFrontier tableRef={ref} rowWindowRef={rowWindowRef} />
          </TableStickyContext.Provider>
          <TableColumnResizer ref={columnResizerRef} />
          <TableRowResizer ref={rowResizerRef} />
          <TableDragCloneContainer
            ref={tableDragCloneContainerRef}
            tableId={id}
          />
          <TableColumnDropPreview ref={tableColumnDropPreviewRef} />
        </TableUI>
      </div>
    </div>
  );
};
// The arrows move the focus in the grid, to a cell found by its ids. Ahead of the
// focus group, which answers for the rest: Tab, and what is in the table without
// being one of its cells.
const useArrowsBetweenCells = (tableRef, readGrid, rowWindowRef) => {
  useLayoutEffect(() => {
    const table = tableRef.current;
    const onkeydown = (e) => {
      const move = ARROW_MOVES[e.key];
      if (!move || isFocusNavMarked(e)) {
        return;
      }
      const defaultAction = getKeyboardEventDefaultAction(e);
      if (
        defaultAction &&
        defaultAction !== "scroll" &&
        defaultAction !== "focus_nav"
      ) {
        // The key is the one of a field: its caret, its value.
        return;
      }
      const cell = document.activeElement.closest(".navi_table_cell");
      if (!cell || cell.closest(".navi_table") !== table) {
        return;
      }
      const grid = readGrid();
      const value = cell.getAttribute("data-value");
      const valueToFocus =
        e.metaKey || e.ctrlKey
          ? // With Shift, the focus stops where the selection does.
            grid.getEnd(value, ...move, { sameSection: e.shiftKey })
          : grid.getNeighbour(value, ...move);
      if (valueToFocus === null) {
        return;
      }
      let cellToFocus = findCellElement(table, valueToFocus);
      if (!cellToFocus && rowWindowRef.current) {
        const { rowId } = parseTableSelectionValue(valueToFocus);
        rowWindowRef.current.reveal(rowId);
        cellToFocus = findCellElement(table, valueToFocus);
      }
      if (!cellToFocus) {
        return;
      }
      e.preventDefault();
      preventFocusNav(e);
      cellToFocus.focus();
    };
    table.addEventListener("keydown", onkeydown);
    return () => {
      table.removeEventListener("keydown", onkeydown);
    };
  }, []);
};
const findCellElement = (table, value) => {
  for (const row of table.rows) {
    for (const cell of row.cells) {
      if (cell.getAttribute("data-value") === value) {
        return cell;
      }
    }
  }
  return null;
};
// The cell holding the focus wears [data-focus], an attribute so that it is
// copied to the dragged copy of the cell. Written on the element: rendered, each
// move of the focus would render every cell of the table to change two.
const useFocusedCellAttribute = (tableRef) => {
  useLayoutEffect(() => {
    let focusedCell = null;
    const removeActiveElementEffect = addActiveElementEffect(
      (activeElement) => {
        focusedCell?.removeAttribute("data-focus");
        focusedCell = null;
        if (
          activeElement?.matches(".navi_table_cell") &&
          activeElement.closest(".navi_table") === tableRef.current
        ) {
          focusedCell = activeElement;
          focusedCell.setAttribute("data-focus", "");
        }
      },
    );
    return () => {
      removeActiveElementEffect();
      focusedCell?.removeAttribute("data-focus");
    };
  }, []);
};

// The same object as long as it says the same thing: a column and a row are
// props of their cells, a new object would render them all.
const useStableDescription = (description) => {
  const descriptionRef = useRef(description);
  if (!compareTwoJsValues(descriptionRef.current, description)) {
    descriptionRef.current = description;
  }
  return descriptionRef.current;
};

/** Holds one `<Col>` per column, as many as each row has cells. */
export const Colgroup = ({ children }) => {
  const ColumnProducerProvider = useContext(ColumnProducerProviderContext);
  return (
    <colgroup className="navi_colgroup">
      <ColumnProducerProvider>{children}</ColumnProducerProvider>
    </colgroup>
  );
};
/**
 * A column. What a cell can say for itself, said for all the cells of the
 * column; a prop on the cell wins.
 *
 * @type {import("preact").FunctionComponent<{
 *   id: string,
 *   index?: number,
 *   width?: number,
 *   minWidth?: number,
 *   maxWidth?: number,
 *   immovable?: boolean,
 *   backgroundColor?: string,
 *   selfAlignX?: "start" | "center" | "end",
 *   selfAlignY?: "start" | "center" | "end",
 * }>}
 * @param {number} [props.minWidth] In px, with `maxWidth`: how far a resize goes.
 */
export const Col = ({
  id,
  index,
  width,
  minWidth,
  maxWidth,
  immovable,
  backgroundColor,
  selfAlignX,
  selfAlignY,
}) => {
  const column = useStableDescription({
    id,
    width,
    minWidth,
    maxWidth,
    immovable,
    backgroundColor,
    selfAlignX,
    selfAlignY,
  });
  const columnIndex = useRegisterColumn(id, column, index);
  const { stickyLeftFrontierColumnIndex } = useContext(TableStickyContext);
  const isStickyLeft = columnIndex <= stickyLeftFrontierColumnIndex;

  return (
    <col
      className="navi_col"
      id={id}
      data-sticky-left={isStickyLeft ? "" : undefined}
      data-drag-sticky-left-frontier={isStickyLeft ? "" : undefined}
      data-drag-obstacle={immovable ? "move-column" : undefined}
      style={{
        minWidth: width ? `${width}px` : undefined,
        maxWidth: width ? `${width}px` : undefined,
      }}
    />
  );
};
/** Rows whose cells are column headers: a press on one selects the column. */
export const Thead = ({ children }) => {
  return (
    <thead>
      <TableSectionContext.Provider value="head">
        {children}
      </TableSectionContext.Provider>
    </thead>
  );
};
/**
 * The rows. Given as children, they are all in the page. Given as data, only the
 * ones on screen are, and some around.
 *
 * @type {import("preact").FunctionComponent<{
 *   rows?: { id: string | number }[],
 *   children: import("preact").ComponentChildren | ((row: any, index: number) => import("preact").VNode),
 * }>}
 * @param {object[]} [props.rows] What each row is about, with an `id` its `<Tr>`
 *   takes. The children are then a function drawing the `<Tr>` of a row, and each
 *   `<Col>` needs a `width`.
 */
export const Tbody = ({ rows, children }) => {
  if (rows) {
    return (
      <TableSectionContext.Provider value="body">
        <TableRowWindow rows={rows}>{children}</TableRowWindow>
      </TableSectionContext.Provider>
    );
  }
  return (
    <tbody>
      <TableSectionContext.Provider value="body">
        {children}
      </TableSectionContext.Provider>
    </tbody>
  );
};
/**
 * A row.
 *
 * @type {import("preact").FunctionComponent<{
 *   id?: string,
 *   height?: number,
 *   minHeight?: number,
 *   maxHeight?: number,
 *   backgroundColor?: string,
 *   children?: import("preact").ComponentChildren,
 * }>}
 * @param {string} [props.id] Required as soon as the table has a selection, which
 *   names its cells with it.
 * @param {number} [props.minHeight] In px, with `maxHeight`: how far a resize goes.
 * @param {string} [props.backgroundColor] For its cells; the one of a cell or of
 *   its column wins.
 */
export const Tr = ({
  id,
  height,
  minHeight,
  maxHeight,
  backgroundColor,
  children,
}) => {
  const { selectionEnabled } = useContext(TableSelectionContext);
  const { stickyTopFrontierRowIndex } = useContext(TableStickyContext);
  const generatedId = useGeneratedId();
  const windowRow = useContext(WindowRowContext);
  if (windowRow) {
    id = windowRow.id;
  }
  if (id === undefined || id === null) {
    if (import.meta.dev && selectionEnabled) {
      console.warn(
        `<Tr> needs an "id" in a table with a selection: the values of its cells are made of it.`,
      );
    }
    // The rows are tracked by id: without one of their own they would all be
    // the same row.
    id = generatedId;
  }
  if (selectionEnabled) {
    // we need strings as this value is going to be used in data attributes and when generating cell ids
    id = String(id);
  }
  const description = useStableDescription({
    id,
    height,
    minHeight,
    maxHeight,
    backgroundColor,
  });
  // A row of a window has its place from the rows, those out of the page
  // counted: the tracker, which ranks what is in it, leaves it out.
  const rowIndexTracked = useRegisterRow(
    windowRow ? { id, role: "presentation" } : description,
  );
  const rowRef = useRef(null);
  useRowRank(rowRef, id, rowIndexTracked, { enabled: !windowRow });
  if (windowRow) {
    windowRow.row = description;
  }
  const rowIndex = windowRow ? windowRow.rowIndex : rowIndexTracked;
  const ColumnConsumerProvider = useContext(ColumnConsumerProviderContext);

  const isStickyTop = rowIndex <= stickyTopFrontierRowIndex;
  const isStickyTopFrontier = rowIndex === stickyTopFrontierRowIndex;
  const isRowSelected = useTableSelectionPart(({ rowIdSet }) =>
    rowIdSet.has(id),
  );

  children = toChildArray(children);

  /* We use <TableRowCells> to be able to provide <ColumnConsumerProvider />  
  that is needed by useColumnByIndex */

  return (
    <tr
      ref={rowRef}
      className="navi_tr"
      data-row-id={id}
      aria-rowindex={windowRow ? rowIndex + 1 : undefined}
      aria-selected={selectionEnabled ? isRowSelected : undefined}
      data-sticky-top={isStickyTop ? "" : undefined}
      data-drag-sticky-top-frontier={isStickyTopFrontier ? "" : undefined}
      style={{
        height: height ? `${height}px` : undefined,
        maxHeight: height ? `${height}px` : undefined,
      }}
    >
      <ColumnConsumerProvider>
        <TableRowCells rowIndex={rowIndex} row={description}>
          {children}
        </TableRowCells>
      </ColumnConsumerProvider>
    </tr>
  );
};

const TableRowCells = ({ children, rowIndex, row }) => {
  return (
    <RowContext.Provider value={row}>
      <RowIndexContext.Provider value={rowIndex}>
        {children.map((child, columnIndex) => {
          const column = useColumnByIndex(columnIndex);
          if (!column) {
            throw new Error(
              `No column for cell ${columnIndex}:${rowIndex}.
Make sure the number of <Col> in the <Colgroup> matches the number of cells in each row.`,
            );
          }
          return (
            <ColumnIndexContext.Provider key={column.id} value={columnIndex}>
              {child}
            </ColumnIndexContext.Provider>
          );
        })}
      </RowIndexContext.Provider>
    </RowContext.Provider>
  );
};

/**
 * A cell, a `<th>` in a `<Thead>`. In the first row and the first column it is a header:
 * it selects, resizes and moves its column or its row.
 *
 * @type {import("preact").FunctionComponent<{
 *   children?: import("preact").ComponentChildren,
 *   value?: any,
 *   valueSignal?: import("@preact/signals").Signal<any>,
 *   action?: Function | object,
 *   name?: string,
 *   canSelectAll?: boolean,
 *   canDragColumn?: boolean,
 *   canResizeWidth?: boolean,
 *   canResizeHeight?: boolean,
 *   selectionImpact?: (allValues: string[]) => string[],
 *   backgroundColor?: string,
 *   selfAlignX?: "start" | "center" | "end",
 *   selfAlignY?: "start" | "center" | "end",
 *   bold?: boolean,
 *   cursor?: string,
 *   onClick?: (event: MouseEvent) => void,
 *   className?: string,
 *   style?: object,
 * }>}
 * @param {Function|object} [props.action] Makes the cell editable, by a double click, Enter or
 *   typing in it, and runs with the new value.
 * @param {any} [props.value] What the edition starts from, the children by default.
 * @param {boolean} [props.canSelectAll] On the top left cell: it selects every cell.
 * @param {boolean} [props.canDragColumn] Yes by default in the first row, when the table
 *   has an `onColumnOrderChange` and the column is not `immovable`.
 * @param {boolean} [props.canResizeWidth] Yes by default in the first row;
 *   `canResizeHeight` in the first column.
 * @param {(allValues: string[]) => string[]} [props.selectionImpact] Which of the table's
 *   values selecting this cell selects.
 */
export const TableCell = (props) => {
  const columnIndex = useContext(ColumnIndexContext);
  const column = useColumnByIndex(columnIndex);
  const row = useContext(RowContext);
  const rowIndex = useContext(RowIndexContext);
  // Functions are written inline by the caller, new at each of its renders:
  // stable here, they do not make the cell render.
  const { action, onClick, selectionImpact } = props;
  const actionIsPlainFunction =
    typeof action === "function" && !action.isAction;
  const actionStable = useStableCallback(
    actionIsPlainFunction ? action : undefined,
  );

  return (
    <TableCellUI
      {...props}
      action={actionIsPlainFunction ? actionStable : action}
      onClick={useStableCallback(onClick)}
      selectionImpact={useStableCallback(selectionImpact)}
      column={column}
      row={row}
      columnIndex={columnIndex}
      rowIndex={rowIndex}
    />
  );
};
// The caller holds the selection, so moving it renders the whole table: a cell
// whose props say the same thing is left alone.
const areCellPropsEqual = (prevProps, nextProps) => {
  const nextKeys = Object.keys(nextProps);
  if (nextKeys.length !== Object.keys(prevProps).length) {
    return false;
  }
  for (const key of nextKeys) {
    if (!Object.hasOwn(prevProps, key)) {
      return false;
    }
    const prev = prevProps[key];
    const next = nextProps[key];
    if (prev === next) {
      continue;
    }
    if (key === "style" && compareTwoJsValues(prev, next)) {
      continue;
    }
    if (key === "children" && isSameText(prev, next)) {
      continue;
    }
    return false;
  }
  return true;
};
// `{count} items` is an array, new at each render.
const isSameText = (prev, next) => {
  if (!Array.isArray(prev) || !Array.isArray(next)) {
    return false;
  }
  if (prev.length !== next.length) {
    return false;
  }
  return next.every(
    (child, index) => child === prev[index] && typeof child !== "object",
  );
};
const TableCellUI = /*#__PURE__*/ memo((props) => {
  const cellDefaultRef = useRef();
  const {
    column,
    row,
    columnIndex,
    rowIndex,
    className = "",
    canSelectAll,
    canDragColumn,
    canResizeWidth,
    canResizeHeight,
    selectionImpact,
    onClick,
    action,
    name,
    children,
    value = children,
    valueSignal,
    // appeareance
    style,
    cursor,
    bold,
    selfAlignX = column.selfAlignX,
    selfAlignY = column.selfAlignY,
    backgroundColor = column.backgroundColor || row.backgroundColor,
  } = props;
  const ref = props.ref || cellDefaultRef;
  const isFirstRow = rowIndex === 0;
  const isFirstColumn = columnIndex === 0;

  // editing
  const editable = Boolean(action);
  const { editing, startEditing, stopEditing } = useEditionController();

  // stickyness
  const { stickyLeftFrontierColumnIndex, stickyTopFrontierRowIndex } =
    useContext(TableStickyContext);
  const stickyLeft = columnIndex <= stickyLeftFrontierColumnIndex;
  const stickyTop = rowIndex <= stickyTopFrontierRowIndex;
  const isStickyLeftFrontier = columnIndex === stickyLeftFrontierColumnIndex;
  // Without a frontier (-1), the first column is after none.
  const isAfterStickyLeftFrontier =
    columnIndex > 0 && columnIndex === stickyLeftFrontierColumnIndex + 1;
  const isStickyTopFrontier = rowIndex === stickyTopFrontierRowIndex;
  const isAfterStickyTopFrontier =
    rowIndex > 0 && rowIndex === stickyTopFrontierRowIndex + 1;

  // selection
  const rowId = row.id;
  // A string, as what a selection value is read back into.
  const columnId = String(column.id);
  const selectionValue = stringifyTableSelectionValue("cell", {
    rowId,
    columnId,
  });
  const { selectionController, selectionEnabled } = useContext(
    TableSelectionContext,
  );
  // Left undefined, the grid says what a header stands for: its column, its row.
  let innerSelectionImpact = selectionImpact;
  if (
    selectionImpact === undefined &&
    isFirstRow &&
    isFirstColumn &&
    canSelectAll
  ) {
    innerSelectionImpact = selectEveryCell;
  }

  useSelectableElement(ref, {
    selectionController,
    selectionImpact: innerSelectionImpact,
  });
  const selected = useTableSelectionPart(({ valueSet }) =>
    valueSet.has(selectionValue),
  );
  // A header stands for its column or its row.
  const containSelectedCell = useTableSelectionPart(
    ({ columnIdWithSomeSelectedCellSet, rowIdWithSomeSelectedCellSet }) =>
      (isFirstRow && columnIdWithSomeSelectedCellSet.has(columnId)) ||
      (isFirstColumn && rowIdWithSomeSelectedCellSet.has(rowId)),
  );

  // moving column
  const {
    tableDragCloneContainerRef,
    tableColumnDropPreviewRef,
    grabTarget,
    grabColumn,
    releaseColumn,
    canChangeColumnOrder,
  } = useContext(TableDragContext);
  const columnGrabbed = grabTarget === `column:${columnIndex}`;

  // resizing
  const innerCanDragColumn =
    canDragColumn === undefined
      ? rowIndex === 0 && !column.immovable && Boolean(canChangeColumnOrder)
      : canDragColumn;
  const innerCanResizeWidth =
    canResizeWidth === undefined ? rowIndex === 0 : canResizeWidth;
  const innerCanResizeHeight =
    canResizeHeight === undefined ? columnIndex === 0 : canResizeHeight;

  // display
  const isInTableHead = useIsInTableHead();
  const innerStyle = {
    ...style,
  };

  // appeareance
  // The selection is drawn over a color of the caller's, on a header as on a
  // selected cell (see table_selection.jsx).
  innerStyle["--background-color"] = containSelectedCell
    ? "var(--selection-background-color)"
    : backgroundColor
      ? backgroundColor
      : isFirstColumn
        ? "#F8F8F8"
        : isFirstRow
          ? "#d3e7ff"
          : "white";
  if (cursor) {
    innerStyle.cursor = cursor;
  }
  const columnWidth = column.width;
  if (columnWidth !== undefined) {
    innerStyle.minWidth = `${columnWidth}px`;
    innerStyle.width = `${columnWidth}px`;
    innerStyle.maxWidth = `${columnWidth}px`;
  }
  const rowHeight = row.height;
  if (rowHeight !== undefined) {
    innerStyle.maxHeight = `${rowHeight}px`;
  }
  const innerAlignX = selfAlignX || (isFirstRow ? "center" : "start");
  const innerAlignY =
    selfAlignY || (isFirstRow || isFirstColumn ? "center" : "start");
  const innerBold = bold || containSelectedCell;
  if (innerBold) {
    innerStyle.fontWeight = "bold";
  }

  const TagName = isInTableHead ? "th" : "td";

  return (
    <TagName
      className={withPropsClassName("navi_table_cell", className)}
      ref={ref}
      style={innerStyle}
      data-align-x={innerAlignX}
      data-align-y={innerAlignY}
      data-first-row={isFirstRow ? "" : undefined}
      data-first-column={isFirstColumn ? "" : undefined}
      data-sticky-left={stickyLeft ? "" : undefined}
      data-sticky-top={stickyTop ? "" : undefined}
      data-sticky-left-frontier={
        stickyLeft && isStickyLeftFrontier ? "" : undefined
      }
      data-sticky-top-frontier={
        stickyTop && isStickyTopFrontier ? "" : undefined
      }
      data-after-sticky-left-frontier={
        isAfterStickyLeftFrontier ? "" : undefined
      }
      data-after-sticky-top-frontier={isAfterStickyTopFrontier ? "" : undefined}
      tabIndex={-1}
      data-height-xxs={
        rowHeight !== undefined && rowHeight < 42 ? "" : undefined
      }
      data-width-xxs={
        columnWidth !== undefined && columnWidth < 42 ? "" : undefined
      }
      data-selection-name={isInTableHead ? "column" : "cell"}
      data-selection-keyboard-toggle
      aria-selected={selectionEnabled ? selected : undefined}
      data-value={selectionValue}
      data-editing={editing ? "" : undefined}
      data-grabbed={columnGrabbed ? "" : undefined}
      // A column that can be dragged reads the pointer itself, so the gesture
      // is its own and a container travelling by drag must not take it (see
      // drag_to_travel.js). Said here rather than left to whoever puts a table in
      // a swipeable page: they cannot know, and this can.
      data-no-drag-travel={innerCanDragColumn ? "" : undefined}
      onClick={onClick}
      onPointerDown={(e) => {
        if (!innerCanDragColumn) {
          return;
        }
        if (e.button !== 0) {
          return;
        }
        initDragTableColumnViaPointer(e, {
          tableDragCloneContainer: tableDragCloneContainerRef.current,
          dropPreview: tableColumnDropPreviewRef.current,
          onGrab: () => grabColumn(columnIndex),
          onDrag: () => {},
          onRelease: (_, newColumnIndex) =>
            releaseColumn(columnIndex, newColumnIndex),
        });
      }}
      onDoubleClick={(e) => {
        if (!editable) {
          return;
        }
        startEditing(e);
      }}
      oneditrequested={(e) => {
        if (!editable) {
          return;
        }
        e.preventDefault();
        startEditing(e);
      }}
    >
      {editable ? (
        <Editable
          editing={editing}
          onEditEnd={stopEditing}
          action={action}
          name={name}
          value={value}
          valueSignal={valueSignal}
          // A named field belongs to the form around the table, edited or not.
          fieldMount={name ? "always" : "editing"}
          height="100%"
          width="100%"
        >
          {children}
        </Editable>
      ) : (
        children
      )}
      {innerCanResizeWidth && (
        <TableCellColumnResizeHandles
          columnIndex={columnIndex}
          columnMinWidth={column.minWidth}
          columnMaxWidth={column.maxWidth}
        />
      )}
      {innerCanResizeHeight && (
        <TableCellRowResizeHandles
          rowIndex={rowIndex}
          rowMinHeight={row.minHeight}
          rowMaxHeight={row.maxHeight}
        />
      )}
      {isInTableHead && (
        <span className="navi_table_cell_content_bold_clone" aria-hidden="true">
          {children}
        </span>
      )}
      <div
        className="navi_table_cell_foreground"
        data-visible={columnGrabbed ? "" : undefined}
      />
    </TagName>
  );
}, areCellPropsEqual);

const selectEveryCell = (allValues) => allValues;

/** The column of the row numbers, first in the `<Colgroup>`. */
export const RowNumberCol = ({
  width = 50,
  // minWidth = 30,
  // maxWidth = 100,
  immovable = true,
  ...rest
}) => {
  return (
    <Col
      id="row_number"
      width={width}
      // minWidth={minWidth}
      // maxWidth={maxWidth}
      immovable={immovable}
      {...rest}
    />
  );
};
/**
 * The cell of a row number, first in each row, the one of the `<Thead>` included: there
 * it is empty and selects everything.
 */
export const RowNumberTableCell = (props) => {
  const columnIndex = useContext(ColumnIndexContext);
  const rowIndex = useContext(RowIndexContext);
  const isTopLeftCell = columnIndex === 0 && rowIndex === 0;

  return (
    <TableCell canSelectAll={isTopLeftCell} selfAlignX="center" {...props}>
      {isTopLeftCell ? "" : rowIndex}
    </TableCell>
  );
};
