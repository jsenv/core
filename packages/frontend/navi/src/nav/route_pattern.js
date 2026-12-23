/**
 * Custom route pattern matching system.
 * Not built on URLPattern: matching here is simpler and more predictable.
 *
 * Net: src/nav/tests (node: matching, malformed addresses included, url
 * building, params, url sync), tests/route_tabs,
 * tests/route_transition_list_revisit and tests/browser_integration_contract
 * (browser).
 */

import { globalSignalRegistry } from "../state/state_signal.js";
import { compareTwoJsValues } from "../utils/compare_two_js_values.js";
import { amendSearch } from "./amend_search.js";
import { decodeUrlPart } from "./decode_url_part.js";

const DEBUG =
  import.meta.dev &&
  typeof process === "object" &&
  process.env.DEBUG === "true";
const debug = (...args) => {
  if (DEBUG) {
    console.debug(...args);
  }
};

// Base URL management
let baseFileUrl;
let baseUrl;
/**
 * Where this document's addresses start, for a document that is not at the
 * root: a panel served from "/admin/admin.html" declares
 * `setBaseUrl("/admin/admin.html")` and then writes its routes as "/places",
 * "/places/:placeId". The url "/admin/places/42" matches, and `buildUrl` puts
 * the prefix back.
 *
 * Call it in the routes module, above `setupRoutes()`: the base url is read
 * whenever an address is matched or built, and the first match happens as the
 * routes are set up — an entry point calling it after importing them is too
 * late. The server must serve the document for every address below it (see
 * docs/navigation.md).
 *
 * @param {string} value - the document's own url, absolute or relative.
 */
export const setBaseUrl = (value) => {
  baseFileUrl = new URL(
    value,
    typeof window === "undefined" ? "http://localhost/" : window.location,
  ).href;
  baseUrl = new URL(".", baseFileUrl).href;
};
setBaseUrl(
  typeof window === "undefined"
    ? "/"
    : import.meta.dev
      ? new URL(window.HTML_ROOT_PATHNAME, window.location).href
      : window.location.origin,
);

// The pathname of an address of this document, as the routes read it: what
// stands below the directory of the base url (see setBaseUrl), "" for the
// document itself — or null for an address outside that directory, another
// document's even on this origin (an app beside its admin panel).
const readPathnameInsideBase = (urlObj, base, baseFile) => {
  const pathname = urlObj.pathname;
  if (!base) {
    return pathname;
  }
  const basePathname = new URL(base).pathname;
  const baseDir = basePathname.endsWith("/")
    ? basePathname
    : basePathname.substring(0, basePathname.lastIndexOf("/") + 1);
  if (pathname.startsWith(baseDir)) {
    return pathname.slice(baseDir.length);
  }
  if (`${pathname}/` === baseDir) {
    return "";
  }
  if (baseFile && pathname === new URL(baseFile).pathname) {
    return "";
  }
  return null;
};
/**
 * Whether an address is one of this document's: below the directory of its
 * base url (see setBaseUrl). An address outside it is another document's, even
 * on this origin: no route matches it, and a link to it is left to the browser
 * (see the integrations), as a link to another origin is.
 *
 * @param {string} url
 * @returns {boolean}
 */
export const isUrlOfThisDocument = (url) =>
  readPathnameInsideBase(new URL(url, baseUrl), baseUrl, baseFileUrl) !== null;

/**
 * The single place where "this param was not provided, take the signal value"
 * happens while building a url. A weak param qualifies one visit, not the
 * screen: it enters a url only when the caller names it (or when it is already
 * in the url being preserved), so here it always reads as absent.
 * Not reading the signal also keeps the built url from depending on it.
 */
const readSignalForUrlBuild = (connection) => {
  if (!connection || !connection.signal) {
    return undefined;
  }
  if (connection.weak) {
    return undefined;
  }
  return connection.signal.value;
};

/**
 * Whether an address silent about a param leaves its state as it is, rather
 * than putting it on its default: a persisted search param is a choice kept
 * from one visit to the next, which an address saying nothing of it does not
 * undo. A path segment or a pushed param names a place, and an address without
 * it is the place without it: those follow the address, persisted or not.
 */
export const isLeftAloneBySilence = (connection) => {
  return (
    Boolean(connection.persists) &&
    connection.paramType === "query" &&
    connection.history !== "push"
  );
};

/**
 * Whether a url built for `entry` (see buildIntendedState) must write its
 * value: a value equal to its state's default goes without saying, as long as
 * the address left silent says that default at the destination. Two states for
 * which it does not, whose value given for another address is always written:
 * - one with a dynamic default, derived from other states, the very ones the
 *   url is built to change: what it says now is not what it will say there (a
 *   court's first free hour, peeked while another court is shown).
 * - one silence leaves alone (isLeftAloneBySilence): it would keep the value it
 *   holds, not the one given.
 * An amendment of the address one stands at is given what the states hold
 * already, and their defaults are the ones of the destination.
 */
const entryIsWritten = (entry) => {
  const conn = entry.connection;
  if (
    entry.givenElsewhere &&
    (conn.dynamicDefaultSignal || isLeftAloneBySilence(conn))
  ) {
    return true;
  }
  return conn.isCustomValue(entry.value);
};

/**
 * Whether a pattern catches the addresses below its own: "/map/", "/map/*" and
 * the root "/" do, "/places" does not. Only such a route lends its search
 * params to the routes below it: it is on screen wherever they are, so its
 * state holds there too. Declared on "/places", a search param belongs to
 * that address alone — "/places/:section" beside it also matches
 * "/places/clubs", and borrowing the list's search would hand it to the clubs.
 */
const coversAddressesBelow = (patternObj) => {
  return patternObj.pattern.trailingSlash || patternObj.pattern.wildcard;
};

/**
 * Creates a custom route pattern matcher
 */
