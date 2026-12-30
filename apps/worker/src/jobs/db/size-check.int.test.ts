import { captureLogs, getTestDb, insertUser } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import { CHAT_GROWTH_ALERT_BYTES, pgChatSize } from './chat-growth.ts';
import {
  DB_SIZE_ALERT_BYTES,
  DB_VOLUME_BYTES,
  FEED_EVENTS_OFF_AT,
  FEED_FEATURES_OFF_AT,
  createDbSizeCheckJob,
  dbSizeCheck,
  pgSizeReader,
} from './size-check.ts';
import type { DbSizeReader } from './size-check.ts';

// TEST-db-size-check: the hourly size alarm over a fake reader, and the real reader once.

const DAY_SECONDS = 86_400;

function fakeReader(databases: number, wal: number): DbSizeReader {
  return { databases: () => Promise.resolve(databases), wal: () => Promise.resolve(wal) };
}

// pg-boss aligns throttle slots to the epoch; a run across the top of a slot may send once more.
function slotsSpanned(startedMs: number, endedMs: number, seconds: number): number {
  const slotMs = seconds * 1000;
  return Math.floor(endedMs / slotMs) - Math.floor(startedMs / slotMs) + 1;
}

function checkedLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'db.size.checked')
    .map((line) => line.parsed);
}

describe('J-db.size-check', () => {
  it('below 15 GB sends nothing', async () => {
    const result = await runJob(createDbSizeCheckJob(fakeReader(14_999_999_999, 0)), {});
    expect(result.outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);
    expect(checkedLines().at(-1)).toMatchObject({
      bytes: 14_999_999_999,
      pct: 14_999_999_999 / 100_000_000_000,
    });
  });

  it('15 GB sends one alert', async () => {
    const job = createDbSizeCheckJob(fakeReader(DB_SIZE_ALERT_BYTES, 0));
    const started = Date.now();
    expect((await runJob(job, {})).outcome).toBe('completed');
    const first = await peekQueue('ops.alert');
    expect(first.map((alert) => ({ data: alert.data, key: alert.singletonKey }))).toEqual([
      { data: { kind: 'db_size_high', values: { gb: 15, pct: '15%' } }, key: 'db_size_high' },
    ]);
    expect(checkedLines().at(-1)).toMatchObject({ bytes: 15_000_000_000, pct: 0.15 });

    // A second run the same day is throttled.
    expect((await runJob(job, {})).outcome).toBe('completed');
    const spanned = slotsSpanned(started, Date.now(), DAY_SECONDS);
    expect((await peekQueue('ops.alert')).length).toBe(spanned === 1 ? 1 : 2);
  });

  it('the measure adds the WAL size', async () => {
    const result = await runJob(createDbSizeCheckJob(fakeReader(14_500_000_000, 500_000_000)), {});
    expect(result.outcome).toBe('completed');
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((alert) => alert.data)).toEqual([
      { kind: 'db_size_high', values: { gb: 15, pct: '15%' } },
    ]);
  });

  it('the values read in tenths of a gigabyte and whole percent', async () => {
    const result = await runJob(createDbSizeCheckJob(fakeReader(17_349_000_000, 0)), {});
    expect(result.outcome).toBe('completed');
    expect((await peekQueue('ops.alert')).map((alert) => alert.data)).toEqual([
      { kind: 'db_size_high', values: { gb: 17.3, pct: '17%' } },
    ]);
  });

  it('the real reader measures', async () => {
    const databases = await pgSizeReader.databases(getTestDb());
    const wal = await pgSizeReader.wal(getTestDb());
    expect(databases).toBeGreaterThan(0);
    expect(Number.isInteger(databases)).toBe(true);
    expect(wal).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(wal)).toBe(true);

    // The job with the real reader on the test database: far below the line.
    const result = await runJob(createDbSizeCheckJob(), {});
    expect(result.outcome).toBe('completed');
    expect(await peekQueue('ops.alert')).toEqual([]);
    expect(checkedLines().at(-1)?.bytes).toBeGreaterThan(0);
  });

  it('is idempotent', async () => {
    const job = createDbSizeCheckJob(fakeReader(16_000_000_000, 1_000_000));
    const started = Date.now();
    const first = await runJob(job, {});
    const second = await runJob(job, {});
    expect([first.outcome, second.outcome]).toEqual(['completed', 'completed']);
    const spanned = slotsSpanned(started, Date.now(), DAY_SECONDS);
    expect((await peekQueue('ops.alert')).length).toBe(spanned === 1 ? 1 : 2);
  });

  it('a failed read fails the job and sends nothing', async () => {
    const failing: DbSizeReader = {
      databases: () => Promise.resolve(DB_SIZE_ALERT_BYTES),
      wal: () => Promise.reject(new TypeError('fixture read failure')),
    };
    const result = await runJob(createDbSizeCheckJob(failing), {});
    expect(result.outcome).toBe('failed');
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  // Permanent path: none. The payload is empty and a failed read is always retried.
});

