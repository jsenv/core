import { documentUrlSignal } from "@jsenv/navi/src/nav/browser_integration/document_url_signal.js";
import {
  getDefaultHrefTarget,
  getHrefTargetInfo,
  useHrefTargetFlag,
} from "@jsenv/navi/src/nav/browser_integration/href_target_info.js";
import { useNextResolver } from "@jsenv/navi/src/resolver/resolver.jsx";

// Whether the href is the page one is on depends on the address, and re-renders
// the button only when it flips (see useHrefTargetFlag). Whether it leaves the
// site does not depend on the address.
const ButtonWithHref = ({ current, ...props }) => {
  const Next = useNextResolver();
  const { href, target, rel, pseudoState } = props;
  // Not followed when the caller says whether it is current (a route button).
  const isCurrent = useHrefTargetFlag(href, "isCurrent", {
    enabled: current === undefined,
  });
  const { isSameSite } = getHrefTargetInfo(href, documentUrlSignal.peek());
  return (
    <Next
      {...props}
      target={
        target === undefined
          ? getDefaultHrefTarget(href, documentUrlSignal.peek())
          : target
      }
      rel={
        rel === undefined
          ? isSameSite
            ? undefined
            : "noopener noreferrer"
          : rel
      }
      // Under whatever the caller already says: a route knows better whether
      // it is the page one is on (see button_route.jsx), and a demo can force
      // the state.
      pseudoState={{
        ":-navi-href-current": current ?? isCurrent,
        ...pseudoState,
      }}
    />
  );
};

export const ButtonHrefResolver = {
  when: (props) => props.href !== undefined,
  resolver: ButtonWithHref,
};
