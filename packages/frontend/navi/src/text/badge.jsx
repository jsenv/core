import { isValidElement, toChildArray } from "preact";
import { useContext, useRef } from "preact/hooks";

import { useControlProps } from "../control/control_hooks.jsx";
import { useSelfInteractionsHidden } from "../control/self_interactions.js";
import { useAccentColorAttributes } from "../utils/use_accent_color_attributes.js";
import { withPropsClassName } from "../utils/with_props_class_name.js";
import { BadgeListContext } from "./badge_list_context.js";
import { Text } from "./text.jsx";

const css = /* css */ `
  @layer navi {
    .navi_badge {
      --font-size: 0.7em;
      --badge-padding-x-default: 0.8em;
      --badge-padding-y-default: 0.4em;
    }
  }
  .navi_badge {
    /* Each side resolves the most specific value it was given, from the side
       itself down to the axis, the shorthand, then the default. Resolved once
       here because the close button below reuses these to cancel the badge
       padding on the edge it sits on. */
    --x-badge-padding-top: var(
      --badge-padding-top,
      var(
        --badge-padding-y,
        var(--badge-padding, var(--badge-padding-y-default))
      )
    );
    --x-badge-padding-right: var(
      --badge-padding-right,
      var(
        --badge-padding-x,
        var(--badge-padding, var(--badge-padding-x-default))
      )
    );
    --x-badge-padding-bottom: var(
      --badge-padding-bottom,
      var(
        --badge-padding-y,
        var(--badge-padding, var(--badge-padding-y-default))
      )
    );
    --x-badge-padding-left: var(
      --badge-padding-left,
      var(
        --badge-padding-x,
        var(--badge-padding, var(--badge-padding-x-default))
      )
    );

    --x-background: var(--background, light-dark(#e0e0e0, #3a3a3a));
    /* Default: white text — works on colored backgrounds.
       Overridden to dark when the bg is light enough (data-accent-needs-dark-fg)
       or when no background prop is passed (data-badge-default-bg). */
    --x-color: var(--color, white);

    position: relative;
    max-width: 200px;
    padding-top: var(--x-badge-padding-top);
    padding-right: var(--x-badge-padding-right);
    padding-bottom: var(--x-badge-padding-bottom);
    padding-left: var(--x-badge-padding-left);
    color: var(--x-color);
    font-size: var(--font-size);
    /* Cuts the font's half-leading above the first line and below the last one,
       down to cap-height/baseline: the padding becomes the only vertical space
       and the text is exactly centered. Space between wrapped lines is left
       untouched, unlike a line-height tweak. */
    text-box: trim-both cap alphabetic;
    /* backgroundColor is written inline by Box, over this shorthand — never
       derived from --background here: a shorthand that is not a lone color is
       invalid as a background-color, which then paints transparent over the
       shorthand's own color. */
    background: var(--x-background);
    border-radius: 1em;

    /* The flow a caller asked for (flex, grid) stays its own. :where(), for the
       weight to stay that of the class alone. */
    &:not(:where([navi-box-flow*="flex"], [navi-box-flow*="grid"])) {
      display: inline;
    }

    /* Light colored background needs dark text */
    &[data-accent-needs-dark-fg] {
      --x-color: var(--color, #333);
    }

    &[data-text-overflow] {
      display: inline;
    }

    /* A badge holding a button is a row whose items are centred: on a line of
       text the button would be placed by its baseline, which says nothing
       about where the badge's middle is. The trim and the truncation go to the
       label, since a flex container trims none of its items. */
    &[data-has-button] {
      display: inline-flex;
      align-items: center;
    }
    .navi_badge_label {
      min-width: 0;
      /* The badge's baseline is the label's whichever child comes first, so in
         a sentence the badge sits on the text, not on a leading button. */
      align-self: baseline;
      text-overflow: ellipsis;
      text-box: trim-both cap alphabetic;
      /* Only the inline axis is clipped: ink above the capitals and below the
         baseline overflows the trimmed label into the badge's padding. */
      overflow-x: clip;
      overflow-clip-margin: padding-box calc((1lh - 1em) / 2);
    }

    [role="button"] {
      display: inline-flex;
      /* As tall as the label, so the margins below cancel exactly its padding:
         the button spans the badge from edge to edge whatever it holds, and
         its content (a glyph taller than the capitals) is centred on the
         label and overflows into that padding. */
      box-sizing: content-box;
      height: 1cap;
      margin-top: calc(-1 * var(--x-badge-padding-top));
      margin-bottom: calc(-1 * var(--x-badge-padding-bottom));
      padding-top: var(--x-badge-padding-top);
      padding-right: calc(var(--x-badge-padding-right) / 2);
      padding-bottom: var(--x-badge-padding-bottom);
      padding-left: calc(var(--x-badge-padding-left) / 2);
      flex-shrink: 0;
      align-items: center;
      cursor: pointer;
      pointer-events: auto;
      user-select: none;

      &:first-child {
        margin-left: calc(-1 * var(--x-badge-padding-left));
        border-top-left-radius: inherit;
        border-bottom-left-radius: inherit;
      }

      &:last-child {
        margin-right: calc(-1 * var(--x-badge-padding-right));
        border-top-right-radius: inherit;
        border-bottom-right-radius: inherit;
      }

      &:hover {
        background: rgba(0, 0, 0, 0.15);
      }
    }
  }
`;

