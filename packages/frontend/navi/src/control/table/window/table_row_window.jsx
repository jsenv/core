/*
 * The rows of a <Tbody rows>: those the screen shows, some more around, and a
 * filler in place of each run of rows left out, as tall as them.
 *
 * Which rows are in the page is known here and nowhere else. The selection and
 * the keyboard work on ids (see table_grid.js), taken from `rows`.
 *
 * Heights: a row is measured once it is in the page. One never seen is taken to
 * be as tall as the first ones were, a height that does not change afterwards:
 * an average moving as rows come would move everything below them.
 *
 * Rows stay in the page out of the window when something holds them there: the
 * focus, an edition not ended, the sticky frontier.
 */

import { getScrollContainerSet } from "@jsenv/dom";
import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

import { flushSyncRendering } from "../../../utils/flush_sync_rendering.js";
import { TableDragContext } from "../drag/table_drag.jsx";
import {
  parseTableSelectionValue,
  TableSelectionContext,
} from "../selection/table_selection.js";
import { TableStickyContext } from "../sticky/table_sticky.js";
import { TableRowWindowContext, WindowRowContext } from "./table_row_window.js";

// Before anything is measured.
const FIRST_ROW_COUNT = 30;
const MIN_ROWS_AROUND = 5;

const css = /* css */ `
  .navi_table_row_window {
    /* The view is held still here (see restoreAnchor): the browser doing it too
       would compensate for the compensation. */
    overflow-anchor: none;
  }
  .navi_table_filler > td {
    height: inherit;
    padding: 0;
    border: none;
  }
`;

