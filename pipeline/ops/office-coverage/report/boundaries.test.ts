import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The report reads bundle versions and writes its own folder. It reaches no database, no network,
// no subprocess, no loader, no publisher, no pointer writer and no alert.
const ALLOWED = [
  /^@citizenrun\/shared$/,
  /^@citizenrun\/shared\/kinds$/,
  /^@citizenrun\/rules$/,
  /^zod$/,
  /^vitest$/,
  /^node:(crypto|fs|fs\/promises|path|stream|zlib)$/,
  /^\.\.\/catalog\/index\.ts$/,
  /^\.\.?\/[a-z-]+\.ts$/,
  /^\.\/__fixtures__\/[a-z.-]+\.ts$/,
  /^\.\.\/\.\.\/coverage-diff\.ts$/,
  /^(\.\.\/){3,4}bundle\/(coverage|files)\.ts$/,
  /^(\.\.\/){3,4}bundle\/testing\/rows\.ts$/,
  /^(\.\.\/){3}bundle\/__fixtures__\/coverage-report\/zz-stats\.fixtures\.ts$/,
  /^(\.\.\/){3,4}lib\/(bucket|ndjson|paths|run-record|runner)\.ts$/,
  /^(\.\.\/){3}templates\/__fixtures__\/zz-fake-fetcher\.ts$/,
  /^(\.\.\/){3}testing\/memory-bucket\.ts$/,
];
const FORBIDDEN_TEXT = [
  /\bfetch\(/,
  /\bpsql\b/,
  /DATABASE_URL/,
  /@citizenrun\/db/,
  /drizzle/,
  /\bfrom 'pg'/,
  /child_process/,
  /owner-saves/,
  /promote/,
  /\bpublish[A-Z(]/,
  /alert/i,
  /notify/i,
];

function sourceFiles(dir: URL): URL[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory()
      ? sourceFiles(new URL(`${item.name}/`, dir))
      : item.name.endsWith('.ts')
        ? [new URL(item.name, dir)]
        : [],
  );
}

describe('the report folder', () => {
  const files = sourceFiles(new URL('./', import.meta.url));

  it('imports only shared schemas, the rules, the catalog, the bucket and its own files', () => {
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/^import [^;]*?from '([^']+)';/gms)) {
        const specifier = match[1] ?? '';
        expect(
          ALLOWED.some((pattern) => pattern.test(specifier)),
          `${file.pathname} imports ${specifier}`,
        ).toBe(true);
      }
    }
  });

  it('reaches no database, network, subprocess, loader, publisher or alert', () => {
    for (const file of files) {
      if (file.pathname.endsWith('boundaries.test.ts')) {
        continue;
      }
      const text = readFileSync(file, 'utf8');
      for (const pattern of FORBIDDEN_TEXT) {
        expect(pattern.test(text), `${file.pathname} matches ${pattern.source}`).toBe(false);
      }
    }
  });

  it('writes the bucket only through putJson to its own keys, never to a pointer', () => {
    for (const file of files) {
      if (file.pathname.includes('__fixtures__') || file.pathname.endsWith('.test.ts')) {
        continue;
      }
      const text = readFileSync(file, 'utf8');
      expect(text, file.pathname).not.toMatch(/\.(putBytes|putStream|delete|copyFrom)\(/);
      for (const match of text.matchAll(/\.putJson\(\s*([A-Za-z.]+)/g)) {
        expect(['key', 'summaryKey'], `${file.pathname} writes ${match[1] ?? ''}`).toContain(
          match[1],
        );
      }
      expect(text, file.pathname).not.toMatch(/putJson\([^)]*bucketKeys\.pointer/);
    }
  });
});
