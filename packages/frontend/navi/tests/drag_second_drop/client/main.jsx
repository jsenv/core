/*
 * Three rows of 80px, A B C, dragged into order (or, with `?land`, onto one
 * another, which swaps them). An answer draws the new order inside a view
 * transition (navi's own for an optimistic reorder), then its write stays out
 * until the test settles it.
 *
 * `?late`: the order is drawn once the write is in, not before.
 * `?optimistic`: the gesture is declared so.
 *
 * `window.answers` is what the application was asked, in order: the row, where
 * it goes, and the order it was asked on. `window.settleAnswer(index, outcome)`
 * lets a write in or refuses it. `window.readRows()` says what is on screen.
 */

import {
  Box,
  ensureDocumentStartViewTransition,
  List,
  moveArrayItemByIndex,
} from "@jsenv/navi";
import { render } from "preact";
import { useState } from "preact/hooks";

const params = new URLSearchParams(window.location.search);
const lands = params.has("land");
const late = params.has("late");
const optimistic = params.has("optimistic");

const startViewTransition = ensureDocumentStartViewTransition();

const writes = [];
window.answers = [];
window.grabs = [];
window.settleAnswer = (index, outcome) => {
  const { resolve, reject } = writes[index];
  if (outcome === "refuse") {
    reject(new Error("refused"));
    return;
  }
  resolve();
};

const App = () => {
  const [order, setOrder] = useState(["A", "B", "C"]);
  window.order = order;
  window.removeRow = (id) => {
    setOrder((previous) => previous.filter((candidate) => candidate !== id));
  };

  const answer = async (event) => {
    const { fromId, toId, syncCloneWithDropTarget } = event.detail;
    const entry = { from: fromId, to: toId, on: order.join(" "), drawn: false };
    window.answers.push(entry);
    const write = new Promise((resolve, reject) => {
      writes.push({ resolve, reject });
    });
    const draw = async () => {
      if (optimistic && !lands) {
        setOrder(moveOnto(order, fromId, toId));
        entry.drawn = true;
        return;
      }
      await startViewTransition(() => {
        syncCloneWithDropTarget();
        setOrder(moveOnto(order, fromId, toId));
      }).finished;
      entry.drawn = true;
    };
    if (late) {
      await write;
      await draw();
      return;
    }
    await draw();
    try {
      await write;
    } catch (e) {
      setOrder(order);
      throw e;
    }
  };
  const interactionsOf = (id) => ({
    [lands ? "land" : "reorder"]: { answer, optimistic },
    grab: () => {
      window.grabs.push(id);
    },
  });

  if (lands) {
    return (
      <div id="rows">
        {order.map((id) => (
          <Box
            key={id}
            id={id}
            className="row"
            data-droppable=""
            interactions={interactionsOf(id)}
          >
            <span className="label">{id}</span>
          </Box>
        ))}
      </div>
    );
  }
  return (
    <List id="rows" borderWidth="0">
      {order.map((id) => (
        <List.Item
          key={id}
          id={id}
          className="row"
          interactions={interactionsOf(id)}
        >
          <span className="label">{id}</span>
        </List.Item>
      ))}
    </List>
  );
};

const moveOnto = (order, fromId, toId) => {
  const fromIndex = order.indexOf(fromId);
  if (lands) {
    return order.map((id) => {
      if (id === fromId) {
        return toId;
      }
      return id === toId ? fromId : id;
    });
  }
  const toIndex = toId === null ? order.length : order.indexOf(toId);
  return moveArrayItemByIndex(
    order,
    fromIndex,
    fromIndex < toIndex ? toIndex - 1 : toIndex,
  );
};

render(<App />, document.querySelector("#app"));

// Its label alone: what a refusal says is drawn inside the row.
const readLabel = (rowEl) => rowEl.querySelector(".label").textContent;
const isCopy = (rowEl) => rowEl.closest("[navi-drag-clone-wrapper]") !== null;

window.readRows = () => {
  const rowEls = Array.from(document.querySelectorAll(".row"));
  return {
    // What the eye reads at each place, from the top one.
    seen: [40, 120, 200]
      .map((y) => {
        const rowEl = document
          .elementsFromPoint(150, y)
          .find((el) => el.classList.contains("row"));
        if (!rowEl) {
          return "-";
        }
        return isCopy(rowEl) ? `${readLabel(rowEl)}(copy)` : readLabel(rowEl);
      })
      .join(" "),
    copies: rowEls.filter(isCopy).map(readLabel).join(" "),
  };
};

// The row itself, not a copy of it.
window.readRowCenter = (id) => {
  const rowEl = Array.from(document.querySelectorAll(".row")).find(
    (el) => !isCopy(el) && readLabel(el) === id,
  );
  const { left, top, width, height } = rowEl.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
window.isRefusalSaid = () => document.body.textContent.includes("refused");
window.readTopmostCopyRect = () => {
  const copyEl = Array.from(
    document.querySelectorAll("[navi-drag-clone-wrapper]"),
  ).at(-1);
  const { top, bottom } = copyEl.getBoundingClientRect();
  return `${Math.round(top)}px to ${Math.round(bottom)}px`;
};
