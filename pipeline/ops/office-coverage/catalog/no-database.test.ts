import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The catalog reads schemas and arguments only: no database client, no network, no subprocess.
const ALLOWED = [/^@citizenrun\/shared$/, /^zod$/, /^vitest$/, /^\.\.?\//, /^node:(fs|process)$/];
const FORBIDDEN_TEXT = [
  /\bfetch\(/,
  /\bpsql\b/,
  /DATABASE_URL/,
  /@citizenrun\/db/,
  /drizzle/,
  /\bfrom 'pg'/,
];

function sourceFiles(dir: URL): URL[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory()
      ? item.name === '__golden__'
        ? []
        : sourceFiles(new URL(`${item.name}/`, dir))
      : item.name.endsWith('.ts')
        ? [new URL(item.name, dir)]
        : [],
  );
}

describe('the catalog folder', () => {
  const files = sourceFiles(new URL('./', import.meta.url));

  it('imports only shared schemas, zod and its own files, and node files only in tests', () => {
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const isTest = file.pathname.endsWith('.test.ts');
      for (const match of text.matchAll(/^import [^;]*?from '([^']+)';/gms)) {
        const specifier = match[1] ?? '';
        const allowed = ALLOWED.some((pattern) => pattern.test(specifier));
        expect(
          allowed && (isTest || !specifier.startsWith('node:')),
          `${file.pathname} imports ${specifier}`,
        ).toBe(true);
      }
    }
  });

  it('reaches no database, network or subprocess', () => {
    for (const file of files) {
      if (file.pathname.endsWith('no-database.test.ts')) {
        continue;
      }
      const text = readFileSync(file, 'utf8');
      for (const pattern of FORBIDDEN_TEXT) {
        expect(pattern.test(text), `${file.pathname} matches ${pattern.source}`).toBe(false);
      }
    }
  });
});