/**
 * A short label on a colored pill, on one line. Give it a `backgroundColor`: the color of
 * its text follows. It takes the props of a `Text`. `BadgeCount` is the one for a number,
 * `BadgeList` lays several out and counts those with no room.
 *
 * `<Badge.Button>` inside is a pressable edge of it (a cross), and takes `action` and
 * `command` as a `Button` does. See docs/typography.md.
 */
export const Badge = (props) => {
  const badgeList = useContext(BadgeListContext);
  const entryStateRef = useRef();
  if (badgeList) {
    // Inside a BadgeList the badge renders nothing: it hands itself over and
    // the list renders it, which is how the list gets to see them all before
    // deciding how many it shows. See badge_list_context.js.
    const entryState = entryStateRef.current || (entryStateRef.current = {});
    badgeList.register(entryState, props);
    return null;
  }
  return <BadgeUI {...props} />;
};

export const BadgeUI = ({ children, className, ...props }) => {
  import.meta.css = css;
  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;
  const { ref } = props;
  useAccentColorAttributes(ref, null);

  const childArray = toChildArray(children);
  if (childArray.some(isBadgeButton)) {
    props = { "inline": true, "flex": true, ...props, "data-has-button": "" };
    children = wrapLabels(childArray);
  }

  return (
    <Text
      className={withPropsClassName("navi_badge", className)}
      bold
      maxLines={1}
      // The text-box trim ends the line box at cap top/baseline, so the
      // default margin (sized on the em box) leaves less room for ink than it
      // means to: halfway to what the trim removed restores it. The clip stays
      // anchored on the padding box, never the content box — the close button
      // cancels the badge padding to reach the border box, and a content-box
      // clip would cut its background and its hit area right there.
      overflowClipMargin="padding-box calc((1lh - 1cap) / 2)"
      {...props}
      styleCSSVars={BadgeStyleCSSVars}
      spacing={<span></span>}
    >
      {children}
    </Text>
  );
};
const BadgeStyleCSSVars = {
  borderWidth: "--border-width",
  borderRadius: "--border-radius",
  padding: "--badge-padding",
  paddingX: "--badge-padding-x",
  paddingY: "--badge-padding-y",
  paddingTop: "--badge-padding-top",
  paddingRight: "--badge-padding-right",
  paddingBottom: "--badge-padding-bottom",
  paddingLeft: "--badge-padding-left",
  background: "--background",
  borderColor: "--border-color",
  color: "--color",
  fontSize: "--font-size",
};

const BadgeButton = (props) => {
  const selfInteractionsHidden = useSelfInteractionsHidden(props);

  if (selfInteractionsHidden) {
    return null;
  }
  return <BadgeButtonUI {...props} />;
};
const BadgeButtonUI = (props) => {
  const defaultRef = useRef();
  props.ref = props.ref || defaultRef;
  const [buttonRootProps, buttonHostProps] = useControlProps(props, {
    controlType: "button",
  });

  return (
    <Text
      className="navi_badge_button"
      role="button"
      onnavi_get_value={(e) => {
        e.detail.respondWith(props.value);
      }}
      {...buttonRootProps}
      {...buttonHostProps}
    />
  );
};
Badge.Button = BadgeButton;

const isBadgeButton = (child) => {
  return isValidElement(child) && child.type === BadgeButton;
};
// Each run of children between buttons becomes one label: a single flex item
// holding its text, so the trim reaches a bare string and the text keeps its
// own baseline alignment inside.
const wrapLabels = (childArray) => {
  const items = [];
  let run = [];
  const closeRun = () => {
    if (run.length > 0) {
      items.push(<span className="navi_badge_label">{run}</span>);
      run = [];
    }
  };
  for (const child of childArray) {
    if (isBadgeButton(child)) {
      closeRun();
      items.push(child);
    } else {
      run.push(child);
    }
  }
  closeRun();
  return items;
};