export const createRoutePattern = (
  pattern,
  { searchParams = {}, params: paramConstraints = {} } = {},
) => {
  // Detect and process path signals in the pattern
  const [cleanPattern, pathConnections] = detectSignals(pattern);

  // Build pathConnectionMap from path signals
  const pathConnectionMap = new Map();
  for (const connection of pathConnections) {
    pathConnectionMap.set(connection.paramName, connection);
  }

  // Build queryConnectionMap directly from searchParams
  const queryConnectionMap = new Map();
  for (const [paramName, searchParam] of Object.entries(searchParams)) {
    // A search param is the signal it syncs with, or that signal plus what the
    // state is worth ON THIS ROUTE: `{ signal, default }`. One state can start
    // somewhere else depending on the page it is read on — a wizard's step
    // opens on the first question where one is created and on the summary where
    // one is edited — without the state having to know which routes exist, and
    // without a route and a signal having to name each other.
    const paramSignal = searchParam.signal || searchParam;
    const routeDefaultValue = searchParam.signal
      ? searchParam.default
      : undefined;
    const signalId = paramSignal.__signalId;
    const registryEntry = globalSignalRegistry.get(signalId);
    if (registryEntry) {
      const { signal, options } = registryEntry;
      const connection = { paramName, signal, paramType: "query", ...options };
      if (routeDefaultValue !== undefined) {
        // Everything that asks "is this the default" asks this route, so the
        // param stays out of the address on the step this page opens on, and
        // an address that names none puts the state back on it.
        connection.staticDefaultValue = routeDefaultValue;
        connection.dynamicDefaultSignal = null;
        connection.getDefaultValue = () => routeDefaultValue;
        connection.isDefaultValue = (value) =>
          compareTwoJsValues(value, routeDefaultValue);
        connection.isCustomValue = (value) =>
          value !== undefined && !compareTwoJsValues(value, routeDefaultValue);
      }
      queryConnectionMap.set(paramName, connection);
    }
  }

  // All connections (path + query) for ancestor/descendant signal resolution
  const connections = [...pathConnections, ...queryConnectionMap.values()];

  const paramConstraintMap = createParamConstraintMap(paramConstraints);
  const parsedPattern = parsePattern(cleanPattern, {
    pathConnectionMap,
    queryConnectionMap,
  });
  if (import.meta.dev) {
    warnOnParamConstraintWithoutSegment(paramConstraintMap, parsedPattern);
  }

  debug(`[CustomPattern] Created pattern:`, parsedPattern);
  debug(`[CustomPattern] Signal connections:`, connections);
  debug(`[CustomPattern] Path connections:`, pathConnectionMap.size);
  debug(`[CustomPattern] Query connections:`, queryConnectionMap.size);

  /**
   * @param {string} url
   * @param {object} [options]
   * @param {boolean} [options.exact] - Only match the url this pattern is the
   *   address of: a trailing slash or a wildcard stops catching what lies below
   *   it. What "/" means for a container ("everything under me") and what it
   *   means for a redirection ("that very address") are not the same question.
   */
  const applyOn = (url, { exact = false } = {}) => {
    const result = matchUrl(parsedPattern, url, {
      baseUrl,
      baseFileUrl,
      queryConnectionMap,
      paramConstraintMap,
      exact,
      patternObj: patternObject,
    });

    debug(
      `[CustomPattern] Matching "${url}" against "${cleanPattern}":`,
      result,
    );

    return result;
  };

  const resolveParams = (providedParams = {}) => {
    const resolvedParams = { ...providedParams };

    // Signal values for parameters that were not explicitly provided
    for (const connection of connections) {
      const { paramName } = connection;
      if (paramName in providedParams) {
        // Parameter was explicitly provided - always respect explicit parameters
        continue;
      }
      const signalValue = readSignalForUrlBuild(connection);
      if (signalValue !== undefined) {
        resolvedParams[paramName] = signalValue;
      }
    }

    // Defaults for parameters that are still missing
    for (const connection of connections) {
      const { paramName } = connection;
      if (paramName in resolvedParams) {
        continue;
      }
      const currentDefault = connection.getDefaultValue();
      if (currentDefault !== undefined) {
        resolvedParams[paramName] = currentDefault;
      }
    }

    // Search params lent by the ancestors covering this route
    let ancestorPatternObj = patternObject.parent;
    while (ancestorPatternObj) {
      if (!coversAddressesBelow(ancestorPatternObj)) {
        ancestorPatternObj = ancestorPatternObj.parent;
        continue;
      }
      for (const [
        paramName,
        ancestorConnection,
      ] of ancestorPatternObj.queryConnectionMap) {
        // Skip if this parameter is already resolved
        if (paramName in resolvedParams) {
          continue;
        }

        const ancestorSignalValue = readSignalForUrlBuild(ancestorConnection);
        if (
          ancestorSignalValue !== undefined &&
          ancestorSignalValue !== ancestorConnection.getDefaultValue()
        ) {
          // Inherit non-default values from ancestors
          resolvedParams[paramName] = ancestorSignalValue;
        }
      }
      ancestorPatternObj = ancestorPatternObj.parent;
    }

    // Include active non-default parameters from child routes for URL optimization
    // Only include from child routes that would actually match the current parameters
    const childPatternObjs = patternObject.descendants;
    for (const childPatternObj of childPatternObjs) {
      // Check if this child route would match the current resolved parameters
      // by simulating URL building and seeing if the child segments align
      let childWouldMatch = true;

      // Compare child segments with what would be built from current params
      for (let i = 0; i < childPatternObj.pattern.segments.length; i++) {
        const childSegment = childPatternObj.pattern.segments[i];
        const parentSegment = parsedPattern.segments[i];

        if (childSegment.type === "literal") {
          if (parentSegment && parentSegment.type === "param") {
            // Child has literal where parent has parameter - check if values match
            const paramValue = resolvedParams[parentSegment.name];
            if (paramValue !== childSegment.value) {
              childWouldMatch = false;
              break;
            }
          } else if (!parentSegment) {
            // Child has literal segments beyond parent's segments
            // Check if this route can be reached through intermediate routes in the hierarchy
            let canReachThroughIntermediates = false;

            // Look for intermediate routes that could bridge the gap
            const intermediateRoutes = patternObject.descendants;
            for (const intermediateRoute of intermediateRoutes) {
              // Check if intermediate route has a parameter at this position
              const intermediateSegment = intermediateRoute.pattern.segments[i];
              if (intermediateSegment && intermediateSegment.type === "param") {
                // Check if the child's literal value could match this parameter
                // This means there's a potential path: parent → intermediate → child
                canReachThroughIntermediates = true;
                break;
              }
            }

            if (!canReachThroughIntermediates) {
              // No viable path through intermediates - truly unreachable
              childWouldMatch = false;
              break;
            }
          } else if (
            parentSegment.type === "literal" &&
            parentSegment.value !== childSegment.value
          ) {
            // Both have literals but they don't match
            childWouldMatch = false;
            break;
          }
          // If parent also has matching literal at this position, continue
        }
        // Parameter segments are always compatible if parent has corresponding segment
      }

      if (childWouldMatch) {
        // Only check child query parameters - path parameters should not be inherited as search params
        for (const [
          childParam,
          childConnection,
        ] of childPatternObj.queryConnectionMap) {
          // a name this route declares is its own state's, whatever a child
          // declares under the same name
          if (
            childParam in resolvedParams ||
            queryConnectionMap.has(childParam)
          ) {
            continue;
          }
          const childSignalValue = readSignalForUrlBuild(childConnection);
          // Only include if not already resolved and is non-default
          if (
            childSignalValue !== undefined &&
            childSignalValue !== childConnection.getDefaultValue()
          ) {
            resolvedParams[childParam] = childSignalValue;
          }
        }
      }
    }

    return resolvedParams;
  };

  /**
   * Generate-and-verify url building.
   *
   * One hard rule: a built url must ROUND-TRIP. Matched back against the
   * route family and re-resolved (defaults included), it must reproduce
   * exactly the state it was built from — and it must still match this
   * route. The verifier makes a wrong url impossible; the candidate order
   * then decides which of several faithful urls is canonical:
   *
   * - highest ancestor first: when everything this route adds over an
   *   ancestor is default values, the ancestor's shorter url is the same
   *   place ("/admin/settings" with default tab IS "/admin")
   * - the route itself
   * - descendants, deepest first: a descendant url is used when it carries
   *   custom state that this route's own url cannot encode (a tab the user
   *   selected must survive "/admin" being rebuilt)
   */

  /**
   * The state a url built by this route must encode, as a Map of
   * paramName -> { value, connection, segmentIndex, owner, explicit,
   * pageNaming, givenElsewhere }.
   * owner is relative to this route: "own" | "ancestor" | "descendant" | "extra".
   * givenElsewhere: an explicit value for another address than the one
   * amended (see entryIsWritten). `asked`, when given, names the explicit
   * params that are: the rest are carried from the address amended, as their
   * states hold them.
   *
   * Sources, in priority order (first write wins):
   * - explicit params (an explicit undefined pins the param to its default)
   * - own connection signals (path + query, inherited query included)
   * - ancestor path params pinned by this pattern's own literals: being on
   *   "/admin/settings" MEANS section=settings, whatever the signal says
   * - custom values of the search params lent by the ancestors covering this
   *   route (coversAddressesBelow). Another ancestor's search params ride
   *   only on that ancestor's own url (see buildMostPreciseUrl)
   * - reachable descendants' connection signals. A descendant is reachable
   *   when its literals agree with the state collected so far (a tab value
   *   is unreachable while section conflicts with the tab route's literals)
   *   and its extra literals are justified by a param value (building "/"
   *   must not teleport to "/admin").
   *
   * Every family signal is read (not only the stored ones) so that a url
   * computed inside a preact computed() subscribes to all of them.
   */
  const buildIntendedState = (
    explicitParams,
    { amending = false, asked = null } = {},
  ) => {
    const intended = new Map();
    const reachableDescendants = new Set();
    const setEntry = (
      name,
      value,
      connection,
      segmentIndex,
      owner,
      explicit,
      pageNaming = false,
    ) => {
      if (intended.has(name)) {
        return;
      }
      intended.set(name, {
        value,
        connection,
        segmentIndex,
        owner,
        explicit,
        pageNaming,
        givenElsewhere: false,
      });
    };
    const paramSegmentIndex = (patternObj, name) => {
      const seg = patternObj.pattern.segments.find(
        (s) => s.type === "param" && s.name === name,
      );
      return seg ? seg.index : undefined;
    };
    const findFamilyConnection = (name) => {
      const own = pathConnectionMap.get(name) || queryConnectionMap.get(name);
      if (own) {
        return {
          connection: own,
          segmentIndex: paramSegmentIndex(patternObject, name),
          owner: "own",
        };
      }
      let ancestor = patternObject.parent;
      while (ancestor) {
        const conn =
          ancestor.pathConnectionMap.get(name) ||
          ancestor.queryConnectionMap.get(name);
        if (conn) {
          return {
            connection: conn,
            segmentIndex: paramSegmentIndex(ancestor, name),
            owner: "ancestor",
          };
        }
        ancestor = ancestor.parent;
      }
      let found = null;
      const visit = (patternObj) => {
        for (const child of patternObj.directChildren) {
          if (found) {
            return;
          }
          const conn =
            child.pathConnectionMap.get(name) ||
            child.queryConnectionMap.get(name);
          if (conn) {
            found = {
              connection: conn,
              segmentIndex: paramSegmentIndex(child, name),
              owner: "descendant",
            };
            return;
          }
          visit(child);
        }
      };
      visit(patternObject);
      return (
        found || {
          connection: undefined,
          segmentIndex: undefined,
          owner: "extra",
        }
      );
    };

    for (const [name, value] of Object.entries(explicitParams)) {
      const { connection, segmentIndex, owner } = findFamilyConnection(name);
      setEntry(name, value, connection, segmentIndex, owner, true);
      intended.get(name).givenElsewhere = asked ? name in asked : !amending;
    }
    for (const connection of connections) {
      const { paramName } = connection;
      // A name given already is kept as given (setEntry: first wins), so its
      // signal can change nothing here: not read, the url does not depend on
      // it — a link naming the user it leads to is not rebuilt each time the
      // page's own user changes.
      if (intended.has(paramName)) {
        continue;
      }
      const value = readSignalForUrlBuild(connection);
      if (value !== undefined) {
        setEntry(
          paramName,
          value,
          connection,
          paramSegmentIndex(patternObject, paramName),
          "own",
          false,
        );
      }
    }
    let ancestor = patternObject.parent;
    while (ancestor) {
      for (const seg of ancestor.pattern.segments) {
        if (seg.type !== "param" || intended.has(seg.name)) {
          continue;
        }
        const conn = ancestor.pathConnectionMap.get(seg.name);
        if (!conn) {
          continue;
        }
        const selfSeg = parsedPattern.segments[seg.index];
        if (selfSeg && selfSeg.type === "literal") {
          setEntry(seg.name, selfSeg.value, conn, seg.index, "ancestor", false);
        }
      }
      if (!coversAddressesBelow(ancestor)) {
        ancestor = ancestor.parent;
        continue;
      }
      for (const [name, conn] of ancestor.queryConnectionMap) {
        if (intended.has(name)) {
          continue;
        }
        const value = readSignalForUrlBuild(conn);
        if (value !== undefined && conn.isCustomValue(value)) {
          setEntry(name, value, conn, undefined, "ancestor", false);
        }
      }
      ancestor = ancestor.parent;
    }

    const intendedValueAt = (name) => {
      const entry = intended.get(name);
      return entry ? entry.value : undefined;
    };
    const isDescendantReachable = (descendant) => {
      const selfSegments = parsedPattern.segments;
      for (const dSeg of descendant.pattern.segments) {
        if (dSeg.type !== "literal") {
          continue;
        }
        const selfSeg = selfSegments[dSeg.index];
        if (selfSeg) {
          if (selfSeg.type === "literal") {
            if (selfSeg.value !== dSeg.value) {
              return false;
            }
            continue;
          }
          const value = intendedValueAt(selfSeg.name);
          if (value === undefined || String(value) !== dSeg.value) {
            return false;
          }
          continue;
        }
        // beyond this route's own segments: the literal must be justified by
        // a custom param value at the same position, or by an explicit value.
        // A pageNaming value justifies nothing: this url stays the default's.
        const connsAtPosition =
          patternObject.descendantPathSignals.get(dSeg.index) || [];
        const justifiedBySignal = connsAtPosition.some((conn) => {
          const entry = intended.get(conn.paramName);
          return (
            entry &&
            !entry.pageNaming &&
            entry.value !== undefined &&
            conn.isCustomValue(entry.value) &&
            String(entry.value) === dSeg.value
          );
        });
        if (justifiedBySignal) {
          continue;
        }
        const justifiedByExplicit = [...intended.values()].some(
          (entry) => entry.explicit && String(entry.value) === dSeg.value,
        );
        if (!justifiedByExplicit) {
          return false;
        }
      }
      return true;
    };
    // The pages the url being built opens at a position below this route's own
    // segments: a value it writes there, else the page the bare address stands
    // for (a default that goes without saying). A pageNaming value is not
    // written: the url stays the default's. Empty when nothing names a page.
    const pagesNamedAt = (connsAtPosition) => {
      const written = new Set();
      for (const conn of connsAtPosition) {
        const entry = intended.get(conn.paramName);
        if (
          entry &&
          !entry.pageNaming &&
          entry.value !== undefined &&
          entryIsWritten(entry)
        ) {
          written.add(String(entry.value));
        }
      }
      if (written.size > 0) {
        return written;
      }
      const bare = new Set();
      for (const conn of connsAtPosition) {
        const defaultValue = conn.getDefaultValue();
        if (defaultValue !== undefined && !conn.isCustomValue(defaultValue)) {
          bare.add(String(defaultValue));
        }
      }
      return bare;
    };
    // Query values are inherited under a LOOSER rule than path descent: the
    // descendant's extra literals only need a param position to exist there,
    // not a param value naming them. Leaving a sub screen keeps its query
    // prefs in the url; entering it by literal requires a value that says so.
    // A position naming ANOTHER page keeps them out: the url opens that page,
    // whose prefs they could not ride along with.
    const isDescendantQueryReachable = (descendant) => {
      const selfSegments = parsedPattern.segments;
      for (const dSeg of descendant.pattern.segments) {
        if (dSeg.type !== "literal") {
          continue;
        }
        const selfSeg = selfSegments[dSeg.index];
        if (selfSeg) {
          if (selfSeg.type === "literal") {
            if (selfSeg.value !== dSeg.value) {
              return false;
            }
            continue;
          }
          const entry = intended.get(selfSeg.name);
          const conn = pathConnectionMap.get(selfSeg.name);
          const value =
            entry && entry.value !== undefined
              ? entry.value
              : conn
                ? conn.getDefaultValue()
                : undefined;
          if (String(value) !== dSeg.value) {
            return false;
          }
          continue;
        }
        const connsAtPosition = patternObject.descendantPathSignals.get(
          dSeg.index,
        );
        if (!connsAtPosition || connsAtPosition.length === 0) {
          return false;
        }
        const pagesNamed = pagesNamedAt(connsAtPosition);
        if (pagesNamed.size > 0 && !pagesNamed.has(dSeg.value)) {
          return false;
        }
      }
      return true;
    };
    // Each route below once, a route before the ones below it: a param
    // value one of them carries is known when a deeper literal asks for it.
    const visitDescendants = (patternObj) => {
      for (const child of patternObj.directChildren) {
        const reachable = isDescendantReachable(child);
        if (reachable) {
          reachableDescendants.add(child);
        }
        const queryReachable = reachable || isDescendantQueryReachable(child);
        for (const conn of child.connections) {
          if (conn.inherited) {
            continue;
          }
          const { paramName } = conn;
          // A name decided already is kept (setEntry: first wins): its signal
          // can change nothing here, and is not read. Any other is read even
          // when its value is not kept: that subscribes the caller to what
          // would change the url once kept.
          if (intended.has(paramName)) {
            continue;
          }
          const value = readSignalForUrlBuild(conn);
          if (conn.paramType === "path") {
            if (!reachable || value === undefined) {
              continue;
            }
            // A param whose other values are declared as literal routes and
            // which has a default NAMES pages: this route's url stays the
            // url of the default value, it does not follow the signal. The
            // value still travels along when something else picks the page
            // (pageNaming entries build urls but neither trigger descent nor
            // fail verification).
            const pageNaming =
              conn.namedByLiteralRoutes &&
              conn.getDefaultValue() !== undefined &&
              !pathConnectionMap.has(paramName);
            setEntry(
              paramName,
              value,
              conn,
              paramSegmentIndex(child, paramName),
              "descendant",
              false,
              pageNaming,
            );
            continue;
          }
          if (!queryReachable || value === undefined) {
            continue;
          }
          // a name this route declares is its own state's (see resolveParams)
          if (queryConnectionMap.has(paramName)) {
            continue;
          }
          if (conn.isCustomValue(value)) {
            setEntry(paramName, value, conn, undefined, "descendant", false);
          }
        }
        visitDescendants(child);
      }
    };
    visitDescendants(patternObject);

    return { intended, reachableDescendants };
  };

  /**
   * The natural url of one candidate route for the intended state.
   * Values are placed where they belong: path params in the path, query
   * connections and explicit extras in the query string. A meaningful path
   * value the candidate can express neither as a param nor as a matching
   * literal disqualifies it — except an explicit value for an ancestor path
   * param, which travels as a search param ("/admin/settings?section=toto").
   */
  const buildCandidateUrl = (
    candidate,
    intended,
    { dropMissing, lenient } = {},
  ) => {
    const urlParams = {};
    const candidateSegments = candidate.pattern.segments;
    for (const seg of candidateSegments) {
      if (seg.type !== "param") {
        continue;
      }
      const entry = intended.get(seg.name);
      if (!entry || entry.value === undefined) {
        continue;
      }
      const meaningful = entry.connection ? entryIsWritten(entry) : true;
      if (meaningful) {
        urlParams[seg.name] = entry.value;
      }
    }
    for (const [name, entry] of intended) {
      if (name in urlParams) {
        continue;
      }
      if (entry.value === undefined) {
        continue;
      }
      const conn = entry.connection;
      if (!conn) {
        if (entry.explicit) {
          urlParams[name] = entry.value;
        }
        continue;
      }
      if (!entryIsWritten(entry)) {
        continue;
      }
      if (conn.paramType === "path") {
        const literalSeg =
          entry.segmentIndex === undefined
            ? undefined
            : candidateSegments[entry.segmentIndex];
        if (
          literalSeg &&
          literalSeg.type === "literal" &&
          literalSeg.value === String(entry.value)
        ) {
          continue; // the candidate's path itself encodes this value
        }
        if (entry.explicit && entry.owner === "ancestor") {
          urlParams[name] = entry.value;
          continue;
        }
        if (entry.pageNaming) {
          // deliberately left out: this url does not follow the signal
          continue;
        }
        if (lenient) {
          if (entry.explicit) {
            urlParams[name] = entry.value;
          }
          continue;
        }
        return null;
      }
      urlParams[name] = entry.value;
    }
    let buildPattern = candidate.pattern;
    if (dropMissing) {
      const keptSegments = candidateSegments.filter(
        (seg) => seg.type !== "param" || seg.name in urlParams,
      );
      if (keptSegments.length !== candidateSegments.length) {
        buildPattern = { ...buildPattern, segments: keptSegments };
        if (buildPattern.trailingSlash) {
          buildPattern.trailingSlash = false;
        }
      }
    }
    const url = buildUrlFromPattern(
      buildPattern,
      urlParams,
      candidate.originalPattern,
      candidate,
    );
    if (url.includes("/:")) {
      return null;
    }
    return url;
  };

  const urlValueEquals = (intendedValue, reproducedValue) => {
    let a = intendedValue;
    if (isRawUrlPart(a)) {
      a = a.value;
    }
    if (a instanceof Date) {
      const yyyy = a.getUTCFullYear();
      const mm = String(a.getUTCMonth() + 1).padStart(2, "0");
      const dd = String(a.getUTCDate()).padStart(2, "0");
      a = `${yyyy}-${mm}-${dd}`;
    }
    if (compareTwoJsValues(a, reproducedValue)) {
      return true;
    }
    if (a === true && reproducedValue === "") {
      // `true` is written as a bare "?flag", which an untyped connection
      // reads back as an empty string
      return true;
    }
    return String(a) === String(reproducedValue);
  };

  /**
   * Does the url reproduce the intended state?
   * A connection's reproduced value is what the url gives back on a reload:
   * the value extracted by a matching family pattern that carries the
   * connection, or the connection's default when no matching pattern does.
   */
  const verifyUrl = (relativeUrl, intended) => {
    // The candidate is spelled from the routes' root ("/places?q=a"): read it
    // below the base url, where buildUrl puts it, not from the origin's root.
    const url = resolveRouteUrl(relativeUrl);
    const ownMatch = applyOn(url);
    if (!ownMatch) {
      return false; // whatever this url is, it is not one of OUR urls
    }
    const familyRoot = patternObject.familyRoot || patternObject;
    const familyPatterns = [familyRoot, ...familyRoot.descendants];
    // Matched once each, and only a pattern that holds a param the url is
    // checked for: the others are never consulted, and matching the whole
    // family made every url cost as many matches as the family has routes.
    const matchResultMap = new Map([[patternObject, ownMatch]]);
    const matchResultOf = (familyPattern) => {
      if (!matchResultMap.has(familyPattern)) {
        matchResultMap.set(familyPattern, familyPattern.applyOn(url));
      }
      return matchResultMap.get(familyPattern);
    };
    for (const [name, entry] of intended) {
      const conn = entry.connection;
      if (!conn) {
        continue; // extra params have no state to lose
      }
      if (entry.pageNaming) {
        continue; // losing it is deliberate (see buildIntendedState)
      }
      let reproducedValue;
      let extracted = false;
      for (const familyPattern of familyPatterns) {
        const holdsParam =
          familyPattern.queryConnectionMap.has(name) ||
          familyPattern.pattern.segments.some(
            (seg) => seg.type === "param" && seg.name === name,
          );
        if (!holdsParam) {
          continue;
        }
        const matchResult = matchResultOf(familyPattern);
        if (!matchResult) {
          continue;
        }
        if (name in matchResult && matchResult[name] !== undefined) {
          reproducedValue = matchResult[name];
          extracted = true;
          break;
        }
      }
      if (!extracted) {
        reproducedValue = conn.getDefaultValue();
      }
      let wantedValue = entry.value;
      if (conn.paramType === "query" && isRawUrlPart(wantedValue)) {
        wantedValue = readSearchValue(wantedValue.value, conn);
      }
      if (wantedValue === undefined) {
        wantedValue = conn.getDefaultValue();
      }
      if (!urlValueEquals(wantedValue, reproducedValue)) {
        return false;
      }
    }
    return true;
  };

  /**
   * When may this route's url collapse to an ancestor's shorter url?
   * Policy kept from behavior the round-trip check cannot decide alone
   * (several faithful urls exist, one is canonical):
   * - immediate parent, when this pattern's literals sitting at the parent's
   *   param positions all spell the params' DEFAULT values ("/admin/settings"
   *   is "/admin" when settings is the default section) — custom query values
   *   ride along, custom own path values forbid it
   * - immediate parent otherwise: only when none of this route's own
   *   (non-inherited) connections holds a custom value
   * - higher ancestors: only for a pure-literal route with no connections
   */
  const isAncestorCollapseAllowed = (ancestorPattern, intended) => {
    const entryIsMeaningful = (conn) => {
      const entry = intended.get(conn.paramName);
      return (
        Boolean(entry) && entry.value !== undefined && entryIsWritten(entry)
      );
    };
    if (ancestorPattern !== patternObject.parent) {
      return (
        connections.length === 0 &&
        parsedPattern.segments.every((seg) => seg.type === "literal")
      );
    }
    let literalsPinDefaults = false;
    for (const seg of ancestorPattern.pattern.segments) {
      if (seg.type !== "param") {
        continue;
      }
      const conn = ancestorPattern.pathConnectionMap.get(seg.name);
      const selfSeg = parsedPattern.segments[seg.index];
      if (!conn || !selfSeg || selfSeg.type !== "literal") {
        continue;
      }
      if (selfSeg.value !== String(conn.getDefaultValue())) {
        literalsPinDefaults = false;
        break;
      }
      literalsPinDefaults = true;
    }
    if (literalsPinDefaults) {
      return !connections.some(
        (conn) =>
          !conn.inherited &&
          conn.paramType === "path" &&
          entryIsMeaningful(conn),
      );
    }
    return !connections.some(
      (conn) => !conn.inherited && entryIsMeaningful(conn),
    );
  };

  // An ancestor's url is that ancestor's address: it carries the search params
  // declared there, including those it lends to nobody (coversAddressesBelow).
  // Each ancestor climbed past adds its own, so a higher one must keep them too.
  const withOwnSearchParams = (ancestorPattern, intended) => {
    let intendedWithOwn = intended;
    for (const [name, conn] of ancestorPattern.queryConnectionMap) {
      if (intendedWithOwn.has(name)) {
        continue;
      }
      const value = readSignalForUrlBuild(conn);
      if (value === undefined || !conn.isCustomValue(value)) {
        continue;
      }
      if (intendedWithOwn === intended) {
        intendedWithOwn = new Map(intended);
      }
      intendedWithOwn.set(name, {
        value,
        connection: conn,
        segmentIndex: undefined,
        owner: "ancestor",
        explicit: false,
        pageNaming: false,
        givenElsewhere: false,
      });
    }
    return intendedWithOwn;
  };

  // `amending`: the url amends the address one stands at, given what the
  // states hold (see entryIsWritten).
  const buildMostPreciseUrl = (params = {}, { amending = false } = {}) => {
    return buildMostPreciseUrlFor(buildIntendedState(params, { amending }));
  };
  const buildMostPreciseUrlFor = ({ intended, reachableDescendants }) => {
    // ancestors: start at the immediate parent, climb while urls keep round-
    // tripping, keep the highest one ("/" is never a target)
    let ancestorUrl = null;
    let ancestor = patternObject.parent;
    let ancestorIntended = intended;
    while (ancestor && ancestor.originalPattern !== "/") {
      if (!isAncestorCollapseAllowed(ancestor, intended)) {
        break;
      }
      ancestorIntended = withOwnSearchParams(ancestor, ancestorIntended);
      const url = buildCandidateUrl(ancestor, ancestorIntended, {
        dropMissing: true,
      });
      if (!url || !verifyUrl(url, ancestorIntended)) {
        break;
      }
      debug(
        `[${pattern}] ancestor url ${url} (via ${ancestor.originalPattern})`,
      );
      ancestorUrl = url;
      ancestor = ancestor.parent;
    }
    if (ancestorUrl) {
      return ancestorUrl;
    }
    const selfUrl = buildCandidateUrl(patternObject, intended, {
      dropMissing: true,
    });
    if (selfUrl && verifyUrl(selfUrl, intended)) {
      return selfUrl;
    }
    // deepest reachable descendant whose url round-trips, walking greedily
    let current = patternObject;
    let descendantUrl = null;
    descend: while (true) {
      for (const child of current.descendants) {
        if (!reachableDescendants.has(child)) {
          continue;
        }
        const url = buildCandidateUrl(child, intended);
        if (url && verifyUrl(url, intended)) {
          debug(
            `[${pattern}] descendant url ${url} (via ${child.originalPattern})`,
          );
          descendantUrl = url;
          current = child;
          continue descend;
        }
      }
      break;
    }
    if (descendantUrl) {
      return descendantUrl;
    }
    // no url round-trips (state not fully representable): this route's own
    // url, dropping what it cannot encode
    return (
      buildCandidateUrl(patternObject, intended, {
        dropMissing: true,
        lenient: true,
      }) || "/"
    );
  };

  // Returns the pathname that this route's own literal prefix resolves to,
  // spelled as a url built for it is: without the trailing slash the builder
  // drops (see buildUrlFromPattern), so a frame's bare address has one form.
  // For route "/": "/"
  // For route "/profile/": "/profile"
  // For route "/map/isochrone/compare": "/map/isochrone/compare"
  // For route "/map/isochrone/:tab=/": "/map/isochrone" (literal prefix before first param)
  const getOwnBasePathname = () => {
    const segments = parsedPattern.segments;
    if (segments.length === 0) {
      return new URL(resolveRouteUrl("/")).pathname;
    }
    const literalSegments = [];
    for (const seg of segments) {
      if (seg.type !== "literal") {
        break;
      }
      literalSegments.push(seg.encodedValue);
    }
    if (literalSegments.length === 0) {
      return new URL(resolveRouteUrl("/")).pathname;
    }
    const prefix = `/${literalSegments.join("/")}`;
    return new URL(resolveRouteUrl(prefix)).pathname;
  };

  // Like buildMostPreciseUrl but takes the actual current browser URL into account.
  // When buildMostPreciseUrl returns the route's own base URL (catch-all matching an
  // unrepresentable path like "/404") the current pathname is preserved and only
  // search params are updated. When buildMostPreciseUrl performs an ancestor
  // optimisation (e.g. "/map/isochrone/compare" → "/map/isochrone") it is trusted
  // as-is because the built pathname will differ from the route's own base pathname.
  // A weak param is never inherited from its signal by a url built for a page
  // one goes to (see readSignalForUrlBuild). A url amending the address one is
  // at is another matter — a state written, a link that amends: the signal IS
  // this visit's state, kept in step with the address by every routing pass —
  // and what it holds is carried over, so that changing another param does not
  // end the visit this one qualifies.
  // Read from the signal, not from the url being amended: several signals
  // written in one batch flush one url write at a time, and the routing pass
  // of the first would take the others for gone — and reset them — if the url
  // it wrote did not already carry what they hold.
  const carryOverWeakParams = (params) => {
    let paramsWithWeak = params;
    for (const connection of connections) {
      const { paramName } = connection;
      if (!connection.weak || paramName in paramsWithWeak) {
        continue;
      }
      const currentValue = connection.signal.peek();
      if (connection.isDefaultValue(currentValue)) {
        continue;
      }
      if (paramsWithWeak === params) {
        paramsWithWeak = { ...params };
      }
      paramsWithWeak[paramName] = currentValue;
    }
    return paramsWithWeak;
  };

  // A path param nothing answers for is READ from the url being amended. The
  // url is the truth about where one stands; rebuilding the pattern without it
  // would drop the segment and move the page — writing one search param must
  // never do that. A param a signal is bound to is left alone: the signal
  // answers for it, and buildMostPreciseUrl reads it.
  const carryOverPathParams = (currentUrl, params) => {
    let paramsWithPath = params;
    let currentParams;
    for (const segment of parsedPattern.segments) {
      if (segment.type !== "param") {
        continue;
      }
      const paramName = segment.name;
      if (paramName in paramsWithPath || pathConnectionMap.has(paramName)) {
        continue;
      }
      if (currentParams === undefined) {
        currentParams = applyOn(currentUrl) || null;
      }
      if (!currentParams || currentParams[paramName] === undefined) {
        continue;
      }
      if (paramsWithPath === params) {
        paramsWithPath = { ...params };
      }
      paramsWithPath[paramName] = currentParams[paramName];
    }
    return paramsWithPath;
  };

  // The search names a url built for this route decides — written, or left
  // out at their default: those of the state it builds from (the names it was
  // given, its own, what it carries for the routes around it), and every one
  // its own pattern and the ancestors covering it declare.
  const searchNamesDecidedBy = (intended) => {
    const names = new Set(intended.keys());
    for (const name of queryConnectionMap.keys()) {
      names.add(name);
    }
    let ancestor = patternObject.parent;
    while (ancestor) {
      if (coversAddressesBelow(ancestor)) {
        for (const name of ancestor.queryConnectionMap.keys()) {
          names.add(name);
        }
      }
      ancestor = ancestor.parent;
    }
    return names;
  };

  // `paramsHeld`: the params are what their states hold already (a state
  // written, amending its own address), or values asked of the address built
  // (a link amending it), which a dynamic default cannot judge (see
  // entryIsWritten). What is carried from the address is held either way.
  const buildUrlPreservingPath = (
    currentUrl,
    params = {},
    { paramsHeld = true } = {},
  ) => {
    let paramsKept = carryOverWeakParams(params);
    if (currentUrl) {
      paramsKept = carryOverPathParams(currentUrl, paramsKept);
    }
    const intendedState = buildIntendedState(paramsKept, {
      amending: true,
      asked: paramsHeld ? null : params,
    });
    const relativeBuiltUrl = buildMostPreciseUrlFor(intendedState);
    if (!currentUrl) {
      return resolveRouteUrl(relativeBuiltUrl);
    }
    const absoluteBuiltUrl = resolveRouteUrl(relativeBuiltUrl);
    const builtUrlObject = new URL(absoluteBuiltUrl);
    const currentUrlObject = new URL(currentUrl);
    const builtPathname = builtUrlObject.pathname;
    const currentPathname = currentUrlObject.pathname;
    // The address amended in place: every route matching it still does, so
    // the search pairs this write does not decide — another route's, or no
    // route's (utm_source, a share ref) — are kept as written.
    const amendSearchOf = (urlObject) => {
      const searchNamesDecided = searchNamesDecidedBy(intendedState.intended);
      const builtSearch = builtUrlObject.search;
      urlObject.search = amendSearch(
        currentUrlObject.search,
        (name) => searchNamesDecided.has(name),
        builtSearch ? builtSearch.slice(1).split("&") : [],
      );
      return urlObject.href;
    };
    // "/map" and "/map/" are one address, written as the builder spells it
    if (
      builtPathname === currentPathname ||
      `${builtPathname}/` === currentPathname
    ) {
      return amendSearchOf(builtUrlObject);
    }
    const ownBasePathname = getOwnBasePathname();
    if (builtPathname === ownBasePathname) {
      // Catch-all: the route resolved to its own base pathname but the current URL
      // sits on a deeper path that this trailing-slash route caught.  Keep the
      // current pathname and only update the search string.
      return amendSearchOf(currentUrlObject);
    }
    // Ancestor optimisation or descendant selection: the path is the builder's,
    // and so is every pair a route declares — the routes matching after the
    // move are not those matching before. The pairs no route declares
    // (utm_source, fbclid, a share ref) are no route's to drop: they go along
    // to the new path, as written, where they stood.
    const { searchNamesDeclared } = patternObject;
    if (!searchNamesDeclared || currentUrlObject.search.length < 2) {
      return absoluteBuiltUrl;
    }
    const builtSearch = builtUrlObject.search;
    builtUrlObject.search = amendSearch(
      currentUrlObject.search,
      (name) => searchNamesDeclared.has(name),
      builtSearch ? builtSearch.slice(1).split("&") : [],
    );
    return builtUrlObject.href;
  };

  // Pattern object with unified data and methods
  const patternObject = {
    urlPatternRaw: pattern,
    cleanPattern,
    connections,
    pathConnectionMap, // Separate map for path parameters
    queryConnectionMap, // Separate map for query parameters
    paramConstraintMap, // Which values each param accepts (Map<paramName, test>)
    parsedPattern,
    // Every route below this one (see isChildPattern), and those of them
    // standing right below it — whose parent it is: computed by
    // setupRoutePatterns.
    descendants: [],
    directChildren: [],
    // The search names any route declares, shared by every pattern set up
    // together (see setupRoutePatterns): a pair under another name belongs to
    // no route.
    searchNamesDeclared: null,
    parent: null,
    familyRoot: null, // Topmost ancestor, computed during setupPatterns
    depth: 0, // Will be calculated after relationships are built
    descendantPathSignals: new Map(), // Precomputed during setupPatterns (Map<segmentIndex, conn[]>)

    originalPattern: pattern,
    pattern: parsedPattern,
    applyOn,
    buildMostPreciseUrl,
    buildUrlPreservingPath,
    resolveParams,
  };

  return patternObject;
};

