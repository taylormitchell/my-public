import { parse, postprocess, preprocess } from "micromark";
import { posix, sep } from "node:path";
import { headingLinkUri, isLinkFilePath, linkFileUri, parseLinkFile } from "./link";
import { commentDirectoryPath, isCommentPath, isDirectoryMetadataPath, metadataDirectoryPath } from "../shared/storage-paths";
import { hasQuerySource } from "../shared/directory";

export type OriReferenceKind =
  | "markdown-link"
  | "markdown-definition"
  | "wiki-link"
  | "wiki-embed"
  | "query-path"
  | "query-directory"
  | "query-linked-from"
  | "query-result-order"
  | "ori-heading-link"
  | "symlink";

export interface OriReferenceOccurrence {
  kind: OriReferenceKind;
  rawTarget: string;
  targetPath: string | null;
  start: number;
  end: number;
}

const CODE_TYPES = new Set(["codeText", "codeFenced", "codeIndented"]);

export function parseMarkdownReferences(
  sourcePath: string,
  source: string,
): OriReferenceOccurrence[] {
  const bodyStart = markdownBodyStart(source);
  const body = source.slice(bodyStart);
  const references: OriReferenceOccurrence[] = [];
  if (isDirectoryMetadataPath(sourcePath)) {
    references.push(...scanMetadataReferences(source), ...scanTitleReferences(sourcePath, source));
    return references.sort((left, right) => left.start - right.start);
  }

  const events = mayHoldLinks(body)
    ? postprocess(parse().document().write(preprocess()(body, undefined, true)))
    : [];
  const excluded: Array<{ start: number; end: number }> = [];

  for (const [event, token] of events) {
    if (event !== "enter") continue;
    if (CODE_TYPES.has(token.type)) {
      excluded.push({
        start: bodyStart + token.start.offset,
        end: bodyStart + token.end.offset,
      });
      continue;
    }
    if (
      token.type !== "resourceDestinationString" &&
      token.type !== "definitionDestinationString"
    ) {
      continue;
    }
    const start = bodyStart + token.start.offset;
    const end = bodyStart + token.end.offset;
    const rawTarget = source.slice(start, end);
    references.push({
      kind:
        token.type === "definitionDestinationString"
          ? "markdown-definition"
          : "markdown-link",
      rawTarget,
      targetPath: resolveMarkdownTarget(sourcePath, rawTarget),
      start,
      end,
    });
  }

  references.push(...scanWikiLinks(sourcePath, source, bodyStart, excluded));
  return references.sort((left, right) => left.start - right.start);
}

/**
 * Parsing is most of the cost of indexing, and most bodies hold no link. Only
 * an inline link (`](`), a definition (`]:`) or a wiki link (`[[`) produces a
 * reference, and each needs those characters side by side in the source.
 */
function mayHoldLinks(body: string): boolean {
  return body.includes("](") || body.includes("]:") || body.includes("[[");
}

export function renderMovedReference(
  reference: OriReferenceOccurrence,
  oldSourcePath: string,
  newSourcePath: string,
  newTargetPath: string,
): string {
  if (reference.kind === "symlink") {
    throw new Error("Symlink references are rendered by the reference index");
  }
  if (reference.kind === "ori-heading-link") {
    const parsed = parseLinkFile(reference.rawTarget);
    if (parsed?.target?.kind !== "ori-heading") return reference.rawTarget;
    const newline = reference.rawTarget.endsWith("\n") ? "\n" : "";
    return headingLinkUri({
      directoryPath: isCommentPath(newTargetPath)
        ? commentDirectoryPath(newTargetPath)
        : posix.dirname(newTargetPath) === "."
          ? ""
          : posix.dirname(newTargetPath),
      entryPath: newTargetPath,
    }) + newline;
  }
  if (reference.kind === "wiki-link" || reference.kind === "wiki-embed") {
    const suffix = wikiSuffix(reference.rawTarget);
    return `${newTargetPath}${suffix}`;
  }
  if (
    reference.kind === "query-path" ||
    reference.kind === "query-directory" ||
    reference.kind === "query-linked-from" ||
    reference.kind === "query-result-order"
  ) {
    return isDirectoryMetadataPath(oldSourcePath)
      ? escapeJsonStringFragment(reference.kind === "query-result-order" ? `/${newTargetPath}` : newTargetPath)
      : newTargetPath;
  }

  const { path, suffix } = splitDestination(reference.rawTarget);
  const decoded = decodeMarkdownPath(path);
  const rooted = decoded.startsWith("/");
  const explicitDot = decoded.startsWith("./");
  const trailingSlash = decoded.endsWith("/");
  let rendered = rooted
    ? `/${newTargetPath}`
    : posix.relative(posix.dirname(newSourcePath), newTargetPath) || ".";
  if (!rooted && explicitDot && !rendered.startsWith(".")) rendered = `./${rendered}`;
  if (trailingSlash && !rendered.endsWith("/")) rendered += "/";
  return `${encodeMarkdownPath(rendered)}${suffix}`;
}

