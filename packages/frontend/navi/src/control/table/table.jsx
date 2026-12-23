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
 *
 * Next steps:
 *
 * - Mettre le sticky again dans les tables cells (mais les suivantes pour avoir l'effet d'ombre)
 *
 * - Can add a column (+ button at the end of table headers)
 * - Can add a row (+ button at the end of the row number column )
 * - Delete a row (how?)
 * - Delete a column (how?)
 * - Update table column info (I guess a down arrow icon which opens a meny when clicked for instance)
 */

import { useActiveElement } from "@jsenv/dom";
import { createContext, toChildArray } from "preact";
import { useContext, useRef } from "preact/hooks";

import { useKeyboardShortcuts } from "../../keyboard/keyboard_shortcuts.js";
import { useFocusGroup } from "../../utils/focus/use_focus_group.js";
import { createIsolatedItemTracker } from "../../utils/item_tracker/isolated_item_tracker.jsx";
import { useItemTracker } from "../../utils/item_tracker/use_item_tracker.js";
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
import {
  parseTableSelectionValue,
  stringifyTableSelectionValue,
  TableSelectionContext,
  useTableSelectionContextValue,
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
import { useGeneratedId } from "../../utils/use_generated_id.js";

const [useColumnTrackerProviders, useRegisterColumn, useColumnByIndex] =
  /*#__PURE__*/ createIsolatedItemTracker();

const TableRowTrackerContext = createContext(null);
const useRegisterRow = (rowItem) => {
  const tracker = useContext(TableRowTrackerContext);
  return tracker.useTrackItem(rowItem);
};
const useRowByIndex = (index) => {
  const tracker = useContext(TableRowTrackerContext);
  return tracker.getTrackedItemByIndex(index);
};

const ColumnProducerProviderContext = createContext();
const ColumnConsumerProviderContext = createContext();
const ColumnContext = createContext();
const RowContext = createContext();
const ColumnIndexContext = createContext();
const RowIndexContext = createContext();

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
    selection = [],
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

  // selection
  const selectionController = useTableSelectionController({
    tableRef: ref,
    selection,
    onSelectionChange,
    selectionColor,
  });
  const selectionContextValue = useTableSelectionContextValue(
    selection,
    selectionController,
  );

  useFocusGroup(ref);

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
  const canStartEditing = () =>
    dragContextValue.grabTarget === null &&
    document.activeElement.tagName === "TD";
  // The key starting edition is its first keystroke, typed by Editable
  // (initialValue). Its default is prevented: the browser would type it a
  // second time into the field that takes the focus during this keydown.
  const startEditingWithKey = (e) => {
    e.preventDefault();
    document.activeElement.dispatchEvent(
      new CustomEvent("editrequested", {
        bubbles: false,
        detail: { initialValue: e.key },
      }),
    );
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
      key: "a-z",
      description: "Start editing table cell content",
      enabled: canStartEditing,
      handler: startEditingWithKey,
    },
    {
      key: "0-9",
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
          aria-multiselectable="true"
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
                        {children}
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
            <TableStickyFrontier tableRef={ref} />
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
  const columnIndex = useRegisterColumn(
    id,
    {
      id,
      width,
      minWidth,
      maxWidth,
      immovable,
      backgroundColor,
      selfAlignX,
      selfAlignY,
    },
    index,
  );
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
export const Tbody = ({ children }) => {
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
 *   index?: number,
 *   height?: number,
 *   minHeight?: number,
 *   maxHeight?: number,
 *   backgroundColor?: string,
 *   children?: import("preact").ComponentChildren,
 * }>}
 * @param {string} [props.id] Required as soon as the table has a selection.
 * @param {number} [props.minHeight] In px, with `maxHeight`: how far a resize goes.
 * @param {string} [props.backgroundColor] For its cells; the one of a cell or of
 *   its column wins.
 */
export const Tr = ({
  id,
  index,
  height,
  minHeight,
  maxHeight,
  backgroundColor,
  children,
}) => {
  const { selectedRowIds, selectionController } = useContext(
    TableSelectionContext,
  );
  const { stickyTopFrontierRowIndex } = useContext(TableStickyContext);
  if (selectionController.enabled) {
    if (!id) {
      console.warn("<Tr /> must have an id prop to enable selection");
    }
    // we need strings as this value is going to be used in data attributes and when generating cell ids
    id = String(id);
  }
  const rowIndex = useRegisterRow({
    id,
    index,
    height,
    minHeight,
    maxHeight,
    backgroundColor,
  });
  const row = useRowByIndex(rowIndex);
  const ColumnConsumerProvider = useContext(ColumnConsumerProviderContext);

  const isStickyTop = rowIndex <= stickyTopFrontierRowIndex;
  const isStickyTopFrontier = rowIndex === stickyTopFrontierRowIndex;
  const isRowSelected = selectedRowIds.includes(id);

  children = toChildArray(children);

  /* We use <TableRowCells> to be able to provide <ColumnConsumerProvider />  
  that is needed by useColumnByIndex */

  return (
    <tr
      className="navi_tr"
      data-row-id={id ? id : undefined}
      aria-selected={isRowSelected}
      data-sticky-top={isStickyTop ? "" : undefined}
      data-drag-sticky-top-frontier={isStickyTopFrontier ? "" : undefined}
      style={{
        height: height ? `${height}px` : undefined,
        maxHeight: height ? `${height}px` : undefined,
      }}
    >
      <ColumnConsumerProvider>
        <TableRowCells rowIndex={rowIndex} row={row}>
          {children}
        </TableRowCells>
      </ColumnConsumerProvider>
    </tr>
  );
};

const TableRowCells = ({ children, rowIndex, row }) => {
  return children.map((child, columnIndex) => {
    const column = useColumnByIndex(columnIndex);
    if (!column) {
      throw new Error(
        `No column for cell ${columnIndex}:${rowIndex}.
Make sure the number of <Col> in the <Colgroup> matches the number of cells in each row.`,
      );
    }
    const columnId = column.id;

    return (
      <RowContext.Provider key={columnId} value={row}>
        <RowIndexContext.Provider value={rowIndex}>
          <ColumnIndexContext.Provider value={columnIndex}>
            <ColumnContext.Provider value={column}>
              {child}
            </ColumnContext.Provider>
          </ColumnIndexContext.Provider>
        </RowIndexContext.Provider>
      </RowContext.Provider>
    );
  });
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
  const column = useContext(ColumnContext);
  const row = useContext(RowContext);
  const columnIndex = useContext(ColumnIndexContext);
  const rowIndex = useContext(RowIndexContext);
  const cellDefaultRef = useRef();
  const {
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
  const isAfterStickyLeftFrontier =
    columnIndex === stickyLeftFrontierColumnIndex + 1;
  const isStickyTopFrontier = rowIndex === stickyTopFrontierRowIndex;
  const isAfterStickyTopFrontier = rowIndex === stickyTopFrontierRowIndex + 1;

  // selection
  const rowId = row.id;
  // A string, as what a selection value is read back into.
  const columnId = String(column.id);
  const selectionValue = stringifyTableSelectionValue("cell", {
    rowId,
    columnId,
  });
  const {
    selection,
    selectionController,
    columnIdWithSomeSelectedCellSet,
    rowIdWithSomeSelectedCellSet,
  } = useContext(TableSelectionContext);
  const innerSelectionImpact =
    selectionImpact === undefined
      ? isFirstRow && isFirstColumn && canSelectAll
        ? (allValues) => {
            const cells = allValues.filter(
              (v) => parseTableSelectionValue(v).type === "cell",
            );
            return cells;
          }
        : isFirstRow
          ? (allValues) => {
              const columnCells = allValues.filter((v) => {
                const selectionValueInfo = parseTableSelectionValue(v);
                return (
                  selectionValueInfo.type === "cell" &&
                  selectionValueInfo.columnId === columnId
                );
              });
              return columnCells;
            }
          : isFirstColumn
            ? (allValues) => {
                const rowCells = allValues.filter((v) => {
                  const selectionValueInfo = parseTableSelectionValue(v);
                  return (
                    selectionValueInfo.type === "cell" &&
                    selectionValueInfo.rowId === rowId
                  );
                });
                return rowCells;
              }
            : undefined
      : selectionImpact;

  const { selected } = useSelectableElement(ref, {
    selection,
    selectionController,
    selectionImpact: innerSelectionImpact,
    // value: selectionId,
  });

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

  const columnContainsSelectedCell =
    columnIdWithSomeSelectedCellSet.has(columnId);
  const rowContainsSelectedCell = rowIdWithSomeSelectedCellSet.has(rowId);
  const containSelectedCell =
    (isFirstRow && columnContainsSelectedCell) ||
    (isFirstColumn && rowContainsSelectedCell);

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

  const activeElement = useActiveElement();
  const TagName = isInTableHead ? "th" : "td";

  return (
    <TagName
      className={withPropsClassName("navi_table_cell", className)}
      ref={ref}
      style={innerStyle}
      data-align-x={innerAlignX}
      data-align-y={innerAlignY}
      // we use [data-focus] so that the attribute can be copied
      // to the dragged cell copies
      data-focus={activeElement === ref.current ? "" : undefined}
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
      aria-selected={selected}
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
};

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
