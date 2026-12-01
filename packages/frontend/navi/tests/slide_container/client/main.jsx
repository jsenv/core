/*
 * A SlideContainer of five slides a finger travels, the slide shown held by the
 * page (`current`, `onCurrentChange`), and under it a button per slide asking
 * the box for that one (--navi-go-to-slide), the way a carousel's bullets do.
 * It opens on the middle slide, so a fling has a slide on either side to go to.
 */

import { Button, Slide, SlideContainer } from "@jsenv/navi";
import { render } from "preact";
import { useState } from "preact/hooks";

const COLORS = ["#e8f0fe", "#fdf0e8", "#eaf7ec", "#f3e8fe", "#fee8ee"];

const App = () => {
  const [current, setCurrent] = useState("slide_2");
  return (
    <>
      <SlideContainer
        id="slides"
        current={current}
        onCurrentChange={setCurrent}
        width="100%"
        height="300px"
      >
        {COLORS.map((color, index) => (
          <Slide key={color} id={`slide_${index}`}>
            <div className="slide" style={{ background: color }}>
              {index + 1}
            </div>
          </Slide>
        ))}
      </SlideContainer>
      <div className="bullets">
        {COLORS.map((color, index) => (
          <Button
            key={color}
            id={`to_slide_${index}`}
            command={`--navi-go-to-slide:slide_${index}`}
            commandFor="slides"
          >
            {index + 1}
          </Button>
        ))}
      </div>
    </>
  );
};

render(<App />, document.querySelector("#app"));
