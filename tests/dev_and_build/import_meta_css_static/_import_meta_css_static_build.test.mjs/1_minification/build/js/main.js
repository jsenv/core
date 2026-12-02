import{installImportMetaCssBuild as e}from"/js/import_meta_css_build.js";e(import.meta);import"/js/constant.js";import.meta.css=[`body{background-color:#00f;background-image:url(/other/jsenv.png)}`,`import_meta_css_static/main.js`];export const setBodyColor=e=>{import.meta.css=[`body{color:${e}}`,`import_meta_css_static/main.js`]};export const setSelectorColor=e=>{import.meta.css=[`
    /* a comment */
    ${e} {
      color: red;
    }
  `,`import_meta_css_static/main.js`]};