/** Evidence for one mock factory; never span unrelated mock calls or comments. */
import * as t from "@babel/types";

import { getCalleeName, getStringLiteralValue } from "#core/babel-utils.ts";

function importsRealModule(
  value: t.Node | null | undefined,
  factory: t.ArrowFunctionExpression | t.FunctionExpression,
  runner: string,
  target: string
): boolean {
  const awaited = t.isAwaitExpression(value);
  const call = awaited ? value.argument : value;
  if (!t.isCallExpression(call)) return false;
  const first = factory.params[0];
  if (
    runner === "vi" &&
    awaited &&
    factory.async &&
    t.isIdentifier(first) &&
    t.isIdentifier(call.callee, { name: first.name })
  )
    return call.arguments.length === 0;
  if (
    !t.isMemberExpression(call.callee) ||
    !t.isIdentifier(call.callee.object, { name: runner })
  )
    return false;
  const method = getCalleeName(call.callee);
  return (
    ((runner === "jest" && method === "requireActual") ||
      (runner === "vi" && awaited && method === "importActual")) &&
    call.arguments.length === 1 &&
    getStringLiteralValue(call.arguments[0]) === target
  );
}

export function preservesMockExports(
  call: t.CallExpression,
  target: string
): boolean {
  const factory = call.arguments[1];
  if (
    (!t.isArrowFunctionExpression(factory) &&
      !t.isFunctionExpression(factory)) ||
    !t.isBlockStatement(factory.body) ||
    !t.isMemberExpression(call.callee) ||
    !t.isIdentifier(call.callee.object)
  )
    return false;
  const statements = factory.body.body;
  const final = statements.at(-1);
  if (!t.isReturnStatement(final) || !t.isObjectExpression(final.argument))
    return false;
  const actualNames = new Set<string>();
  // A straight-line local const binding must be initialized from the actual
  // module before its own factory returns an object spreading that binding.
  for (const statement of statements.slice(0, -1)) {
    if (!t.isVariableDeclaration(statement)) return false;
    if (statement.kind !== "const") continue;
    for (const declaration of statement.declarations) {
      if (
        t.isIdentifier(declaration.id) &&
        importsRealModule(
          declaration.init,
          factory,
          call.callee.object.name,
          target
        )
      )
        actualNames.add(declaration.id.name);
    }
  }
  return final.argument.properties.some(
    (property) =>
      t.isSpreadElement(property) &&
      t.isIdentifier(property.argument) &&
      actualNames.has(property.argument.name)
  );
}