// Raw URL part functionality for bypassing encoding
const rawUrlPartSymbol = Symbol("raw_url_part");
export const rawUrlPart = (value) => {
  return {
    [rawUrlPartSymbol]: true,
    value,
  };
};
const isRawUrlPart = (value) => {
  return Boolean(value && typeof value === "object" && value[rawUrlPartSymbol]);
};

/**
 * Encode parameter values for URL usage, with special handling for raw URL parts.
 * When a parameter is wrapped with rawUrlPart(), it bypasses encoding and is
 * inserted as-is into the URL.
 */
const encodeParamValue = (value, isWildcard = false) => {
  if (isRawUrlPart(value)) {
    return value.value;
  }

  if (isWildcard) {
    // For wildcards, only encode characters that are invalid in URL paths,
    // but preserve slashes as they are path separators
    return value
      ? value.replace(/[^a-zA-Z0-9\-._~!$&'()*+,;=:@/]/g, (char) => {
          return encodeURIComponent(char);
        })
      : value;
  }

  // For named parameters and search params, encode everything including slashes
  return encodeURIComponent(value);
};

// What a path needs encoded and nothing more, so a literal in ASCII is built as
// it is written.
const encodePathLiteral = (text) => {
  return text.replace(/[^a-zA-Z0-9\-._~!$&'()*+,;=:@]+/gu, (chars) =>
    encodeURIComponent(chars),
  );
};

// Function to detect signals in route patterns and connect them
const detectSignals = (routePattern) => {
  const signalConnections = [];
  let updatedPattern = routePattern;

  // Look for path signals: :paramName={navi_state_signal:id}, or
  // :paramName?={navi_state_signal:id} for a param the address may leave out.
  const signalParamRegex = /(:)(\w+)(\?)?(=)?(\{navi_state_signal:[^}]+\})/g;
  let match;

  while ((match = signalParamRegex.exec(routePattern)) !== null) {
    const [
      fullMatch,
      prefix,
      paramName,
      optionalMark,
      equalSign,
      signalString,
    ] = match;

    // Emit warning if equal sign is missing
    if (!equalSign) {
      console.warn(
        `[detectSignals] Missing '=' sign in route pattern: "${prefix}${paramName}${signalString}". ` +
          `Consider using "${prefix}${paramName}=${signalString}" for better clarity.`,
      );
    }

    // Extract the signal ID from the format: {navi_state_signal:id}
    const signalIdMatch = signalString.match(/\{navi_state_signal:([^}]+)\}/);
    if (!signalIdMatch) {
      console.warn(
        `[detectSignals] Failed to extract signal ID from: ${signalString}`,
      );
      continue;
    }

    const signalId = signalIdMatch[1];
    const signalData = globalSignalRegistry.get(signalId);

    if (signalData) {
      const { signal, options } = signalData;
      updatedPattern = updatedPattern.replace(
        fullMatch,
        `:${paramName}${optionalMark || ""}`,
      );
      signalConnections.push({
        paramName,
        signal,
        paramType: "path",
        ...options,
      });
    } else {
      console.warn(
        `[detectSignals] Signal not found in registry for ID: "${signalId}"`,
      );
      console.warn(
        `[detectSignals] Available signal IDs in registry:`,
        Array.from(globalSignalRegistry.keys()),
      );
      console.warn(`[detectSignals] Full pattern: "${routePattern}"`);
    }
  }

  return [updatedPattern, signalConnections];
};

