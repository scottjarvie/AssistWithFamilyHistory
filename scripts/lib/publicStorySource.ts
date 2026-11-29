import assert from "node:assert/strict";
import ts from "typescript";
import { unwrapExpression, type MatchedDeclaration } from "./sourceGuards";

export function checkPublicStoryHandler(
  declaration: MatchedDeclaration,
  storyVariable: "story" | "candidate",
): string[] {
  const { file, initializer, name } = declaration;
  const query = initializer && unwrapExpression(initializer);
  const config = query && ts.isCallExpression(query) && query.arguments[0];
  assert.ok(config && ts.isObjectLiteralExpression(config), name + " must declare a query");
  const handler = config.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) && property.name.getText(file.sourceFile) === "handler",
  );
  const handlerFunction = handler && unwrapExpression(handler.initializer);
  assert.ok(
    handlerFunction && (ts.isArrowFunction(handlerFunction) || ts.isFunctionExpression(handlerFunction))
      && ts.isBlock(handlerFunction.body),
    name + " must have an inspectable query handler body",
  );
  const body = handlerFunction.body;

  const bundleCalls: ts.CallExpression[] = [];
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === "buildPublicStoryBundle") {
      bundleCalls.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  assert.equal(bundleCalls.length, 1, name + " must call buildPublicStoryBundle exactly once");

  const callParent = bundleCalls[0].parent;
  const bundleStatement = ts.isVariableDeclaration(callParent)
    && ts.isVariableDeclarationList(callParent.parent)
    ? callParent.parent.parent
    : callParent;
  assert.ok(
    (ts.isReturnStatement(bundleStatement) || ts.isVariableStatement(bundleStatement))
      && bundleStatement.parent === body,
    name + " must build the public bundle directly in the query handler",
  );
  const bundleStart = bundleStatement.getStart(file.sourceFile);
  const refusals = body.statements.filter((statement): statement is ts.IfStatement =>
    statement.end <= bundleStart && ts.isIfStatement(statement)
    && ts.isReturnStatement(statement.thenStatement)
    && statement.thenStatement.expression?.kind === ts.SyntaxKind.NullKeyword,
  );
  function rejects(predicate: (expression: ts.Expression) => boolean): boolean {
    function matches(condition: ts.Expression): boolean {
      const expression = unwrapExpression(condition);
      if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
        return matches(expression.left) || matches(expression.right);
      }
      return predicate(expression);
    }
    return refusals.some(({ expression }) => matches(expression));
  }

  const failures: string[] = [];
  if (!rejects((expression) =>
    ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
      && expression.left.getText(file.sourceFile) === storyVariable + ".status"
      && ts.isStringLiteral(expression.right) && expression.right.text === "published",
  )) {
    failures.push(name + " must reject non-published stories before building a public bundle");
  }
  if (!rejects((expression) => expression.getText(file.sourceFile) === "person.living")) {
    failures.push(name + " must reject living subjects before building a public bundle");
  }
  return failures;
}
