var n,t$1,i$1,f$2,u$1,o$2,e$1,l$1,c$1,a$2,s$1,h$1=Symbol.for("pv"),p$1={},y$1=[],v$1=/^m(i|n|o|s|text|space)$/,w$1=Array.isArray,d$1=y$1.slice,_$1=Object.assign;function g$1(n){n&&n.parentNode&&n.remove();}function k$1(n,t,r){var i,f,u,o={},e=arguments.length;for(u in t)"key"==u?i=t[u]:"ref"==u&&"function"!=typeof n?f=t[u]:o[u]=t[u];return e>2&&(o.children=e>3?d$1.call(arguments,2):r),m$1(n,o,i,f,null)}function m$1(r,i,f,u,o){var e={type:r,props:i,key:f,ref:u,__k:null,__:null,__b:0,__e:null,__c:null,constructor:h$1,__v:o||++t$1,__i:-1,__u:0};return !o&&n.vnode&&n.vnode(e),e}function $$1(n){return n.children}function x$2(n,t){this.props=n,this.context=t,this.__g=0;}function S(n,t){if(null!=t){for(var r;t<n.__k.length;t++)if((r=n.__k[t])&&r.__e)return r.__e;if("function"!=typeof n.type||n.props.__P)return null}return n.__&&S(n.__,n.__i+1)}function C$1(t){(8&t.__g||(t.__g|=8,i$1.push(t),u$1++))&&f$2==n.debounceRendering||((f$2=n.debounceRendering)||queueMicrotask)(j);}function j(){try{for(var t,r,e,l,c,a,s,p=1;i$1.length;)if(n.__k&&n.__k(),i$1.length>p&&i$1.sort(o$2),t=i$1.shift(),p=i$1.length,t&&8&t.__g&&(c=t.__P)&&(l=(r=t.__v).__e,a=[],s=[],(e=_$1({constructor:h$1},r)).__v=r.__v+1,n.vnode&&n.vnode(e),N(c,e,r,t.__n,c.namespaceURI,32&r.__u?[l]:null,a,l||S(r),32&r.__u,s),e.__v=r.__v,e.__.__k[e.__i]=e,B$2(a,e,s),r.__=r.__e=null,e.__e!=l))for(;(e=e.__)&&e.__c&&!e.props.__P;)e.__e=null,e.__k.some(function(n){return n&&(e.__e=n.__e)});}finally{(u$1=i$1.length)&&(f$2||queueMicrotask)(j);}}function L(n,t,r,i,f,u,o,e,l,c,a){var s,h,v,d,_,g,k,b=i.__k||y$1;for(w$1(t)||(t=[t]),l=H$1(r,t,b,l,g=t.length),s=0;s<g;s++)null!=(v=r.__k[s])&&(h=~v.__i&&b[v.__i]||p$1,v.__i=s,k=N(n,v,h,f,u,o,e,l,c,a),d=v.__e,(h.ref!=v.ref||8&h.__u)&&(h.ref&&E(h.ref,null,v,h),v.ref&&a.push(v.ref,v.__c||d,v)),_=_||d,!(4&v.__u)||v.__v&&l&&l==h.__e&&"function"==typeof v.type?"function"==typeof v.type&&void 0!==k?l=k:d&&(l=d.nextSibling):l=I(v,l,n,!h.__v),h.__&&(h.__=h.__e=null),v.__u&=-21);return r.__e=_,l}function H$1(n,t,r,i,f){var u,o,e,l,c,a,s,p,y,v=r.length,d=v,_=0,g=0,k=n.__k=Array(f);for(u=0;u<f;u++)null!=(o=t[u])&&"boolean"!=typeof o&&"function"!=typeof o?("object"!=typeof o||o.constructor===String?o=k[u]=m$1(null,o):w$1(o)?o=k[u]=m$1($$1,{children:o}):o.constructor===h$1&&o.__b?o=k[u]=m$1(o.type,o.props,o.key,o.ref,o.__v):k[u]=o,l=u+_,o.__=n,o.__b=n.__b+1,e=null,~(c=o.__i=A$1(o,r,l,d))&&(d--,(e=r[c])&&(e.__u|=2)),e&&e.__v?(o.__u|=16,c==l-1?_--:c==l+1?_++:c!=l&&(c>l?_--:_++,g=1)):(~c||(f>v?_--:f<v&&_++),"function"!=typeof o.type&&(o.__u|=4))):k[u]=null;if(g){for(a=[],s=[],u=0;u<f;u++)if((o=k[u])&&16&o.__u){for(_=0,p=a.length;_<p;)a[y=_+p>>1]<o.__i?_=y+1:p=y;a[_]=o.__i,s[u]=_+1;}for(_=a.length;u--;)s[u]&&(s[u]==_?_--:k[u].__u|=4);}if(d)for(u=0;u<v;u++)!(e=r[u])||2&e.__u||(e.__e==i&&(i=S(e)),F$1(e,e));return i}function I(n,t,r,i){var f,u,o,e,l;if("function"==typeof n.type){if(n.props.__P)return t;if(f=n.__k)for(u=0;u<f.length;u++)(o=f[u])&&(o.__=n,t=I(o,t,r,false));return t}for(t&&!t.parentNode&&(t=S(n))&&!t.parentNode&&(t=null),e=n.__e,l=t;l&&8==l.nodeType;)l=l.nextSibling;for(e!=l&&(!i&&r.moveBefore&&e.parentNode?r.moveBefore(e,t):r.insertBefore(e,t||null)),t=e;(t=t&&t.nextSibling)&&8==t.nodeType&&!t.data.startsWith("$s"););return t}function q$1(n,t){return t=t||[],null!=n&&"boolean"!=typeof n&&(w$1(n)?n.some(function(n){q$1(n,t);}):t.push(n)),t}function A$1(n,t,r,i){var f,u=n.key,o=n.type,e=t[r],l=e&&!(2&e.__u);if(null===e&&null==u||l&&u==e.key&&o==e.type)return r;if(i>(l?1:0)){for(f=r-1;f>=0;f--)if((e=t[f])&&!(2&e.__u)&&u==e.key&&o==e.type)return f;for(f=r+1;f<t.length;f++)if((e=t[f])&&!(2&e.__u)&&u==e.key&&o==e.type)return f}return  -1}function O$1(n,t,r){null==r&&(r=""),"-"==t[0]?n.setProperty(t,r):n[t]=r;}function P$2(n,t,r,i,f){var u,o;if("style"==t)if("string"==typeof r)n.style.cssText=r;else {if("string"==typeof i&&(n.style.cssText=i=""),i)for(t in i)r&&t in r||O$1(n.style,t);if(r)for(t in r)i&&r[t]===i[t]||O$1(n.style,t,r[t]);}else if("o"==t[0]&&"n"==t[1])"function"!=typeof r&&(r=null),(n.__e||(n.__e={}))[t]=r,r&&"function"==typeof i||(o=a$2[t]||(a$2[t]=T$2(t)),(n.__a||(n.__a={}))[t]=c$1,u=t!=(t=t.replace(l$1,"$1")),(t=t.slice(2))[0]<"a"&&(t=t.toLowerCase()),r?n.addEventListener(t,o,u):n.removeEventListener(t,o,u));else {if("http://www.w3.org/2000/svg"==f)t=t.replace(/xlink(H|:h)/,"h").replace(/sName$/,"s");else if("width"!=t&&"height"!=t&&"href"!=t&&"list"!=t&&"form"!=t&&"tabIndex"!=t&&"download"!=t&&"rowSpan"!=t&&"colSpan"!=t&&"role"!=t&&"popover"!=t&&t in n)try{return void(n[t]=null==r?"":r)}catch(n){}if("function"==typeof r)return;null==r||false===r&&"-"!=t[4]?n.removeAttribute(t):n.setAttribute(t,"popover"==t&&1==r?"":r);}}function T$2(t){return function(r){var i=this.__e;if(i){if(i=i[t],null==r[e$1])r[e$1]=c$1++;else if(r[e$1]<this.__a[t])return;return i(n.event?n.event(r):r)}}}function N(t,r,i,f,u,o,e,l,c,a){var s,p,v,w,d,k,b,m,M,C,j,H,I,q,A,O,P,T,N=r.type;if(r.constructor!==h$1)return null;128&i.__u&&(c=32&i.__u,s=i.__c.__z)&&(r.__u|=c,p=o=[],8==s.nodeType?l=V(s,o):o.push(s),l=o[0]||l),(s=n.__b)&&s(r);n:if("function"==typeof N){v=e.length;try{if(m=r.props,M=(s=N.prototype)&&s.render,C=(s=N.contextType)&&f[s.__c],j=s?C?C.props.value:s.__:f,(w=i.__c)?(r.__c=w,2&w.__g&&(w.__g|=1)):(M?r.__c=w=new N(m,j):(r.__c=w=new x$2(m,j),w.constructor=N,w.render=G),C&&C.sub(w),w.state||(w.state={}),w.__n=f,w.__g|=8,w.__h=[],w.__k=[]),M&&(w.__s||(w.__s=w.state),N.getDerivedStateFromProps&&(w.__s==w.state&&(w.__s=_$1({},w.__s)),_$1(w.__s,N.getDerivedStateFromProps(m,w.__s)))),d=w.props,k=w.state,w.__v=r,i.__c){if(m!==d&&M&&!N.getDerivedStateFromProps&&w.componentWillReceiveProps&&w.componentWillReceiveProps(m,j),r.__v==i.__v&&!(8&w.__g)||!(4&w.__g)&&w.shouldComponentUpdate&&!1===w.shouldComponentUpdate(m,w.__s,j)){r.__v!=i.__v&&(w.props=m,w.state=w.__s,w.__g&=-9),r.__e=i.__e,r.__k=i.__k,r.__k.some(function(n){n&&(n.__=r);}),y$1.push.apply(w.__h,w.__k),w.__k=[],w.__h.length&&e.push(w),l=S(i);break n}w.componentWillUpdate&&w.componentWillUpdate(m,w.__s,j),M&&w.componentDidUpdate&&w.__h.push(function(){w.componentDidUpdate(d,k,b);});}else M&&!N.getDerivedStateFromProps&&w.componentWillMount&&w.componentWillMount(),M&&w.componentDidMount&&w.__h.push(w.componentDidMount);w.context=j,w.props=m,w.__P=t,w.__g&=-5,H=n.__r,I=M?1:25;do{w.__g&=-9,H&&H(r),s=w.render(w.props,w.state=w.__s,w.context);}while(8&w.__g&&--I);M&&(y$1.push.apply(w.__h,w.__k),w.__k=[]),w.state=w.__s,w.getChildContext&&(f=_$1({},f,w.getChildContext())),M&&i.__c&&w.getSnapshotBeforeUpdate&&(b=w.getSnapshotBeforeUpdate(d,k)),q=s&&s.type===$$1&&null==s.key?s.props.children:s,m.__P&&(s=l,u=(t=m.__P).namespaceURI,c=o=null,i.props&&i.props.__P!=t&&(i.__k.some(function(n){n&&F$1(n,n);}),i.__k=null),l=i.__k&&S(i,0)),l=L(t,q,r,i,f,u,o,e,l,c,a),m.__P&&(r.__e=null,l=s),r.__u&=-161,p&&p.some(g$1),w.__h.length&&e.push(w),1&w.__g&&(w.__g&=-4);}catch(t){if(e.length=v,r.__v=null,c||o)if(t&&t.then){if(r.__u|=128|c,o){for(~(P=o.indexOf(l||void 0))||(P=o.length);(T=o[P-1])&&8==T.nodeType;)P--;for(;P<o.length;P++)if(T=o[P])if(o[P]=null,A){if(T==O)break}else {if(8!=T.nodeType)break;T.data.startsWith("$s")&&(O=V(A=T));}}if(!A){for(;l&&8==l.nodeType&&l.nextSibling;)l=l.nextSibling;A=l;}(s=V(A=r.__c.__z||(r.__c.__z=A)))?(r.__e=A,l=s):r.__e=l,l=l&&l.nextSibling;}else o&&o.some(g$1);else r.__e=i.__e;r.__k||(r.__k=i.__k||[]),r.__k.some(function(n){n&&(n.__=r);}),t&&t.then||z$2(r),(s=i.__c)&&s.__v!=r&&((r.__c=s).__v=r),n.__e(t,r,i);}}else l=r.__e=D$1(i.__e,r,i,f,u,o,e,c,a,t);return (s=n.diffed)&&s(r),l}function V(n,t){if(n&&8==n.nodeType&&n.data.startsWith("$s"))for(var r=1;n=n.nextSibling;){if(8==n.nodeType)if(n.data.startsWith("$s"))r++;else if(n.data.startsWith("/$s")&&!--r)return n;t&&t.push(n);}}function z$2(n){n&&(n.__c&&(n.__c.__g|=4),n.__k&&n.__k.some(z$2));}function B$2(t,r,i){for(var f=0;f<i.length;)E(i[f++],i[f++],i[f++]);n.__c&&n.__c(r,t),t.some(function(r){try{t=r.__h,r.__h=[],t.some(function(n){n.call(r);});}catch(t){n.__e(t,r.__v);}});}function D$1(t,r,i,f,u,o,e,l,c,a){var s,h,y,w,_,k,b,m,M=i.props||p$1,$=r.props,x=r.type;if("svg"==x?u="http://www.w3.org/2000/svg":"math"==x?u="http://www.w3.org/1998/Math/MathML":u||(u="http://www.w3.org/1999/xhtml"),o)for(s=0;s<o.length;s++)if((_=o[s])&&(x?_.localName==x:3==_.nodeType)){t=_,o[s]=null;break}if(!t){if(m=a.ownerDocument||document,!x)return m.createTextNode($);t=m.createElementNS(u,x,$.is?$:a),l&&(n.__m&&n.__m(r,o),l=false),o=null;}if(x){if(a="template"==x&&t.content||t,o="textarea"==x&&null!=$.defaultValue?null:o&&d$1.call(a.childNodes),!l&&o)for(M={},s=0;s<t.attributes.length;s++)M[(_=t.attributes[s]).name]=_.value;for(s in M)_=M[s],"dangerouslySetInnerHTML"==s?y=_:"children"==s||s in $||"value"==s&&"defaultValue"in $||"checked"==s&&"defaultChecked"in $||P$2(t,s,null,_,u);for(s in $)_=$[s],"children"==s?w=_:"dangerouslySetInnerHTML"==s?h=_:"value"==s?k=_:"checked"==s?b=_:l&&"function"!=typeof _||M[s]===_||P$2(t,s,_,M[s],u);h?(l||y&&(h.__html==y.__html||h.__html==t.innerHTML)||(t.innerHTML=h.__html),r.__k=[]):(y&&(t.textContent=""),("foreignObject"==x||"http://www.w3.org/1998/Math/MathML"==u&&v$1.test(x))&&(u="http://www.w3.org/1999/xhtml"),L(a,w,r,i,f,u,o,e,o?o[0]:i.__k&&S(i,0),l,c),o&&o.some(g$1)),l&&"textarea"!=x||(s="value","progress"==x&&null==k?t.removeAttribute(s):null==k||k===t[s]&&("progress"!=x||k)||P$2(t,s,k,M[s],u),s="checked",null!=b&&b!=t[s]&&P$2(t,s,b,M[s],u));}else M===$||l&&t.data==$||(t.data=$);return t}function E(t,r,i,f){try{"function"==typeof t?r?r.__x=t(r)||1:f&&(f=f.__c||f.__e)&&(r=f.__x)&&(f.__x=null,"function"==typeof r?r():t(null)):t.current=r;}catch(t){n.__e(t,i);}}function F$1(t,r,i){var f,u,o,e;if(n.unmount&&n.unmount(t),!(f=t.ref)||f.current&&f.current!=t.__e||E(f,null,r,t),f=t.__c){if(f.componentWillUnmount)try{f.componentWillUnmount();}catch(t){n.__e(t,r);}f.__P=f.__n=null;}if(f=t.__k)for(e=0;e<f.length;e++)f[e]&&F$1(f[e],r,"function"!=typeof t.type||i&&!t.props.__P);i||((f=t.__c)&&(f=f.__z)&&(u=V(f,o=[]))&&(f==t.__e&&o.some(g$1),g$1(u),g$1(f)),g$1(t.__e)),t.__e=t.__c=t.__=null;}function G(n,t,r){return this.constructor(n,r)}function J$1(t,r){var i,f,u,o;n.__&&n.__(t,r),9==r.nodeType&&(r=r.documentElement),f=(i=t&&32&t.__u)?null:r.__k,r.__k=m$1($$1,{children:[t]}),u=[],o=[],N(r,r.__k,f||p$1,p$1,r.namespaceURI,f?null:r.firstChild?d$1.call(r.childNodes):null,u,f?f.__e:r.firstChild,i,o),B$2(u,r.__k,o),r.__k.props.children=null;}function Q$1(n){function t(n){var r,i;return this.getChildContext||(r=new Set,(i={})[t.__c]=this,this.getChildContext=function(){return i},this.shouldComponentUpdate=function(n){this.props.value!=n.value&&r.forEach(function(n){n.__g|=4,C$1(n);});},this.sub=function(n){r.add(n);var t=n.componentWillUnmount;n.componentWillUnmount=function(){r.delete(n),t&&t.call(n);};}),n.children}return t.__c="__cC"+s$1++,t.__=n,t.Provider=(t.Consumer=function(n,t){return n.children(t)}).contextType=t,t}n={__e:function(n,t,r,i){for(var f,o,e;t=t.__;)if((f=t.__c)&&(t=f.__v)&&!(1&f.__g)){f.__g|=4;try{if((e=(o=f.constructor)&&o.getDerivedStateFromError)&&f.setState(o.getDerivedStateFromError(n)),f.componentDidCatch&&(f.componentDidCatch(n,i||{}),e=1),e&&8&f.__g)return void(f.__g|=2)}catch(t){n=t;}}throw u$1=0,n}},t$1=0,x$2.prototype.setState=function(n,t){var r=this.__s;r&&r!=this.state||(r=this.__s=_$1({},this.state)),"function"==typeof n&&(n=n(_$1({},r),this.props)),n&&(_$1(r,n),this.__v&&(t&&this.__k.push(t),C$1(this)));},x$2.prototype.forceUpdate=function(n){this.__v&&(this.__g|=4,n&&this.__h.push(n),C$1(this));},x$2.prototype.render=$$1,i$1=[],u$1=0,o$2=function(n,t){return n.__v.__b-t.__v.__b},e$1=Symbol(),l$1=/(PointerCapture)$|Capture$/i,c$1=0,a$2={},s$1=0;

