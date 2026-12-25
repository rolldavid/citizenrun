import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../../lib/bucket.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import {
  LegistarClientNameError,
  ROSTER_SOURCES,
  RosterSnapshotPeriodError,
  RosterStateError,
  StoredDirectoriesSchema,
  StoredJudgesSchema,
  ensureRosterSnapshot,
  readRosterState,
  rosterDue,
  rosterSnapshotKey,
  rosterStateKey,
  snapshotAllRosterStates,
  writeRosterState,
  clientStateKey,
  emptyClientState,
  mergeById,
  readClientState,
  readingOrder,
  writeClientState,
} from './state.ts';
import type { LegistarClientState, RosterRead, StoredDirectories } from './state.ts';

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

async function readStoredJson(
  bucket: ReturnType<typeof createMemoryBucket>,
  key: string,
): Promise<unknown> {
  const bytes = await bucket.getBytes(key);
  return bytes === null ? null : (JSON.parse(new TextDecoder().decode(bytes)) as unknown);
}

describe('dated roster snapshots', () => {
  it('validates state and period when building snapshot keys', () => {
    expect(rosterSnapshotKey('2026-12', 'CA', 'directories')).toBe(
      'pipeline-state/local-rosters-snapshots/2026-12/CA/directories.json',
    );
    expect(rosterSnapshotKey('2026-12-31', 'WA', 'judges')).toBe(
      'pipeline-state/local-rosters-snapshots/2026-12-31/WA/judges.json',
    );
    for (const badPeriod of ['', '2026', '2026-13', '2026-00', '2026-02-30', '../2026-12']) {
      expect(() => rosterSnapshotKey(badPeriod, 'CA', 'judges')).toThrow(RosterSnapshotPeriodError);
    }
    for (const badState of ['', 'ca', 'CAL', '../CA']) {
      expect(() => rosterSnapshotKey('2026-12', badState, 'judges')).toThrow(RosterStateError);
    }
  });

  it('snapshots a stored December read on readRosterState and keeps it immutable in the same month', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = { bucket, log };
    const decRead = {
      state: 'CA',
      source: 'judges' as const,
      read_on: '2026-12-20',
      read_at: '2026-12-20T03:17:00.000Z',
      payload: { entries: [], counts: { placed: 12 }, edition: '2026-12-01' },
    };
    await bucket.putBytes(
      rosterStateKey('CA', 'judges'),
      new TextEncoder().encode(JSON.stringify(decRead)),
      'application/json',
    );
    const snapKey = rosterSnapshotKey('2026-12', 'CA', 'judges');
    expect(await bucket.head(snapKey)).toBeNull();

    // First read saves the 2026-12 snapshot.
    expect(await readRosterState(ctx, 'CA', 'judges', StoredJudgesSchema)).toEqual(decRead);
    expect(await readStoredJson(bucket, snapKey)).toEqual(decRead);
    expect(
      lines.filter((entry) => entry.parsed['event'] === 'local.roster_snapshot_saved'),
    ).toHaveLength(1);

    // A later December read or overwrite must not replace the 2026-12 snapshot.
    const laterDecRead = {
      ...decRead,
      read_on: '2026-12-28',
      read_at: '2026-12-28T03:17:00.000Z',
      payload: { entries: [], counts: { placed: 99 }, edition: '2026-12-28' },
    };
    await bucket.putBytes(
      rosterStateKey('CA', 'judges'),
      new TextEncoder().encode(JSON.stringify(laterDecRead)),
      'application/json',
    );
    expect(await readRosterState(ctx, 'CA', 'judges', StoredJudgesSchema)).toEqual(laterDecRead);
    expect(await readStoredJson(bucket, snapKey)).toEqual(decRead);
    expect(await ensureRosterSnapshot(ctx, laterDecRead)).toBe(false);
    expect(
      lines.filter((entry) => entry.parsed['event'] === 'local.roster_snapshot_saved'),
    ).toHaveLength(1);
  });

  it('saves an immutable snapshot per month on writeRosterState without overwriting earlier months', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = { bucket, log };
    const firstDec: RosterRead<StoredDirectories> = {
      state: 'TX',
      source: 'directories',
      read_on: '2026-12-10',
      read_at: '2026-12-10T03:17:00.000Z',
      payload: { rows: [], outcomes: { sample_dir: 'ok' } },
    };
    await writeRosterState(ctx, firstDec, StoredDirectoriesSchema);
    const decKey = rosterSnapshotKey('2026-12', 'TX', 'directories');
    const janKey = rosterSnapshotKey('2027-01', 'TX', 'directories');
    expect(await readStoredJson(bucket, decKey)).toEqual(firstDec);

    // Second write in December updates current state but leaves the 2026-12 snapshot untouched.
    const secondDec: RosterRead<StoredDirectories> = {
      ...firstDec,
      read_on: '2026-12-24',
      read_at: '2026-12-24T03:17:00.000Z',
      payload: { rows: [], outcomes: { sample_dir: 'changed' } },
    };
    await writeRosterState(ctx, secondDec, StoredDirectoriesSchema);
    expect(await readRosterState(ctx, 'TX', 'directories', StoredDirectoriesSchema)).toEqual(
      secondDec,
    );
    expect(await readStoredJson(bucket, decKey)).toEqual(firstDec);

    // First write in January creates a new 2027-01 snapshot and preserves 2026-12.
    const firstJan: RosterRead<StoredDirectories> = {
      ...firstDec,
      read_on: '2027-01-02',
      read_at: '2027-01-02T03:17:00.000Z',
      payload: { rows: [], outcomes: { sample_dir: 'updated_jan' } },
    };
    await writeRosterState(ctx, firstJan, StoredDirectoriesSchema);
    expect(await readStoredJson(bucket, decKey)).toEqual(firstDec);
    expect(await readStoredJson(bucket, janKey)).toEqual(firstJan);
    expect(
      lines
        .filter((entry) => entry.parsed['event'] === 'local.roster_snapshot_saved')
        .map((entry) => entry.parsed['period']),
    ).toEqual(['2026-12', '2027-01']);
  });

  it('copies all existing roster states across states and sources and skips existing snapshots', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const ctx = { bucket, log };
    const caJudges = {
      state: 'CA',
      source: 'judges' as const,
      read_on: '2026-12-20',
      read_at: '2026-12-20T03:17:00.000Z',
      payload: { entries: [], counts: { placed: 5 }, edition: null },
    };
    const waDirs = {
      state: 'WA',
      source: 'directories' as const,
      read_on: '2026-12-21',
      read_at: '2026-12-21T03:17:00.000Z',
      payload: { rows: [], outcomes: { wa_dir: 'ok' } },
    };
    const waJudges = {
      state: 'WA',
      source: 'judges' as const,
      read_on: '2026-12-22',
      read_at: '2026-12-22T03:17:00.000Z',
      payload: { entries: [], counts: { placed: 2 }, edition: null },
    };
    const enc = new TextEncoder();
    await bucket.putBytes(
      rosterStateKey('CA', 'judges'),
      enc.encode(JSON.stringify(caJudges)),
      'application/json',
    );
    await bucket.putBytes(
      rosterStateKey('WA', 'directories'),
      enc.encode(JSON.stringify(waDirs)),
      'application/json',
    );
    await bucket.putBytes(
      rosterStateKey('WA', 'judges'),
      enc.encode(JSON.stringify(waJudges)),
      'application/json',
    );
    // Pre-populate one snapshot with an earlier baseline to verify it is skipped and preserved.
    const existingBaseline = {
      ...caJudges,
      read_on: '2026-12-01',
      read_at: '2026-12-01T03:17:00.000Z',
    };
    await bucket.putBytes(
      rosterSnapshotKey('2026-12', 'CA', 'judges'),
      enc.encode(JSON.stringify(existingBaseline)),
      'application/json',
    );

    const states = ['CA', 'WA', 'OR'];
    const first = await snapshotAllRosterStates(ctx, states, '2026-12');
    const totalSlots = states.length * ROSTER_SOURCES.length;
    expect(first).toEqual({ copied: 2, skipped: 1, missing: totalSlots - 3 });
    expect(await readStoredJson(bucket, rosterSnapshotKey('2026-12', 'CA', 'judges'))).toEqual(
      existingBaseline,
    );
    expect(await readStoredJson(bucket, rosterSnapshotKey('2026-12', 'WA', 'directories'))).toEqual(
      waDirs,
    );
    expect(await readStoredJson(bucket, rosterSnapshotKey('2026-12', 'WA', 'judges'))).toEqual(
      waJudges,
    );

    // Re-running skips all 3 snapshotted entries and copies nothing new.
    const second = await snapshotAllRosterStates(ctx, states, '2026-12');
    expect(second).toEqual({ copied: 0, skipped: 3, missing: totalSlots - 3 });
  });

  it('catches snapshot write failures in writeRosterState and logs local.roster_snapshot_failed', async () => {
    const inner = createMemoryBucket();
    const { log, lines } = captureLogger();
    const read: RosterRead<StoredDirectories> = {
      state: 'TX',
      source: 'directories',
      read_on: '2026-12-24',
      read_at: '2026-12-24T03:17:00.000Z',
      payload: { rows: [], outcomes: { sample_dir: 'ok' } },
    };
    const snapKey = rosterSnapshotKey('2026-12', 'TX', 'directories');
    const failingBucket: DataBucket = {
      ...inner,
      putJson(key, value, schema) {
        if (key === snapKey) {
          return Promise.reject(new Error('transient snapshot write failure'));
        }
        return inner.putJson(key, value, schema);
      },
    };
    await expect(
      writeRosterState({ bucket: failingBucket, log }, read, StoredDirectoriesSchema),
    ).resolves.toBeUndefined();
    expect(await readStoredJson(inner, rosterStateKey('TX', 'directories'))).toEqual(read);
    expect(await inner.head(snapKey)).toBeNull();
    expect(
      lines.filter((entry) => entry.parsed['event'] === 'local.roster_snapshot_failed'),
    ).toEqual([
      expect.objectContaining({
        parsed: expect.objectContaining({
          event: 'local.roster_snapshot_failed',
          state: 'TX',
          source: 'directories',
          read_on: '2026-12-24',
        }),
      }),
    ]);
  });
});
