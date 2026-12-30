import { createEnqueue } from '@citizenrun/db';
import { emptyStats } from '@citizenrun/db/bundle';
import {
  captureLogs,
  createTestBoss,
  fixtureVersion,
  getTestDb,
  insertDataBundle,
  resetStorage,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { bundleLoad } from './load.ts';
import { bundlePoll } from './poll.ts';

// The record of an edition by lane and the alarm of each lane (D-1135), through the poll and the load.

const TODAY = '2027-01-15';
const PUBLISHED = '2027-01-15T12:00:00Z';
const HOUR_MS = 3_600_000;
const at = (hours: number): FakeClock =>
  new FakeClock(new Date(Date.parse(PUBLISHED) + hours * HOUR_MS));

type Lanes = Record<string, { files: string; oldest_source: string | null }>;

async function records() {
  return getTestDb().execute<{
    version: string;
    status: string;
    published: number | null;
    started: number | null;
    loaded: number | null;
    lanes: Lanes | null;
  }>(
    sql`select version, status, extract(epoch from published_at)::float8 * 1000 as published,
               extract(epoch from load_started_at)::float8 * 1000 as started,
               extract(epoch from loaded_at)::float8 * 1000 as loaded, lanes
        from data_bundles order by version`,
    'objects',
  );
}

async function laneAlerts(): Promise<{ data: unknown; singletonKey: string | null }[]> {
  return (await peekQueue('ops.alert'))
    .filter((job) => (job.data as { kind?: string }).kind === 'lane_late')
    .map(({ data, singletonKey }) => ({ data, singletonKey }));
}

/** Polls, and returns the warnings of a late lane that the poll logged. */
async function poll(clock: FakeClock): Promise<RunJobResult['logs']> {
  const before = captureLogs().lines.length;
  const ran = await runJob(bundlePoll, {}, { clock });
  expect(ran.outcome).toBe('completed');
  return ran.logs.slice(before).filter((line) => line.parsed.event === 'bundle.lane_late');
}

const lane = (files: string) => ({ files, oldest_source: '2027-01-14' });
const LIVE: Lanes = { calendar: lane('c1'), people: lane('p1'), filings: lane('f1') };
const MATCHED = { ...emptyStats(), matched_at: '2027-01-14T06:30:00.000Z' };

beforeEach(async () => {
  await resetStorage();
});

describe('the alarm for an edition that is not written', () => {
  it('waits while the data engine is off', async () => {
    await insertDataBundle(getTestDb(), {
      version: fixtureVersion(PUBLISHED, 'full'),
      status: 'loaded',
      loadedAt: new Date(PUBLISHED),
      publishedAt: new Date(PUBLISHED),
      stats: MATCHED,
      lanes: LIVE,
    });
    const setEngine = (on: boolean) =>
      getTestDb().execute(
        sql`update app_flags set enabled = ${on}, updated_at = ${PUBLISHED}::timestamptz where key = 'data_engine_on'`,
      );
    await setEngine(false);
    await poll(at(40));
    expect(await laneAlerts()).toEqual([]);
    await setEngine(true);
    await poll(at(41));
    expect(await laneAlerts()).toEqual([
      expect.objectContaining({ singletonKey: 'lane_late:full:no_edition' }),
    ]);
  });
});

describe('the record of an edition', () => {
  it('says when it was published, when its load began and ended, and what its lanes bring', async () => {
    const version = fixtureVersion(PUBLISHED, 'full');
    await writeFixtureBundle({
      version,
      files: zzBundle({ today: TODAY, offices: 1, electionsPerOffice: 1 }),
      geometry: { ...zzGeometry(), version: fixtureVersion('2027-01-15T11:00:00Z', 'geometry') },
      pointer: true,
    });
    await poll(at(1));
    const [found] = await records();
    expect(found).toMatchObject({ version, status: 'loading', started: null, lanes: null });
    expect(found?.published).not.toBeNull();

    const [job] = await peekQueue('bundle.load');
    const loaded = await runJob(bundleLoad, job?.data as { bundleId: string; mode: 'new' }, {
      clock: at(2),
    });
    expect(loaded.outcome, String(loaded.error)).toBe('completed');
    const [after] = await records();
    expect(after).toMatchObject({
      status: 'loaded',
      published: found?.published,
      started: at(2).now().getTime(),
      loaded: at(2).now().getTime(),
    });
    expect(Object.keys(after?.lanes ?? {}).sort()).toEqual(
      expect.arrayContaining(['calendar', 'people']),
    );
    expect(after?.lanes?.people?.files).toMatch(/^[0-9a-f]{32}$/);
    expect(after?.lanes?.people?.oldest_source).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('the alarm of a lane', () => {
  async function refusedPeople(): Promise<string> {
    const db = getTestDb();
    await insertDataBundle(db, {
      version: fixtureVersion('2027-01-14T06:00:00Z', 'full'),
      status: 'loaded',
      loadedAt: new Date('2027-01-14T06:20:00Z'),
      stats: MATCHED,
      lanes: LIVE,
    });
    const version = fixtureVersion('2027-01-15T11:50:00Z', 'full');
    await insertDataBundle(db, {
      version,
      status: 'rejected',
      loadedAt: null,
      publishedAt: new Date(PUBLISHED),
      stats: { ...emptyStats(), gates: [{ name: 'references', passed: false, detail: null }] },
      lanes: { ...LIVE, people: lane('p2') },
    });
    return version;
  }

  it('is raised once a day for the lane that is behind, whatever a filings load does', async () => {
    const version = await refusedPeople();
    await insertDataBundle(getTestDb(), {
      version: fixtureVersion('2027-01-15T14:00:00Z', 'filings'),
      kind: 'filings',
      status: 'loaded',
      loadedAt: new Date('2027-01-15T14:05:00Z'),
      stats: MATCHED,
      lanes: { filings: lane('f2') },
    });
    expect(await poll(at(3))).toEqual([]);
    expect(await laneAlerts()).toEqual([]);
    expect(await poll(at(3.1))).toHaveLength(1);
    // The alert of a day is sent once, and so is its log line.
    expect(await poll(at(3.2))).toEqual([]);
    expect(await laneAlerts()).toEqual([
      {
        data: {
          kind: 'lane_late',
          values: { lane: 'people', hoursSince: 3, version, reason: 'rejected by references' },
        },
        singletonKey: 'lane_late:people',
      },
    ]);
  });

  it('is not raised for an edition an admin reverted, or rejected with no gate against it', async () => {
    const version = await refusedPeople();
    const settle = (change: ReturnType<typeof sql>) =>
      getTestDb().execute(sql`update data_bundles set ${change} where version = ${version}`);
    await settle(sql`status = 'reverted'`);
    expect(await poll(at(9))).toEqual([]);
    // A state's failed withdrawal gate stops that state alone: the rejection is still the admin's.
    const gates = JSON.stringify([{ name: 'withdrawal:ZZ', passed: false, detail: null }]);
    await settle(sql`status = 'rejected', stats = jsonb_set(stats, '{gates}', ${gates}::jsonb)`);
    expect(await poll(at(9))).toEqual([]);
    expect(await laneAlerts()).toEqual([]);
  });

  it('is raised for hourly filings editions that all hang in loading', async () => {
    await refusedPeople();
    // Each has its load job still, or the poll would settle it as failed.
    const enqueue = createEnqueue(await createTestBoss());
    for (let hour = 0; hour < 20; hour += 1) {
      const publishedAt = new Date(Date.parse(PUBLISHED) + hour * HOUR_MS);
      const { id } = await insertDataBundle(getTestDb(), {
        version: fixtureVersion(publishedAt.toISOString(), 'filings'),
        kind: 'filings',
        status: 'loading',
        loadedAt: null,
        publishedAt,
        stats: emptyStats(),
        lanes: { filings: lane(`f${String(hour + 2)}`) },
      });
      await enqueue('bundle.load', { bundleId: id, mode: 'new' });
    }
    await poll(at(19.5));
    expect(await laneAlerts()).toContainEqual({
      data: {
        kind: 'lane_late',
        values: expect.objectContaining({
          lane: 'filings',
          hoursSince: 19,
          reason: 'its load has not started',
        }) as unknown,
      },
      singletonKey: 'lane_late:filings',
    });
  });

  it('is not raised once a newer edition with the lane is live', async () => {
    await refusedPeople();
    await insertDataBundle(getTestDb(), {
      version: fixtureVersion('2027-01-15T14:00:00Z', 'full'),
      status: 'loaded',
      loadedAt: new Date('2027-01-15T14:20:00Z'),
      publishedAt: new Date('2027-01-15T14:00:00Z'),
      stats: MATCHED,
      lanes: { ...LIVE, people: lane('p3') },
    });
    await poll(at(9));
    expect(await laneAlerts()).toEqual([]);
  });
});
