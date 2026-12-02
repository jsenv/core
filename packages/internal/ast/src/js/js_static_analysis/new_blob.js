import { extractContentInfo, findPropertyNodeByName } from "./helpers.js";

export const isNewBlobCall = (node) => {
  return (
    node.type === "NewExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "Blob"
  );
};
export const analyzeNewBlobCall = (
  node,
  { onInlineContent, readInlinedFromUrl },
) => {
  const [firstArg, secondArg] = node.arguments;
  if (!firstArg) {
    return;
  }
  if (!secondArg) {
    return;
  }
  if (firstArg.type !== "ArrayExpression") {
    return;
  }
  if (firstArg.elements.length !== 1) {
    return;
  }
  const typePropertyNode = findPropertyNodeByName(secondArg, "type");
  if (!typePropertyNode) {
    return;
  }
  // a static string in either form: a minifier may write "text/css" as `text/css`
  const typeInfo = extractContentInfo(typePropertyNode.value);
  if (!typeInfo) {
    return;
  }
  const nodeHoldingContent = firstArg.elements[0];
  const contentType = typeInfo.content;
  const contentInfo = extractContentInfo(nodeHoldingContent);
  if (contentInfo) {
    onInlineContent({
      type: "new_blob_first_arg",
      contentType,
      inlinedFromUrl: readInlinedFromUrl(node),
      start: nodeHoldingContent.start,
      end: nodeHoldingContent.end,
      line: nodeHoldingContent.loc.start.line,
      column: nodeHoldingContent.loc.start.column,
      lineEnd: nodeHoldingContent.loc.end.line,
      columnEnd: nodeHoldingContent.loc.end.column,
      nodeType: contentInfo.nodeType,
      quote: contentInfo.quote,
      content: contentInfo.content,
      astInfo: { node: nodeHoldingContent },
    });
  }
};
