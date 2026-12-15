import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import {
  LegistarClientNameError,
  RosterStateError,
  StoredDirectoriesSchema,
  StoredJudgesSchema,
  readRosterState,
  rosterDue,
  rosterStateKey,
  writeRosterState,
  clientStateKey,
  emptyClientState,
  mergeById,
  readClientState,
  readingOrder,
  writeClientState,
} from './state.ts';
import type { LegistarClientState } from './state.ts';

describe('the client state', () => {
  it('is kept at pipeline-state/legistar/<client>.json and read back as written', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const ctx = { bucket, log };
    expect(clientStateKey('fixtureville')).toBe('pipeline-state/legistar/fixtureville.json');
    expect(() => clientStateKey('../etc')).toThrow(LegistarClientNameError);
    expect(await readClientState(ctx, 'fixtureville')).toEqual(emptyClientState('fixtureville'));
    const state: LegistarClientState = {
      ...emptyClientState('fixtureville'),
      main_body_id: '12',
      bodies_checked_on: '2026-12-07',
      records: [
        {
          recordId: '1',
          personId: '7',
          personName: 'Fixture Member 7',
          title: 'Councilmember',
          memberType: 'Member',
          start: '2024-01-02',
          end: null,
        },
      ],
      records_modified_since: '2026-12-07T03:17:00.000Z',
      events: [
        { id: '5', date: '2026-12-01', time: '6:00 PM', comment: null, bodyName: 'City Council' },
      ],
      processed_on: '2026-12-07',
      processed_at: '2026-12-07T03:17:00.000Z',
    };
    await writeClientState(ctx, state);
    expect(await readClientState(ctx, 'fixtureville')).toEqual(state);
    // A stored state that does not parse reads as never read.
    await bucket.putBytes(
      clientStateKey('fixtureville'),
      new TextEncoder().encode('{"client":1}'),
      'application/json',
    );
    expect(await readClientState(ctx, 'fixtureville')).toEqual(emptyClientState('fixtureville'));
  });

  it('merges changed rows by id in numeric id order', () => {
    const stored = [
      { id: '10', v: 'a' },
      { id: '9', v: 'b' },
    ];
    const changed = [
      { id: '10', v: 'c' },
      { id: '100', v: 'd' },
    ];
    expect(mergeById(stored, changed, (row) => row.id)).toEqual([
      { id: '9', v: 'b' },
      { id: '10', v: 'c' },
      { id: '100', v: 'd' },
    ]);
  });

  it('reads clients never read first, then the oldest', () => {
    const states = new Map<string, LegistarClientState>([
      ['alpha', { ...emptyClientState('alpha'), processed_on: '2026-12-05' }],
      ['beta', { ...emptyClientState('beta'), processed_on: '2026-12-04' }],
      ['gamma', emptyClientState('gamma')],
    ]);
    const order = readingOrder(
      [{ client: 'alpha' }, { client: 'beta' }, { client: 'gamma' }, { client: 'delta' }],
      states,
    );
    expect(order.map((entry) => entry.client)).toEqual(['delta', 'gamma', 'beta', 'alpha']);
  });
});

describe('the roster state', () => {
  it('is kept per state and source, read back as written, and due a week after its read', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const ctx = { bucket, log };
    expect(rosterStateKey('CA', 'judges')).toBe('pipeline-state/local-rosters/CA/judges.json');
    expect(() => rosterStateKey('../x', 'judges')).toThrow(RosterStateError);
    expect(await readRosterState(ctx, 'CA', 'judges', StoredJudgesSchema)).toBeNull();
    const read = {
      state: 'CA',
      source: 'judges' as const,
      read_on: '2026-12-07',
      read_at: '2026-12-07T03:17:00.000Z',
      payload: { entries: [], counts: { placed: 0 }, edition: '2026-09-30' },
    };
    await writeRosterState(ctx, read, StoredJudgesSchema);
    expect(await readRosterState(ctx, 'CA', 'judges', StoredJudgesSchema)).toEqual(read);
    expect(rosterDue(null, '2026-12-08', 7)).toBe(true);
    expect(rosterDue('2026-12-07', '2026-12-13', 7)).toBe(false);
    expect(rosterDue('2026-12-07', '2026-12-14', 7)).toBe(true);
  });

  it('a stored read that does not parse reads as none', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    await bucket.putBytes(
      rosterStateKey('CA', 'directories'),
      new TextEncoder().encode('{"state":"CA"}'),
      'application/json',
    );
    expect(
      await readRosterState({ bucket, log }, 'CA', 'directories', StoredDirectoriesSchema),
    ).toBeNull();
  });
});
