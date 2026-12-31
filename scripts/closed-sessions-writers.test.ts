import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// A device that is told `session_closed` erases what it has. So only the person's own act may lead there,
// and neither a restore, nor a migration, nor a tool may say it of its own accord (D-1200). What each way
// to end a session answers is tested in apps/api/src/conventions/session-ends.int.test.ts; this holds the
// list of the places that can say it.
const SOURCES = [
  'apps/{api,worker}/src/**/*.{ts,sql}',
  'packages/db/{src,sql,migrations}/**/*.{ts,sql}',
  'scripts/**/*.{ts,sql}',
  'pipeline/**/*.{ts,sql}',
];
const TESTS = /\.test\.ts$|\/testing\/|\/node_modules\//;
const COMMENTS = /\/\*[\s\S]*?\*\/|(?:^|\s)\/\/.*$|^\s*--.*$/gm;

const WRITES = /insert\s+into\s+(?:public\.)?"?closed_sessions\b|insert\(closedSessions\)/i;
/** A value that is given for it, and neither its type nor its shape. */
const SAYS = /\bisClosed:\s*(?!false\b|boolean\b|z\.)\w/;
const BY_OWNER = /\bisByOwner:\s*(?!false\b|boolean\b)\w/;

const code = (file: string): string =>
  readFileSync(join(repoRoot(), file), 'utf8').replaceAll(COMMENTS, '');
const files = SOURCES.flatMap((pattern) => globSync(pattern, { cwd: repoRoot() })).filter(
  (file) => !TESTS.test(file),
);
const those = (rule: RegExp): string[] => files.filter((file) => rule.test(code(file))).sort();

describe('a session that is told it was closed', () => {
  it('is remembered in two places: where it ends, and where a restore ends it again', () => {
    expect(files).toContain(
      'packages/db/migrations/20261230081641_remember_closed_sessions/migration.sql',
    );
    expect(those(WRITES)).toEqual([
      'apps/worker/src/backup/reconcile-store.ts',
      'packages/db/src/accounts/end-sessions.ts',
    ]);
  });

  it('was closed by the person: everywhere, with the account, or with a device or a passkey taken off', () => {
    expect(those(SAYS)).toEqual([
      'apps/api/src/services/auth/apple-notifications.ts',
      'apps/api/src/services/auth/logout.ts',
      'apps/api/src/services/auth/passkeys.ts',
      'apps/api/src/services/protected/host.ts',
      'packages/db/src/accounts/mark-deleting.ts',
    ]);
    expect(those(BY_OWNER)).toEqual(['apps/api/src/services/me/delete-account.ts']);
  });

  it.each([
    'insert into closed_sessions (token_hash)',
    'INSERT INTO "closed_sessions"',
    'tx.insert(closedSessions)',
  ])('is found in %s', (text) => {
    expect(WRITES.test(text)).toBe(true);
  });

  it.each([
    ['{ isClosed: true }', true],
    ['{ isClosed: isGone, enqueue }', true],
    ['{ isClosed: false }', false],
    ['{ isClosed: boolean }', false],
    ['isClosed: z.boolean()', false],
  ])('is said by %s: %s', (text, isSaid) => {
    expect(SAYS.test(text)).toBe(isSaid);
  });
});