const EMPTY_PARAM_CONSTRAINT_MAP = new Map();

/**
 * Turns `{ gameId: /^W-[A-Z0-9]{8}$/i }` into `Map<paramName, (value) => boolean>`.
 * A constraint is a regexp, a list of accepted values, or a predicate.
 * A constraint decides which url segments the param accepts; a segment it
 * declines makes the whole route a non-match, so only path params can carry
 * one — a search param is extracted from a url the path already matched.
 */
const createParamConstraintMap = (paramConstraints) => {
  const entries = Object.entries(paramConstraints);
  if (entries.length === 0) {
    return EMPTY_PARAM_CONSTRAINT_MAP;
  }
  const paramConstraintMap = new Map();
  for (const [paramName, constraint] of entries) {
    if (constraint instanceof RegExp) {
      paramConstraintMap.set(paramName, (value) => {
        constraint.lastIndex = 0; // a /g or /y regexp would otherwise resume where the previous test stopped
        return constraint.test(value);
      });
      continue;
    }
    if (Array.isArray(constraint)) {
      // a url segment is a string, so the list is compared as strings:
      // `oneOf: [1, 2, 3]` accepts "/2"
      const acceptedValueSet = new Set(
        constraint.map((value) => String(value)),
      );
      paramConstraintMap.set(paramName, (value) => acceptedValueSet.has(value));
      continue;
    }
    if (typeof constraint === "function") {
      paramConstraintMap.set(paramName, (value) => Boolean(constraint(value)));
      continue;
    }
    throw new TypeError(
      `params.${paramName} must be a regexp, an array of values or a function, got ${constraint}`,
    );
  }
  return paramConstraintMap;
};