var t,r,u,o$1=Object.is,i=0,f$1=[],c=[],e=n,a$1=e.__r,v=e.diffed,l=e.__c,h=e.unmount;function m(n){var u=t++;e.__h&&e.__h(r,u,i||n),i=0;var o=r.__H||(r.__H={__:[],__h:[]});return o.__[u]||(o.__[u]={})}function s(n){return i=1,p(D,n)}function p(n,t,u){var i,f=m(2);return f.t=n,f.__c||(f.__=[u?u(t):D(void 0,t),function(n){var t=(f.__N||f.__)[0],r=f.t(t,n);o$1(t,r)||(f.__N=[r,f.__[1]],f.__c.setState({}));}],f.__c=r,r.__f||(r.__f=true,r.shouldComponentUpdate=(i=r.shouldComponentUpdate,function(n,t,r){var u=this.__H;if(!u)return  true;var f=false,c=this.props!=n;if(u.__.some(function(n){n.__N&&(f=true,o$1(n.__[0],n.__N[0])||(c=true));}),i){var e=i.call(this,n,t,r);return f?e||c:e}return !f||c}))),f.__}function y(n,t){var u=m(3);!e.__s&&C(u.__H,t)&&(u.__P=true,u.__=n,u.u=t,r.__H.__h.push(u));}function d(n,t){var u=m(4);!e.__s&&C(u.__H,t)&&(u.__P=false,u.__=n,u.u=t,r.__h.push(u));}function _(n){return i=5,A(function(){return {current:n}},[])}function A(n,t){var r=m(7);return C(r.__H,t)&&(r.__=n(),r.__H=t),r.__}function F(n,t){return i=8,A(function(){return n},t)}function T$1(n){var t=r.context[n.__c],u=m(9);return u.c=n,t?(null==u.__&&(u.__=true,t.sub(r)),t.props.value):n.__}function q(n,t){e.useDebugValue&&e.useDebugValue(t?t(n):n);}function x$1(n){for(var t,r=[],u=function(){try{z$1(t);}catch(u){n?e.__e(u,{__:(t=t.__P)&&t.__v}):(t.__c=function(){throw u},r.push(t));}};t=c.shift();)u();c=r;}function O(){var n;do{for(x$1(1);n=f$1.shift();){var t=n.__H;if(n.__P&&t)try{t.__h.some(z$1),t.__h.some(B$1),t.__h=[];}catch(r){t.__h=[],e.__e(r,n.__v);}}}while(c.length)}e.__k=x$1,e.__r=function(n){a$1&&a$1(n);var u=n.__c,o=u.__H;o&&(r==u?u.__h=[]:(o.__h.some(z$1),o.__h.some(B$1)),o.__h=[],o.__.some(function(n){n.__N&&(n.__=n.__N),n.u=n.__N=void 0;})),r=u,t=0;},e.diffed=function(n){v&&v(n);var t=n.__c;t&&t.__H&&(t.__H.__h.length&&k(f$1.push(t)),t.__H.__.some(function(n){n.u&&(n.__H=n.u);})),r=null;},e.__c=function(n,t){t.some(function(n){try{n.__h.some(z$1),n.__h=n.__h.filter(function(n){return !n.__||B$1(n)});}catch(t){n.__h=[function(){throw t}];}}),l&&l(n,t);},e.unmount=function(n){h&&h(n);var t,r,u=n.__c;u&&u.__H&&(u.__H.__.some(function(u){try{if(u.__P&&u.__c){if(void 0===r){for(r=n.__;r&&(!r.__c||!r.__c.__P);)r=r.__;r=r&&r.__c;}u.__P=r,k(c.push(u));}else z$1(u);}catch(n){t=n;}}),u.__H=void 0,t&&e.__e(t,u.__v));};var P$1="function"==typeof requestAnimationFrame;function g(n){var t=function(){clearTimeout(r),P$1&&cancelAnimationFrame(u),setTimeout(n);},r=setTimeout(t,35),u=P$1&&requestAnimationFrame(t);}function k(n){1!=n&&u==e.requestAnimationFrame||((u=e.requestAnimationFrame)||g)(O);}function z$1(n){var t=n.__c;"function"==typeof t&&(n.__c=void 0,t());}function B$1(n){n.__c=n.__();}function C(n,t){return !n||n.length!=t.length||t.some(function(t,r){return !o$1(t,n[r])})}function D(n,t){return "function"==typeof t?t(n):t}

