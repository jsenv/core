import { composeTwoObjects } from "./object_composition.js";

export const composeTwoHeaders = (firstHeaders, secondHeaders) => {
  if (firstHeaders && typeof firstHeaders.entries === "function") {
    firstHeaders = Object.fromEntries(firstHeaders.entries());
  }
  if (secondHeaders && typeof secondHeaders.entries === "function") {
    secondHeaders = Object.fromEntries(secondHeaders.entries());
  }
  return composeTwoObjects(firstHeaders, secondHeaders, {
    keysComposition: HEADER_NAMES_COMPOSITION,
    forceLowerCase: true,
  });
};

export const composeTwoHeaderValues = (name, leftValue, rightValue) => {
  if (HEADER_NAMES_COMPOSITION[name]) {
    return HEADER_NAMES_COMPOSITION[name](leftValue, rightValue);
  }
  return rightValue;
};

const composeTwoCommaSeparatedValues = (value, nextValue) => {
  if (!value) {
    return nextValue;
  }
  if (!nextValue) {
    return value;
  }
  const composedValues = value.split(",").map((part) => part.trim());
  const valueSet = new Set(composedValues.map((part) => part.toLowerCase()));
  for (const nextPart of nextValue.split(",")) {
    const nextPartTrimmed = nextPart.trim();
    const nextPartLowerCase = nextPartTrimmed.toLowerCase();
    if (!valueSet.has(nextPartLowerCase)) {
      valueSet.add(nextPartLowerCase);
      composedValues.push(nextPartTrimmed);
    }
  }
  return composedValues.join(", ");
};

const HEADER_NAMES_COMPOSITION = {
  "accept": composeTwoCommaSeparatedValues,
  "accept-charset": composeTwoCommaSeparatedValues,
  "accept-language": composeTwoCommaSeparatedValues,
  "access-control-allow-headers": composeTwoCommaSeparatedValues,
  "access-control-allow-methods": composeTwoCommaSeparatedValues,
  "access-control-allow-origin": composeTwoCommaSeparatedValues,
  "accept-patch": composeTwoCommaSeparatedValues,
  "accept-post": composeTwoCommaSeparatedValues,
  "allow": composeTwoCommaSeparatedValues,
  // https://www.w3.org/TR/server-timing/
  // https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Server-Timing
  "server-timing": composeTwoCommaSeparatedValues,
  // 'content-type', // https://github.com/ninenines/cowboy/issues/1230
  "vary": composeTwoCommaSeparatedValues,
  // set-cookie is special: multiple values must be kept as an array
  "set-cookie": (leftValue, rightValue) => {
    if (!leftValue) {
      return rightValue;
    }
    if (!rightValue) {
      return leftValue;
    }
    const left = Array.isArray(leftValue) ? leftValue : [leftValue];
    const right = Array.isArray(rightValue) ? rightValue : [rightValue];
    return [...left, ...right];
  },
};