const warnOnParamConstraintWithoutSegment = (
  paramConstraintMap,
  parsedPattern,
) => {
  for (const paramName of paramConstraintMap.keys()) {
    const hasSegment = parsedPattern.segments.some(
      (segment) => segment.type === "param" && segment.name === paramName,
    );
    if (!hasSegment) {
      console.warn(
        `params.${paramName} has no effect on "${parsedPattern.original}": there is no ":${paramName}" segment in this pattern`,
      );
    }
  }
};

/**
 * Parse a route pattern string into structured segments
 */
const parsePattern = (pattern, { pathConnectionMap, queryConnectionMap }) => {
  // Build queryParams from queryConnectionMap
  const queryParams = [];
  for (const [paramName, connection] of queryConnectionMap) {
    queryParams.push({
      type: "query_param",
      name: paramName,
      hasDefaultValue: connection.getDefaultValue() !== undefined,
    });
  }

  // Handle root route
  if (pattern === "/") {
    return {
      original: pattern,
      segments: [],
      trailingSlash: true,
      wildcard: false,
      queryParams,
    };
  }

  // Remove leading slash for processing the path portion
  let cleanPattern = pattern.startsWith("/") ? pattern.slice(1) : pattern;

  // Check for wildcard first
  const wildcard = cleanPattern.endsWith("*");
  if (wildcard) {
    cleanPattern = cleanPattern.slice(0, -1); // Remove *
    // Also remove the slash before * if present
    if (cleanPattern.endsWith("/")) {
      cleanPattern = cleanPattern.slice(0, -1);
    }
  }

  // Check for trailing slash (after wildcard check)
  const trailingSlash = !wildcard && pattern.endsWith("/");
  if (trailingSlash) {
    cleanPattern = cleanPattern.slice(0, -1); // Remove trailing /
  }

  // Split into segments (filter out empty segments)
  const segmentStrings = cleanPattern
    ? cleanPattern.split("/").filter((s) => s !== "")
    : [];
  const segments = segmentStrings.map((seg, index) => {
    if (seg.startsWith(":")) {
      // Parameter segment
      const paramName = seg.slice(1).replace("?", ""); // Remove : and optional ?

      // Whether the address may stop before it is declared, never read off a
      // value: written `:name?`, or given a default the bare address stands
      // for (see phase 4c of setupRoutePatterns, which settles that against
      // a page at the bare address). The value the signal holds when the
      // route is created says nothing — it would make the same pattern match
      // differently with a signal bound or not, and from one session to the
      // next with a persisted one.
      const connection =
        pathConnectionMap.get(paramName) || queryConnectionMap.get(paramName);
      const hasDefault =
        connection && connection.getDefaultValue() !== undefined;
      const isOptional = seg.endsWith("?") || hasDefault;

      return {
        type: "param",
        name: paramName,
        optional: isOptional,
        index,
      };
    }
    // Literal segment: text, compared with the segment the address carries
    // once decoded, and built encoded — the browser writes `/réglages` as
    // `/r%C3%A9glages`. Written encoded in the pattern, it is the same text.
    const value = decodeUrlPart(seg) ?? seg;
    return {
      type: "literal",
      value,
      encodedValue: encodePathLiteral(value),
      index,
    };
  });

  return {
    original: pattern,
    segments,
    queryParams, // Add query parameters to the parsed pattern
    trailingSlash,
    wildcard,
  };
};

/**
 * A literal segment the url stops short of is optional when an ancestor
 * pattern has a path param AT THAT SAME POSITION whose default is this word:
 * "/admin/settings/:tab" is the page "/admin" opens on when "/admin/:section"
 * defaults to "settings". Only the connection occupying the segment's index
 * may excuse it — a query param, or a param sitting elsewhere, says nothing
 * about this position, so a state defaulting to "games" must not turn
 * "/places/:slug/games" into a match for "/places/:slug".
 */
const checkIfLiteralCanBeOptionalWithPatternObj = (
  literalSegment,
  patternObj,
) => {
  let ancestor = patternObj ? patternObj.parent : null;
  while (ancestor) {
    const ancestorSegment = ancestor.pattern.segments[literalSegment.index];
    if (ancestorSegment && ancestorSegment.type === "param") {
      const connection = ancestor.pathConnectionMap.get(ancestorSegment.name);
      if (connection && connection.isDefaultValue(literalSegment.value)) {
        return true;
      }
    }
    ancestor = ancestor.parent;
  }
  return false;
};

/**
 * Match a URL against a parsed pattern
 */
