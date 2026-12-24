/*
 * 56 items of 44px, the last ones 300px tall, opening on one of them.
 *
 * The url says what is mounted:
 * - `at=<index>` and `align=<align>`: the item the list opens on;
 * - `tall=<count>`: how many of the last items are tall (1 by default);
 * - `head=<px>` and `foot=<px>`: what stands before and after the list in the
 *   box that scrolls it;
 * - `box=1`: that box is 500px tall, the page otherwise;
 * - `unsized=1`: the list is not told the size of an item.
 *
 * `window.paintedBlanks` keeps the blank of every frame painted, and
 * `window.readScreen()` reads the screen as it stands.
 */

import { List } from "@jsenv/navi";
import { render } from "preact";

const params = new URLSearchParams(window.location.search);
const readNumber = (name, fallback) =>
  params.has(name) ? Number(params.get(name)) : fallback;
const ITEM_COUNT = 56;
const tallCount = readNumber("tall", 1);
const headSize = readNumber("head", 0);
const footSize = readNumber("foot", 0);
const inBox = params.has("box");
const openAt = { index: readNumber("at", ITEM_COUNT - tallCount) };
if (params.has("align")) {
  openAt.align = params.get("align");
}

const ITEMS = [];
let index = 0;
while (index < ITEM_COUNT) {
  ITEMS.push({
    id: `item_${index}`,
    height: index < ITEM_COUNT - tallCount ? 44 : 300,
  });
  index++;
}

const App = () => {
  const content = (
    <>
      <div style={{ height: `${headSize}px` }} />
      <div id="list_box">
        <List
          borderWidth="0"
          scroller={inBox ? "parent" : "document"}
          virtualItemSize={params.has("unsized") ? undefined : 44}
          defaultScrolled={openAt}
        >
          <List.Items
            items={ITEMS}
            renderItem={(item) => (
              <List.Item padding="0">
                <div style={{ height: `${item.height}px` }}>{item.id}</div>
              </List.Item>
            )}
          />
        </List>
      </div>
      <div style={{ height: `${footSize}px` }} />
    </>
  );
  if (inBox) {
    return (
      <div id="box" style={{ height: "500px", overflow: "auto" }}>
        {content}
      </div>
    );
  }
  return content;
};

// The room of the screen the list covers and draws nothing in, before its
// first item drawn and after its last one.
const readBlank = (itemRects) => {
  const listRect = document.querySelector("#list_box").getBoundingClientRect();
  const screenBottom = inBox ? 500 : window.innerHeight;
  const from = listRect.top > 0 ? listRect.top : 0;
  const to = listRect.bottom < screenBottom ? listRect.bottom : screenBottom;
  const above = Math.round(itemRects[0].top - from);
  const below = Math.round(to - itemRects[itemRects.length - 1].bottom);
  return { above: above > 0 ? above : 0, below: below > 0 ? below : 0 };
};
const readItemRects = () =>
  Array.from(document.querySelectorAll("[navi-list-item-real]"), (itemEl) =>
    itemEl.getBoundingClientRect(),
  );
window.readScreen = () => {
  const itemRects = readItemRects();
  return { items_drawn: itemRects.length, blank: readBlank(itemRects) };
};

window.paintedBlanks = [];
// Read in a task of its own after the frame: in the animation frame itself, a
// resize delivered before the paint has not been answered yet.
const watchPaints = () => {
  requestAnimationFrame(() => {
    setTimeout(() => {
      const itemRects = readItemRects();
      if (itemRects.length > 0) {
        window.paintedBlanks.push(readBlank(itemRects));
      }
    });
    watchPaints();
  });
};
watchPaints();

render(<App />, document.querySelector("#app"));