export const TableRowWindow = ({ rows, children }) => {
  import.meta.css = css;
  const { rowWindowRef, rowTracker, tableRef, columns, onRowsMounted } =
    useContext(TableRowWindowContext);
  const { selectionController } = useContext(TableSelectionContext);
  const { stickyTopFrontierRowIndex } = useContext(TableStickyContext);
  const { grabTarget } = useContext(TableDragContext);
  // A column being dragged is a picture of the table, cell for cell.
  const frozen = grabTarget !== null;
  const tbodyRef = useRef();

  const ids = useMemo(() => rows.map((row) => String(row.id)), [rows]);
  const indexById = useMemo(
    () => new Map(ids.map((id, index) => [id, index])),
    [ids],
  );
  if (import.meta.dev) {
    warnAboutRowIds(rows, indexById);
  }
  // The rows outside of the window are in the table by themselves, and before it.
  const rowCountBefore = rowTracker.peekItems().length;

  const [range, setRange] = useState({ start: 0, end: FIRST_ROW_COUNT });
  const [, forceRender] = useState(null);
  const heightsRef = useRef(null);
  if (!heightsRef.current) {
    heightsRef.current = createRowHeights();
  }
  const heights = heightsRef.current;
  const rowIdRevealedRef = useRef(null);

  const rowCount = rows.length;
  const end = range.end < rowCount ? range.end : rowCount;
  const start = range.start < end ? range.start : end;
  const mountedIndexes = new Set();
  const stickyRowCount = stickyTopFrontierRowIndex + 1 - rowCountBefore;
  for (let index = 0; index < stickyRowCount && index < rowCount; index++) {
    mountedIndexes.add(index);
  }
  for (let index = start; index < end; index++) {
    mountedIndexes.add(index);
  }
  for (const id of readHeldRowIds(tableRef.current, rowIdRevealedRef.current)) {
    const index = indexById.get(id);
    if (index !== undefined) {
      mountedIndexes.add(index);
    }
  }
  const indexes = Array.from(mountedIndexes).sort((a, b) => a - b);

  // A row is drawn once for given rows and a given function: the window sliding
  // draws those that come in, and leaves the others alone.
  const drawnRef = useRef({ entries: new Map() });
  const drawnBefore =
    drawnRef.current.children === children &&
    drawnRef.current.rowCountBefore === rowCountBefore
      ? drawnRef.current.entries
      : new Map();
  const entries = new Map();
  const drawRow = (index) => {
    const row = rows[index];
    const id = ids[index];
    let entry = drawnBefore.get(id);
    if (!entry || entry.row !== row || entry.index !== index) {
      const known = drawnRef.current.entries.get(id);
      const rowIndex = rowCountBefore + index;
      const place =
        known && known.place.rowIndex === rowIndex
          ? known.place
          : { id, rowIndex };
      entry = {
        row,
        index,
        place,
        vnode: (
          <WindowRowContext.Provider key={`row:${id}`} value={place}>
            {children(row, index)}
          </WindowRowContext.Provider>
        ),
      };
    }
    entries.set(id, entry);
    return entry.vnode;
  };
  const offsets = heights.getOffsets(ids);
  const content = [];
  let nextIndex = 0;
  const leaveOutUntil = (index) => {
    if (index > nextIndex) {
      content.push(
        <tr
          key={`filler:${content.length === 0 ? "first" : nextIndex}`}
          className="navi_table_filler"
          aria-hidden="true"
          style={{ height: `${offsets[index] - offsets[nextIndex]}px` }}
        >
          <td />
        </tr>,
      );
    }
  };
  for (const index of indexes) {
    leaveOutUntil(index);
    content.push(drawRow(index));
    nextIndex = index + 1;
  }
  leaveOutUntil(rowCount);
  // Rows measured at another height than they were taken to have move what is
  // below them. Read before the commit, put back after it. Other rows are
  // another matter: a sort does not carry the view along.
  const anchor =
    tbodyRef.current && drawnRef.current.ids === ids
      ? readAnchor(tbodyRef.current)
      : null;
  drawnRef.current = { children, rowCountBefore, entries, ids };

  const updateRange = () => {
    const tbody = tbodyRef.current;
    if (!tbody || frozen) {
      return;
    }
    const screen = readScreen(tbody);
    if (!screen) {
      return;
    }
    const offsetsNow = heights.getOffsets(ids);
    const first = findIndexAt(offsetsNow, screen.top, rowCount);
    const last = findIndexAt(offsetsNow, screen.bottom, rowCount);
    const shownCount = last - first + 1;
    const around = shownCount > MIN_ROWS_AROUND ? shownCount : MIN_ROWS_AROUND;
    setRange((current) => {
      const spare = around / 2;
      const enoughBefore =
        current.start === 0 || first - current.start >= spare;
      const enoughAfter =
        current.end >= rowCount || current.end - 1 - last >= spare;
      const isTooLarge = current.end - current.start > shownCount + around * 3;
      if (enoughBefore && enoughAfter && !isTooLarge) {
        return current;
      }
      const wantedStart = first - around;
      const wanted = {
        start: wantedStart < 0 ? 0 : wantedStart,
        end: last + around + 1,
      };
      if (wanted.start === current.start && wanted.end === current.end) {
        return current;
      }
      return wanted;
    });
  };
  const updateRangeRef = useRef();
  updateRangeRef.current = updateRange;

  const mountedKey = `${ids.length}:${indexes.join()}`;
  useLayoutEffect(() => {
    onRowsMounted();
  }, [mountedKey, ids]);

  useLayoutEffect(() => {
    const heightKnownBefore = heights.isKnown();
    heights.measure(tbodyRef.current);
    if (!heightKnownBefore && heights.isKnown()) {
      // The fillers had no height to take.
      forceRender({});
    }
    if (anchor) {
      restoreAnchor(anchor);
    }
    updateRange();
  });

  useLayoutEffect(() => {
    const previousWindow = rowWindowRef.current;
    const someRowGone =
      previousWindow && previousWindow.ids.some((id) => !indexById.has(id));
    if (someRowGone) {
      const valuesGone = [];
      for (const value of selectionController.value) {
        const { rowId } = parseTableSelectionValue(value);
        if (previousWindow.hasRow(rowId) && !indexById.has(rowId)) {
          valuesGone.push(value);
        }
      }
      selectionController.checkItemsGone(valuesGone);
    }
  }, [ids]);

  useLayoutEffect(() => {
    rowWindowRef.current = {
      tbody: tbodyRef.current,
      ids,
      hasRow: (id) => indexById.has(id),
      getRow: (rowIndex) => {
        const entry = entries.get(ids[rowIndex - rowCountBefore]);
        return entry && entry.place.row;
      },
      reveal: (id) => {
        rowIdRevealedRef.current = id;
        flushSyncRendering(() => {
          forceRender({});
        });
        rowIdRevealedRef.current = null;
      },
      update: () => {
        flushSyncRendering(() => {
          updateRangeRef.current();
        });
      },
    };
  });
  useLayoutEffect(() => {
    return () => {
      rowWindowRef.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    const table = tableRef.current;
    table.setAttribute("aria-rowcount", rowCountBefore + rowCount);
    return () => {
      table.removeAttribute("aria-rowcount");
    };
  }, [rowCountBefore + rowCount]);

  useLayoutEffect(() => {
    const tbody = tbodyRef.current;
    const onscroll = (e) => {
      if (e.target.contains(tbody)) {
        updateRangeRef.current();
      }
    };
    const onresize = () => {
      heights.measure(tbody);
      updateRangeRef.current();
    };
    const resizeObserver = new ResizeObserver(onresize);
    resizeObserver.observe(tbody);
    for (const scroller of getScrollContainerSet(tbody)) {
      resizeObserver.observe(scroller);
    }
    document.addEventListener("scroll", onscroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", onresize);
    return () => {
      resizeObserver.disconnect();
      document.removeEventListener("scroll", onscroll, { capture: true });
      window.removeEventListener("resize", onresize);
    };
  }, []);

  if (import.meta.dev) {
    warnAboutColumnWidths(columns);
  }
  return (
    <tbody ref={tbodyRef} className="navi_table_row_window">
      {content}
    </tbody>
  );
};

const createRowHeights = () => {
  const heightById = new Map(); // only those that differ from the common one
  let commonHeight = 0;
  let offsets;
  let offsetsIds;
  return {
    isKnown: () => commonHeight > 0,
    measure: (tbody) => {
      const rowElements = tbody.querySelectorAll(":scope > .navi_tr");
      for (const rowElement of rowElements) {
        const { height } = rowElement.getBoundingClientRect();
        if (height === 0) {
          // Not displayed.
          return;
        }
        if (commonHeight === 0) {
          commonHeight = height;
        }
        const id = rowElement.getAttribute("data-row-id");
        const heightBefore = heightById.get(id) || commonHeight;
        if (height === heightBefore) {
          continue;
        }
        heightById.set(id, height);
        offsets = null;
      }
    },
    // Where each row starts, and where the last one ends.
    getOffsets: (ids) => {
      if (offsets && offsetsIds === ids) {
        return offsets;
      }
      offsets = new Float64Array(ids.length + 1);
      offsetsIds = ids;
      let index = 0;
      for (const id of ids) {
        offsets[index + 1] =
          offsets[index] + (heightById.get(id) || commonHeight);
        index++;
      }
      if (commonHeight === 0) {
        offsetsIds = null;
      }
      return offsets;
    },
  };
};

const findIndexAt = (offsets, position, rowCount) => {
  let low = 0;
  let high = rowCount - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (offsets[middle] <= position) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
};

// The part of the rows the screen shows, from where they start. Null when they
// are not displayed.
const readScreen = (tbody) => {
  const tbodyRect = tbody.getBoundingClientRect();
  if (tbodyRect.width === 0 && tbodyRect.height === 0) {
    return null;
  }
  const { top, bottom } = readScrollport(tbody);
  return { top: top - tbodyRect.top, bottom: bottom - tbodyRect.top };
};
const readScrollport = (tbody) => {
  let top = 0;
  let bottom = window.innerHeight;
  for (const scroller of getScrollContainerSet(tbody)) {
    if (scroller === document.scrollingElement) {
      continue;
    }
    const rect = scroller.getBoundingClientRect();
    if (rect.top > top) {
      top = rect.top;
    }
    if (rect.bottom < bottom) {
      bottom = rect.bottom;
    }
  }
  return { top, bottom: bottom > top ? bottom : top };
};

const readAnchor = (tbody) => {
  const { top } = readScrollport(tbody);
  for (const rowElement of tbody.querySelectorAll(":scope > .navi_tr")) {
    const rect = rowElement.getBoundingClientRect();
    if (rect.bottom > top) {
      return { rowElement, top: rect.top };
    }
  }
  return null;
};
const restoreAnchor = ({ rowElement, top }) => {
  if (!rowElement.isConnected) {
    return;
  }
  const move = rowElement.getBoundingClientRect().top - top;
  if (move > -1 && move < 1) {
    return;
  }
  const [scroller] = getScrollContainerSet(rowElement);
  if (scroller) {
    scroller.scrollTop += move;
  }
};

const readHeldRowIds = (table, rowIdRevealed) => {
  const heldRowIds = [];
  if (rowIdRevealed !== null) {
    heldRowIds.push(rowIdRevealed);
  }
  if (!table) {
    return heldRowIds;
  }
  const { activeElement } = document;
  const heldElements = Array.from(
    table.querySelectorAll(".navi_table_cell[data-editing]"),
  );
  if (table.contains(activeElement)) {
    heldElements.push(activeElement);
  }
  for (const element of heldElements) {
    const rowElement = element.closest(".navi_tr");
    if (rowElement) {
      heldRowIds.push(rowElement.getAttribute("data-row-id"));
    }
  }
  return heldRowIds;
};

const rowsWarnedSet = new WeakSet();
const warnAboutRowIds = (rows, indexById) => {
  if (rowsWarnedSet.has(rows)) {
    return;
  }
  rowsWarnedSet.add(rows);
  if (indexById.size !== rows.length || indexById.has("undefined")) {
    console.warn(
      `<Tbody rows>: each row needs an "id" of its own, some have none or share one.`,
    );
  }
};
const columnsWarnedSet = new WeakSet();
const warnAboutColumnWidths = (columns) => {
  if (columnsWarnedSet.has(columns)) {
    return;
  }
  const withoutWidth = columns.filter((column) => column.width === undefined);
  if (withoutWidth.length === 0) {
    return;
  }
  columnsWarnedSet.add(columns);
  console.warn(
    `<Tbody rows>: give a "width" to each <Col>. Without one a column is as wide as the rows in the page need, and changes while scrolling: ${withoutWidth.map((column) => column.id).join(", ")}.`,
  );
};