var w=Object.assign;var x=/^(-|f[lo].*[^se]$|g.{5,}[^ps]$|z|o[pr]|(W.{5})?[lL]i.*(t|mp)$|an|(bo|s).{4}Im|sca|m.{6}[ds]|ta|c.*[st]$|wido|ini|asp|fill|st)/;var T,W,P=Symbol.for("react.element"),$=/^(?:accent|alignment|arabic|baseline|cap|clip(?!PathU)|color|dominant|fill|flood|font|glyph(?!R)|horiz|image(?!S)|letter|lighting|marker(?!H|W|U)|overline|paint|pointer|shape|stop|strikethrough|stroke|text(?!L)|transform|underline|unicode|units|v|vector|vert|word|writing|x(?!C))[A-Z]/,z=/[A-Z0-9]/g,H=typeof document<"u",Z=               X(function(n$1,t,e){var r=n.__s||T?(e||t)():t(),i=s({t:{__:r,u:t}}),o=i[0].t,f=i[1];return d(function(){o.__=r,o.u=t,B(o)&&f({t:o});},[n$1,r,t]),y(function(){return B(o)&&f({t:o}),n$1(function(){B(o)&&f({t:o});})},[n$1]),r});function B(n){try{return !Object.is(n.__,n.u())}catch(n){return  true}}var Y=function(n){return /fil|che|rad/.test(n)};x$2.prototype.isReactComponent=true,["componentWillMount","componentWillReceiveProps","componentWillUpdate"].forEach(function(n){Object.defineProperty(x$2.prototype,n,{configurable:true,get:function(){return this["UNSAFE_"+n]},set:function(t){Object.defineProperty(this,n,{configurable:true,writable:true,value:t});}});});var J=n.event;n.event=function(n){return J&&(n=J(n)),n.persist=function(){},n.isPropagationStopped=function(){return this.cancelBubble},n.isDefaultPrevented=function(){return this.defaultPrevented},n.nativeEvent=n};var K={configurable:true,get:function(){return this.class}},Q=n.vnode;function X(n$1){if(!W){W=true;var t=n.__r;n.__r=function(n){t&&t(n),32&n.__u&&(T=n),n.__c;};var e=n.diffed;n.diffed=function(n){e&&e(n),T==n&&(T=null);};}return n$1}n.vnode=function(t){if("string"==typeof t.type)!function(t){var e=t.props,r=t.type,u={},i=-1==r.indexOf("-");for(var o in e){var f=e[o];if(!("value"==o&&"defaultValue"in e&&null==f||H&&"children"==o&&"noscript"==r||"class"==o||"className"==o)){if("style"==o&&f&&f.constructor==Object){var l=void 0;for(var a in f)"number"!=typeof f[a]||x.test(a)||(l||(l=f=w({},f)),f[a]+="px");}else if("defaultValue"==o&&"value"in e&&null==e.value)o="value";else if("download"==o&&true===f)f="";else if("translate"==o&&"no"===f)f=false;else if("o"==o[0]&&"n"==o[1]){var c=o.toLowerCase();"ondoubleclick"==c?o="ondblclick":"onchange"!=c||"input"!=r&&"textarea"!=r||Y(e.type)?"onfocus"==c?o="onfocusin":"onblur"==c&&(o="onfocusout"):c=o="oninput","oninput"==c&&u[o=c]&&(o="oninputCapture");}else i&&"children"!=o&&$.test(o)?o=o.replace(z,"-$&").toLowerCase():null===f&&(f=void 0);u[o]=f;}}"select"==r&&function(t,e){var r=null!=e.defaultValue?e.defaultValue:e.multiple&&Array.isArray(e.value)?e.value:null;null!=r&&(e.value=q$1(t.children).forEach(function(n){n.props.selected=e.multiple?-1!=r.indexOf(n.props.value):r==n.props.value;}));}(e,u),e.class&&!e.className?(u.class=e.class,Object.defineProperty(u,"className",K)):e.className&&(u.class=u.className=e.className),t.props=u;}(t);else if("function"==typeof t.type&&("ref"in t.props&&"prototype"in t.type&&t.type.prototype.render&&(t.ref=t.props.ref,delete t.props.ref),t.type.defaultProps)){var e=w({},t.props);for(var r in t.type.defaultProps) void 0===e[r]&&(e[r]=t.type.defaultProps[r]);t.props=e;}t.ref&&!("ref"in t.props)&&Object.defineProperty(t.props,"ref",{value:t.ref,configurable:true,writable:true}),t.$$typeof=P,Q&&Q(t);};var _n={useEffect:y,useSyncExternalStore:Z,useRef:_,useMemo:A,useDebugValue:q};

