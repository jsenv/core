var e={exports:{}},t={},n,r,i=(r||(r=1,e.exports=function(){
/**
* @license React
* react-jsx-runtime.production.js
*
* Copyright (c) Meta Platforms, Inc. and affiliates.
*
* This source code is licensed under the MIT license found in the
* LICENSE file in the root directory of this source tree.
*/
if(n)return t;n=1;var e=Symbol.for(`react.transitional.element`);function r(t,n,r){var i=null;if(r!==void 0&&(i=``+r),n.key!==void 0&&(i=``+n.key),`key`in n)for(var a in r={},n)a!==`key`&&(r[a]=n[a]);else r=n;return n=r.ref,{$$typeof:e,type:t,key:i,ref:n===void 0?null:n,props:r}}return t.Fragment=Symbol.for(`react.fragment`),t.jsx=r,t.jsxs=r,t}()),e.exports),a=function(e){return e&&e.__esModule&&Object.prototype.hasOwnProperty.call(e,`default`)?e.default:e}(i),o=i.Fragment,s=i.jsx,c=i.jsxs;export{o as Fragment,a as default,s as jsx,c as jsxs};