function escapeJsonStringFragment(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

/** The links in a todo's title, which moves rewrite as they do in a file; Markdown links count when they start at the workspace root. */
function scanTitleReferences(sourcePath: string, source: string): OriReferenceOccurrence[] {
  const property = /"title"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(source);
  if (!property || !property[1]!.includes("[")) return [];
  const start = property.index + property[0].indexOf(property[1]!, property[0].indexOf(":"));
  return parseMarkdownReferences(posix.join(metadataDirectoryPath(sourcePath), "title.md"), property[1]!)
    .filter((reference) => reference.kind === "wiki-link" || (reference.kind === "markdown-link" && reference.rawTarget.startsWith("/")))
    .map((reference) => ({ ...reference, start: start + reference.start, end: start + reference.end }));
}

function scanMetadataReferences(
  source: string,
): OriReferenceOccurrence[] {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return [];
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const entries = Object.entries(value);
  if (!hasQuerySource({ entryKind: "directory", frontmatter: Object.fromEntries(entries) })) return [];
  const resultOrder = entries.find(([key]) => key === "order")?.[1];
  const references: OriReferenceOccurrence[] = [];
  if (Array.isArray(resultOrder)) {
    const property = /"order"\s*:\s*\[/g.exec(source);
    if (property) {
      const start = property.index + property[0].length;
      const arrayEnd = jsonArrayEnd(source, start - 1);
      if (arrayEnd !== -1) {
        const stringPattern = /"(?:\\.|[^"\\])*"/g;
        stringPattern.lastIndex = start;
        let match: RegExpExecArray | null;
        let resultIndex = 0;
        while ((match = stringPattern.exec(source)) && match.index < arrayEnd) {
          const raw = match[0]!;
          const end = match.index + raw.length;
          const valueAt = resultOrder[resultIndex];
          resultIndex += 1;
          if (typeof valueAt === "string" && valueAt.startsWith("/") && validWorkspacePath(valueAt.slice(1))) {
            references.push({
              kind: "query-result-order",
              rawTarget: valueAt,
              targetPath: valueAt.slice(1),
              start: match.index + 1,
              end: end - 1,
            });
          }
        }
      }
    }
  }
  const query = entries.find(([key]) => key === "query")?.[1];
  if (typeof query === "string") {
    const property = /"query"\s*:\s*("(?:\\.|[^"\\])*")/.exec(source);
    if (property) {
      const queryStart = property.index + property[0].indexOf(property[1]!) + 1;
      for (const token of query.matchAll(/(?:^|\s)-?(path|directory|linked-from):([^\s"']+)/g)) {
        const target = token[2]!;
        if (!validWorkspacePath(target)) continue;
        const start = queryStart + token.index + token[0].lastIndexOf(target);
        references.push({
          kind:
            token[1] === "path"
              ? "query-path"
              : token[1] === "directory"
                ? "query-directory"
                : "query-linked-from",
          rawTarget: target,
          targetPath: target,
          start,
          end: start + target.length,
        });
      }
    }
  }
  return references;
}

function jsonArrayEnd(source: string, openingBracket: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = openingBracket; index < source.length; index += 1) {
    const character = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** The text format of a file that can hold workspace references; symlinks are references too. */
export function referenceSourceFormat(path: string): "markdown" | "link" | null {
  if (path.endsWith(".md") || isDirectoryMetadataPath(path)) return "markdown";
  return isLinkFilePath(path) ? "link" : null;
}

export function parseHeadingLinkReference(
  source: string,
): OriReferenceOccurrence[] {
  const line = linkFileUri(source);
  const parsed = line && parseLinkFile(line.uri);
  if (parsed?.target?.kind !== "ori-heading") return [];
  return [{
    kind: "ori-heading-link",
    rawTarget: line!.uri,
    targetPath: parsed.target.entryPath,
    start: line!.start,
    end: line!.end,
  }];
}

export function resolveMarkdownTarget(
  sourcePath: string,
  rawTarget: string,
): string | null {
  const { path } = splitDestination(rawTarget);
  const decoded = decodeMarkdownPath(path).trim();
  if (
    !decoded ||
    decoded.startsWith("#") ||
    decoded.startsWith("//") ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded)
  ) {
    return null;
  }
  const normalized = decoded.startsWith("/")
    ? posix.normalize(decoded.slice(1))
    : posix.normalize(posix.join(posix.dirname(sourcePath), decoded));
  return validWorkspacePath(normalized) ? normalized.replace(/\/$/, "") : null;
}

function scanWikiLinks(
  sourcePath: string,
  source: string,
  bodyStart: number,
  excluded: Array<{ start: number; end: number }>,
): OriReferenceOccurrence[] {
  const references: OriReferenceOccurrence[] = [];
  let excludedIndex = 0;
  for (let offset = bodyStart; offset < source.length - 1; offset += 1) {
    while (excluded[excludedIndex] && offset >= excluded[excludedIndex]!.end) {
      excludedIndex += 1;
    }
    const interval = excluded[excludedIndex];
    if (interval && offset >= interval.start && offset < interval.end) {
      offset = interval.end - 1;
      continue;
    }
    if (source[offset] !== "[" || source[offset + 1] !== "[") continue;
    if (isEscaped(source, offset)) continue;
    const close = findWikiClose(source, offset + 2);
    if (close === -1) continue;
    const rawBody = source.slice(offset + 2, close);
    const alias = findUnescaped(rawBody, "|");
    const target = alias === -1 ? rawBody : rawBody.slice(0, alias);
    const fragment = findUnescaped(target, "#");
    const path = (fragment === -1 ? target : target.slice(0, fragment)).trim();
    if (path && validWorkspacePath(path)) {
      const leadingWhitespace = target.length - target.trimStart().length;
      const start = offset + 2 + leadingWhitespace;
      references.push({
        kind: source[offset - 1] === "!" ? "wiki-embed" : "wiki-link",
        rawTarget: target.trim(),
        targetPath: path,
        start,
        end: start + target.trim().length,
      });
    }
    offset = close + 1;
  }
  return references;
}

function markdownBodyStart(source: string): number {
  const bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (!source.startsWith("---\n", bom) && !source.startsWith("---\r\n", bom)) {
    return 0;
  }
  const delimiterEnd = source.indexOf("\n", bom) + 1;
  const close = /^(?:---|\.\.\.)\r?$/gm;
  close.lastIndex = delimiterEnd;
  const match = close.exec(source);
  if (!match) return 0;
  const lineEnd = source.indexOf("\n", match.index);
  return lineEnd === -1 ? source.length : lineEnd + 1;
}

function splitDestination(rawTarget: string): { path: string; suffix: string } {
  for (let index = 0; index < rawTarget.length; index += 1) {
    if ((rawTarget[index] === "#" || rawTarget[index] === "?") && !isEscaped(rawTarget, index)) {
      return { path: rawTarget.slice(0, index), suffix: rawTarget.slice(index) };
    }
  }
  return { path: rawTarget, suffix: "" };
}

function wikiSuffix(rawTarget: string): string {
  const fragment = findUnescaped(rawTarget, "#");
  return fragment === -1 ? "" : rawTarget.slice(fragment);
}

function decodeMarkdownPath(value: string): string {
  const unescaped = value.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
  try {
    return decodeURIComponent(unescaped);
  } catch {
    return unescaped;
  }
}

function encodeMarkdownPath(value: string): string {
  return value
    .split("/")
    .map((segment) => encodeURIComponent(segment).replace(/%2E/gi, "."))
    .join("/");
}

function validWorkspacePath(value: string): boolean {
  if (!value || value.startsWith("/") || (sep === "\\" && value.includes("\\")) || value.includes("\0")) {
    return false;
  }
  const normalized = posix.normalize(value);
  return normalized === value.replace(/\/$/, "") && normalized !== ".." && !normalized.startsWith("../");
}

function findWikiClose(source: string, start: number): number {
  for (let offset = start; offset < source.length - 1; offset += 1) {
    if (source[offset] === "\n" || source[offset] === "\r") return -1;
    if (
      source[offset] === "]" &&
      source[offset + 1] === "]" &&
      !isEscaped(source, offset)
    ) {
      return offset;
    }
  }
  return -1;
}

function findUnescaped(value: string, character: string): number {
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === character && !isEscaped(value, index)) return index;
  }
  return -1;
}

