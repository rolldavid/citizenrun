import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from './lib/repo-root.ts';

// A device that is told `session_closed` erases what it has. So only the person's own act may lead there,
// and neither a restore, nor a migration, nor a tool may say it of its own accord (D-1200). A session that is
// closed with a reason answers another code: its device keeps what it has, closed (D-1264). What each way to
// end a session answers is tested in apps/api/src/conventions/session-ends.int.test.ts; this holds the list
// of the places that can say each of the two.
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
const SAYS = /\bisClosed:\s*(?!false\b|boolean\b|z\.|true;)\w/;
const BY_OWNER = /\bisByOwner:\s*(?!false\b|boolean\b)\w/;

const code = (file: string): string =>
  readFileSync(join(repoRoot(), file), 'utf8').replaceAll(COMMENTS, '');
const files = SOURCES.flatMap((pattern) => globSync(pattern, { cwd: repoRoot() })).filter(
  (file) => !TESTS.test(file),
);
const those = (rule: RegExp): string[] => files.filter((file) => rule.test(code(file))).sort();

/** The innermost braces around a place. */
function objectAround(text: string, at: number): string {
  let start = at;
  for (let depth = 0; start > 0; start -= 1) {
    if (text[start] === '}') depth += 1;
    if (text[start] === '{' && depth-- === 0) break;
  }
  let end = start + 1;
  for (let depth = 1; end < text.length && depth > 0; end += 1) {
    if (text[end] === '{') depth += 1;
    if (text[end] === '}') depth -= 1;
  }
  return text.slice(start, end);
}

/**
 * How often a text closes sessions for good, and how often with a reason. Only a reason that is written out
 * counts as one: where it is missing, null or handed on, the devices may be told to erase.
 */
function closings(text: string): { erases: number; keeps: number } {
  const said = [...text.matchAll(new RegExp(SAYS, 'g'))].map(({ index }) =>
    objectAround(text, index),
  );
  const others = [...text.matchAll(/(?<!function )\bdeleteOtherSessions\([^;]*;/g)].map(
    ([call]) => call,
  );
  const places = [...said, ...others];
  const keeps = places.filter((place) => /\breason:\s*'/.test(place)).length;
  return { erases: places.length - keeps, keeps };
}
const closers = (kind: 'erases' | 'keeps'): Record<string, number> =>
  Object.fromEntries(
    files
      .map((file) => [file, closings(code(file))[kind]] as const)
      .filter(([, count]) => count > 0)
      .sort(([one], [other]) => (one < other ? -1 : 1)),
  );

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

  it('erases where the person closed it: everywhere, with the account, or with a device taken off', () => {
    expect(closers('erases')).toEqual({
      'apps/api/src/services/auth/apple-notifications.ts': 1,
      // Every device, and every other device.
      'apps/api/src/services/auth/logout.ts': 2,
      // `deleteOtherSessions` hands on what its caller says.
      'apps/api/src/services/auth/sessions.ts': 1,
      'apps/api/src/services/protected/host.ts': 1,
      // A login that asked for the chats, logged out by hand on a device that has them.
      'apps/api/src/services/protected/stores.ts': 1,
      'packages/db/src/accounts/mark-deleting.ts': 1,
    });
    expect(those(BY_OWNER)).toEqual(['apps/api/src/services/me/delete-account.ts']);
  });

  it('keeps what it has where a way to sign in went, for then a reason is given', () => {
    expect(closers('keeps')).toEqual({
      'apps/api/src/services/auth/not-me.ts': 1,
      'apps/api/src/services/auth/passkeys.ts': 2,
      'apps/api/src/services/auth/sessions.ts': 1,
    });
  });

  it.each([
    ["{ isClosed: true, reason: 'way_in_removed', tells: true }", 0, 1],
    ["{ ...{ tells: true }, isClosed: true, reason: 'way_in_removed' }", 0, 1],
    ['{ isClosed: true, tells: true }', 1, 0],
    ['{ isClosed: true, reason: null }', 1, 0],
    ['{ isClosed: true, reason, tells: true }', 1, 0],
    ["f({ reason: 'other' }, { isClosed: true })", 1, 0],
    ['await deleteOtherSessions(deps, tx, { userId, reason: null });', 1, 0],
    ["await deleteOtherSessions(deps, tx, { reason: 'way_in_removed' });", 0, 1],
    ['export async function deleteOtherSessions(deps: Deps): void;', 0, 0],
  ])('%s erases %i times and keeps %i times', (text, erases, keeps) => {
    expect(closings(text)).toEqual({ erases, keeps });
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
    ['{ isClosed: true; tells: boolean }', false],
    ['isClosed: z.boolean()', false],
  ])('is said by %s: %s', (text, isSaid) => {
    expect(SAYS.test(text)).toBe(isSaid);
  });
});
