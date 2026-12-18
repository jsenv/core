// Every string below reaches jsenv as a value holding backslashes, and jsenv
// writes it back as a JS string literal: what the page reads must be that value.
import data from "./data.json" with { type: "json" };
import sheet from "./sheet.css" with { type: "css" };
import text from "./text.txt" with { type: "text" };
import "./import_meta_css.js";

const parsed = JSON.parse('{ "quote": "b\\"c", "newline": "x\\ny" }');

document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
// on firefox + webkit we have to wait a bit,
// it seems the styles are applied on next js event loop
await new Promise((resolve) => setTimeout(resolve, 200));

const readStyles = (id) => {
  const element = document.getElementById(id);
  return {
    outlineStyle: window.getComputedStyle(element).outlineStyle,
    beforeContent: window.getComputedStyle(element, "::before").content,
  };
};

window.resolveResultPromise({
  json_import: data,
  json_parse: parsed,
  text_import: text,
  css_import: readStyles("css_import"),
  import_meta_css: readStyles("import_meta_css"),
});
