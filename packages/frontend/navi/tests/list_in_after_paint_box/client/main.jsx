/*
 * A list reading its items, inside a `<Box mount="after-paint">`, on screen or
 * below it (`?where=below`).
 *
 * The wait for the page at rest starts before the page renders: a wait started
 * when a route action answers stands there too, its paint asked for before the
 * box's. What the page holds once it says it is at rest is kept as it stands at
 * that moment, read from inside the callback.
 */

import { Box, List, whenPageAtRest } from "@jsenv/navi";
import { render } from "preact";

const below =
  new URLSearchParams(window.location.search).get("where") === "below";

const ALL = [
  { id: "a", label: "item 0" },
  { id: "b", label: "item 1" },
];
const asked = [];
const answered = [];
// Answered late enough that a page said at rest before the answer is seen.
const readRange = ({ start, end }) => {
  asked.push(`${start}-${end}`);
  return new Promise((resolve) => {
    setTimeout(() => {
      answered.push(`${start}-${end}`);
      resolve({ items: ALL.slice(start, end + 1), start, count: ALL.length });
    }, 200);
  });
};

const App = () => (
  <div>
    {below ? <div style={{ height: "3000px" }} /> : null}
    <Box mount="after-paint">
      <List id="list" borderWidth="0" scroller="document">
        <List.Items
          count={ALL.length}
          pageSize={50}
          itemsAction={readRange}
          renderSkeleton={() => <List.Item>loading</List.Item>}
          renderItem={(item) => (
            <List.Item key={item.id}>{item.label}</List.Item>
          )}
        />
      </List>
    </Box>
  </div>
);

window.atRest = new Promise((resolve) => {
  whenPageAtRest(() => {
    const rows = Array.from(document.querySelectorAll("#list li"), (row) =>
      row.textContent.trim(),
    );
    resolve({
      rows_drawn: rows.join(" | "),
      asked: asked.join(", "),
      answered: answered.join(", "),
    });
  });
});
render(<App />, document.querySelector("#app"));
