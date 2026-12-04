// Code is told by an action's answer: nothing but code is a function or a
// module namespace, and data that came over the network never holds one. A
// plain object or array holding one is code too: a page and the module of the
// package it draws with, imported together (`{ Page, maplibre }`).
export const isCode = (value) => {
  if (isCodeValue(value)) {
    return true;
  }
  if (Array.isArray(value)) {
    return value.some(isCodeValue);
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return false;
  }
  return Object.values(value).some(isCodeValue);
};

const isCodeValue = (value) => {
  if (typeof value === "function") {
    return true;
  }
  return (
    value !== null &&
    typeof value === "object" &&
    value[Symbol.toStringTag] === "Module"
  );
};
