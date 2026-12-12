/**
 * Is there an entry of THIS document behind the current one? And ahead of it?
 * And at which address do they stand, for a browser that does not say (see
 * urlByDepth)?
 *
 * A back arrow drawn inside an app promises to give back the screen it came
 * from — never the page the reader was on before the app. A url opened cold
 * (a shared link, a bookmark, a notification) has someone else's page under
 * it, and `window.history.length` cannot tell the two apart: it counts the
 * whole tab.
 *
 * So the count is kept here, and written into the state of each entry as it is
 * created, so it survives a reload in the middle of the stack. It cannot be
 * read back from an entry alone: a replaced entry inherits the state of the
 * one it takes the place of, so an entry's state does not say how it arrived.
 * Only the navigation being applied says that, which is why the integrations
 * (via_history.js, via_navigation.js) hand each navigation over here as they
 * apply it — the one place no push and no replace can escape.
 */

import { signal } from "@preact/signals";

export const NAV_DEPTH_STATE_KEY = "jsenv_nav_depth";

export const canNavBackSignal = signal(false);
export const useCanNavBack = () => {
  return canNavBackSignal.value;
};

export const canNavForwardSignal = signal(false);
export const useCanNavForward = () => {
  return canNavForwardSignal.value;
};

// How many entries of this document stand under the current one, and how high
// the stack goes above it. Both are unknown for an entry whose state says no
// depth — one the browser made and nobody wrote since: those leave the count as
// it is, which under-reports rather than promising a screen that is not there.
let navDepth = 0;
let navDepthMax = 0;
// The address of each entry of this document, by depth, as the navigations
// handed over here write them or land on them: what stands next to the current
// entry where the browser does not expose its stack (no `window.navigation`,
// or iOS answering no current entry), read by via_history.js. via_navigation.js
// hands no address over: it reads the stack, and without a current entry
// navigation.back() and traverseTo() have nowhere to go anyway. Only this
// document's: the entries under the one it was loaded into belong to documents
// that are gone, a reload's included, and a traversal there loads a document
// anew.
let urlByDepth = [];

export const getNavDepth = () => navDepth;
// The address of the entry `delta` steps from the current one (-1 behind, 1
// ahead), as this document last saw it: null when it has seen none there.
export const readRecordedUrlOfEntryNextDoor = (delta) => {
  return urlByDepth[navDepth + delta] || null;
};
// The entry a traversal leaves, asked before the traversal is committed,
// holds an address other than the one recorded for it and the browser will
// not say which: a replace still waiting to be written when the browser's own
// back or forward left the entry (see via_history.js). An entry unknown is one
// no link and no close is taken back to, which is all a recorded address is
// for.
export const forgetRecordedUrlOfEntryLeft = () => {
  urlByDepth[navDepth] = undefined;
};

// Where an entry's state says it stands, undefined when it says nothing.
export const readNavDepthInState = (state) => {
  if (state && typeof state[NAV_DEPTH_STATE_KEY] === "number") {
    return state[NAV_DEPTH_STATE_KEY];
  }
  return undefined;
};

// The state of the entry a document is loaded into, carrying its depth. One
// that says a depth was written by this document (a reload in the middle of
// the stack) and keeps it. One that says none was not: a url opened cold, the
// first of the stack — or, rarely, an entry the browser made for a fragment,
// reloaded, which 0 under-reports as above. Written into the entry by the
// integrations, because a back that returns there reads where it stands from
// the entry alone.
export const stateWithNavDepthOnLoad = (state) => {
  if (readNavDepthInState(state) !== undefined) {
    return state;
  }
  return { ...state, [NAV_DEPTH_STATE_KEY]: 0 };
};

// Where the entry a navigation reaches stands, and how high the stack goes
// then. Read before the entry is written, since its state carries the depth,
// and committed once it is (commitNavDepth): a write the browser refuses — a
// rate limit, a state too large or that cannot be stored — creates no entry,
// and a back promised on the strength of it would leave the app.
export const resolveNavDepth = (navigationType, state) => {
  if (navigationType === "push") {
    // A push cuts whatever stood ahead.
    return { depth: navDepth + 1, max: navDepth + 1 };
  }
  if (navigationType === "replace") {
    // An entry taking the place of another stands exactly where it stood.
    return { depth: navDepth, max: navDepthMax };
  }
  // load, reload, traverse: the entry itself says where it stands.
  const depthInState = readNavDepthInState(state);
  if (depthInState === undefined) {
    return { depth: navDepth, max: navDepthMax, depthUnknown: true };
  }
  return {
    depth: depthInState,
    max: depthInState > navDepthMax ? depthInState : navDepthMax,
  };
};
// `url` is the address of the entry reached, as written or landed on (see
// urlByDepth).
export const commitNavDepth = ({ depth, max, depthUnknown }, url) => {
  navDepth = depth;
  navDepthMax = max;
  canNavBackSignal.value = navDepth > 0;
  canNavForwardSignal.value = navDepth < navDepthMax;
  if (depthUnknown) {
    // Landed on an entry that does not say where it stands: no address
    // recorded can be placed against it any more.
    urlByDepth = [];
    return;
  }
  // A push cuts what stood ahead.
  if (urlByDepth.length > max + 1) {
    urlByDepth.length = max + 1;
  }
  urlByDepth[depth] = url;
};
export const applyNavigationToNavDepth = (navigationType, state) => {
  commitNavDepth(resolveNavDepth(navigationType, state));
};
