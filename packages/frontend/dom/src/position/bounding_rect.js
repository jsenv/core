/**
 * Viewport rectangle of an element. The one of a <col> is where its column is laid out,
 * from the first row to the last: Safari answers an empty rectangle for it.
 */
export const getBoundingRect = (element) => {
  const rect = element.getBoundingClientRect();
  if (element.tagName !== "COL" || rect.width > 0 || rect.height > 0) {
    return rect;
  }
  const rows = element.closest("table").rows;
  if (rows.length === 0) {
    return rect;
  }
  const columnIndex = Array.from(element.parentNode.children).indexOf(element);
  let cellRow;
  for (const row of rows) {
    if (row.cells.length > columnIndex) {
      cellRow = row;
      break;
    }
  }
  if (!cellRow) {
    return rect;
  }
  const { top } = rows[0].getBoundingClientRect();
  const { bottom } = rows[rows.length - 1].getBoundingClientRect();
  // From the widths rather than the position of the cell: a sticky cell can be
  // drawn away from its column.
  let { left } = cellRow.getBoundingClientRect();
  for (let i = 0; i < columnIndex; i++) {
    left += cellRow.cells[i].getBoundingClientRect().width;
  }
  const { width } = cellRow.cells[columnIndex].getBoundingClientRect();
  return new DOMRect(left, top, width, bottom - top);
};
