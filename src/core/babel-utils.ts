import * as t from "@babel/types";

/** TypeScript type imports are erased; only value imports can be boundaries. */
export function isRuntimeImportSpecifier(
  specifier: t.ImportDeclaration["specifiers"][number]
): boolean {
  return (
    !t.isImportSpecifier(specifier) ||
    (specifier.importKind !== "type" && specifier.importKind !== "typeof")
  );
}

export function isRuntimeImportDeclaration(
  node: t.Node
): node is t.ImportDeclaration {
  return (
    t.isImportDeclaration(node) &&
    node.importKind !== "type" &&
    node.importKind !== "typeof" &&
    (node.specifiers.length === 0 ||
      node.specifiers.some(isRuntimeImportSpecifier))
  );
}

export function walkBabelAst(
  node: t.Node | null | undefined,
  visit: (node: t.Node) => void
): void {
  if (!node) {
    return;
  }

  visit(node);

  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (entry && typeof entry === "object" && "type" in entry) {
          walkBabelAst(entry as t.Node, visit);
        }
      }
      continue;
    }

    if (value && typeof value === "object" && "type" in value) {
      walkBabelAst(value as t.Node, visit);
    }
  }
}

export function getStringLiteralValue(
  node?: t.Node | t.PrivateName | null
): string | null {
  if (!node) {
    return null;
  }

  if (t.isStringLiteral(node)) {
    return node.value;
  }

  if (t.isTemplateLiteral(node) && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }

  return null;
}

export function getJsxName(
  name: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName
): string | null {
  if (t.isJSXIdentifier(name)) {
    return name.name;
  }

  return null;
}

export function getCalleeName(node?: t.Node | null): string | undefined {
  if (!node) {
    return undefined;
  }

  if (t.isIdentifier(node)) {
    return node.name;
  }

  if (
    t.isMemberExpression(node) &&
    !node.computed &&
    t.isIdentifier(node.property)
  ) {
    return node.property.name;
  }

  return undefined;
}

export function getExpectMatcher(
  node: t.CallExpression
): {
  name: string;
  negated: boolean;
  subject: t.CallExpression["arguments"][number] | undefined;
} | null {
  const callee = node.callee;
  if (!t.isMemberExpression(callee)) return null;
  const matcherName =
    !callee.computed && t.isIdentifier(callee.property)
      ? callee.property.name
      : t.isStringLiteral(callee.property)
        ? callee.property.value
        : null;
  let object = callee.object;
  let negated = false;
  while (t.isMemberExpression(object)) {
    const property = object.computed
      ? getStringLiteralValue(object.property)
      : getCalleeName(object);
    negated ||= property === "not";
    object = object.object;
  }
  return matcherName &&
    t.isCallExpression(object) &&
    t.isIdentifier(object.callee, { name: "expect" })
    ? { name: matcherName, negated, subject: object.arguments[0] }
    : null;
}

export function getExpectMatcherName(node: t.CallExpression): string | null {
  return getExpectMatcher(node)?.name ?? null;
}

export function getObjectPropertyNames(
  node: t.ObjectExpression | null | undefined
): string[] {
  if (!node) {
    return [];
  }

  const names = new Set<string>();
  for (const property of node.properties) {
    if (t.isObjectProperty(property)) {
      if (t.isIdentifier(property.key)) {
        names.add(property.key.name);
      } else if (t.isStringLiteral(property.key)) {
        names.add(property.key.value);
      }
      continue;
    }

    if (t.isObjectMethod(property) && t.isIdentifier(property.key)) {
      names.add(property.key.name);
    }
  }

  return [...names].sort();
}
