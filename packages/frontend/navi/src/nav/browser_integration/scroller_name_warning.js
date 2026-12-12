import { useLayoutEffect } from "preact/hooks";

// Two scrollers mounted at once under one `id` are one entry to the scroll
// memory: each overwrites the other's position (see docs/scroll.md). Said the
// moment the second one mounts, once per id — on a route transition, that is
// the page arriving while the page being left is still mounted, hidden.
const createSharedScrollerNameWarning = () => {
  const mountedScrollersByName = new Map();
  const warnedNameSet = new Set();
  return (name, { tag, remembers, ref }) => {
    useLayoutEffect(() => {
      if (!remembers) {
        return undefined;
      }
      let mountedScrollers = mountedScrollersByName.get(name);
      if (!mountedScrollers) {
        mountedScrollers = new Set();
        mountedScrollersByName.set(name, mountedScrollers);
      }
      const mounted = { tag, element: ref.current };
      if (mountedScrollers.size > 0 && !warnedNameSet.has(name)) {
        warnedNameSet.add(name);
        const [other] = mountedScrollers;
        console.warn(
          `<${tag} id="${name}"> mounted while a <${other.tag}> with this id is mounted. The position a list or a box that scrolls comes back to is kept under its id, so the two overwrite each other's: the one arriving can open where the other one was, or come back at its start. Two of them are mounted together on one page, under a popup, in a bar every page keeps, and during a route transition, whose page being left stays mounted until the movement ends. Give each an id naming it in the app (a component drawing it on several pages takes its id from the page), or set scrollResetOnNavigation on one with no use for coming back. See docs/scroll.md.`,
          { element: mounted.element, otherElement: other.element },
        );
      }
      mountedScrollers.add(mounted);
      return () => {
        mountedScrollers.delete(mounted);
        if (mountedScrollers.size === 0) {
          mountedScrollersByName.delete(name);
        }
      };
    }, [name, remembers]);
  };
};
export const useWarnSharedScrollerName = import.meta.dev
  ? createSharedScrollerNameWarning()
  : () => {};
