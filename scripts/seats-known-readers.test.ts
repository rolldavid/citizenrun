import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// The column is true for a placeholder, whose one seat states nothing: whoever reads it asks
// seatsKnownSql. The loader writes the column and compares it, so it names it itself.
const SOURCES = [
  'apps/api/src/**/*.{ts,sql}',
  'apps/worker/src/**/*.{ts,sql}',
  'packages/db/src/**/*.{ts,sql}',
  'packages/db/sql/*.sql',
  'scripts/**/*.{ts,sql}',
];
const NOT_READERS = /\.test\.ts$|^packages\/db\/src\/(?:bundle|schema|testing)\//;
/** The rule, and the count for psql that repeats it: holders-not-known.int.test.ts compares the two. */
const RULE = ['packages/db/src/sql/holders-not-known.sql', 'packages/db/src/sql/seats-known.ts'];

const COMMENTS = /\/\*[\s\S]*?\*\/|(?:^|\s)\/\/.*$|^\s*--.*$/gm;

/** Whether the code names the column: in SQL under any alias or none, or as a column of Drizzle. */
function readsColumn(source: string): boolean {
  const code = source.replaceAll(COMMENTS, '');
  const aliases = [...code.matchAll(/\b(\w+) = alias\(\s*offices\b/g)].map(([, name]) => name);
  const tables = ['offices', ...aliases].join('|');
  return /\bseats_known\b/.test(code) || new RegExp(`\\b(?:${tables})\\.seatsKnown\\b`).test(code);
}

describe('the number of seats of an office', () => {
  it('is read through the shared rule, never from the column alone', () => {
    const files = SOURCES.flatMap((pattern) => globSync(pattern, { cwd: repoRoot() })).filter(
      (file) => !NOT_READERS.test(file),
    );
    expect(files).toContain('packages/db/src/sql/civic.ts');
    const readers = files.filter((file) =>
      readsColumn(readFileSync(join(repoRoot(), file), 'utf8')),
    );
    expect(readers.sort()).toEqual(RULE);
  });

  it.each([
    'sql`select o.seats_known and o.seats = 1`',
    'sql`select id from offices where seats_known`',
    'sql`select office.seats_known from offices office`',
    '-- The offices.\nselect seats\n  , seats_known from offices',
    'db.select({ known: offices.seatsKnown }).from(offices)',
    "const so = alias(offices, 'so');\nsql`case when ${so.seatsKnown} then 1 end`",
  ])('finds the column in %s', (code) => {
    expect(readsColumn(code)).toBe(true);
  });

  it.each([
    '// index: seats_known',
    '/** `offices.seats_known` as it is stored. */',
    '-- seats_known is not read here',
    'summary.seatsKnown ? summary.seats : null',
    'sql`${seatsKnownSql(\'o\')} as "seatsKnown"`',
  ])('finds no column in %s', (code) => {
    expect(readsColumn(code)).toBe(false);
  });
});
