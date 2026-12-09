import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// D-588: only the command table imports the two notice-list commands, and only their shared
// writer names the private prefix.

const PIPELINE = resolve(import.meta.dirname, '..');
const PREFIX = 'notices-private';

/** The notice-list modules: the two commands and their shared writer. */
const MODULES: ReadonlySet<string> = new Set([
  'records/notice-list.ts',
  'records/notice-list-common.ts',
  'money/notice-list.ts',
]);
const ALLOWED_IMPORTERS: ReadonlySet<string> = new Set(['cli.ts']);
const SCANNED_FOLDERS = ['records/', 'money/', 'disputes/', 'sources/'] as const;
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

/** Every non-test `.ts` file under `pipeline/`, as a path relative to it. */
function sourceFiles(dir: string = PIPELINE): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
      continue;
    }
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...sourceFiles(path));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      files.push(relative(PIPELINE, path).split('\\').join('/'));
    }
  }
  return files;
}

/** The pipeline-relative paths of the relative imports of one file's text. */
function importedPaths(file: string, text: string): string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(SPECIFIER)) {
    const specifier = match[1] ?? '';
    if (specifier.startsWith('.')) {
      const target = resolve(PIPELINE, dirname(file), specifier);
      paths.push(relative(PIPELINE, target).split('\\').join('/'));
    }
  }
  return paths;
}

describe('the notice lists stay idle', () => {
  const files = sourceFiles().filter((file) => !MODULES.has(file));

  it('reads the pipeline sources', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain('cli.ts');
  });

  it('finds an import of a notice-list module, static or dynamic', () => {
    expect(importedPaths('ops/x.ts', "import { a } from '../records/notice-list.ts';")).toEqual([
      'records/notice-list.ts',
    ]);
    expect(importedPaths('x.ts', "const m = await import('./money/notice-list.ts');")).toEqual([
      'money/notice-list.ts',
    ]);
  });

  it('only pipeline/cli.ts imports a notice-list module', () => {
    const importers = files.filter((file) => {
      const text = readFileSync(join(PIPELINE, file), 'utf8');
      return importedPaths(file, text).some((path) => MODULES.has(path));
    });
    // Zero importers is accepted until the command table wires the two commands.
    expect(importers.filter((file) => !ALLOWED_IMPORTERS.has(file))).toEqual([]);
  });

  it('only notice-list-common.ts names the private prefix among the stage modules', () => {
    const naming = sourceFiles()
      .filter((file) => SCANNED_FOLDERS.some((folder) => file.startsWith(folder)))
      .filter((file) => file !== 'records/notice-list-common.ts')
      .filter((file) => readFileSync(join(PIPELINE, file), 'utf8').includes(PREFIX));
    expect(naming).toEqual([]);
    expect(
      readFileSync(join(PIPELINE, 'records', 'notice-list-common.ts'), 'utf8').includes(PREFIX),
    ).toBe(true);
  });
});
