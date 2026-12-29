import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// The record of a join keeps the words of the source that shows two records to be one person: they
// are for admins alone. The public service answers from `people.merged_into` and never reads it.
const COMMENTS = /\/\*[\s\S]*?\*\/|(?:^|\s)\/\/.*$|^\s*--.*$/gm;

it('no code of the public service, or of what it asks the database, reads the record of a join', () => {
  const files = ['apps/api/src/**/*.{ts,sql}', 'packages/db/src/sql/**/*.{ts,sql}']
    .flatMap((pattern) => globSync(pattern, { cwd: repoRoot() }))
    .filter((file) => !file.endsWith('.test.ts') && !file.startsWith('apps/api/src/testing/'));
  expect(files).toContain('apps/api/src/services/civic/person-summary.ts');
  const readers = files.filter((file) => {
    const code = readFileSync(join(repoRoot(), file), 'utf8').replaceAll(COMMENTS, '');
    return /\bperson_merges\b|\bpersonMerges\b/.test(code);
  });
  expect(readers).toEqual([]);
});