// The two logging flags (INV-34, OPS-alert-volume-flags).
type FlagKey = 'feed_features_on' | 'feed_events_on';
type FlagState = { enabled: boolean; updatedBy: string | null };

// A size at `share` of the volume, in whole bytes.
function sizeAt(share: number): number {
  return Math.round(share * DB_VOLUME_BYTES);
}

async function setFlag(key: FlagKey, enabled: boolean, updatedBy: string | null): Promise<void> {
  await getTestDb().execute(
    sql`update app_flags set enabled = ${enabled}, updated_by = ${updatedBy}::uuid
        where key = ${key}`,
  );
}

async function flags(): Promise<Record<FlagKey, FlagState>> {
  const rows = await getTestDb().execute<{
    key: FlagKey;
    enabled: boolean;
    updated_by: string | null;
  }>(
    sql`select key, enabled, updated_by::text as updated_by from app_flags
        where key in ('feed_features_on', 'feed_events_on')`,
    'objects',
  );
  const byKey = new Map(rows.map((row) => [row.key, row]));
  const state = (key: FlagKey): FlagState => {
    const row = byKey.get(key);
    if (row === undefined) {
      throw new Error(`no app_flags row ${key}`);
    }
    return { enabled: row.enabled, updatedBy: row.updated_by };
  };
  return { feed_features_on: state('feed_features_on'), feed_events_on: state('feed_events_on') };
}

async function bothOn(): Promise<void> {
  await setFlag('feed_features_on', true, null);
  await setFlag('feed_events_on', true, null);
}

// The queued db_logging_paused alerts, with their throttle keys; db_size_high is left out.
async function pausedAlerts(): Promise<{ data: unknown; key: string | null }[]> {
  return (await peekQueue('ops.alert'))
    .filter(
      (alert) =>
        typeof alert.data === 'object' &&
        alert.data !== null &&
        'kind' in alert.data &&
        alert.data.kind === 'db_logging_paused',
    )
    .map((alert) => ({ data: alert.data, key: alert.singletonKey }));
}

async function runAt(share: number): Promise<void> {
  const result = await runJob(createDbSizeCheckJob(fakeReader(sizeAt(share), 0)), {});
  expect(result.outcome).toBe('completed');
}

