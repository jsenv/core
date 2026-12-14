/*
 * One case per component: what it draws at each render is handed an object made
 * by that render, through a handler closing over it and, where the component
 * takes children, through a <Marker> in them. Each object is held by a WeakRef
 * only, so the ones still there after a collection are the renders the
 * component keeps.
 */

import {
  BottomSheet,
  Box,
  Button,
  CheckboxGroup,
  ControlGroup,
  Details,
  Dialog,
  Expandable,
  Field,
  Form,
  Input,
  InputDuration,
  Label,
  Link,
  List,
  ListItem,
  ListItems,
  NumberSpin,
  Picker,
  Popover,
  RadioGroup,
  Select,
  SidePanel,
  Slide,
  SlideContainer,
  Step,
  StepList,
  Text,
  Textarea,
} from "@jsenv/navi";
import { signal } from "@preact/signals";
import { render } from "preact";
import { useCallback } from "preact/hooks";

// Says which render is on screen.
const Marker = ({ payload }) => <i data-marker="">{payload.renderIndex}</i>;

// What the suite is about, done on purpose: the stable callback reads nothing
// of the render, and keeps `props` all the same because `onPress` reads it.
const KeepsItsFirstRender = (props) => {
  const onPress = () => {
    props.onClick();
  };
  const ref = useCallback(() => {}, []);
  return (
    <button ref={ref} onClick={onPress}>
      {props.children}
    </button>
  );
};

const CASES = {
  "component keeping its first render": (handler, marker) => (
    <KeepsItsFirstRender onClick={handler}>{marker}</KeepsItsFirstRender>
  ),
  "plain html": (handler, marker) => (
    <form>
      <label onClick={handler}>
        <input />
        <button type="button">{marker}</button>
      </label>
    </form>
  ),
  "Box": (handler, marker) => <Box onClick={handler}>{marker}</Box>,
  "Button": (handler, marker) => <Button action={handler}>{marker}</Button>,
  "Form": (handler, marker) => (
    <Form action={handler}>
      <Field>
        <Label>{marker}</Label>
        <Input name="a" />
      </Field>
    </Form>
  ),

  "Box with pseudo styles": (handler, marker) => (
    <Box onClick={handler} style={{ ":hover": { color: "red" } }}>
      {marker}
    </Box>
  ),
  "Text": (handler, marker) => <Text onClick={handler}>{marker}</Text>,
  "Link": (handler, marker) => (
    <Link href="#a" onClick={handler}>
      {marker}
    </Link>
  ),
  "Details": (handler, marker) => (
    <Details label={marker} onClick={handler}>
      content
    </Details>
  ),
  "Expandable": (handler, marker) => (
    <Expandable defaultOpen onKeyDown={handler}>
      {marker}
    </Expandable>
  ),

  "Input text": (handler) => <Input uiAction={handler} />,
  "Input checkbox": (handler) => <Input type="checkbox" uiAction={handler} />,
  "Input radio": (handler) => (
    <Input type="radio" name="r" value="a" uiAction={handler} />
  ),
  "Input range": (handler) => <Input type="range" uiAction={handler} />,
  "InputDuration": (handler) => <InputDuration uiAction={handler} />,
  "NumberSpin": (handler) => <NumberSpin uiAction={handler} />,
  "Textarea": (handler) => <Textarea uiAction={handler} />,
  "Select": (handler) => (
    <Select uiAction={handler}>
      <option value="a">a</option>
    </Select>
  ),
  "ControlGroup": (handler, marker) => (
    <ControlGroup uiAction={handler}>
      <Input name="a" />
      {marker}
    </ControlGroup>
  ),
  "CheckboxGroup": (handler, marker) => (
    <CheckboxGroup uiAction={handler}>
      <Input type="checkbox" value="a" />
      {marker}
    </CheckboxGroup>
  ),
  "RadioGroup": (handler, marker) => (
    <RadioGroup uiAction={handler}>
      <Input type="radio" value="a" />
      {marker}
    </RadioGroup>
  ),

  "List": (handler, marker) => (
    <List onClick={handler}>
      <ListItem>{marker}</ListItem>
    </List>
  ),
  "List selectable": (handler, marker) => (
    <List selectable uiAction={handler}>
      <ListItem value="a">{marker}</ListItem>
    </List>
  ),
  // The item itself is made by the render: the run holds it apart from what it
  // draws.
  "List.Items": (handler, marker) => (
    <List>
      <ListItems
        items={[{ id: "a", handler }]}
        renderItem={(item) => (
          <ListItem id={item.id} onClick={item.handler}>
            {marker}
          </ListItem>
        )}
      />
    </List>
  ),
  "SlideContainer": (handler, marker) => (
    <SlideContainer onPointerDown={handler}>
      <Slide area="a">{marker}</Slide>
      <Slide area="b">b</Slide>
    </SlideContainer>
  ),
  "StepList": (handler, marker) => (
    <StepList onClick={handler}>
      <Step value="a">{marker}</Step>
    </StepList>
  ),

  "Dialog open": (handler, marker) => (
    <Dialog defaultOpen onMouseDown={handler}>
      {marker}
    </Dialog>
  ),
  "Popover open": (handler, marker) => (
    <Popover defaultOpen onMouseDown={handler}>
      {marker}
    </Popover>
  ),
  "SidePanel open": (handler, marker) => (
    <SidePanel defaultOpen onPointerDown={handler}>
      {marker}
    </SidePanel>
  ),
  "BottomSheet": (handler, marker) => (
    <BottomSheet onPointerDown={handler}>{marker}</BottomSheet>
  ),
  "Picker closed": (handler, marker) => (
    <Picker uiAction={handler}>
      <List selectable>
        <ListItem value="a">{marker}</ListItem>
      </List>
    </Picker>
  ),
  "Picker open": (handler, marker) => (
    <Picker mode="dialog" defaultOpen uiAction={handler}>
      <List selectable>
        <ListItem value="a">{marker}</ListItem>
      </List>
    </Picker>
  ),
};

const nextFrame = () =>
  new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });

const renderSignal = signal(0);
let payloadRefs = [];
const App = ({ renderCase }) => {
  const payload = {
    renderIndex: renderSignal.value,
    weight: new Array(1000).fill(0),
  };
  payloadRefs.push(new WeakRef(payload));
  return renderCase(() => payload, <Marker payload={payload} />);
};

const root = document.querySelector("#app");
window.mountCase = async (name, rerenderCount) => {
  renderSignal.value = 0;
  payloadRefs = [];
  render(<App renderCase={CASES[name]} />, root);
  await nextFrame();
  let renderIndex = 0;
  while (renderIndex < rerenderCount) {
    renderIndex++;
    renderSignal.value = renderIndex;
    await nextFrame();
  }
  await nextFrame();
};
window.readCase = () => {
  const alive = [];
  for (const [index, payloadRef] of payloadRefs.entries()) {
    if (payloadRef.deref()) {
      alive.push(index);
    }
  }
  const onScreen = [];
  for (const markerEl of document.querySelectorAll("[data-marker]")) {
    if (markerEl.checkVisibility()) {
      onScreen.push(markerEl.textContent);
    }
  }
  return { alive, onScreen };
};
window.unmountCase = async () => {
  render(null, root);
  await nextFrame();
};
