import { createElement } from "preact";

/**
 * Creates a component that passes props through a chain of resolvers.
 * Each resolver is a component function rendered in sequence (hooks are allowed).
 * To pass through to the next resolver, call useNextResolver() and render the
 * returned Next component with the desired props.
 * To terminate the chain early (e.g. render a specialized component), render
 * directly without calling Next.
 *
 * The last entry in the array is the final/target component — it receives null
 * from useNextResolver() indicating it is terminal.
 *
 * Usage:
 *   const Button = createComponentResolver([ResolverA, ResolverB, ButtonTarget]);
 *   <Button {...props} />
 *
 * The component is the first step's runner itself: a wrapper rendering it
 * would be one more component per instance, for nothing.
 *
 * A chain step is one component: a runner, defined once per position, whose
 * render CALLS its resolver's body rather than rendering it as a child. The
 * body runs synchronously inside the runner's render — its hooks are the
 * runner's, at the same tree position on every render — and for exactly that
 * long, `useNextResolver()` answers with the runner after this one (null for
 * the last). Nothing is handed down through a context: a chain rendered by the
 * hundred (a list's rows) pays one component per step, not a provider and a
 * wrapper around each.
 *
 * A resolver that renders ANOTHER resolver — a type resolver picking the
 * component for `type="date"` — cannot render it as a JSX child: that child
 * would render later, outside any body, with no Next to read. It renders it
 * with `renderResolver(Resolver, props)`, which captures the Next of the body
 * it is called from and hands it to a runner made for that resolver — the
 * child continues the chain where its parent stood. Called anywhere else, or
 * a `useNextResolver()` reached outside a body, throws: the chain has no
 * silent answer to give there.
 *
 * A step that only concerns some props is given as `{ when, resolver }`:
 * `when(props)` says, from the props the step would receive and without hooks,
 * whether `resolver` has anything to do with them. When it has not, the step
 * is not there at all — the chain goes straight to the step after it. A button
 * with no route, no confirm and no href pays no component for any of them.
 * The body before the step decides it: the `<Next>` it returns has its type
 * moved past every step not concerned (see passUnconcernedSteps). A `<Next>`
 * rendered anywhere else (inside an element, handed to another component) and
 * a chain starting with such a step reach the step's gate instead, a component
 * of its own that decides the same way. Either way, a step coming or going is
 * a different component at that place: what follows it mounts again.
 */
export const createComponentResolver = (steps, { pure } = {}) => {
  const runners = [];
  const lastIndex = steps.length - 1;
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    const isLast = index === lastIndex;
    const conditional = typeof step !== "function";
    const Resolver = conditional ? step.resolver : step;
    const name = Resolver.displayName || Resolver.name;
    if (conditional && isLast) {
      throw new Error(
        `${name}: the last step of a chain is what it renders, it cannot depend on "when".`,
      );
    }
    function Runner(props) {
      return runResolverBody(
        this,
        Resolver,
        props,
        isLast ? null : runners[index + 1],
      );
    }
    Runner.displayName = name;
    if (!conditional) {
      runners.push(Runner);
      continue;
    }
    const { when } = step;
    const pick = (props) => (when(props) ? Runner : runners[index + 1]);
    // Hook-free: what it decides can change from one render to the next.
    function Gate(props) {
      return createElement(passUnconcernedSteps(Gate, props), props);
    }
    Gate.displayName = `when(${name})`;
    Gate[PICK_STEP] = pick;
    runners.push(Gate);
  }
  const FirstRunner = runners[0];
  if (!pure) {
    return FirstRunner;
  }
  // The chain does not run again for props that say the same thing. The
  // signals integration already promises this for any component that READS a
  // signal ("props all === the previous ones → no render", relied on across
  // list.jsx) — but a chain head reads none, so without this a parent
  // re-rendering walks every resolver of every instance to conclude nothing
  // changed. For a component rendered by the hundred (a list's items), that
  // walk IS the cost of the parent's render. What still updates through the
  // bail: context (Preact re-renders subscribers directly) and signals (their
  // own subscription) — which is every way navi hands data down other than
  // props.
  // A FUNCTION component assigning shouldComponentUpdate on its own instance
  // (the pattern preact/compat's memo uses), and deliberately not a class: a
  // ref given to a class component is attached to the class INSTANCE, while a
  // function component receives it as a plain prop — and the chain forwards
  // it to the element the caller was reaching for.
  function PureRenderComponent(props) {
    this.shouldComponentUpdate = pureShouldComponentUpdate;
    return createElement(passUnconcernedSteps(FirstRunner, props), props);
  }
  return PureRenderComponent;
};

export const useNextResolver = () => {
  if (currentNext === OUTSIDE_RESOLVER_BODY) {
    throw new Error(
      "useNextResolver() called outside a resolver body: a resolver rendered by another resolver is rendered with renderResolver(Resolver, props), not as a JSX child.",
    );
  }
  return currentNext;
};

export const renderResolver = (Resolver, props) => {
  if (currentNext === OUTSIDE_RESOLVER_BODY) {
    throw new Error(
      `renderResolver(${Resolver.displayName || Resolver.name}) called outside a resolver body: only a resolver can render another one.`,
    );
  }
  let SubRunner = subRunnerByResolver.get(Resolver);
  if (!SubRunner) {
    SubRunner = function (props) {
      const { [NEXT_PROP]: next, ...ownProps } = props;
      return runResolverBody(this, Resolver, ownProps, next);
    };
    SubRunner.displayName = Resolver.displayName || Resolver.name;
    subRunnerByResolver.set(Resolver, SubRunner);
  }
  return createElement(SubRunner, { ...props, [NEXT_PROP]: currentNext });
};

// What useNextResolver() answers: the runner after the one whose body is
// running, null for the last — and, outside any body, a value that is neither.
const OUTSIDE_RESOLVER_BODY = Symbol("outside_resolver_body");
let currentNext = OUTSIDE_RESOLVER_BODY;
const runResolverBody = (instance, Resolver, props, next) => {
  const nextBefore = currentNext;
  currentNext = next;
  let rendered;
  try {
    rendered = Resolver.call(instance, props);
  } finally {
    currentNext = nextBefore;
  }
  // The element is the body's own, made in this render and not rendered yet:
  // giving it the type of the step that will answer is the same as having
  // created it with that type.
  if (
    rendered !== null &&
    typeof rendered === "object" &&
    rendered.type?.[PICK_STEP]
  ) {
    rendered.type = passUnconcernedSteps(rendered.type, rendered.props);
  }
  return rendered;
};

// What a `{ when, resolver }` step decides about these props: its own runner,
// or the step after it, decided in turn when it is one too.
const PICK_STEP = Symbol("pick_step");
const passUnconcernedSteps = (type, props) => {
  let pick = type[PICK_STEP];
  while (pick) {
    type = pick(props);
    pick = type[PICK_STEP];
  }
  return type;
};

// One runner per resolver rendered through renderResolver, made on first use:
// the same component type on every render, so a resolver picked again is
// updated in place and another one picked is a remount, like any child.
const subRunnerByResolver = new WeakMap();
// Rides on the props of a sub-runner, stripped before the body sees them.
const NEXT_PROP = "navi-resolver-next";

function pureShouldComponentUpdate(nextProps) {
  return shallowDiffers(this.props, nextProps);
}

const shallowDiffers = (a, b) => {
  for (const key in a) {
    if (!(key in b)) {
      return true;
    }
  }
  for (const key in b) {
    if (a[key] !== b[key]) {
      return true;
    }
  }
  return false;
};
