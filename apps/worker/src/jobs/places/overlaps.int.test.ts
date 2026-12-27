import { createEnqueue } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestDb,
  insertDistrict,
  insertJurisdiction,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { createPlacesOverlapsJob, placesOverlapsJob } from './overlaps.ts';

// J-places.overlaps over one county, a city in it and a district over both. No permanent failure:
// every error of the run is retried.

async function pairs(): Promise<string[]> {
  const rows = await getTestDb().execute<{ pair: string }>(
    sql`select p.source_key || ' > ' || d.source_key as pair
        from district_overlaps o
        join districts p on p.id = o.place_id
        join districts d on d.id = o.district_id
        order by pair`,
    'objects',
  );
  return rows.map((row) => row.pair);
}

/** Runs the job and returns what it queued. */
async function queuedBy(job = placesOverlapsJob): Promise<unknown[]> {
  const queued: unknown[] = [];
  const result = await runJob(
    job,
    {},
    {
      enqueue: (name, payload) => {
        queued.push([name, payload]);
        return Promise.resolve(null);
      },
    },
  );
  expect(result.outcome).toBe('completed');
  return queued;
}

const TILES = ['tiles.prewarm', { reason: 'manual' }];

function lastRun(): unknown {
  const lines = captureLogs().lines.filter((line) => line.parsed.event === 'places.overlaps.done');
  return lines.at(-1)?.parsed;
}

describe('J-places.overlaps', () => {
  beforeEach(async () => {
    const db = getTestDb();
    const jurisdictionId = (await insertJurisdiction(db, { state: 'ZZ' })).id;
    const districts = [
      ['tiger:county:99001', 'county', '-100 40, -99 40, -99 41, -100 41, -100 40'],
      [
        'tiger:place:9900001',
        'local',
        '-99.8 40.2, -99.7 40.2, -99.7 40.3, -99.8 40.3, -99.8 40.2',
      ],
      ['tiger:cd:9901', 'federal', '-101 39, -98 39, -98 42, -101 42, -101 39'],
    ] as const;
    for (const [sourceKey, level, ring] of districts) {
      await insertDistrict(db, { sourceKey, level, wkt: `POLYGON((${ring}))`, jurisdictionId });
    }
  });

  it('works out every place', async () => {
    expect((await runJob(placesOverlapsJob, {})).outcome).toBe('completed');
    expect(await pairs()).toEqual(
      expect.arrayContaining([
        'tiger:county:99001 > tiger:cd:9901',
        'tiger:county:99001 > tiger:place:9900001',
        'tiger:place:9900001 > tiger:cd:9901',
        'tiger:place:9900001 > tiger:county:99001',
      ]),
    );
    expect(lastRun()).toMatchObject({ more: false });
  });

  it('is idempotent', async () => {
    expect((await runJob(placesOverlapsJob, {})).outcome).toBe('completed');
    const all = await pairs();
    expect(all).not.toEqual([]);
    expect((await runJob(placesOverlapsJob, {})).outcome).toBe('completed');
    expect(lastRun()).toMatchObject({ districts: 0, more: false });
    expect(await pairs()).toEqual(all);
  });

  it('queues the next run when its time is up', async () => {
    const job = createPlacesOverlapsJob({ budgetMs: -1 });
    const result = await runJob(job, {});
    expect(result.outcome).toBe('completed');
    expect(lastRun()).toMatchObject({ districts: 0, more: true });
    expect(await pairs()).toEqual([]);
  });

  it('has the tiles built again once, after the last of the work', async () => {
    // Out of time with work left: only the next run.
    expect(await queuedBy(createPlacesOverlapsJob({ budgetMs: -1 }))).toEqual([
      ['places.overlaps', {}],
    ]);
    expect(await queuedBy(createPlacesOverlapsJob({ batchSize: 1 }))).toEqual([TILES]);
    expect(lastRun()).toMatchObject({ districts: 2, more: false });
    // The run that follows those tiles finds nothing due, so it ends there.
    expect(await queuedBy()).toEqual([]);
    expect(lastRun()).toMatchObject({ districts: 0, more: false });
    await getTestDb().execute(
      sql`update districts set geom_hash = 'moved' where source_key = 'tiger:place:9900001'`,
    );
    expect(await queuedBy()).toEqual([TILES]);
    expect(await queuedBy()).toEqual([]);
  });

  it('has the tiles built after a build that is running', async () => {
    const boss = await createTestBoss();
    const states = async (): Promise<unknown[]> =>
      (
        await getTestDb().execute<{ state: string; reason: string }>(
          sql`select state::text as state, data ->> 'reason' as reason from pgboss.job
              where name = 'tiles.prewarm' order by created_on`,
          'objects',
        )
      ).map((row) => [row.state, row.reason]);
    try {
      await createEnqueue(boss)('tiles.prewarm', { reason: 'score' });
      expect(await boss.fetch('tiles.prewarm')).toHaveLength(1);
      expect((await runJob(placesOverlapsJob, {})).outcome).toBe('completed');
      expect(await states()).toEqual([
        ['active', 'score'],
        ['created', 'manual'],
      ]);
    } finally {
      await getTestDb().execute(sql`delete from pgboss.job where name = 'tiles.prewarm'`);
      await boss.stop({ graceful: false });
    }
  });
});
