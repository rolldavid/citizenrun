import { expect, it } from 'vitest';
import { directorySchedule } from './directory-access.ts';
import type { RosterRead, StoredDirectories } from './state.ts';

function batch(
  outcomes: Record<string, string>,
  extra: Partial<StoredDirectories> = {},
): RosterRead<StoredDirectories> {
  return {
    state: 'MN',
    source: 'directories',
    read_on: '2026-12-20',
    read_at: '2026-12-20T04:00:00.000Z',
    payload: { rows: [], outcomes, ...extra },
  };
}
it('retries only transient directories on the next day and leaves other sources on their weekly cadence', () => {
  const next = new Date('2026-12-21T03:00:00Z');
  const skipped = [
    'ok',
    'ok_partly_refused',
    'refused',
    'terms_refused',
    'format',
    'not_found',
    'unexpected',
  ];
  const pending = ['deferred', 'failed', 'fetch_error'];
  const stored = batch(Object.fromEntries([...skipped, ...pending].map((v) => [v, v])));
  expect(directorySchedule(stored, next, 7)).toEqual({
    due: true,
    skip: new Set(skipped),
    retry: new Set(pending),
  });
  expect(directorySchedule(batch({}), next, 7).due).toBe(false);
  expect(directorySchedule(null, next, 7).due).toBe(true);
  expect(directorySchedule(stored, new Date('2026-12-27T00:00:01Z'), 7).skip.size).toBe(0);
});
it('bounds early retries to a mixed batch with a network failure and keeps the original successful check time', () => {
  const outcomes = { a: 'ok', b: 'fetch_error', c: 'deferred', d: 'failed', e: 'refused' };
  const early = new Date('2026-12-20T04:29:00Z'),
    later = new Date('2026-12-20T04:31:00Z');
  expect(directorySchedule(batch(outcomes), early, 7).due).toBe(false);
  expect(directorySchedule(batch(outcomes), later, 7).retry).toEqual(new Set(['b']));
  expect(directorySchedule(batch({ ...outcomes, a: 'terms_refused' }), later, 7).due).toBe(false);
  expect(
    directorySchedule(batch(outcomes, { retried_on: { b: '2026-12-20' } }), later, 7).due,
  ).toBe(false);
  const fresh = batch({ a: 'ok', b: 'ok' }, { attempted_at: { a: '2026-12-14T01:15:00.000Z' } });
  expect(directorySchedule(fresh, new Date('2026-12-21T00:00:00Z'), 7)).toEqual({
    due: true,
    skip: new Set(['b']),
    retry: new Set(),
  });
});