describe('J-db.size-check logging switches', () => {
  it('70% turns feature logging off', async () => {
    await bothOn();
    expect(sizeAt(0.7) / DB_VOLUME_BYTES).toBe(FEED_FEATURES_OFF_AT);
    await runAt(0.7);
    expect(await flags()).toEqual({
      feed_features_on: { enabled: false, updatedBy: null },
      feed_events_on: { enabled: true, updatedBy: null },
    });
    expect(await pausedAlerts()).toEqual([
      {
        data: { kind: 'db_logging_paused', values: { flag: 'feed_features_on', pct: '70%' } },
        key: 'db_logging_paused:feed_features_on',
      },
    ]);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'db.logging_paused')
        .map((line) => ({ flag: line.parsed.flag, pct: line.parsed.pct })),
    ).toEqual([{ flag: 'feed_features_on', pct: 0.7 }]);
  });

  it('just under 70% changes nothing', async () => {
    await bothOn();
    await runAt(0.6999);
    expect(await flags()).toEqual({
      feed_features_on: { enabled: true, updatedBy: null },
      feed_events_on: { enabled: true, updatedBy: null },
    });
    expect(await pausedAlerts()).toEqual([]);
  });

  it('85% turns event logging off', async () => {
    await bothOn();
    expect(sizeAt(0.85) / DB_VOLUME_BYTES).toBe(FEED_EVENTS_OFF_AT);
    await runAt(0.85);
    expect(await flags()).toEqual({
      feed_features_on: { enabled: false, updatedBy: null },
      feed_events_on: { enabled: false, updatedBy: null },
    });
    expect(await pausedAlerts()).toEqual([
      {
        data: { kind: 'db_logging_paused', values: { flag: 'feed_features_on', pct: '85%' } },
        key: 'db_logging_paused:feed_features_on',
      },
      {
        data: { kind: 'db_logging_paused', values: { flag: 'feed_events_on', pct: '85%' } },
        key: 'db_logging_paused:feed_events_on',
      },
    ]);
  });

  it('a flag the job turned off stays off when the size falls', async () => {
    await bothOn();
    await runAt(0.72);
    expect((await flags()).feed_features_on.enabled).toBe(false);
    expect(await pausedAlerts()).toHaveLength(1);
    await runAt(0.5);
    expect(await flags()).toEqual({
      feed_features_on: { enabled: false, updatedBy: null },
      feed_events_on: { enabled: true, updatedBy: null },
    });
    expect(await pausedAlerts()).toHaveLength(1);
  });

  it('an admin-set flag stays off', async () => {
    await bothOn();
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    await setFlag('feed_features_on', false, admin.id);
    await runAt(0.8);
    expect(await flags()).toEqual({
      feed_features_on: { enabled: false, updatedBy: admin.id },
      feed_events_on: { enabled: true, updatedBy: null },
    });
    expect(await pausedAlerts()).toEqual([]);
  });

  it('the job never turns a flag on', async () => {
    await setFlag('feed_features_on', false, null);
    await setFlag('feed_events_on', false, null);
    await runAt(0.1);
    expect(await flags()).toEqual({
      feed_features_on: { enabled: false, updatedBy: null },
      feed_events_on: { enabled: false, updatedBy: null },
    });
    expect(await pausedAlerts()).toEqual([]);
  });

  it('is idempotent', async () => {
    await bothOn();
    await runAt(0.75);
    await runAt(0.75);
    expect(await flags()).toEqual({
      feed_features_on: { enabled: false, updatedBy: null },
      feed_events_on: { enabled: true, updatedBy: null },
    });
    expect(await pausedAlerts()).toEqual([
      {
        data: { kind: 'db_logging_paused', values: { flag: 'feed_features_on', pct: '75%' } },
        key: 'db_logging_paused:feed_features_on',
      },
    ]);
    expect(
      captureLogs().lines.filter((line) => line.parsed.event === 'db.logging_paused'),
    ).toHaveLength(1);
  });

  it('a failed alert send leaves the flag on for the next run', async () => {
    await bothOn();
    const result = await runJob(
      createDbSizeCheckJob(fakeReader(sizeAt(0.9), 0)),
      {},
      {
        // Every send but the pause alert is accepted and dropped.
        enqueue: (name, payload) =>
          name === 'ops.alert' && JSON.stringify(payload).includes('db_logging_paused')
            ? Promise.reject(new TypeError('fixture send failure'))
            : Promise.resolve(null),
      },
    );
    expect(result.outcome).toBe('failed');
    expect(await flags()).toEqual({
      feed_features_on: { enabled: true, updatedBy: null },
      feed_events_on: { enabled: true, updatedBy: null },
    });
  });

  it('the real size of a small database turns nothing off', async () => {
    await bothOn();
    const measured =
      (await pgSizeReader.databases(getTestDb())) + (await pgSizeReader.wal(getTestDb()));
    expect(measured).toBeLessThan(FEED_FEATURES_OFF_AT * DB_VOLUME_BYTES);
    const result = await runJob(dbSizeCheck, {});
    expect(result.outcome).toBe('completed');
    expect(await flags()).toEqual({
      feed_features_on: { enabled: true, updatedBy: null },
      feed_events_on: { enabled: true, updatedBy: null },
    });
    expect(await pausedAlerts()).toEqual([]);
  });
});

describe('the tables of protected chats', () => {
  const alerts = async () => (await peekQueue('ops.alert')).map(({ data }) => data);
  const checked = async (bytes: number) => {
    const job = createDbSizeCheckJob(fakeReader(1, 0), () => Promise.resolve(bytes));
    expect((await runJob(job, {})).outcome).toBe('completed');
  };

  it('raise an alert when they gain 500 MB between two checks, and not before', async () => {
    // However large they are at the first look, nothing has grown yet.
    await checked(4_000_000_000);
    await checked(4_000_000_000 + CHAT_GROWTH_ALERT_BYTES - 1);
    // Tables that became smaller are fine, and the next look starts from there.
    await checked(1_000_000_000);
    expect(await alerts()).toEqual([]);
    await checked(1_000_000_000 + CHAT_GROWTH_ALERT_BYTES);
    expect(await alerts()).toEqual([
      { kind: 'protected_chats_growing', values: { gained: 500, total: 1500 } },
    ]);
  });

  it('are measured as they stand in the database', async () => {
    const db = getTestDb();
    const before = await pgChatSize(db);
    expect(before).toBeGreaterThan(0);
    await db.execute(
      sql`insert into chat_tree_pieces (hash, body, bytes)
          select decode(lpad(to_hex(n), 96, '0'), 'hex'), decode(repeat(md5(n::text), 900), 'hex'), 14400
          from generate_series(1, 60) n`,
    );
    expect(await pgChatSize(db)).toBeGreaterThan(before);
  });
});
