/*
 * A table driven by its test. In the address: `rows`, how many; `all`, every row
 * in the page instead of a window of them; `total`, a row after them; `top`, the
 * sticky top frontier.
 */

import {
  Col,
  Colgroup,
  RowNumberCol,
  RowNumberTableCell,
  Table,
  TableCell,
  Tbody,
  Thead,
  Tr,
} from "@jsenv/navi";
import { render } from "preact";
import { useState } from "preact/hooks";

const params = new URLSearchParams(window.location.search);
const windowed = !params.has("all");

window.calls = [];

const App = () => {
  const [rowIds, setRowIds] = useState(() =>
    Array.from({ length: Number(params.get("rows")) }, (_, i) => `r${i + 1}`),
  );
  const [columnIds, setColumnIds] = useState(["a", "b", "c"]);
  const [selection, setSelection] = useState([]);
  window.setRowIds = setRowIds;
  window.setSelection = setSelection;
  window.columnIds = columnIds;
  window.selection = selection;

  const drawRow = ({ id }) => (
    <Tr key={id} id={id}>
      <RowNumberTableCell />
      {columnIds.map((columnId) => (
        <TableCell
          key={columnId}
          action={(value) => {
            window.calls.push(`${columnId}/${id} = ${value}`);
          }}
        >
          {`${columnId} ${id}`}
        </TableCell>
      ))}
    </Tr>
  );
  const rows = rowIds.map((id) => ({ id }));

  return (
    <Table
      maxHeight={400}
      overflow="auto"
      selection={selection}
      onSelectionChange={setSelection}
      stickyTopFrontierRowIndex={Number(params.get("top") || -1)}
      onColumnOrderChange={(ids) => {
        setColumnIds(ids.filter((id) => id !== "row_number"));
      }}
      onRowSizeChange={(height, rowIndex, row) => {
        window.calls.push(`resize ${rowIndex} ${row.id}`);
      }}
    >
      <Colgroup>
        <RowNumberCol />
        {columnIds.map((columnId) => (
          <Col key={columnId} id={columnId} width={120} />
        ))}
      </Colgroup>
      <Thead>
        <Tr id="head">
          <RowNumberTableCell />
          {columnIds.map((columnId) => (
            <TableCell key={columnId}>{columnId}</TableCell>
          ))}
        </Tr>
      </Thead>
      {windowed ? (
        <Tbody rows={rows}>{drawRow}</Tbody>
      ) : (
        <Tbody>{rows.map(drawRow)}</Tbody>
      )}
      {params.has("total") ? <Tbody>{drawRow({ id: "total" })}</Tbody> : null}
    </Table>
  );
};

render(<App />, document.querySelector("#root"));