const matchUrl = (
  parsedPattern,
  url,
  {
    baseUrl,
    baseFileUrl,
    queryConnectionMap,
    paramConstraintMap = EMPTY_PARAM_CONSTRAINT_MAP,
    exact = false,
    patternObj = null,
  },
) => {
  // Parse the URL
  const urlObj = new URL(url, baseUrl);
  const originalPathname = urlObj.pathname; // Store original pathname before baseUrl processing
  // Relative to the directory of the base url; an address outside it is
  // another document's (see isUrlOfThisDocument).
  let pathname = readPathnameInsideBase(urlObj, baseUrl, baseFileUrl);
  if (pathname === null) {
    return null;
  }

  // Handle root route - only matches empty path or just "/"
  // OR when URL exactly matches baseUrl (treating baseUrl as root)
  // OR any sub-path when the route has a trailing slash (prefix matching)
  if (parsedPattern.segments.length === 0) {
    if (pathname === "/" || pathname === "") {
      return extractSearchParams(urlObj, queryConnectionMap);
    }

    // Special case: if URL exactly matches baseUrl or baseFileUrl (the HTML root file), treat as root route
    if (baseUrl) {
      const baseUrlObj = new URL(baseUrl);
      if (originalPathname === baseUrlObj.pathname) {
        return extractSearchParams(urlObj, queryConnectionMap);
      }
    }
    if (baseFileUrl) {
      const baseFileUrlObj = new URL(baseFileUrl);
      if (originalPathname === baseFileUrlObj.pathname) {
        return extractSearchParams(urlObj, queryConnectionMap);
      }
    }

    // Root route with trailing slash matches all sub-paths (prefix matching, like other trailing-slash routes)
    if (parsedPattern.trailingSlash && !exact) {
      return extractSearchParams(urlObj, queryConnectionMap);
    }

    return null;
  }

  // Remove leading slash and split into segments
  let urlSegments = pathname.startsWith("/")
    ? pathname
        .slice(1)
        .split("/")
        .filter((s) => s !== "")
    : pathname.split("/").filter((s) => s !== "");

  const params = {};
  let urlSegmentIndex = 0;

  // Process each pattern segment
  for (let i = 0; i < parsedPattern.segments.length; i++) {
    const patternSeg = parsedPattern.segments[i];

    if (patternSeg.type === "literal") {
      // Check if URL has this segment
      if (urlSegmentIndex >= urlSegments.length) {
        // URL is too short for this literal segment
        const canBeOptional = checkIfLiteralCanBeOptionalWithPatternObj(
          patternSeg,
          patternObj,
        );
        if (canBeOptional) {
          // Skip this literal segment, don't increment urlSegmentIndex
          continue;
        }
        return null; // URL too short and literal is not optional
      }

      const urlSeg = urlSegments[urlSegmentIndex];
      if (decodeUrlPart(urlSeg) !== patternSeg.value) {
        // Literal mismatch - this route doesn't match this URL
        return null;
      }
      urlSegmentIndex++;
    } else if (patternSeg.type === "param") {
      // Parameter segment
      if (urlSegmentIndex >= urlSegments.length) {
        // No URL segment for this parameter
        if (patternSeg.optional) {
          // Optional parameter - don't add default here, let resolveParams handle it
          continue;
        }
        // Required, whatever the trailing slash: "/map" and "/map/" are one
        // address, and a frame "/map/:panel/" covers it only when its param
        // is declared optional (see parsePattern).
        return null;
      }

      // Capture URL segment as parameter value
      const urlSeg = urlSegments[urlSegmentIndex];
      const paramValue = decodeUrlPart(urlSeg);
      if (paramValue === null) {
        // names no value: no param accepts it, the route does not match
        return null;
      }
      const paramConstraint = paramConstraintMap.get(patternSeg.name);
      if (paramConstraint && !paramConstraint(paramValue)) {
        return null; // the param declines this value: the route does not match
      }
      params[patternSeg.name] = paramValue;
      urlSegmentIndex++;
    }
  }

  // Check for remaining URL segments
  // Patterns with trailing slashes can match additional URL segments (like wildcards)
  // Patterns without trailing slashes should match exactly (unless they're wildcards)
  if (
    (exact || (!parsedPattern.wildcard && !parsedPattern.trailingSlash)) &&
    urlSegmentIndex < urlSegments.length
  ) {
    return null; // Pattern without trailing slash/wildcard should not match extra segments
  }

  // The address goes on below this route: the path params it names there are
  // those of the routes below that match it themselves — never guessed from
  // where their segments might line up, which would hand a sibling section's
  // segment to a param it does not have, and keep it said when that route
  // does not match.
  if (urlSegmentIndex < urlSegments.length && patternObj) {
    for (const childPattern of patternObj.descendants) {
      const childParams = childPattern.applyOn(url);
      if (!childParams) {
        continue;
      }
      for (const segment of childPattern.pattern.segments) {
        if (
          segment.type === "param" &&
          !(segment.name in params) &&
          segment.name in childParams
        ) {
          params[segment.name] = childParams[segment.name];
        }
      }
    }
  }

  // Add search parameters
  const searchParams = extractSearchParams(urlObj, queryConnectionMap);
  Object.assign(params, searchParams);

  // Don't add defaults here - rawParams should only contain what's in the URL
  // Defaults are handled by resolveParams() to create the final merged parameters

  return params;
};

/**
 * Build query string from parameters, respecting rawUrlPart values
 */
const buildQueryString = (params) => {
  const searchParamPairs = [];

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      const encodedKey = encodeURIComponent(key);

      // Handle array values - join with commas
      if (Array.isArray(value)) {
        if (value.length === 0) {
          // Empty array - written as "key=", the form extractSearchParams reads
          // back as []. Omitting the param entirely would mean "absent" which
          // resolves to the default value, making "nothing selected"
          // inexpressible for a signal whose default is non-empty.
          searchParamPairs.push(`${encodedKey}=`);
        } else {
          const encodedValue = value
            .map((item) => encodeURIComponent(String(item)))
            .join(",");
          searchParamPairs.push(`${encodedKey}=${encodedValue}`);
        }
      }
      // Handle boolean values - if true, just add the key without value
      else if (value === true || value === "") {
        searchParamPairs.push(encodedKey);
      }
      // Handle Date objects - format as YYYY-MM-DD using UTC to match new Date('YYYY-MM-DD') semantics
      else if (value instanceof Date) {
        const yyyy = value.getUTCFullYear();
        const mm = String(value.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(value.getUTCDate()).padStart(2, "0");
        searchParamPairs.push(`${encodedKey}=${yyyy}-${mm}-${dd}`);
      } else {
        const encodedValue = encodeParamValue(value, false); // Search params encode slashes
        searchParamPairs.push(
          encodedValue === "" ? encodedKey : `${encodedKey}=${encodedValue}`,
        );
      }
    }
  }

  return searchParamPairs.join("&");
};

// The @jsenv/validity types whose value is a number.
const NUMBER_TYPE_SET = new Set([
  "number",
  "float",
  "integer",
  "ratio",
  "longitude",
  "latitude",
  "second",
  "minute",
  "hour",
  "year",
  "percentage",
]);

/**
 * Cast an array item read from the URL into the item type declared on the
 * signal (`stateSignal([], { type: "array", itemType: "number" })`).
 *
 * Without it every item comes back as a string and the value no longer equals
 * what was assigned, so the URL→signal sync overwrites the signal with strings.
 * Declared explicitly rather than guessed, so a "42" string item stays a string
 * unless the signal says otherwise.
 */
const castStringToItemType = (item, itemType) => {
  if (NUMBER_TYPE_SET.has(itemType)) {
    const numberValue = Number(item);
    return isNaN(numberValue) ? item : numberValue;
  }
  if (itemType === "boolean") {
    return item === "true" || item === "1" || item === "";
  }
  return item;
};

/**
 * The search pairs of a url, in order: `[name, rawValue]`, the name decoded and
 * the value as written ("" for a bare `?flag`).
 *
 * Read from the query as written rather than from urlObj.searchParams, which
 * decodes %2C to a comma: an array value could no longer tell the comma between
 * two items from the one inside an item (see readSearchValue).
 */
export const readSearchPairs = (urlObj) => {
  if (!urlObj.search) {
    return [];
  }
  return urlObj.search
    .slice(1) // Remove leading ?
    .split("&")
    .map((pair) => {
      const eqIndex = pair.indexOf("=");
      if (eqIndex === -1) {
        return [decodeSearchPart(pair), ""];
      }
      return [
        decodeSearchPart(pair.slice(0, eqIndex)),
        pair.slice(eqIndex + 1),
      ];
    });
};

/**
 * What a search value, as written in the url, is worth for the connection
 * declaring it: cast to the type of its signal, text without a connection.
 * undefined when it says nothing (a number left empty).
 *
 * Design choice: arrays are comma-separated (colors=red,blue,green) instead of
 * the standard repeated parameters (colors=red&colors=blue&colors=green) because:
 * 1. More human-readable URLs
 * 2. Shorter URL length
 * 3. Easier to copy/paste and manually edit
 */
export const readSearchValue = (rawValue, connection) => {
  const signalType = connection ? connection.type : null;
  if (signalType === "array") {
    // Handle array query parameters with proper comma encoding:
    // ?colors=red,blue,green → ["red", "blue", "green"]
    // ?colors=red,blue%2Cgreen → ["red", "blue,green"] (comma in value)
    // ?colors= → []
    // ?colors → []
    if (rawValue === "") {
      return [];
    }
    return rawValue
      .split(",")
      .map(decodeSearchPart)
      .filter((item) => item.trim() !== "")
      .map((item) => castStringToItemType(item, connection.itemType));
  }
  const decodedValue = decodeSearchPart(rawValue);
  if (NUMBER_TYPE_SET.has(signalType)) {
    // `?n` or `?n=` says no number (Number("") would read 0): the state
    // keeps its default.
    if (decodedValue === "") {
      return undefined;
    }
    const numberValue = Number(decodedValue);
    return isNaN(numberValue) ? decodedValue : numberValue;
  }
  if (signalType === "boolean") {
    // Handle boolean query parameters:
    // ?walk=true → true
    // ?walk=1 → true
    // ?walk → true (parameter present without value)
    // ?walk=false → false
    // ?walk=0 → false
    return (
      decodedValue === "true" || decodedValue === "1" || decodedValue === ""
    );
  }
  if (signalType === "date") {
    // Keep as "YYYY-MM-DD" string — canonical date form, no timezone conversion
    return decodedValue.slice(0, 10);
  }
  if (signalType === "datetime") {
    // Normalize to ISO string — canonical datetime form
    const d = new Date(decodedValue);
    return isNaN(d.getTime()) ? decodedValue : d.toISOString();
  }
  return decodedValue;
};

/**
 * Extract search parameters from URL
 */
const extractSearchParams = (urlObj, queryConnectionMap) => {
  const params = {};
  for (const [name, rawValue] of readSearchPairs(urlObj)) {
    const value = readSearchValue(rawValue, queryConnectionMap.get(name));
    if (value !== undefined) {
      params[name] = value;
    }
  }
  return params;
};
// A search key or value naming no text (see decodeUrlPart) is kept as written:
// a tracking param cut short must not keep the path from matching.
const decodeSearchPart = (part) => {
  return decodeUrlPart(part) ?? part;
};

