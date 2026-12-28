import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// The column is true for a placeholder, whose one seat states nothing: SQL that reads it asks
// seatsKnownSql. The loader writes the column and compares it, so it names it itself.
const COLUMN = /\b(?:[a-z]{1,3}|offices)\.seats_known\b|\$\{\w+\.seatsKnown\}/;
const SOURCES = ['apps/api/src/**/*.ts', 'apps/worker/src/**/*.ts', 'packages/db/src/**/*.ts'];
const NOT_READERS = /\.test\.ts$|^packages\/db\/src\/(?:bundle|testing)\//;

describe('the number of seats of an office', () => {
  it('is read through the shared rule, never from the column alone', () => {
    const files = SOURCES.flatMap((pattern) => globSync(pattern, { cwd: repoRoot() })).filter(
      (file) => !NOT_READERS.test(file),
    );
    expect(files).toContain('packages/db/src/sql/civic.ts');
    const readers = files.filter((file) =>
      COLUMN.test(readFileSync(join(repoRoot(), file), 'utf8')),
    );
    expect(readers).toEqual([]);
  });

  it.each([
    'o.seats_known and o.seats = 1',
    'case when ${so.seatsKnown} then',
    'offices.seats_known',
  ])('finds the column in %s', (text) => {
    expect(text).toMatch(COLUMN);
  });
});
