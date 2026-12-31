/** Recognize only exact, executed error-boundary expectations. */
import * as t from "@babel/types";

import { getCalleeName } from "#core/babel-utils.ts";

function exactErrorFields(node: t.Node | undefined): boolean {
  if (!t.isObjectExpression(node) || !node.properties.length) return false;
  const keys = new Set<string>();
  return node.properties.every((property) => {
    if (!t.isObjectProperty(property) || property.computed) return false;
    const key = t.isIdentifier(property.key)
      ? property.key.name
      : t.isStringLiteral(property.key)
        ? property.key.value
        : "";
    if (
      !["message", "digest"].includes(key) ||
      keys.has(key) ||
      !t.isStringLiteral(property.value) ||
      !property.value.value.length
    )
      return false;
    keys.add(key);
    return true;
  });
}

export function isExactRejectionAssertion(
  node: t.CallExpression,
  awaitedOrReturned: boolean
): boolean {
  if (!t.isMemberExpression(node.callee) || node.arguments.length !== 1)
    return false;
  const { object } = node.callee;
  const matcherName = getCalleeName(node.callee);
  if (
    matcherName === "toMatchObject" &&
    awaitedOrReturned &&
    t.isMemberExpression(object) &&
    getCalleeName(object) === "rejects" &&
    t.isCallExpression(object.object) &&
    t.isIdentifier(object.object.callee, { name: "expect" }) &&
    t.isCallExpression(object.object.arguments[0])
  ) {
    return exactErrorFields(node.arguments[0]);
  }
  if (
    matcherName !== "toThrow" ||
    !t.isCallExpression(object) ||
    !t.isIdentifier(object.callee, { name: "expect" })
  )
    return false;
  const subject = object.arguments[0];
  const matcher = node.arguments[0];
  return Boolean(
    (t.isArrowFunctionExpression(subject) || t.isFunctionExpression(subject)) &&
    !subject.async &&
    t.isCallExpression(matcher) &&
    t.isMemberExpression(matcher.callee) &&
    t.isIdentifier(matcher.callee.object, { name: "expect" }) &&
    getCalleeName(matcher.callee) === "objectContaining" &&
    matcher.arguments.length === 1 &&
    exactErrorFields(matcher.arguments[0])
  );
}
