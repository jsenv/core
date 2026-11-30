import { useLayoutEffect } from "preact/hooks";

import { contrastColor, resolveOklchLightness } from "@jsenv/dom";
import { subscribeToPseudoState } from "../box/pseudo_styles.js";
import { scheduleLayoutRead } from "./layout_batch.js";

const LIGHT_ACCENT_ATTRIBUTE = "data-accent-light";
const VERY_LIGHT_ACCENT_ATTRIBUTE = "data-accent-very-light";
const DARK_CONTRAST_ATTRIBUTE = "data-accent-needs-dark-fg";
const LIGHT_LUMINANCE_THRESHOLD = 0.5;
const VERY_LIGHT_LUMINANCE_THRESHOLD = 0.92;
const DARK_CONTRAST_LIGHTNESS_THRESHOLD = 0.65;

/**
 * Sets data attributes on an element based on the OKLCH lightness and contrast
 * of a CSS color (typically an accent/brand color). All thresholds use OKLCH L
 * (0–1, perceptually uniform scale).
 *
 * Three boolean attributes are managed independently:
 *
 * ## `data-accent-light` (set when OKLCH L > 0.5)
 *   The accent color is perceptually light (orange, green, pink, yellow…).
 *   Use to adjust color-mix direction so hover/active effects darken toward
 *   black instead of lightening toward white.
 *
 * ## `data-accent-very-light` (set when OKLCH L > 0.92)
 *   The accent color is near-white or white. Use to show a grey background on
 *   unchecked state so the component boundary remains visible against white
 *   page backgrounds.
 *
 * ## `data-accent-needs-dark-fg` (set when OKLCH L > 0.65)
 *   The best contrasting foreground color against the accent is dark (black).
 *   Use to render checkmarks, icons, or text in a dark color instead of white.
 *
 * @param {import("preact").RefObject} ref - Ref to the root element that receives the attributes.
 * @param {string} accentColor - The accent color value. When it changes, attributes are recomputed.
 * @param {object} [options]
 * @param {string} [options.elementSelector] - CSS selector to find the element whose computed color is read.
 *   Defaults to the root's own `data-visual-selector` attribute, else the root element itself.
 *   Useful when the color is applied to a probe/child element.
 * @param {string} [options.colorProperty="backgroundColor"] - Computed style property to read (e.g. "color", "borderColor").
 * @param {boolean} [options.enabled=true] - `false` when nothing the element
 *   draws is painted with the accent (a control showing the app's icon): no
 *   attribute, and no computed style read at mount.
 */
export const useAccentColorAttributes = (
  ref,
  accentColor,
  { elementSelector, colorProperty = "backgroundColor", enabled = true } = {},
) => {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) {
      return undefined;
    }
    let elementToCheck = el;
    elementSelector =
      elementSelector || el.getAttribute("data-visual-selector");
    if (elementSelector) {
      elementToCheck = el.querySelector(elementSelector);
      if (!elementToCheck) {
        return undefined;
      }
    }
    // Read with the other layout reads of the commit (see layout_batch.js): a
    // computed color per control, each read between two writes, is a style
    // recalculation per control.
    let cancelRead = null;
    const updateAttributes = () => {
      cancelRead?.();
      cancelRead = scheduleLayoutRead(() => {
        const computedStyle = getComputedStyle(elementToCheck);
        const color = computedStyle[colorProperty];
        if (!color) {
          return () => {
            el.removeAttribute(LIGHT_ACCENT_ATTRIBUTE);
            el.removeAttribute(VERY_LIGHT_ACCENT_ATTRIBUTE);
            el.removeAttribute(DARK_CONTRAST_ATTRIBUTE);
          };
        }
        const luminance = resolveOklchLightness(color, el);
        const light =
          luminance !== null && luminance > LIGHT_LUMINANCE_THRESHOLD;
        const veryLight =
          luminance !== null && luminance > VERY_LIGHT_LUMINANCE_THRESHOLD;
        const needsDarkForeground =
          contrastColor(color, el, DARK_CONTRAST_LIGHTNESS_THRESHOLD) ===
          "black";
        return () => {
          el.toggleAttribute(LIGHT_ACCENT_ATTRIBUTE, light);
          el.toggleAttribute(VERY_LIGHT_ACCENT_ATTRIBUTE, veryLight);
          el.toggleAttribute(DARK_CONTRAST_ATTRIBUTE, needsDarkForeground);
        };
      });
    };
    updateAttributes();
    const unsubscribeFromPseudoState = subscribeToPseudoState(
      el,
      updateAttributes,
    );
    return () => {
      cancelRead?.();
      unsubscribeFromPseudoState();
      el.removeAttribute(LIGHT_ACCENT_ATTRIBUTE);
      el.removeAttribute(VERY_LIGHT_ACCENT_ATTRIBUTE);
      el.removeAttribute(DARK_CONTRAST_ATTRIBUTE);
    };
  }, [ref, accentColor, elementSelector, colorProperty, enabled]);
};
