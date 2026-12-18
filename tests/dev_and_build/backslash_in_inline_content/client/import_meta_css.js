// minified, ~="*" is written ~=\* by the css minifier
import.meta.css = /* css */ `
  #import_meta_css[data-claims~="*"] {
    outline-style: dashed;
  }
  #import_meta_css::before {
    content: "\\2014";
  }
`;
