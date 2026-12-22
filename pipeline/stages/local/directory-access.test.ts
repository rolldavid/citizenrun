import { expect, it } from 'vitest';
import { directoryCheck, directoryDetail, directorySchedule } from './directory-access.ts';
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

it('applies a changed Pennsylvania reader once and never reopens a refusal', () => {
  const key = 'pa-dced-local-officials';
  const now = new Date('2026-12-20T04:05:00Z');
  const prior = (status: string, extra: Partial<StoredDirectories> = {}) => ({
    ...batch({ [key]: status }, extra),
    state: 'PA',
  });
  for (const status of ['fetch_error', 'format', 'failed', 'not_found']) {
    expect(directorySchedule(prior(status), now, 7).retry).toEqual(new Set([key]));
    const read = prior(status, { reader_checks: { [key]: { revision: 3, cloud: true } } });
    expect(directorySchedule(read, now, 7).due).toBe(false);
  }
  for (const status of ['ok', 'ok_partly_refused', 'refused', 'terms_refused', 'deferred']) {
    expect(directorySchedule(prior(status), now, 7, false).due).toBe(false);
  }
  expect(directorySchedule(batch({ [key]: 'fetch_error' }), now, 7, false).due).toBe(false);
});
it('allows one local attempt after a reviewed cloud failure without touching the rest of a register', () => {
  const source = 'mn-27097-townships';
  const now = new Date('2026-12-20T08:00:00Z');
  const outcomes = { [source]: 'fetch_error', other: 'ok', terms: 'terms_refused' };
  const old = { retried_on: { [source]: '2026-12-20' } };
  const prior = batch(outcomes, old);
  expect(directorySchedule(prior, now, 7).retry.has(source)).toBe(true);
  expect(directorySchedule(prior, now, 7, false)).toEqual({
    due: true,
    retry: new Set([source]),
    skip: new Set(['other', 'terms']),
  });
  const recorded = (cloud: boolean) =>
    batch(outcomes, { ...old, reader_checks: { [source]: { revision: 1, cloud } } });
  expect(directorySchedule(recorded(true), now, 7, false).due).toBe(true);
  expect(directorySchedule(recorded(false), now, 7, false).due).toBe(false);
  expect(directorySchedule(recorded(false), now, 7, true).due).toBe(false);
});

it('summarizes all county outcomes within the stage limit without losing any stored statuses', () => {
  const county = Array.from(
    { length: 75 },
    (_, i) =>
      [
        'ar-official-county-profile-' + String(i).padStart(3, '0'),
        i < 60 ? 'refused' : 'ok',
      ] as const,
  );
  const outcomes = Object.fromEntries(county);
  const first = directoryDetail(outcomes);
  expect(first.length).toBeLessThanOrEqual(2000);
  expect(first).toMatch(
    /^directories=75 ok=15 refused=60 sample: ar-official-county-profile-000=refused/u,
  );
  expect(first).toMatch(/=(?:ok|refused)$/u);
  expect(first).toBe(directoryDetail(Object.fromEntries([...county].reverse())));
  expect(outcomes).toEqual(Object.fromEntries(county));
  expect(directoryDetail({ z: 'ok', a: 'refused' })).toBe('a=refused z=ok');
  expect(directoryDetail({ ['a'.repeat(1997)]: 'ok' })).toHaveLength(2000);
  expect(directoryDetail({ ['a'.repeat(1998)]: 'ok' })).toBe('directories=1 ok=1');
  expect(
    directoryDetail(
      Object.fromEntries(
        Array.from({ length: 500 }, (_, i) => ['key' + String(i), 'x' + String(i)]),
      ),
    ),
  ).toBe('directories=500 outcomes=500');
});

it('replays only the earlier successful statewide extract whose reader omitted current members', () => {
  const key = 'pa-dced-local-officials';
  const state = 'PA';
  const stored = (status: string, revision: number) => ({
    ...batch(
      { [key]: status, other: 'ok' },
      {
        reader_checks: { [key]: { revision, cloud: true } },
      },
    ),
    state,
  });
  const now = new Date('2026-12-21T04:00:00Z');
  expect(directoryCheck(state, key, true)).toEqual({ revision: 3, cloud: true });
  for (const revision of [1, 2]) {
    const next = directorySchedule(stored('ok', revision), now, 7);
    expect(next).toEqual({ due: true, retry: new Set([key]), skip: new Set(['other']) });
    expect(directorySchedule(stored('ok', revision), new Date('2026-12-20T22:00:00Z'), 7).due).toBe(
      false,
    );
    for (const status of ['refused', 'terms_refused', 'ok_partly_refused'])
      expect(directorySchedule(stored(status, revision), now, 7).due).toBe(false);
  }
  for (const revision of [0, 3, 4])
    expect(directorySchedule(stored('ok', revision), now, 7).due).toBe(false);
  expect(directorySchedule({ ...stored('ok', 1), state: 'NJ' }, now, 7).due).toBe(false);
  expect(directorySchedule(stored('ok', 2), new Date('2026-12-28T04:00:00Z'), 7).due).toBe(true);
});

it('reopens an unsuccessful or empty-ok ca-roster read once under revision 1 without touching refusals', () => {
  const key = 'ca-roster';
  const now = new Date('2026-12-20T04:05:00Z');
  const prior = (status: string, extra: Partial<StoredDirectories> = {}) => ({
    ...batch({ [key]: status, 'ca-cssa-sheriffs': 'ok' }, extra),
    state: 'CA',
  });
  for (const status of ['fetch_error', 'failed', 'format', 'not_found', 'ok']) {
    expect(directorySchedule(prior(status), now, 7)).toEqual({
      due: true,
      retry: new Set([key]),
      skip: new Set(['ca-cssa-sheriffs']),
    });
    const checked = prior(status, { reader_checks: { [key]: { revision: 1, cloud: true } } });
    expect(directorySchedule(checked, now, 7).due).toBe(false);
  }
  // A cloud fetch_error still gets one reviewed local attempt after revision 1 was recorded in cloud.
  const cloudFailed = prior('fetch_error', {
    retried_on: { [key]: '2026-12-20' },
    reader_checks: { [key]: { revision: 1, cloud: true } },
  });
  expect(directorySchedule(cloudFailed, now, 7, false).retry).toEqual(new Set([key]));
  // An ok read that already carries ca-roster rows stays on weekly cadence.
  const populated = prior('ok', {
    rows: [
      {
        directory: key,
        unit_name: 'Adelanto',
        unit_kind: 'city',
        office_title: 'Mayor',
        body_name: null,
        seat: null,
        name: 'Gabriel Reyes',
        first: 'Gabriel',
        middle: null,
        last: 'Reyes',
        suffix: null,
        role: null,
        term_start: null,
        term_end: null,
        term_years: null,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
        source_url: 'https://admin.cdn.sos.ca.gov/ca-roster/2026/cities-towns.pdf',
        quote: 'Mayor: Gabriel Reyes',
        read_on: '2026-12-20',
      },
    ],
  });
  expect(directorySchedule(populated, now, 7).due).toBe(false);
  for (const status of ['refused', 'terms_refused', 'ok_partly_refused']) {
    expect(directorySchedule(prior(status), now, 7, false).due).toBe(false);
  }
});
