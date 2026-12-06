function e(e){return e&&e.__esModule&&Object.prototype.hasOwnProperty.call(e,`default`)?e.default:e}var t={exports:{}},n={},r
/**
* @license React
* react-jsx-runtime.production.js
*
* Copyright (c) Meta Platforms, Inc. and affiliates.
*
* This source code is licensed under the MIT license found in the
* LICENSE file in the root directory of this source tree.
*/
;function i(){if(r)return n;r=1;var e=Symbol.for(`react.transitional.element`),t=Symbol.for(`react.fragment`);function i(t,n,r){var i=null;if(r!==void 0&&(i=``+r),n.key!==void 0&&(i=``+n.key),`key`in n)for(var a in r={},n)a!==`key`&&(r[a]=n[a]);else r=n;return n=r.ref,{$$typeof:e,type:t,key:i,ref:n===void 0?null:n,props:r}}return n.Fragment=t,n.jsx=i,n.jsxs=i,n}var a;function o(){return a||(a=1,t.exports=i()),t.exports}var s=o(),c=e(s),l=s.Fragment,u=s.jsx,d=s.jsxs;export{l as Fragment,c as default,u as jsx,d as jsxs};