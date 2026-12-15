import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The recovery reads local files and arguments only: no network, database, bucket or subprocess.
// The pages behind a capture are grounded by `local-cycles --check`, through the fetcher.
const FORBIDDEN = [
  /\bfetch\(/,
  /\bpsql\b/,
  /DATABASE_URL/,
  /@citizenrun\/db/,
  /drizzle/,
  /from 'pg'/,
  /lib\/bucket/,
  /lib\/fetch/,
  /node:child_process/,
  /node:https?'/,
];

function sourceFiles(dir: URL): URL[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory()
      ? sourceFiles(new URL(`${item.name}/`, dir))
      : item.name.endsWith('.ts') && !item.name.endsWith('.test.ts')
        ? [new URL(item.name, dir)]
        : [],
  );
}

describe('the recovery folder', () => {
  it('reaches no network, database, bucket or subprocess', () => {
    const files = sourceFiles(new URL('./', import.meta.url));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const pattern of FORBIDDEN) {
        expect(pattern.test(text), `${file.pathname} matches ${String(pattern)}`).toBe(false);
      }
    }
  });
});