/**
 * Build hierarchical query parameters from pattern hierarchy
 *
 * IMPORTANT: This function implements parameter inheritance - child routes inherit
 * query parameters from their ancestor routes. This is intentional behavior that
 * allows child routes to preserve context from parent routes.
 *
 * For example:
 * - Parent route: /map/?lon=123
 * - Child route: /map/isochrone?iso_lon=456
 * - Final URL: /map/isochrone?lon=123&iso_lon=456
 *
 * The child route inherits 'lon' from its parent, maintaining navigation context.
 * Only parameters that match their defaults (static or dynamic) are omitted.
 */
const buildHierarchicalQueryParams = (
  parsedPattern,
  params,
  originalPattern,
  patternObj,
) => {
  const queryParams = {};
  const processedParams = new Set();

  // Get pattern data for this pattern - use direct pattern object or null
  const patternData = patternObj;

  // Collect all ancestors by traversing parent chain - only if we have pattern data
  const ancestorPatterns = [];
  if (patternData) {
    let currentParent = patternData.parent;
    while (currentParent) {
      ancestorPatterns.unshift(currentParent); // Add to front for correct order
      // Move to next parent in the chain
      currentParent = currentParent.parent;
    }
  }

  debug(`Building params for ${originalPattern}`);
  debug(`parsedPattern:`, parsedPattern.original);
  debug(`params:`, params);
  if (DEBUG) {
    debug(
      `ancestorPatterns:`,
      ancestorPatterns.map((p) => p.urlPatternRaw),
    );
  }

  // Step 1: Add query parameters from ancestor patterns (oldest to newest)
  // This ensures ancestor parameters come first in their declaration order
  // ancestorPatterns is in correct order: root ancestor first, then immediate parent

  for (const ancestorPatternObj of ancestorPatterns) {
    for (const queryParam of ancestorPatternObj.parsedPattern.queryParams) {
      const paramName = queryParam.name;
      if (params[paramName] !== undefined && !processedParams.has(paramName)) {
        queryParams[paramName] = params[paramName];
        processedParams.add(paramName);

        debug(`Added ancestor param: ${paramName}=${params[paramName]}`);
      }
    }
  }

  // Step 2: Add query parameters from current pattern
  if (parsedPattern.queryParams) {
    if (DEBUG) {
      debug(
        `Processing current pattern query params:`,
        parsedPattern.queryParams.map((q) => q.name),
      );
    }

    for (const queryParam of parsedPattern.queryParams) {
      const paramName = queryParam.name;
      if (params[paramName] !== undefined && !processedParams.has(paramName)) {
        queryParams[paramName] = params[paramName];
        processedParams.add(paramName);

        debug(`Added current param: ${paramName}=${params[paramName]}`);
      }
    }
  }

  // Step 3: Add remaining parameters (extra params) alphabetically
  const extraParams = [];

  // Get all path parameter names to exclude them
  const pathParamNames = new Set(
    parsedPattern.segments.filter((s) => s.type === "param").map((s) => s.name),
  );

  for (const [key, value] of Object.entries(params)) {
    if (
      !pathParamNames.has(key) &&
      !processedParams.has(key) &&
      value !== undefined
    ) {
      extraParams.push([key, value]);
    }
  }

  // Sorted for consistent order, by code unit: a url reads the same whatever
  // the browser's language, and localeCompare would have it load its collation
  // data, a cost paid by whichever gesture first writes two params.
  extraParams.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  // Add sorted extra params
  for (const [key, value] of extraParams) {
    queryParams[key] = value;
  }

  return queryParams;
};

/**
 * Build a URL from a pattern and parameters
 */
const buildUrlFromPattern = (
  parsedPattern,
  params = {},
  originalPattern = null,
  patternObj = null,
) => {
  if (parsedPattern.segments.length === 0) {
    // Root route: its query in the order its params are declared, as for any
    // route — not in the order they were written.
    const queryParams = buildHierarchicalQueryParams(
      parsedPattern,
      params,
      originalPattern,
      patternObj,
    );
    const search = buildQueryString(queryParams);
    return `/${search ? `?${search}` : ""}`;
  }

  const segments = [];

  for (const patternSeg of parsedPattern.segments) {
    if (patternSeg.type === "literal") {
      segments.push(patternSeg.encodedValue);
    } else if (patternSeg.type === "param") {
      const value = params[patternSeg.name];

      // If value is provided, include it. null names no segment either: a
      // path holding "null" would read back as the text "null".
      if (value !== undefined && value !== null) {
        segments.push(encodeParamValue(value, false)); // Named parameters encode slashes
      } else if (!patternSeg.optional) {
        // For required parameters without values, keep the placeholder
        segments.push(`:${patternSeg.name}`);
      }
      // Optional parameters with undefined values are omitted
    }
  }

  let path = `/${segments.join("/")}`;

  // Handle trailing slash - only add if it serves a purpose
  if (parsedPattern.trailingSlash && !path.endsWith("/") && path !== "/") {
    // Only add trailing slash if the original pattern suggests there could be more content
    // For patterns like "/admin/:section/" where the slash is at the very end,
    // it's not needed in the generated URL if there are no more segments
    const lastSegment =
      parsedPattern.segments[parsedPattern.segments.length - 1];
    const hasMorePotentialContent =
      parsedPattern.wildcard || (lastSegment && lastSegment.type === "literal"); // Only add slash after literals, not parameters

    if (hasMorePotentialContent) {
      path += "/";
    }
  } else if (
    !parsedPattern.trailingSlash &&
    path.endsWith("/") &&
    path !== "/"
  ) {
    // Remove trailing slash for patterns without trailing slash
    path = path.slice(0, -1);
  }

  // Check if we'll have query parameters to decide on trailing slash removal
  const willHaveQueryParams =
    parsedPattern.queryParams.some((qp) => {
      const value = params[qp.name];
      return value !== undefined;
    }) ||
    Object.entries(params).some(([key, value]) => {
      const isPathParam = parsedPattern.segments.some(
        (s) => s.type === "param" && s.name === key,
      );
      const isQueryParam = parsedPattern.queryParams?.some(
        (qp) => qp.name === key,
      );
      return value !== undefined && !isPathParam && !isQueryParam;
    });

  // Remove trailing slash when we have query params for prettier URLs
  if (willHaveQueryParams && path.endsWith("/") && path !== "/") {
    path = path.slice(0, -1);
  }

  // Always remove trailing slash from simple paths (unless root) for cleaner URLs
  if (path.endsWith("/") && path !== "/" && !willHaveQueryParams) {
    path = path.slice(0, -1);
  }

  // Build query parameters respecting hierarchical order
  const queryParams = buildHierarchicalQueryParams(
    parsedPattern,
    params,
    originalPattern,
    patternObj,
  );

  const search = buildQueryString(queryParams);

  // No longer handle trailing slash inheritance here

  return path + (search ? `?${search}` : "");
};

/**
 * Whether childPattern stands below parentPattern: every segment of the parent
 * is a segment of the child, a param of the parent standing for any value.
 * What the parent says reaches the child — its search params, when it covers
 * the addresses below it (see coversAddressesBelow).
 *
 * A route at the root ("/", "") has no segment to compare, so it stands above
 * every other one. Which places belong together — the families the URL→state
 * sync reads to decide what leaving a page clears — is decided without it
 * (see Phase 2b of setupRoutePatterns): "/settings" and "/settings/:tab" are one
 * family, "/settings" and "/games/:gameId" two, whether a route at "/" exists
 * or not.
 *
 * E.g., "/admin/settings/:tab" is a child of "/admin/:section/"
 * Also, "/admin/?tab=something" is a child of "/admin/"
 */
const isChildPattern = (childPattern, parentPattern) => {
  if (!childPattern || !parentPattern) {
    return false;
  }

  // Split path and query parts
  const [childPath, childQuery] = childPattern.split("?");
  const [parentPath, parentQuery] = parentPattern.split("?");

  // Remove trailing slashes for path comparison
  const cleanChild = childPath.replace(/\/$/, "");
  const cleanParent = parentPath.replace(/\/$/, "");

  // CASE 1: Same path, child has query params, parent doesn't
  // E.g., "/admin/?tab=something" is child of "/admin/"
  if (cleanChild === cleanParent && childQuery && !parentQuery) {
    return true;
  }

  // CASE 2: Traditional path-based child relationship
  const childSegments = cleanChild.split("/").filter((s) => s);
  const parentSegments = cleanParent.split("/").filter((s) => s);

  // Child must have at least as many segments as parent (or more for specificity)
  if (childSegments.length < parentSegments.length) {
    return false;
  }

  let hasMoreSpecificSegment = false;

  // Check if all parent segments match child segments (allowing for parameters)
  for (let i = 0; i < parentSegments.length; i++) {
    const parentSeg = parentSegments[i];
    const childSeg = childSegments[i];

    if (parentSeg.startsWith(":")) {
      // Parent has parameter - child can have any value in that position
      // Child is more specific if it has a literal value for a parent parameter
      if (!childSeg.startsWith(":")) {
        hasMoreSpecificSegment = true;
      }
      continue;
    }

    // Parent has literal - child must match exactly
    if (parentSeg !== childSeg) {
      return false;
    }
  }

  // Child must be more specific (more segments OR more specific segments)
  return childSegments.length > parentSegments.length || hasMoreSpecificSegment;
};

/**
 * Register all patterns at once and build their relationships
 */
