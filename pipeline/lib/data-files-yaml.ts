// Reading the reference data files of the records and funding families (12b 1.9): YAML 1.2's core
// schema, versions kept as their source text, and the placeholder rule (D-592). Problems name the
// file and the value's path, never the value.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { LineCounter, isMap, isPair, isScalar, isSeq, parseDocument, visit } from 'yaml';
import type { Document, Node } from 'yaml';
import type { z } from 'zod';
import { repoRoot } from './paths.ts';
import { DataFileError, formatPath } from './yaml.ts';

/** A scalar under one of these keys whose source text is `YYYY.n` is read as that text. */
const VERSION_KEYS: ReadonlySet<string> = new Set(['version', 'rubric_version']);
const VERSION_TEXT = /^\d{4}\.\d+$/;
const PLACEHOLDER_SHAPE = /<(?![=!])[^<>()[\]{}*+?|\\^$]*[A-Za-z][^<>()[\]{}*+?|\\^$]*>/;
const YAML_FILE = /^[^.][^/]*\.yaml$/;

/** The label a file is reported by: its path from the repository root when it is inside it. */
export function dataFileLabel(path: string): string {
  const fromRoot = relative(repoRoot(), path);
  return fromRoot.startsWith('..') || isAbsolute(fromRoot) ? path : fromRoot;
}

type Parsed = { doc: Document.Parsed; lines: LineCounter; value: unknown };

function parseWithVersions(text: string, label: string): Parsed {
  const lines = new LineCounter();
  // The default YAML 1.2 core schema: `on`, `off`, `yes` and `no` stay strings.
  const doc = parseDocument(text, {
    uniqueKeys: true,
    prettyErrors: true,
    strict: true,
    lineCounter: lines,
  });
  const problems = [...doc.errors, ...doc.warnings].map((problem) => {
    const line = problem.linePos?.[0].line ?? lines.linePos(problem.pos[0]).line;
    return `${label}: line ${String(line)}: ${problem.code}`;
  });
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  visit(doc, {
    Pair(_key, pair) {
      if (!isScalar(pair.key) || !VERSION_KEYS.has(String(pair.key.value))) return;
      const node = pair.value;
      if (!isScalar(node) || node.range === undefined || node.range === null) return;
      const source = text.slice(node.range[0], node.range[1]);
      // `2027.10` is the number 2027.1 to YAML; its source text is the version.
      if (VERSION_TEXT.test(source)) {
        node.value = source;
      }
    },
  });
  return { doc, lines, value: doc.toJS() };
}

/**
 * Parses one data file with the core schema and returns its value; a scalar under `version` or
 * `rubric_version` whose source text is `YYYY.n` is that text, so `2027.10` stays `'2027.10'`.
 * A quoted version is read as written. Throws DataFileError naming lines, never values.
 */
export function parseDataYaml(text: string, path: string): unknown {
  return parseWithVersions(text, dataFileLabel(path)).value;
}

/**
 * True when the string holds an angle-bracketed placeholder (`<host>`, `https://<the agency's
 * page>`). Every `(?<` is removed first, so a named group or a lookbehind of a pattern is not one.
 */
export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER_SHAPE.test(value.split('(?<').join(''));
}

/** The paths of every string value, at any depth, that holds a placeholder. */
export function placeholderPaths(value: unknown, path: PropertyKey[] = []): string[] {
  if (typeof value === 'string') {
    return isPlaceholder(value) ? [formatPath(path)] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, i) => placeholderPaths(item, [...path, i]));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => placeholderPaths(item, [...path, key]));
  }
  return [];
}

/** True for a file inside a `__fixtures__/` folder, where placeholders are allowed. */
export function isFixturePath(path: string): boolean {
  return path.split(sep).includes('__fixtures__') || path.split('/').includes('__fixtures__');
}

/** The line of the node at `path`, or of the nearest node above it that exists. */
function lineAt(parsed: Parsed, path: readonly PropertyKey[]): number {
  const nodeLine = (n: unknown): number | null => {
    const range = (n as Node | null)?.range;
    return range === undefined || range === null ? null : parsed.lines.linePos(range[0]).line;
  };
  let node: unknown = parsed.doc.contents;
  let line = nodeLine(node) ?? 1;
  for (const part of path) {
    if (isMap(node)) {
      const pair = node.items.find(
        (item) => isPair(item) && isScalar(item.key) && String(item.key.value) === String(part),
      );
      if (pair === undefined) break;
      line = nodeLine(pair.key) ?? line;
      node = pair.value;
      line = nodeLine(node) ?? line;
    } else if (isSeq(node) && typeof part === 'number') {
      const item = node.items[part];
      if (item === undefined) break;
      node = item;
      line = nodeLine(node) ?? line;
    } else {
      break;
    }
  }
  return line;
}

/**
 * Parses and validates one data file's text. A placeholder anywhere fails it first, by path, unless
 * the file is under `__fixtures__/`; every zod issue becomes `<file>: <path> (line N): <message>`.
 */
export function parseDataFile<T>(text: string, path: string, schema: z.ZodType<T>): T {
  const label = dataFileLabel(path);
  const parsed = parseWithVersions(text, label);
  if (!isFixturePath(path)) {
    const found = placeholderPaths(parsed.value);
    if (found.length > 0) {
      throw new DataFileError(found.map((at) => `${label}: ${at}: placeholder`));
    }
  }
  const result = schema.safeParse(parsed.value);
  if (result.success) {
    return result.data;
  }
  throw new DataFileError(
    result.error.issues.flatMap((issue) => {
      const paths: PropertyKey[][] =
        issue.code === 'unrecognized_keys'
          ? issue.keys.map((key) => [...issue.path, key])
          : [[...issue.path]];
      return paths.map(
        (at) =>
          `${label}: ${formatPath(at)} (line ${String(lineAt(parsed, at))}): ${issue.message}`,
      );
    }),
  );
}

/** A file's text, or null when it does not exist. */
export function readIfPresentSync(path: string): string | null {
  if (!existsSync(path)) {
    return null;
  }
  return readFileSync(path, 'utf8');
}

/** The `.yaml` files directly in `dir`, sorted; none when the folder is absent. */
export function yamlFilesSync(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && YAML_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

/** Runs `each` on every item, collecting every DataFileError's problems into one. */
export function collectProblems<T>(items: readonly T[], each: (item: T) => void): void {
  const problems: string[] = [];
  for (const item of items) {
    try {
      each(item);
    } catch (error) {
      if (!(error instanceof DataFileError)) {
        throw error;
      }
      problems.push(...error.problems);
    }
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
}

/** Freezes a value and everything in it. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) {
      deepFreeze(inner);
    }
    Object.freeze(value);
  }
  return value;
}
