import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { contractDocs, ROOT, SECTIONS, sections } from "./behavior-docs";

const docs = contractDocs();
const name = (path: string) => relative(ROOT, path);

test("contracts state client-neutral current behavior; clients and history live elsewhere", () => {
  const errors: string[] = [];
  for (const doc of docs) {
    for (const { heading, body } of sections(doc.text)) {
      if (heading === "Client profiles") {
        for (const sub of body.matchAll(/^### (.+)$/gm)) {
          if (!SECTIONS.includes(sub[1]!.trim())) errors.push(`${name(doc.path)}: Client profiles subsection "${sub[1]}" must be one of ${SECTIONS.join(", ")}`);
        }
        continue;
      }
      body.split("\n").forEach((line) => {
        if (line.startsWith("|") || line.startsWith("#")) return;
        const client = /\b(TUI|[Ww]eb|[Pp]hones?|[Dd]esktop)\b/.exec(line);
        if (client) errors.push(`${name(doc.path)} (${heading}): "${client[0]}" belongs in Client profiles: ${line.slice(0, 100)}`);
        const history = /owner-(decided|requested|approved)|agent-selected|\b\d{4}-\d{2}-\d{2}\b|decisions\.md/i.exec(line);
        if (history) errors.push(`${name(doc.path)} (${heading}): "${history[0]}" is history; cite the decision with "Why: <ID>.": ${line.slice(0, 100)}`);
      });
    }
  }
  expect(errors).toEqual([]);
});

test("every contract and decision ID is defined once and every reference resolves", () => {
  const errors: string[] = [];
  const contracts = new Map<string, string>();
  const define = (id: string, where: string) => {
    if (contracts.has(id)) errors.push(`${id} defined in ${contracts.get(id)} and ${where}`);
    contracts.set(id, where);
  };
  for (const doc of docs) for (const match of doc.text.matchAll(/^\*\*([A-Z]{2,4}-\d+) /gm)) define(match[1]!, name(doc.path));
  const adaptations = readFileSync(join(ROOT, "platform-adaptations.md"), "utf8");
  for (const match of adaptations.matchAll(/^\| (PA-\d+) \|/gm)) define(match[1]!, "platform-adaptations.md");

  const decisions = new Set<string>();
  for (const file of readdirSync(join(ROOT, "decisions")).filter((file) => file.endsWith(".md") && file !== "README.md")) {
    for (const match of readFileSync(join(ROOT, "decisions", file), "utf8").matchAll(/^## ((?:ORI|DEC|OD)-\d+[a-z]?) /gm)) {
      if (decisions.has(match[1]!)) errors.push(`${match[1]} has two decision entries`);
      decisions.add(match[1]!);
    }
  }

  const prefixes = new Set([...contracts.keys()].map((id) => id.split("-")[0]!));
  const sources = [...docs.map((doc) => [name(doc.path), doc.text] as const), ["platform-adaptations.md", adaptations] as const];
  for (const [file, text] of sources) {
    for (const match of text.matchAll(/(?<![-\w])([A-Z]{2,4})-(\d+[a-z]?)\b/g)) {
      const id = `${match[1]}-${match[2]}`;
      if (["ORI", "DEC", "OD"].includes(match[1]!)) {
        if (!decisions.has(id)) errors.push(`${file}: ${id} has no entry in decisions/`);
      } else if (prefixes.has(match[1]!) && !contracts.has(id)) {
        errors.push(`${file}: ${id} is not defined`);
      }
    }
  }

  expect(errors).toEqual([]);
});
