import { useLayoutEffect, useRef } from "preact/hooks";

import { Box } from "../box/box.jsx";

const css = /* css */ `
  @keyframes navi_image_shimmer {
    0% {
      background-position: -200% 0;
    }
    100% {
      background-position: 200% 0;
    }
  }
  .navi_image {
    &[navi-placeholder] {
      background-image:
        linear-gradient(
          105deg,
          transparent 30%,
          color-mix(
              in srgb,
              var(--placeholder-color) 0%,
              var(--placeholder-shimmer-color) 14%
            )
            50%,
          transparent 70%
        ),
        radial-gradient(
          ellipse at 40% 40%,
          color-mix(
              in srgb,
              var(--placeholder-color) 70%,
              var(--placeholder-shimmer-color) 30%
            )
            0%,
          var(--placeholder-color) 70%
        );
      background-size:
        200% 100%,
        100% 100%;
      animation: navi_image_shimmer 2s linear infinite;
    }
  }
`;

const DEFAULT_PLACEHOLDER_LIGHT = "#d4d8dd";
const DEFAULT_PLACEHOLDER_DARK = "#374151";
// On an <img>, width/height describe the image: they stay HTML attributes.
// Box would write them as inline styles, which beat every stylesheet rule, so
// an image given its file's size (3840×2160) would overflow the box sizing it.
const IMAGE_ATTRIBUTE_PROP_SET = new Set(["width", "height"]);

/**
 * The props may come in any order: `src` and `srcset` reach the element after
 * `loading` and the other hints. A plain `<img>` (or `<Box as="img">`) written
 * in JSX must put `loading` before `src`: WebKit, so every browser on iOS,
 * decides whether to load when `src` is set, and an image whose `src` came
 * first loads, lazy or not.
 *
 * @param {number} [props.width] - The image's width in pixels, written as the
 *   `<img>` attribute, like `height`. Given both, the browser reserves the
 *   aspect ratio before the bytes arrive. They size the element only while no
 *   stylesheet rule does: a box that holds the image sizes it with CSS (or
 *   `style`) and keeps the ratio.
 * @param {number} [props.height] - The image's height in pixels, see `width`.
 * @param {string|false} [props.placeholderColor] - Background color shown while the image loads.
 *   Defaults to a light gray. Pass `false` to disable.
 * @param {boolean} [props.placeholderDark] - Use a dark default placeholder color,
 *   suited for images displayed on a dark background. Also switches the shimmer
 *   highlight to mix with black instead of white.
 */
export const Image = ({
  ref,
  placeholderColor,
  placeholderDark = false,
  srcset,
  srcSet,
  src,
  ...rest
}) => {
  import.meta.css = css;
  const defaultRef = useRef(null);
  const imageRef = ref || defaultRef;

  // An image the browser has in memory is complete as soon as src is set, but
  // its load event comes in a later task, after a frame is painted: waiting
  // for it would show the placeholder over an image that is there.
  useLayoutEffect(() => {
    const imageEl = imageRef.current;
    // A failed image is complete too, with no width: it keeps its placeholder.
    if (imageEl.complete && imageEl.naturalWidth > 0) {
      liftPlaceholder(imageEl);
    }
  }, [src, srcset, srcSet]);

  let resolvedPlaceholder = placeholderColor;
  if (resolvedPlaceholder === undefined) {
    resolvedPlaceholder = placeholderDark
      ? DEFAULT_PLACEHOLDER_DARK
      : DEFAULT_PLACEHOLDER_LIGHT;
  }

  return (
    <Box
      {...rest}
      ref={imageRef}
      as="img"
      baseClassName="navi_image"
      childPropSet={IMAGE_ATTRIBUTE_PROP_SET}
      // Always "": a prop that never changes is left alone by later renders,
      // so what liftPlaceholder does to the element stays.
      navi-placeholder=""
      style={{
        "--placeholder-color": resolvedPlaceholder || undefined,
        "--placeholder-shimmer-color": placeholderDark ? "black" : "white",
        ...rest.style,
      }}
      onLoad={(e) => {
        liftPlaceholder(e.currentTarget);
        rest.onLoad?.(e);
      }}
      // Last, srcset before src: an <img> decides its request when they are
      // set, with the attributes it has at that moment. WebKit loads an image
      // whose src arrives before loading="lazy", and does not take it back.
      srcset={srcset}
      srcSet={srcSet}
      src={src}
    />
  );
};

const liftPlaceholder = (imageEl) => {
  imageEl.removeAttribute("navi-placeholder");
  imageEl.setAttribute("navi-loaded", "");
};
