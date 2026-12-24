/*
 * The index of each row in the table, the header row first.
 *
 * A row learns its rank by rendering, and the DOM has the last word: a row added
 * between two others, sorted or following a removed one rendered with another.
 *
 * The rows of a <Tbody rows> are not ranked here, most of them being out of the
 * page: they count as one block, the rows after it having their index past it.
 */

import { createContext } from "preact";
import { useContext, useLayoutEffect, useState } from "preact/hooks";

export const TableRowRanksContext = createContext(null);

export const createRowRanks = (tableRef, rowWindowRef, rowTracker) => {
  const rankedRowMap = new Map(); // <tr> → { id, rowIndex, render }
  let block = null; // { rowCountBefore, rowCount, render }
  let checkScheduled = false;

  const rankToRowIndex = (rank) => {
    return block && rank >= block.rowCountBefore ? rank + block.rowCount : rank;
  };
  const check = () => {
    checkScheduled = false;
    const table = tableRef.current;
    if (!table) {
      return;
    }
    const rowWindow = rowWindowRef.current;
    const rankedRows = [];
    let rowCountBefore = null;
    for (const rowElement of table.rows) {
      if (rowWindow && rowElement.parentElement === rowWindow.tbody) {
        if (rowCountBefore === null) {
          rowCountBefore = rankedRows.length;
        }
        continue;
      }
      const rankedRow = rankedRowMap.get(rowElement);
      if (rankedRow) {
        rankedRows.push(rankedRow);
      }
    }
    if (
      block &&
      rowCountBefore !== null &&
      block.rowCountBefore !== rowCountBefore
    ) {
      block.rowCountBefore = rowCountBefore;
      block.render();
    }
    rowTracker.setOrder(rankedRows.map(({ id }) => id));
    for (let rank = 0; rank < rankedRows.length; rank++) {
      const { id, rowIndex, render } = rankedRows[rank];
      if (rowIndex === rankToRowIndex(rank)) {
        continue;
      }
      // Two rows with the same id cannot both have their rank: rendering would
      // not give it to them.
      if (rowTracker.getTrackedItemByIndex(rank)?.id === id) {
        render();
      }
    }
    if (block) {
      table.setAttribute("aria-rowcount", rankedRows.length + block.rowCount);
    } else {
      table.removeAttribute("aria-rowcount");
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
    rankToRowIndex,
    setRow: (rowElement, rankedRow) => {
      rankedRowMap.set(rowElement, rankedRow);
      scheduleCheck();
    },
    deleteRow: (rowElement) => {
      rankedRowMap.delete(rowElement);
      scheduleCheck();
    },
    // Called at render, for the rows rendered next to have their index right away.
    setBlock: (rowCount, render) => {
      if (!block) {
        // The rows rendered so far are those before it.
        block = { rowCountBefore: rowTracker.peekItems().length };
      }
      block.rowCount = rowCount;
      block.render = render;
      return block.rowCountBefore;
    },
    deleteBlock: () => {
      block = null;
      scheduleCheck();
    },
    scheduleCheck,
    getRow: (rowIndex) => {
      if (!block || rowIndex < block.rowCountBefore) {
        return rowTracker.getTrackedItemByIndex(rowIndex);
      }
      const indexInBlock = rowIndex - block.rowCountBefore;
      if (indexInBlock < block.rowCount) {
        return rowWindowRef.current?.getRow(indexInBlock);
      }
      return rowTracker.getTrackedItemByIndex(rowIndex - block.rowCount);
    },
  };
};

export const useRowRank = (rowRef, id, rowIndex, { enabled }) => {
  const rowRanks = useContext(TableRowRanksContext);
  const [, setRenderCount] = useState(0);
  useLayoutEffect(() => {
    if (enabled) {
      rowRanks.setRow(rowRef.current, {
        id,
        rowIndex,
        render: () => setRenderCount((count) => count + 1),
      });
    }
  });
  useLayoutEffect(() => {
    const rowElement = rowRef.current;
    return () => {
      rowRanks.deleteRow(rowElement);
    };
  }, []);
};
