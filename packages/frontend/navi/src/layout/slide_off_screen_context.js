import { createContext } from "preact";

/**
 * Whether the slide around is out of sight, for what has a cheaper way to build
 * itself while nobody looks (see fillTurnRef in list.jsx): `isOffScreen()` answers
 * at any time, a render included, and `subscribe(callback)` tells when the
 * answer may have changed, before the browser paints it.
 *
 * `[inert]` does not say it: a slide keeps it while a hand brings it in, and it
 * is in sight from the first pixel.
 *
 * Null outside a slide. Its own module: a list reads it and must not bring the
 * container along.
 */
export const SlideOffScreenContext = createContext(null);
