/*
 * A horizontal list of sixty cards that snaps them to its start, past its
 * padding (the shape of 2v2's rows of cards, longer). Its window is one box
 * wide, so a fling crosses items the list does not draw: what it lands on there
 * are the stand-ins of its fillers. Under it, buttons sending it somewhere
 * (--navi-scroll), at once or gliding.
 *
 * `window.readRow()` says where the row stands: which card has its left edge
 * nearest the padding, and whether it is there. `window.whenStill()` resolves
 * once the row has not moved for a while.
 */

import { Button, List } from "@jsenv/navi";
import { render } from "preact";

const PADDING = 12;
const CARDS = Array.from({ length: 60 }, (_, index) => ({
  id: `card_${index}`,
  label: String(index + 1),
}));

const renderCard = (card) => (
  <List.Item>
    <div className="card">{card.label}</div>
  </List.Item>
);

const App = () => {
  return (
    <>
      <List
        id="row"
        horizontal
        snap="start"
        paddingX={`${PADDING}px`}
        paddingY={`${PADDING}px`}
        spacing="8px"
        renderBudget="100%"
        borderWidth="0"
        width="100%"
      >
        <List.Items items={CARDS} renderItem={renderCard} />
      </List>
      <div className="buttons">
        <Button
          id="to_card_30"
          command="--navi-scroll"
          commandFor="row"
          value="card_30"
        >
          30
        </Button>
        <Button
          id="glide_to_card_40"
          command="--navi-scroll:smooth"
          commandFor="row"
          value="card_40"
        >
          40
        </Button>
      </div>
    </>
  );
};

render(<App />, document.querySelector("#app"));

const scrollBoxOf = () =>
  document.querySelector("#row > .navi_list_scroll_container");

window.readRow = () => {
  const box = scrollBoxOf();
  const boxStart = box.getBoundingClientRect().left + box.clientLeft;
  let edge = null;
  const drawn = [];
  for (const itemEl of box.querySelectorAll("[navi-list-item-real]")) {
    const index = Number(itemEl.getAttribute("navi-list-item-index"));
    drawn.push(index);
    const offset = itemEl.getBoundingClientRect().left - boxStart;
    if (
      edge === null ||
      Math.abs(offset - PADDING) < Math.abs(edge.offset - PADDING)
    ) {
      edge = { index, offset };
    }
  }
  return {
    scrollLeft: box.scrollLeft,
    edgeIndex: edge.index,
    edgeAtThePadding: Math.abs(edge.offset - PADDING) <= 1,
    drawn,
    standIns: box.querySelectorAll(".navi_list_snap_stand_in").length,
    attributesLeft: ["navi-taken-from-snap", "navi-list-gliding"].filter(
      (name) => box.hasAttribute(name),
    ),
  };
};

// Still for fifteen frames in a row, four seconds at most.
window.whenStill = () =>
  new Promise((resolve) => {
    const box = scrollBoxOf();
    const start = performance.now();
    let last = box.scrollLeft;
    let stillFrames = 0;
    const step = () => {
      const now = box.scrollLeft;
      stillFrames = now === last ? stillFrames + 1 : 0;
      last = now;
      if (stillFrames >= 15 || performance.now() - start > 4000) {
        resolve();
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

// Whether the scroll box is ever taken from a hand from now on.
window.watchTaken = () => {
  const box = scrollBoxOf();
  window.rowTaken = false;
  new MutationObserver(() => {
    if (box.hasAttribute("navi-taken-from-snap")) {
      window.rowTaken = true;
    }
  }).observe(box, {
    attributes: true,
    attributeFilter: ["navi-taken-from-snap"],
  });
};

// One frame to say whether the row still moves, then the button pressed.
window.pressOnTheNextFrame = (selector) =>
  new Promise((resolve) => {
    const box = scrollBoxOf();
    const before = box.scrollLeft;
    requestAnimationFrame(() => {
      const moving = box.scrollLeft !== before;
      document.querySelector(selector).click();
      resolve(moving);
    });
  });
