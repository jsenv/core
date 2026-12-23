import { computed } from "@preact/signals";
import { useMemo } from "preact/hooks";

import { documentUrlSignal } from "./document_url_signal.js";

// `currentUrlString`: the address the href is compared with — the document's by
// default. A caller subscribed to documentUrlSignal passes the value it read,
// which is ahead of window.location while a debounced write is pending.
export const getHrefTargetInfo = (
  href,
  currentUrlString = window.location.href,
) => {
  href = String(href);

  if (!href || href.trim() === "") {
    return {
      isEmpty: true,
      isCurrent: false,
      isAnchor: false,
      isSameOrigin: true,
      isSameSite: true,
    };
  }

  const currentUrl = new URL(currentUrlString);
  const targetUrl = new URL(href, currentUrlString);

  let isCurrent = false;
  current: {
    isCurrent = currentUrl.href === targetUrl.href;
  }
  let isAnchor = false;
  anchor: {
    if (
      currentUrl.pathname === targetUrl.pathname &&
      currentUrl.search === targetUrl.search &&
      targetUrl.hash !== ""
    ) {
      isAnchor = true;
    }
  }
  let isSameOrigin = false;
  same_origin: {
    const currentOrigin = currentUrl.origin;
    const targetOrigin = targetUrl.origin;
    isSameOrigin = currentOrigin === targetOrigin;
  }
  const isSameSite = areOnSameSite(currentUrl, targetUrl);

  return {
    isEmpty: false,
    isCurrent,
    isAnchor,
    isSameOrigin,
    isSameSite,
  };
};

// By the last two labels of the hostname: sub.example.com and example.com are
// one site.
const areOnSameSite = (leftUrl, rightUrl) =>
  getBaseDomain(leftUrl.hostname) === getBaseDomain(rightUrl.hostname);
const getBaseDomain = (hostname) => hostname.split(".").slice(-2).join(".");

export const isAnchor = (href) => getHrefTargetInfo(href).isAnchor;
export const isSameOrigin = (href) => getHrefTargetInfo(href).isSameOrigin;
export const isSameSite = (href) => getHrefTargetInfo(href).isSameSite;

// The document's address, parsed once per write for every link that compares
// itself with it: each link parsing it again for itself, at every write, is
// what an address written at every notch of a wheel multiplies.
const documentUrlObjectSignal = computed(
  () => new URL(documentUrlSignal.value),
);

// What leaving the site decides for a link: whether it does, and the target and
// rel it takes when its caller names none. Read without following the address:
// moving inside a site does not change the answer.
//
// A page of another site opens in a new tab. Only a page: a `tel:`, `mailto:`
// or `sms:` address is handed to another app, a `blob:` or `data:` one is this
// page's own, and a tab opened for them would be left behind empty.
export const getHrefSiteInfo = (href) => {
  const hrefString = String(href);
  if (hrefString.trim() === "") {
    return SAME_SITE_INFO;
  }
  const currentUrl = documentUrlObjectSignal.peek();
  const targetUrl = new URL(hrefString, currentUrl);
  if (areOnSameSite(currentUrl, targetUrl)) {
    return SAME_SITE_INFO;
  }
  const { protocol } = targetUrl;
  return {
    isSameSite: false,
    defaultTarget:
      protocol === "http:" || protocol === "https:" ? "_blank" : undefined,
    defaultRel: "noopener noreferrer",
  };
};
const SAME_SITE_INFO = {
  isSameSite: true,
  defaultTarget: undefined,
  defaultRel: undefined,
};

const ABSOLUTE_HREF = /^[a-zA-Z][a-zA-Z\d+\-.]*:/;

// A field of getHrefTargetInfo that depends on the page one is on (isCurrent,
// isAnchor), read through a computed of that one boolean: the caller re-renders
// when it flips, not at every address write — a search param bound to a wheel
// writes the address at every notch.
// The same answers as getHrefTargetInfo, from the document's address parsed
// once (above) and an absolute href resolved once per link. Not followed at
// all where the answer is already known: `enabled: false` (a caller that
// says for itself whether it is current), and isAnchor for an href holding no
// fragment.
export const useHrefTargetFlag = (href, flagName, { enabled = true } = {}) => {
  const hrefString = href === undefined || href === null ? "" : String(href);
  const follows =
    enabled &&
    hrefString.trim() !== "" &&
    (flagName !== "isAnchor" || hrefString.includes("#"));
  const flagSignal = useMemo(() => {
    if (!follows) {
      return null;
    }
    const absoluteTargetUrl = ABSOLUTE_HREF.test(hrefString)
      ? new URL(hrefString)
      : null;
    return computed(() => {
      const currentUrl = documentUrlObjectSignal.value;
      const targetUrl =
        absoluteTargetUrl || new URL(hrefString, currentUrl.href);
      if (flagName === "isCurrent") {
        return currentUrl.href === targetUrl.href;
      }
      return (
        currentUrl.pathname === targetUrl.pathname &&
        currentUrl.search === targetUrl.search &&
        targetUrl.hash !== ""
      );
    });
  }, [hrefString, flagName, follows]);
  return flagSignal ? flagSignal.value : false;
};
