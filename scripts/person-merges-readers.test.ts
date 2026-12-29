import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// The record of a join keeps, in `moved`, the words of the source that shows two records to be one
// person: they are for admins alone. The public service may ask who was joined to whom, by the other
// columns of the table, and reads neither `moved` nor a row as a whole, which would have it.
const COMMENTS = /\/\*[\s\S]*?\*\/|(?:^|\s)\/\/.*$|^\s*--.*$/gm;
const TABLE = /\bperson_merges\b|\bpersonMerges\b/;
const MOVED = /\bmoved\b/;
// `select *`, `m.*`, `returning *`, a row as json, and a query of the schema that names no columns.
const WHOLE_ROW =
  /\b(?:select|returning)\s+(?:distinct\s+)?\*|\w\.\*|\b(?:to_jsonb?|row_to_json|jsonb?_agg)\(\s*\w+\s*\)|\b(?:select|returning)\(\s*\)|\bquery\.personMerges\b/;

function readsTheRecord(source: string): boolean {
  const code = source.replaceAll(COMMENTS, '');
  return TABLE.test(code) && (MOVED.test(code) || WHOLE_ROW.test(code));
}

it('no code of the public service, or of what it asks the database, reads what a join moved', () => {
  const files = ['apps/api/src/**/*.{ts,sql}', 'packages/db/src/sql/**/*.{ts,sql}']
    .flatMap((pattern) => globSync(pattern, { cwd: repoRoot() }))
    .filter((file) => !file.endsWith('.test.ts') && !file.startsWith('apps/api/src/testing/'));
  expect(files).toContain('apps/api/src/services/civic/person-summary.ts');
  expect(
    files.filter((file) => readsTheRecord(readFileSync(join(repoRoot(), file), 'utf8'))),
  ).toEqual([]);
});

it.each([
  ['sql`select m.from_person_id, m.to_person_id from person_merges m where m.kind = $1`', false],
  ['sql`select 1 from person_merges`; const movedTo = null; // what it moved', false],
  ['db.select({ to: personMerges.toPersonId }).from(personMerges)', false],
  ['sql`select moved from people_moves`', false],
  ["sql`select m.moved -> 'shown' from person_merges m`", true],
  ['db.select({ why: personMerges.moved }).from(personMerges)', true],
  ['sql`select * from person_merges`', true],
  ['sql`select m.* from person_merges m`', true],
  ['sql`select to_jsonb(m) from person_merges m`', true],
  ['db.select().from(personMerges)', true],
  ['db.query.personMerges.findFirst()', true],
])('knows a reader of it: %s', (source, reads) => {
  expect(readsTheRecord(source)).toBe(reads);
});
