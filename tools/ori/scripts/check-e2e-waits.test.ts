import { test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import ts from "typescript";

test("E2E waits observe outcomes and search input waits for its editor", async () => {
  const errors: string[] = [];
  const actions = ts.createSourceFile("actions.ts", await readFile(join(import.meta.dir, "../src/tui/lib/actions.ts"), "utf8"), ts.ScriptTarget.Latest, true);
  const commandLabels = new Set<string>();
  function collectLabels(node: ts.Node) {
    if (ts.isPropertyAssignment(node) && node.name.getText(actions) === "label"
      && ts.isArrowFunction(node.initializer) && ts.isStringLiteral(node.initializer.body)) {
      commandLabels.add(node.initializer.body.text);
    }
    ts.forEachChild(node, collectLabels);
  }
  collectLabels(actions);
  for await (const file of new Bun.Glob("src/tui/journeys/*.{ts,tsx}").scan(join(import.meta.dir, ".."))) {
    const source = ts.createSourceFile(file, await readFile(join(import.meta.dir, "..", file), "utf8"), ts.ScriptTarget.Latest, true);
    const lines = source.text.split("\n");
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const location = `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
        if (ts.isIdentifier(node.expression) && node.expression.text === "send" && node.arguments.length > 2) {
          const key = node.arguments[1];
          if (key && ts.isStringLiteral(key) && key.text === "/") {
            errors.push(`${location}: use searchVisibleList or focusTuiRow; wait for the search editor before typing.`);
          }
        }
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "waitForText") {
          const argument = node.arguments[0];
          const text = argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))
            ? argument.text : argument && ts.isTemplateExpression(argument) ? argument.head.text : "";
          if ((argument && ts.isIdentifier(argument) && argument.text === "visibleOption") || commandLabels.has(text)) {
            errors.push(`${location}: a visible option can belong to the unfiltered picker; use waitForPickerOption to observe the full query and selected option together.`);
          }
          const prefix = /^(Opened|Expanded|Collapsed|Renamed|Copied|Pasted|Moved|Removed|Removing|Reordered|Selected|Undo|Created|Deleted|Completed|Scheduled|Cleared)\b/.exec(text)?.[1];
          const previousLine = lines[source.getLineAndCharacterOfPosition(node.getStart(source)).line - 1] ?? "";
          const statusContract = /^\s*\/\/ Status-message contract: \S/.test(previousLine);
          if (prefix && !statusContract) {
            errors.push(`${location}: transient ${prefix} status wait; use screen.waitUntil on the resulting screen, route, clipboard, or filesystem state. For a journey testing the message itself, add a preceding 'Status-message contract: <behavior being verified>' comment.`);
          }
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  if (errors.length) throw new Error(errors.join("\n"));
});

test("web journeys use the worker server fixture", async () => {
  const errors: string[] = [];
  for await (const file of new Bun.Glob("src/web/e2e/*.e2e.ts").scan(join(import.meta.dir, ".."))) {
    const source = ts.createSourceFile(file, await readFile(join(import.meta.dir, "..", file), "utf8"), ts.ScriptTarget.Latest, true);
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node)) continue;
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)
        && bindings.elements.some((element) => (element.propertyName ?? element.name).text === "test")
        && (!ts.isStringLiteral(node.moduleSpecifier) || node.moduleSpecifier.text !== "./fixtures")) {
        errors.push(`${file}: import test from ./fixtures so each worker gets its own server and sample workspace.`);
      }
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
});
