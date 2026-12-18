import { assertRoute } from "@jsenv/navi/src/nav/route.js";
import { useRouteCurrent } from "@jsenv/navi/src/nav/use_route_current.js";
import { useNextResolver } from "@jsenv/navi/src/resolver/resolver.jsx";

const ButtonWithRoute = (props) => {
  const Next = useNextResolver();
  // `href` is kept out of `rest`: spread after the route's url, an
  // `href={undefined}` riding along would erase it.
  const {
    route,
    routeParams,
    amend,
    current,
    currentExcept,
    currentAlso,
    children,
    pseudoState,
    href,
    ...rest
  } = props;
  if (import.meta.dev) {
    assertRoute(route);
    if (href !== undefined) {
      console.warn(
        `A button with a "route" ignores its "href" (${href}): the route builds the address.`,
      );
    }
    for (const amendingRoute of [currentExcept, currentAlso].flat()) {
      if (amendingRoute) {
        assertRoute(amendingRoute);
      }
    }
  }
  const url = route.buildUrl(routeParams, { amend });
  // What a route Link reads, with the same amendments (see link.jsx).
  const linkMatching = useRouteCurrent(route, routeParams, {
    except: currentExcept,
    also: currentAlso,
  });

  // Without children the button says where it leads, as a Link does (see its
  // hrefFallback): the address stands in for a missing name. One named by
  // aria-label (laid over a photo, a card) has one, and shows nothing.
  const hasChildren =
    children !== undefined &&
    children !== null &&
    children !== false &&
    children !== "";
  const named =
    rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
  const innerChildren =
    hasChildren || named
      ? children
      : route.buildRelativeUrl(routeParams, { amend });

  // Merged into whatever the caller already holds: a button can be forced into
  // a state for a demo and still learn its own current-ness from its route.
  return (
    <Next
      href={url}
      pseudoState={{
        ...pseudoState,
        ":-navi-href-current": current ?? linkMatching,
      }}
      {...rest}
    >
      {innerChildren}
    </Next>
  );
};

export const ButtonRouteResolver = {
  when: (props) => {
    if (props.route) {
      return true;
    }
    // Asked here because nothing of this step runs without a route.
    if (import.meta.dev && (props.currentExcept || props.currentAlso)) {
      console.warn(
        `currentExcept/currentAlso amend what the button's own route says about being current, so they need a "route" prop.`,
      );
    }
    if (import.meta.dev && props.amend) {
      console.warn(
        `amend changes the params of the address a route builds, so it needs a "route" prop.`,
      );
    }
    return false;
  },
  resolver: ButtonWithRoute,
};
