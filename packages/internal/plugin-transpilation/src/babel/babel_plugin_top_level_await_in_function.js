/*
 * When top level await is not supported it is transformed by "transform-async-to-promises".
 * It is reliable for expressions ("await value") but not for control flow: "for await",
 * loops, conditions, try/catch, ...
 *
 * Top level statements using "await" within control flow are moved into an async function,
 * which leaves only an "await" at the top level:
 *
 * for await (const value of values) {}
 * ->
 * await (async () => {
 *   for await (const value of values) {}
 * })();
 */

export const babelPluginTopLevelAwaitInFunction = ({ types }) => {
  return {
    name: "top-level-await-in-function",
    visitor: {
      Program(programPath) {
        for (const statementPath of programPath.get("body")) {
          if (!isControlFlow(statementPath) || !containsAwait(statementPath)) {
            continue;
          }
          const varNames = replaceVarWithAssignment(statementPath, types);
          const asyncFunction = types.arrowFunctionExpression(
            [],
            types.blockStatement([statementPath.node]),
            true,
          );
          const nodes = [
            types.expressionStatement(
              types.awaitExpression(types.callExpression(asyncFunction, [])),
            ),
          ];
          if (varNames.length) {
            nodes.unshift(
              types.variableDeclaration(
                "var",
                varNames.map((name) =>
                  types.variableDeclarator(types.identifier(name)),
                ),
              ),
            );
          }
          statementPath.replaceWithMultiple(nodes);
        }
        programPath.scope.crawl();
      },
    },
  };
};

// "var" is visible outside the statement, it must not be scoped to the function
const replaceVarWithAssignment = (statementPath, types) => {
  const nameSet = new Set();
  statementPath.traverse({
    Function: (path) => {
      path.skip();
    },
    VariableDeclaration: (path) => {
      const { node } = path;
      if (node.kind !== "var") {
        return;
      }
      for (const name of Object.keys(types.getBindingIdentifiers(node))) {
        nameSet.add(name);
      }
      const isForLeft =
        path.key === "left" && path.parentPath.isForXStatement();
      if (isForLeft) {
        path.replaceWith(node.declarations[0].id);
        return;
      }
      const assignments = [];
      for (const { id, init } of node.declarations) {
        if (init) {
          assignments.push(types.assignmentExpression("=", id, init));
        }
      }
      if (assignments.length === 0) {
        path.remove();
        return;
      }
      const expression =
        assignments.length === 1
          ? assignments[0]
          : types.sequenceExpression(assignments);
      const isForInit = path.key === "init" && path.parentPath.isForStatement();
      path.replaceWith(
        isForInit ? expression : types.expressionStatement(expression),
      );
    },
  });
  return Array.from(nameSet);
};

const isControlFlow = (path) => {
  return (
    path.isLoop() ||
    path.isIfStatement() ||
    path.isTryStatement() ||
    path.isSwitchStatement() ||
    path.isLabeledStatement() ||
    path.isBlockStatement()
  );
};

const containsAwait = (path) => {
  if (path.isForOfStatement() && path.node.await) {
    return true;
  }
  let result = false;
  path.traverse({
    Function: (functionPath) => {
      functionPath.skip();
    },
    AwaitExpression: (awaitPath) => {
      result = true;
      awaitPath.stop();
    },
    ForOfStatement: (forOfPath) => {
      if (forOfPath.node.await) {
        result = true;
        forOfPath.stop();
      }
    },
  });
  return result;
};