var withSelector = {exports: {}};

var useSyncExternalStoreWithSelector_production = {};

/**
 * @license React
 * use-sync-external-store-with-selector.production.js
 *
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

var hasRequiredUseSyncExternalStoreWithSelector_production;

function requireUseSyncExternalStoreWithSelector_production () {
	if (hasRequiredUseSyncExternalStoreWithSelector_production) return useSyncExternalStoreWithSelector_production;
	hasRequiredUseSyncExternalStoreWithSelector_production = 1;
	var React = _n;
	function is(x, y) {
	  return (x === y && (0 !== x || 1 / x === 1 / y)) || (x !== x && y !== y);
	}
	var objectIs = "function" === typeof Object.is ? Object.is : is,
	  useSyncExternalStore = React.useSyncExternalStore,
	  useRef = React.useRef,
	  useEffect = React.useEffect,
	  useMemo = React.useMemo,
	  useDebugValue = React.useDebugValue;
	useSyncExternalStoreWithSelector_production.useSyncExternalStoreWithSelector = function (
	  subscribe,
	  getSnapshot,
	  getServerSnapshot,
	  selector,
	  isEqual
	) {
	  var instRef = useRef(null);
	  if (null === instRef.current) {
	    var inst = { hasValue: false, value: null };
	    instRef.current = inst;
	  } else inst = instRef.current;
	  instRef = useMemo(
	    function () {
	      function memoizedSelector(nextSnapshot) {
	        if (!hasMemo) {
	          hasMemo = true;
	          memoizedSnapshot = nextSnapshot;
	          nextSnapshot = selector(nextSnapshot);
	          if (void 0 !== isEqual && inst.hasValue) {
	            var currentSelection = inst.value;
	            if (isEqual(currentSelection, nextSnapshot))
	              return (memoizedSelection = currentSelection);
	          }
	          return (memoizedSelection = nextSnapshot);
	        }
	        currentSelection = memoizedSelection;
	        if (objectIs(memoizedSnapshot, nextSnapshot)) return currentSelection;
	        var nextSelection = selector(nextSnapshot);
	        if (void 0 !== isEqual && isEqual(currentSelection, nextSelection))
	          return (memoizedSnapshot = nextSnapshot), currentSelection;
	        memoizedSnapshot = nextSnapshot;
	        return (memoizedSelection = nextSelection);
	      }
	      var hasMemo = false,
	        memoizedSnapshot,
	        memoizedSelection,
	        maybeGetServerSnapshot =
	          void 0 === getServerSnapshot ? null : getServerSnapshot;
	      return [
	        function () {
	          return memoizedSelector(getSnapshot());
	        },
	        null === maybeGetServerSnapshot
	          ? void 0
	          : function () {
	              return memoizedSelector(maybeGetServerSnapshot());
	            }
	      ];
	    },
	    [getSnapshot, getServerSnapshot, selector, isEqual]
	  );
	  var value = useSyncExternalStore(subscribe, instRef[0], instRef[1]);
	  useEffect(
	    function () {
	      inst.hasValue = true;
	      inst.value = value;
	    },
	    [value]
	  );
	  useDebugValue(value);
	  return value;
	};
	return useSyncExternalStoreWithSelector_production;
}

var hasRequiredWithSelector;

function requireWithSelector () {
	if (hasRequiredWithSelector) return withSelector.exports;
	hasRequiredWithSelector = 1;

	{
	  withSelector.exports = requireUseSyncExternalStoreWithSelector_production();
	}
	return withSelector.exports;
}

var withSelectorExports = requireWithSelector();

var useSyncExternalStoreWithSelector = withSelectorExports.useSyncExternalStoreWithSelector;



function defaultNoopBatch(callback) {
	callback();
}


function createListenerCollection() {
	let first = null;
	let last = null;
	return {
		clear() {
			first = null;
			last = null;
		},
		notify() {
			defaultNoopBatch(() => {
				let listener = first;
				while (listener) {
					listener.callback();
					listener = listener.next;
				}
			});
		},
		get() {
			const listeners = [];
			let listener = first;
			while (listener) {
				listeners.push(listener);
				listener = listener.next;
			}
			return listeners;
		},
		subscribe(callback) {
			let isSubscribed = true;
			const listener = last = {
				callback,
				next: null,
				prev: last
			};
			if (listener.prev) listener.prev.next = listener;
			else first = listener;
			return function unsubscribe() {
				if (!isSubscribed || first === null) return;
				isSubscribed = false;
				if (listener.next) listener.next.prev = listener.prev;
				else last = listener.prev;
				if (listener.prev) listener.prev.next = listener.next;
				else first = listener.next;
			};
		}
	};
}
const nullListeners = {
	notify() {},
	get: () => []
};
function createSubscription(store, parentSub) {
	let unsubscribe;
	let listeners = nullListeners;
	let subscriptionsAmount = 0;
	let selfSubscribed = false;
	function addNestedSub(listener) {
		trySubscribe();
		const cleanupListener = listeners.subscribe(listener);
		let removed = false;
		return () => {
			if (!removed) {
				removed = true;
				cleanupListener();
				tryUnsubscribe();
			}
		};
	}
	function notifyNestedSubs() {
		listeners.notify();
	}
	function handleChangeWrapper() {
		if (subscription.onStateChange) subscription.onStateChange();
	}
	function isSubscribed() {
		return selfSubscribed;
	}
	function trySubscribe() {
		subscriptionsAmount++;
		if (!unsubscribe) {
			unsubscribe = store.subscribe(handleChangeWrapper);
			listeners = createListenerCollection();
		}
	}
	function tryUnsubscribe() {
		subscriptionsAmount--;
		if (unsubscribe && subscriptionsAmount === 0) {
			unsubscribe();
			unsubscribe = void 0;
			listeners.clear();
			listeners = nullListeners;
		}
	}
	function trySubscribeSelf() {
		if (!selfSubscribed) {
			selfSubscribed = true;
			trySubscribe();
		}
	}
	function tryUnsubscribeSelf() {
		if (selfSubscribed) {
			selfSubscribed = false;
			tryUnsubscribe();
		}
	}
	const subscription = {
		addNestedSub,
		notifyNestedSubs,
		handleChangeWrapper,
		isSubscribed,
		trySubscribe: trySubscribeSelf,
		tryUnsubscribe: tryUnsubscribeSelf,
		getListeners: () => listeners
	};
	return subscription;
}


const canUseDOM = () => !!(typeof window !== "undefined" && typeof window.document !== "undefined" && typeof window.document.createElement !== "undefined");
const isDOM =                 canUseDOM();







const isRunningInReactNative = () => typeof navigator !== "undefined" && navigator.product === "ReactNative";
const isReactNative =                 isRunningInReactNative();
const getUseIsomorphicLayoutEffect = () => isDOM || isReactNative ? d : y;
const useIsomorphicLayoutEffect =                 getUseIsomorphicLayoutEffect();


const ContextKey =                 Symbol.for(`react-redux-context`);
const gT = typeof globalThis !== "undefined" ? globalThis : {};
function getContext() {
	if (!Q$1) return {};
	const contextMap = gT[ContextKey] ??=                 new Map();
	let realContext = contextMap.get(Q$1);
	if (!realContext) {
		realContext = Q$1(null);
		contextMap.set(Q$1, realContext);
	}
	return realContext;
}
const ReactReduxContext =               getContext();


function Provider(providerProps) {
	const { children, context, serverState, store } = providerProps;
	const contextValue = A(() => {
		const subscription = createSubscription(store);
		const baseContextValue = {
			store,
			subscription,
			getServerState: serverState != null ? () => serverState : void 0
		};
		return baseContextValue;
	}, [store, serverState]);
	const previousState = A(() => store.getState(), [store]);
	useIsomorphicLayoutEffect(() => {
		const { subscription } = contextValue;
		subscription.onStateChange = subscription.notifyNestedSubs;
		subscription.trySubscribe();
		if (previousState !== store.getState()) subscription.notifyNestedSubs();
		return () => {
			subscription.tryUnsubscribe();
			subscription.onStateChange = void 0;
		};
	}, [contextValue, previousState]);
	const Context = context || ReactReduxContext;
	return                 k$1(Context.Provider, { value: contextValue }, children);
}









function createReduxContextHook(context = ReactReduxContext) {
	return function useReduxContext() {
		const contextValue = T$1(context);
		return contextValue;
	};
}
















const useReduxContext =               createReduxContextHook();








function createStoreHook(context = ReactReduxContext) {
	const useReduxContext$2 = context === ReactReduxContext ? useReduxContext : createReduxContextHook(context);
	const useStore = () => {
		const { store } = useReduxContext$2();
		return store;
	};
	Object.assign(useStore, { withTypes: () => useStore });
	return useStore;
}















const useStore =               createStoreHook();








function createDispatchHook(context = ReactReduxContext) {
	const useStore$1 = context === ReactReduxContext ? useStore : createStoreHook(context);
	const useDispatch = () => {
		return useStore$1().dispatch;
	};
	Object.assign(useDispatch, { withTypes: () => useDispatch });
	return useDispatch;
}





















const useDispatch =               createDispatchHook();


const refEquality = (a, b) => a === b;






function createSelectorHook(context = ReactReduxContext) {
	const useReduxContext$1 = context === ReactReduxContext ? useReduxContext : createReduxContextHook(context);
	const useSelector = (selector, equalityFnOrOptions = {}) => {
		const { equalityFn = refEquality } = typeof equalityFnOrOptions === "function" ? { equalityFn: equalityFnOrOptions } : equalityFnOrOptions;
		const reduxContext = useReduxContext$1();
		const { store, subscription, getServerState } = reduxContext;
		_(true);
		const wrappedSelector = F({ [selector.name](state) {
			const selected = selector(state);
			return selected;
		} }[selector.name], [selector]);
		const selectedState = useSyncExternalStoreWithSelector(subscription.addNestedSub, store.getState, getServerState || store.getState, wrappedSelector, equalityFn);
		q(selectedState);
		return selectedState;
	};
	Object.assign(useSelector, { withTypes: () => useSelector });
	return useSelector;
}























const useSelector =               createSelectorHook();


function formatProdErrorMessage(code) {
  return `Minified Redux error #${code}; visit https://redux.js.org/Errors?code=${code} for the full message or use the non-minified dev environment for full errors. `;
}


var $$observable =                 (() => typeof Symbol === "function" && Symbol.observable || "@@observable")();
var symbol_observable_default = $$observable;


var randomString = () => Math.random().toString(36).substring(7).split("").join(".");
var ActionTypes = {
  INIT: `@@redux/INIT${                randomString()}`,
  REPLACE: `@@redux/REPLACE${                randomString()}`,
  PROBE_UNKNOWN_ACTION: () => `@@redux/PROBE_UNKNOWN_ACTION${randomString()}`
};
var actionTypes_default = ActionTypes;


function isPlainObject(obj) {
  if (typeof obj !== "object" || obj === null)
    return false;
  let proto = obj;
  while (Object.getPrototypeOf(proto) !== null) {
    proto = Object.getPrototypeOf(proto);
  }
  return Object.getPrototypeOf(obj) === proto || Object.getPrototypeOf(obj) === null;
}


function createStore(reducer, preloadedState, enhancer) {
  if (typeof reducer !== "function") {
    throw new Error(formatProdErrorMessage(2) );
  }
  if (typeof preloadedState === "function" && typeof enhancer === "function" || typeof enhancer === "function" && typeof arguments[3] === "function") {
    throw new Error(formatProdErrorMessage(0) );
  }
  if (typeof preloadedState === "function" && typeof enhancer === "undefined") {
    enhancer = preloadedState;
    preloadedState = void 0;
  }
  if (typeof enhancer !== "undefined") {
    if (typeof enhancer !== "function") {
      throw new Error(formatProdErrorMessage(1) );
    }
    return enhancer(createStore)(reducer, preloadedState);
  }
  let currentReducer = reducer;
  let currentState = preloadedState;
  let currentListeners =                 new Map();
  let nextListeners = currentListeners;
  let listenerIdCounter = 0;
  let isDispatching = false;
  function ensureCanMutateNextListeners() {
    if (nextListeners === currentListeners) {
      nextListeners =                 new Map();
      currentListeners.forEach((listener, key) => {
        nextListeners.set(key, listener);
      });
    }
  }
  function getState() {
    if (isDispatching) {
      throw new Error(formatProdErrorMessage(3) );
    }
    return currentState;
  }
  function subscribe(listener) {
    if (typeof listener !== "function") {
      throw new Error(formatProdErrorMessage(4) );
    }
    if (isDispatching) {
      throw new Error(formatProdErrorMessage(5) );
    }
    let isSubscribed = true;
    ensureCanMutateNextListeners();
    const listenerId = listenerIdCounter++;
    nextListeners.set(listenerId, listener);
    return function unsubscribe() {
      if (!isSubscribed) {
        return;
      }
      if (isDispatching) {
        throw new Error(formatProdErrorMessage(6) );
      }
      isSubscribed = false;
      ensureCanMutateNextListeners();
      nextListeners.delete(listenerId);
      currentListeners = null;
    };
  }
  function dispatch(action) {
    if (!isPlainObject(action)) {
      throw new Error(formatProdErrorMessage(7) );
    }
    if (typeof action.type === "undefined") {
      throw new Error(formatProdErrorMessage(8) );
    }
    if (typeof action.type !== "string") {
      throw new Error(formatProdErrorMessage(17) );
    }
    if (isDispatching) {
      throw new Error(formatProdErrorMessage(9) );
    }
    try {
      isDispatching = true;
      currentState = currentReducer(currentState, action);
    } finally {
      isDispatching = false;
    }
    const listeners = currentListeners = nextListeners;
    listeners.forEach((listener) => {
      listener();
    });
    return action;
  }
  function replaceReducer(nextReducer) {
    if (typeof nextReducer !== "function") {
      throw new Error(formatProdErrorMessage(10) );
    }
    currentReducer = nextReducer;
    dispatch({
      type: actionTypes_default.REPLACE
    });
  }
  function observable() {
    const outerSubscribe = subscribe;
    return {








      subscribe(observer) {
        if (typeof observer !== "object" || observer === null) {
          throw new Error(formatProdErrorMessage(11) );
        }
        function observeState() {
          const observerAsObserver = observer;
          if (observerAsObserver.next) {
            observerAsObserver.next(getState());
          }
        }
        observeState();
        const unsubscribe = outerSubscribe(observeState);
        return {
          unsubscribe
        };
      },
      [symbol_observable_default]() {
        return this;
      }
    };
  }
  dispatch({
    type: actionTypes_default.INIT
  });
  const store = {
    dispatch,
    subscribe,
    getState,
    replaceReducer,
    [symbol_observable_default]: observable
  };
  return store;
}
function assertReducerShape(reducers) {
  Object.keys(reducers).forEach((key) => {
    const reducer = reducers[key];
    const initialState = reducer(void 0, {
      type: actionTypes_default.INIT
    });
    if (typeof initialState === "undefined") {
      throw new Error(formatProdErrorMessage(12) );
    }
    if (typeof reducer(void 0, {
      type: actionTypes_default.PROBE_UNKNOWN_ACTION()
    }) === "undefined") {
      throw new Error(formatProdErrorMessage(13) );
    }
  });
}
function combineReducers(reducers) {
  const reducerKeys = Object.keys(reducers);
  const finalReducers = {};
  for (let i = 0; i < reducerKeys.length; i++) {
    const key = reducerKeys[i];
    if (typeof reducers[key] === "function") {
      finalReducers[key] = reducers[key];
    }
  }
  const finalReducerKeys = Object.keys(finalReducers);
  let shapeAssertionError;
  try {
    assertReducerShape(finalReducers);
  } catch (e) {
    shapeAssertionError = e;
  }
  return function combination(state = {}, action) {
    if (shapeAssertionError) {
      throw shapeAssertionError;
    }
    let hasChanged = false;
    const nextState = {};
    for (let i = 0; i < finalReducerKeys.length; i++) {
      const key = finalReducerKeys[i];
      const reducer = finalReducers[key];
      const previousStateForKey = state[key];
      const nextStateForKey = reducer(previousStateForKey, action);
      if (typeof nextStateForKey === "undefined") {
        action && action.type;
        throw new Error(formatProdErrorMessage(14) );
      }
      nextState[key] = nextStateForKey;
      hasChanged = hasChanged || nextStateForKey !== previousStateForKey;
    }
    hasChanged = hasChanged || finalReducerKeys.length !== Object.keys(state).length;
    return hasChanged ? nextState : state;
  };
}


function compose(...funcs) {
  if (funcs.length === 0) {
    return (arg) => arg;
  }
  if (funcs.length === 1) {
    return funcs[0];
  }
  return funcs.reduce((a, b) => (...args) => a(b(...args)));
}

var f=Symbol.for("pv"),o=0;function a(t,e,n$1,u,a,i){e||(e={});var c,l,p=e;if("ref"in p&&"function"!=typeof t)for(l in p={},e)"ref"==l?c=e[l]:p[l]=e[l];var s={type:t,props:p,key:n$1,ref:c,__k:null,__:null,__b:0,__e:null,__c:null,constructor:f,__v:--o,__i:-1,__u:0};return n.vnode&&n.vnode(s),s}

export { J$1 as J, Provider, a, combineReducers, compose, createStore, useDispatch, useSelector, y };