function isEscaped(value: string, index: number): boolean {
  let slashes = 0;
  for (let offset = index - 1; offset >= 0 && value[offset] === "\\"; offset -= 1) {
    slashes += 1;
  }
  return slashes % 2 === 1;
}

export interface OriPathMapping {
  oldPath: string;
  newPath: string;
}

export function rewriteTextSource(
  sourcePath: string,
  newSourcePath: string,
  format: "markdown" | "link",
  content: string,
  mappings: OriPathMapping[],
): { content: string; dependencies: OriPathMapping[]; referenceCount: number } {
  const references = format === "link"
    ? parseHeadingLinkReference(content)
    : parseMarkdownReferences(sourcePath, content);
  const replacements: Array<{ start: number; end: number; value: string }> = [];
  const dependencies: OriPathMapping[] = [];
  for (const reference of references) {
    if (!reference.targetPath) continue;
    const newTargetPath = mapPath(reference.targetPath, mappings);
    const sourceMoved = newSourcePath !== sourcePath;
    const targetMoved = newTargetPath !== reference.targetPath;
    const relativeReference =
      reference.kind === "markdown-link" ||
      reference.kind === "markdown-definition";
    if (!targetMoved && !(sourceMoved && relativeReference)) continue;
    const value = renderMovedReference(reference, sourcePath, newSourcePath, newTargetPath);
    if (value === content.slice(reference.start, reference.end)) continue;
    replacements.push({ start: reference.start, end: reference.end, value });
    if (sourceMoved) dependencies.push(...mappingsForPath(sourcePath, mappings));
    if (targetMoved) dependencies.push(...mappingsForPath(reference.targetPath, mappings));
  }
  return {
    content: applyReplacements(content, replacements),
    dependencies: uniqueMappings(dependencies),
    referenceCount: replacements.length,
  };
}

function mapPath(path: string, mappings: OriPathMapping[]): string {
  const mapping = mappings.find((candidate) => pathIsWithin(path, candidate.oldPath));
  if (!mapping) return path;
  return path === mapping.oldPath
    ? mapping.newPath
    : `${mapping.newPath}${path.slice(mapping.oldPath.length)}`;
}

function mappingsForPath(path: string, mappings: OriPathMapping[]): OriPathMapping[] {
  return mappings.filter((mapping) => pathIsWithin(path, mapping.oldPath));
}

function uniqueMappings(mappings: OriPathMapping[]): OriPathMapping[] {
  return [...new Map(mappings.map((mapping) => [mapping.oldPath, mapping])).values()];
}

function pathIsWithin(path: string | null, parent: string): boolean {
  return path !== null && (path === parent || path.startsWith(`${parent}/`));
}

function applyReplacements(
  source: string,
  replacements: Array<{ start: number; end: number; value: string }>,
): string {
  let result = source;
  for (const replacement of replacements.sort((left, right) => right.start - left.start)) {
    result = `${result.slice(0, replacement.start)}${replacement.value}${result.slice(replacement.end)}`;
  }
  return result;
}