export const setupRoutePatterns = (routePatterns) => {
  const routePatternSet = new Set(); // Set of pattern objects
  // Phase 1: Fill pattern set
  for (const routePattern of routePatterns) {
    routePatternSet.add(routePattern);
  }
  const searchNamesDeclared = new Set();
  for (const routePattern of routePatternSet) {
    for (const name of routePattern.queryConnectionMap.keys()) {
      searchNamesDeclared.add(name);
    }
    routePattern.searchNamesDeclared = searchNamesDeclared;
  }
  // Phase 2: Determine parent-child relationships based on pattern analysis
  for (const routePattern of routePatternSet) {
    for (const otherRoutePattern of routePatternSet) {
      if (otherRoutePattern === routePattern) {
        continue;
      }
      if (
        !isChildPattern(
          routePattern.cleanPattern,
          otherRoutePattern.cleanPattern,
        )
      ) {
        continue;
      }
      const currentSegmentCount = routePattern.parent
        ? getPathSegmentCount(routePattern.parent.originalPattern)
        : 0;
      const otherSegmentCount = getPathSegmentCount(
        otherRoutePattern.originalPattern,
      );
      if (!routePattern.parent || otherSegmentCount > currentSegmentCount) {
        routePattern.parent = otherRoutePattern;
      }
      otherRoutePattern.descendants.push(routePattern);
    }
  }
  for (const routePattern of routePatternSet) {
    if (routePattern.parent) {
      routePattern.parent.directChildren.push(routePattern);
    }
  }
  // Phase 2b: Compute family roots. Two patterns are in the same family when
  // their parent chains meet — one is ancestor of the other, or they share a
  // common ancestor — below the root: a route at the root ("/" carrying the
  // search params of every page, "" the start page) stands above every other
  // only because it has no segment to compare, and says nothing about which
  // places belong together. Declaring one must not change what leaving a page
  // does to its params (see the URL→state sync in route.js). Each pattern has
  // a single parent, so that is exactly: same topmost ancestor short of the
  // root (familyRoot equality).
  for (const routePattern of routePatternSet) {
    let root = routePattern;
    while (
      root.parent &&
      getPathSegmentCount(root.parent.originalPattern) > 0
    ) {
      root = root.parent;
    }
    routePattern.familyRoot = root;
  }
  // Phase 3: Inherit the search param connections of the ancestors covering
  // the addresses below them (see coversAddressesBelow)
  for (const routePattern of routePatternSet) {
    let ancestorRoutePattern = routePattern.parent;
    while (ancestorRoutePattern) {
      if (!coversAddressesBelow(ancestorRoutePattern)) {
        ancestorRoutePattern = ancestorRoutePattern.parent;
        continue;
      }
      // For each ancestor's query connection, check if it should be inherited
      for (const [
        paramName,
        ancestorConnection,
      ] of ancestorRoutePattern.queryConnectionMap) {
        // Skip if descendant already has this parameter
        const ownConnection = routePattern.queryConnectionMap.get(paramName);
        if (ownConnection) {
          if (import.meta.dev) {
            warnSearchParamDeclaredTwice(
              paramName,
              ancestorRoutePattern,
              ancestorConnection,
              routePattern,
              ownConnection,
            );
          }
          continue;
        }

        // Check if child route is truly more specific than parent, or just using default values
        // If child has literal segments that match parent's parameter defaults, skip inheritance
        let shouldInherit = true;

        // Compare path segments to see if child is just parent with default values
        const childSegments = routePattern.pattern.segments;
        const parentSegments = ancestorRoutePattern.pattern.segments;

        for (
          let i = 0;
          i < Math.min(childSegments.length, parentSegments.length);
          i++
        ) {
          const childSeg = childSegments[i];
          const parentSeg = parentSegments[i];

          if (parentSeg.type === "param" && childSeg.type === "literal") {
            // Check if this literal value matches the parent parameter's default
            const parentConnection = ancestorRoutePattern.pathConnectionMap.get(
              parentSeg.name,
            );
            if (
              parentConnection &&
              parentConnection.getDefaultValue() === childSeg.value
            ) {
              // Child uses literal that matches parent's parameter default
              // This means they're essentially the same route, not parent-child
              shouldInherit = false;
              break;
            }
          }
        }

        if (shouldInherit) {
          // Create inherited connection
          const inheritedConnection = {
            ...ancestorConnection,
            inherited: true, // Mark as inherited for proper handling
          };
          routePattern.queryConnectionMap.set(paramName, inheritedConnection);
          routePattern.connections.push(inheritedConnection);

          debug(
            `[${routePattern.originalPattern}] Inherited search param "${paramName}" from ancestor [${ancestorRoutePattern.originalPattern}]`,
          );
        } else {
          debug(
            `[${routePattern.originalPattern}] Skipped inheriting "${paramName}" - child uses default values, not truly more specific`,
          );
        }
      }
      ancestorRoutePattern = ancestorRoutePattern.parent;
    }
  }
  // Phase 4: Precompute descendant path signals for each pattern (used by canReachLiteralValue)
  // Stored as a Map<segmentIndex, conn[]> for O(1) lookup by position.
  for (const routePattern of routePatternSet) {
    const descendantPathSignalsByIndex = new Map();
    const collectPathSignals = (patternObj) => {
      for (const conn of patternObj.connections) {
        if (conn.paramType === "path") {
          const paramSegment = patternObj.pattern.segments.find(
            (seg) => seg.type === "param" && seg.name === conn.paramName,
          );
          if (paramSegment) {
            const { index } = paramSegment;
            let conns = descendantPathSignalsByIndex.get(index);
            if (!conns) {
              conns = [];
              descendantPathSignalsByIndex.set(index, conns);
            }
            conns.push(conn);
          }
        }
      }
    };
    collectPathSignals(routePattern);
    for (const descendant of routePattern.descendants) {
      collectPathSignals(descendant);
    }
    routePattern.descendantPathSignals = descendantPathSignalsByIndex;
  }
  // Phase 4b: Flag path params whose values are ALSO declared as literal routes
  // ("/games/me/done" next to "/games/me/:section"). That declaration is the
  // only reliable statement that the param names pages rather than qualifying
  // one — read by shouldUseChildRoute to decide whether an ancestor url may
  // descend into it.
  for (const routePattern of routePatternSet) {
    for (const connection of routePattern.connections) {
      if (connection.paramType !== "path") {
        continue;
      }
      const paramSegment = routePattern.pattern.segments.find(
        (seg) => seg.type === "param" && seg.name === connection.paramName,
      );
      if (!paramSegment) {
        continue;
      }
      const { index } = paramSegment;
      for (const otherPattern of routePatternSet) {
        if (otherPattern === routePattern) {
          continue;
        }
        const otherSegments = otherPattern.pattern.segments;
        const otherSegment = otherSegments[index];
        if (!otherSegment || otherSegment.type !== "literal") {
          continue;
        }
        if (
          !sharesPathUpTo(routePattern.pattern.segments, otherSegments, index)
        ) {
          continue;
        }
        connection.namedByLiteralRoutes = true;
        break;
      }
    }
  }
  // Phase 4c: A default with an address of its own. "/me/:section" defaulting
  // to "players", beside "/me/players" and "/me": the default section has a
  // segment, and the bare address is another page. The param is then required,
  // and the address writes every value, the default included. Both routes must
  // be declared: with none at the bare address, that address is the default's
  // ("/admin" opens on "/admin/settings/:tab"); with no literal for the default,
  // the bare address IS the default section ("/games/me"). The literal route
  // must stop at that segment: "/me/players/history" is a page under the
  // default section, and says nothing about where the section itself stands.
  // The state keeps its default (getDefaultValue): what the signal holds while
  // another page of the family says nothing about it (see route.js).
  for (const routePattern of routePatternSet) {
    const { segments } = routePattern.pattern;
    for (const connection of routePattern.pathConnectionMap.values()) {
      const defaultValue = connection.getDefaultValue();
      if (defaultValue === undefined) {
        continue;
      }
      const paramSegment = segments.find(
        (seg) => seg.type === "param" && seg.name === connection.paramName,
      );
      if (!paramSegment) {
        continue;
      }
      const { index } = paramSegment;
      let defaultHasLiteral = false;
      let bareAddressTaken = false;
      for (const otherPattern of routePatternSet) {
        if (otherPattern === routePattern) {
          continue;
        }
        const otherSegments = otherPattern.pattern.segments;
        if (!sharesPathUpTo(segments, otherSegments, index)) {
          continue;
        }
        const otherSegment = otherSegments[index];
        if (otherSegment) {
          if (
            otherSegment.type === "literal" &&
            otherSegment.value === String(defaultValue) &&
            otherSegments.length === index + 1
          ) {
            defaultHasLiteral = true;
          }
          continue;
        }
        // a route covering the addresses below it is a frame around the
        // sections, not a page standing at the bare address
        if (!coversAddressesBelow(otherPattern)) {
          bareAddressTaken = true;
        }
      }
      if (!defaultHasLiteral || !bareAddressTaken) {
        continue;
      }
      paramSegment.optional = false;
      // Both answer for the address: the url build, the signal -> url sync,
      // and checkIfLiteralCanBeOptionalWithPatternObj ("/me" does not stand for
      // "/me/players" either)
      connection.isDefaultValue = (value) => value === undefined;
      connection.isCustomValue = (value) => value !== undefined;
    }
  }
  // Phase 5: Calculate depths for all patterns
  for (const routePattern of routePatternSet) {
    calculatePatternDepth(routePattern);
  }
  debug("Pattern registry updated");
};
// An ancestor covering a route still matches on its addresses, and reads its
// own signal there: a search param both declare with two signals opens the
// ancestor's layer along with the route's own sheet.
const searchParamsDeclaredTwiceWarned = new Set();
const warnSearchParamDeclaredTwice = (
  paramName,
  ancestorRoutePattern,
  ancestorConnection,
  routePattern,
  ownConnection,
) => {
  if (
    ownConnection.inherited ||
    ownConnection.signal === ancestorConnection.signal
  ) {
    // An inherited one is the closer ancestor's, warned about there.
    return;
  }
  const ancestorPattern = ancestorRoutePattern.originalPattern;
  const pattern = routePattern.originalPattern;
  const key = `${ancestorPattern} ${pattern} ${paramName}`;
  if (searchParamsDeclaredTwiceWarned.has(key)) {
    return;
  }
  searchParamsDeclaredTwiceWarned.add(key);
  console.warn(
    `[navi] "?${paramName}" is declared by "${ancestorPattern}" and by "${pattern}" with two signals: "${ancestorPattern}" matches on "${pattern}" too, so the address writes both. Rename one of them, or give both the same signal.`,
  );
};
// Whether two patterns spell the same path before `index`: the same literals,
// and a param wherever the other has one
const sharesPathUpTo = (segments, otherSegments, index) => {
  for (let i = 0; i < index; i++) {
    const seg = segments[i];
    const otherSeg = otherSegments[i];
    if (!otherSeg) {
      return false;
    }
    if (seg.type === "literal" && otherSeg.type === "literal") {
      if (seg.value !== otherSeg.value) {
        return false;
      }
    } else if (seg.type !== otherSeg.type) {
      return false;
    }
  }
  return true;
};
// Store the most specific parent (closest parent in hierarchy)
const getPathSegmentCount = (pattern) => {
  // Only count path segments, not query parameters
  const pathPart = pattern.split("?")[0];
  return pathPart.split("/").filter(Boolean).length;
};
const calculatePatternDepth = (patternObj) => {
  if (patternObj.depth !== 0) {
    return patternObj.depth; // Already calculated
  }

  if (!patternObj.parent) {
    patternObj.depth = 0;
    return 0;
  }

  const parentDepth = calculatePatternDepth(patternObj.parent);
  patternObj.depth = parentDepth + 1;
  return patternObj.depth;
};

export const resolveRouteUrl = (relativeUrl) => {
  if (relativeUrl[0] === "/") {
    // we remove the leading slash because we want to resolve against baseUrl which may
    // not be the root url
    relativeUrl = relativeUrl.slice(1);
  }

  // we don't use URL constructor on PURPOSE (in case the relativeUrl contains invalid url chars)
  // and we want to support use cases where people WANT to produce invalid urls (for example rawUrlPart with spaces)
  // because these urls will be handled by non standard clients (like a backend service allowing url like stuff)
  if (baseUrl.endsWith("/")) {
    return `${baseUrl}${relativeUrl}`;
  }
  return `${baseUrl}/${relativeUrl}`;
};
