import { insertLoadingBundle, revertBundle } from '@citizenrun/db/bundle';
import {
  captureLogs,
  fixtureVersion,
  getTestDb,
  insertDataBundle,
  resetStorage,
  snapshotCivic,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import type { FixtureBundleInput, FixtureRows } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { bundleLoad } from './load.ts';
import { REVERTABLE_LOADS, bundleRevert } from './revert.ts';

// J-bundle.revert: newest first, sample- bundles and old loads refused.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');
const HOUR_MS = 3_600_000;
const ADMIN_ID = newId();

function version(minute: number): string {
  return fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
}

function input(minute: number, files: FixtureRows): FixtureBundleInput {
  return { version: version(minute), files: structuredClone(files), geometry: zzGeometry() };
}

async function loadThroughJob(bundle: FixtureBundleInput, at: Date): Promise<string> {
  await writeFixtureBundle(bundle);
  const bundleId = await getTestDb().transaction((tx) =>
    insertLoadingBundle(tx, { version: bundle.version, kind: 'full' }),
  );
  if (bundleId === null) {
    throw new Error('A bundle of this version already exists.');
  }
  const started = await databaseNow();
  const result = await runJob(bundleLoad, { bundleId, mode: 'new' }, { clock: new FakeClock(at) });
  expect(result.outcome).toBe('completed');
  await loadedAt(bundleId, started);
  expect(await statusOf(bundleId)).toBe('loaded');
  return bundleId;
}

function revert(bundleId: string): Promise<RunJobResult> {
  return runJob(bundleRevert, { bundleId, adminId: ADMIN_ID }, { clock: new FakeClock(LATER) });
}

async function statusOf(bundleId: string): Promise<string> {
  const [found] = await getTestDb().execute<{ status: string }>(
    sql`select status from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return found?.status ?? 'missing';
}

async function count(table: string, where = sql``): Promise<number> {
  const [found] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)} ${where}`,
    'objects',
  );
  return found?.n ?? -1;
}

async function scoreAllJobs(): Promise<unknown[]> {
  return (await peekQueue('score.issues'))
    .map((job) => job.data)
    .filter(
      (data) =>
        typeof data === 'object' && data !== null && 'scope' in data && data.scope === 'all',
    );
}

/** The score.offices jobs a revert sent: those with the reason `revert`, with their singleton keys. */
async function revertScoringJobs(): Promise<{ data: unknown; singletonKey: string | null }[]> {
  return (await peekQueue('score.offices'))
    .filter(
      (job) =>
        typeof job.data === 'object' &&
        job.data !== null &&
        'reason' in job.data &&
        job.data.reason === 'revert',
    )
    .map((job) => ({ data: job.data, singletonKey: job.singletonKey }));
}

/** Eight loaded rows with no changes, oldest first, an hour apart. */
async function eightLoads(): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < 8; index += 1) {
    const bundle = await insertDataBundle(getTestDb(), {
      version: version(index),
      status: 'loaded',
      loadedAt: new Date(NOW.getTime() + index * HOUR_MS),
    });
    ids.push(bundle.id);
  }
  return ids;
}

/** Loads a bundle again under its own id, as E-ADM-03 does. */
async function loadAgain(bundleId: string, at: Date): Promise<void> {
  await setStatus(bundleId, 'loading');
  const started = await databaseNow();
  const result = await runJob(
    bundleLoad,
    { bundleId, mode: 'reload' },
    { clock: new FakeClock(at) },
  );
  expect(result.outcome).toBe('completed');
  await loadedAt(bundleId, started);
  expect(await statusOf(bundleId)).toBe('loaded');
}

async function databaseNow(): Promise<string> {
  const [found] = await getTestDb().execute<{ at: string }>(
    sql`select clock_timestamp()::text as at`,
    'objects',
  );
  return found?.at ?? '';
}

/** Dates a load by the clock that dates its records, as in production, not by the fake one. */
async function loadedAt(bundleId: string, started: string): Promise<void> {
  await getTestDb().execute(
    sql`update data_bundles set loaded_at = ${started}::timestamptz where id = ${bundleId}::uuid`,
  );
}

/** Adds a bundle that has not loaded yet, to be loaded after newer ones. */
async function waiting(bundle: FixtureBundleInput): Promise<string> {
  await writeFixtureBundle(bundle);
  const row = await insertDataBundle(getTestDb(), {
    version: bundle.version,
    status: 'rejected',
    loadedAt: null,
  });
  return row.id;
}

async function changesOf(bundleId: string): Promise<number> {
  return count('bundle_changes', sql`where bundle_id = ${bundleId}::uuid`);
}

async function setStatus(bundleId: string, status: string): Promise<void> {
  await getTestDb().execute(
    sql`update data_bundles set status = ${status} where id = ${bundleId}::uuid`,
  );
}

/** The fixture files with the first office titled `title`. */
function titled(title: string): FixtureRows {
  const files = zzBundle({ today: TODAY });
  const office = files.offices?.[0];
  if (office === undefined) {
    throw new Error('No office.');
  }
  office.title = title;
  return files;
}

/** An office's title now: the first one's unless a key is given. */
async function liveTitle(
  key = String(titled('').offices?.[0]?.source_key),
): Promise<string | undefined> {
  const [found] = await getTestDb().execute<{ title: string }>(
    sql`select title from offices where source_key = ${key}`,
    'objects',
  );
  return found?.title;
}

function refusals(): unknown[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'bundle.revert_refused')
    .map(({ parsed }) => [
      parsed.level,
      parsed.bundleId,
      parsed.reason,
      parsed.missing ?? parsed.older,
    ]);
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-bundle.revert', () => {
  it('reverting the first of two loads reverts both', async () => {
    const files = zzBundle({ today: TODAY });
    const first = await loadThroughJob(input(0, files), NOW);
    // The second load is built on the first: one office retitled.
    const next = structuredClone(files);
    const office = next.offices?.[0];
    if (office === undefined) {
      throw new Error('No office.');
    }
    office.title = 'Fixture Retitled Seat';
    const second = await loadThroughJob(input(1, next), LATER);

    const result = await revert(first);
    expect(result.outcome).toBe('completed');
    expect(await statusOf(first)).toBe('reverted');
    expect(await statusOf(second)).toBe('reverted');
    // Civic rows are retired, never deleted; every other row the loads inserted is gone.
    for (const table of ['jurisdictions', 'districts', 'offices', 'elections', 'people']) {
      expect(await count(table, sql`where retired_at is null`), table).toBe(0);
    }
    for (const table of ['office_powers', 'filing_tracks', 'officeholders', 'person_aliases']) {
      expect(await count(table), table).toBe(0);
    }
    expect(await scoreAllJobs()).toEqual([{ scope: 'all' }]);
    const reverted = captureLogs()
      .lines.filter((line) => line.parsed.event === 'bundle.reverted')
      .map((line) => line.parsed);
    expect(reverted.map((line) => [line.bundleId, line.count, line.keptCandidacies])).toEqual([
      [first, 2, 0],
    ]);
    expect(captureLogs().lines.some((line) => line.raw.includes(ADMIN_ID))).toBe(false);
  });

  it('an eighth-newest bundle is not revertable', async () => {
    const ids = await eightLoads();
    const before = await snapshotCivic(getTestDb());
    const oldest = ids[0] ?? '';
    const result = await revert(oldest);
    expect(result.outcome).toBe('permanent');
    for (const id of ids) {
      expect(await statusOf(id)).toBe('loaded');
    }
    expect(await snapshotCivic(getTestDb())).toEqual(before);
    expect(await scoreAllJobs()).toEqual([]);

    // The seventh-newest is among the REVERTABLE_LOADS: it and the six after it are reverted.
    expect(REVERTABLE_LOADS).toBe(7);
    expect((await revert(ids[1] ?? '')).outcome).toBe('completed');
    expect(await statusOf(oldest)).toBe('loaded');
    for (const id of ids.slice(1)) {
      expect(await statusOf(id)).toBe('reverted');
    }
  });

  it('a sample bundle is not revertable', async () => {
    const sample = await insertDataBundle(getTestDb(), {
      version: 'sample-20270101T000000Z-full',
      status: 'loaded',
      loadedAt: NOW,
    });
    const result = await revert(sample.id);
    expect(result.outcome).toBe('permanent');
    expect(await statusOf(sample.id)).toBe('loaded');
    expect(await scoreAllJobs()).toEqual([]);
  });

  it('money and records bundles are refused', async () => {
    const db = getTestDb();
    const full = await loadThroughJob(input(0, zzBundle({ today: TODAY })), NOW);
    const money = await insertDataBundle(db, {
      version: '20270115T070000Z-money',
      kind: 'money',
      status: 'loaded',
      loadedAt: LATER,
    });
    const records = await insertDataBundle(db, {
      version: '20270115T070000Z-records',
      kind: 'records',
      status: 'loaded',
      loadedAt: LATER,
    });
    const before = await snapshotCivic(db);
    for (const bundle of [money, records]) {
      const result = await revert(bundle.id);
      expect(result.outcome, bundle.kind).toBe('completed');
      expect(await statusOf(bundle.id), bundle.kind).toBe('loaded');
    }
    expect(await statusOf(full)).toBe('loaded');
    expect(await snapshotCivic(db)).toEqual(before);
    const refused = captureLogs()
      .lines.filter((line) => line.parsed.event === 'bundle.revert_refused')
      .map((line) => ({
        level: line.parsed.level,
        bundleId: line.parsed.bundleId,
        kind: line.parsed.kind,
      }));
    expect(refused).toEqual([
      { level: 'warn', bundleId: money.id, kind: 'money' },
      { level: 'warn', bundleId: records.id, kind: 'records' },
    ]);
    expect(await scoreAllJobs()).toEqual([]);
    expect(await revertScoringJobs()).toEqual([]);
  });

  it('a bundle that is not loaded, or unknown, is not revertable', async () => {
    const held = await insertDataBundle(getTestDb(), {
      version: version(1),
      status: 'held',
      loadedAt: null,
    });
    expect((await revert(held.id)).outcome).toBe('permanent');
    expect((await revert(newId())).outcome).toBe('permanent');
    expect(await statusOf(held.id)).toBe('held');
  });

  it('is idempotent', async () => {
    const files = zzBundle({ today: TODAY, offices: 2 });
    const bundleId = await loadThroughJob(input(0, files), NOW);
    expect((await revert(bundleId)).outcome).toBe('completed');
    const before = await snapshotCivic(getTestDb());
    const again = await revert(bundleId);
    expect(again.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('reverted');
    expect(await snapshotCivic(getTestDb())).toEqual(before);
    expect(await scoreAllJobs()).toHaveLength(1);
    expect(
      captureLogs().lines.filter((line) => line.parsed.event === 'bundle.revert.skipped'),
    ).toHaveLength(1);
  });

  it('a retry that finds the bundle reverted still sends the rescoring', async () => {
    const files = zzBundle({ today: TODAY, offices: 2 });
    const bundleId = await loadThroughJob(input(0, files), NOW);
    // An attempt that reverted and then stopped before it sent its follow-up.
    await revertBundle(getTestDb(), bundleId, LATER);
    expect(await scoreAllJobs()).toHaveLength(0);
    const retry = await runJob(
      bundleRevert,
      { bundleId, adminId: ADMIN_ID },
      { clock: new FakeClock(LATER), retryCount: 1 },
    );
    expect(retry.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('reverted');
    expect(await scoreAllJobs()).toHaveLength(1);
    expect(await revertScoringJobs()).toHaveLength(1);
  });

  it('a revert enqueues score.offices', async () => {
    const files = zzBundle({ today: TODAY, offices: 2 });
    const bundleId = await loadThroughJob(input(0, files), NOW);
    expect(await revertScoringJobs()).toEqual([]);
    const result = await revert(bundleId);
    expect(result.outcome).toBe('completed');
    expect(await revertScoringJobs()).toEqual([
      { data: { scope: 'all', reason: 'revert' }, singletonKey: null },
    ]);
    expect(await scoreAllJobs()).toEqual([{ scope: 'all' }]);
  });

  it('a busy lock re-sends the job', async () => {
    const bundle = await insertDataBundle(getTestDb(), {
      version: version(1),
      status: 'loaded',
      loadedAt: NOW,
    });
    const held = await withCivicLock(getTestDb(), () => revert(bundle.id));
    expect(held.ran).toBe(true);
    expect(await statusOf(bundle.id)).toBe('loaded');
    const jobs = await peekQueue('bundle.revert');
    expect(jobs.map((job) => ({ data: job.data, singletonKey: job.singletonKey }))).toEqual([
      { data: { bundleId: bundle.id, adminId: ADMIN_ID }, singletonKey: null },
    ]);
    expect(jobs[0]?.startAfter.getTime() ?? 0).toBeGreaterThan(Date.now() + 100_000);
    expect(
      captureLogs().lines.filter((line) => line.parsed.event === 'civic_lock.busy'),
    ).toHaveLength(1);
    expect(await scoreAllJobs()).toEqual([]);
    expect(await revertScoringJobs()).toEqual([]);
  });

  // A hold of the filings match and an admin's rejection both leave the rows of the load live.
  it.each(['held', 'rejected'])(
    'undoes a later bundle that is %s with its rows in place, newest first',
    async (status) => {
      const base = await loadThroughJob(input(0, titled('Fixture Base')), NOW);
      const target = await loadThroughJob(input(1, titled('Fixture Target')), NOW);
      // The middle one changes a second title too, which the newest leaves as it is.
      const middleFiles = titled('Fixture Middle');
      const second = middleFiles.offices?.[1];
      if (second === undefined) {
        throw new Error('No second office.');
      }
      const secondKey = String(second.source_key);
      const secondTitle = await liveTitle(secondKey);
      second.title = 'Fixture Second';
      const middle = await loadThroughJob(input(2, middleFiles), NOW);
      await setStatus(middle, status);
      const newestFiles = structuredClone(middleFiles);
      Object.assign(newestFiles.offices?.[0] ?? {}, { title: 'Fixture Newest' });
      const newest = await loadThroughJob(input(3, newestFiles), LATER);

      const result = await revert(target);
      expect(result.outcome).toBe('completed');
      expect(await liveTitle()).toBe('Fixture Base');
      expect(await liveTitle(secondKey)).toBe(secondTitle);
      expect(await statusOf(base)).toBe('loaded');
      for (const id of [target, middle, newest]) {
        expect(await statusOf(id)).toBe('reverted');
      }
    },
  );

  it('undoes only the last load of a bundle that was reverted and loaded again', async () => {
    await loadThroughJob(input(0, titled('Fixture Base')), NOW);
    const bad = await loadThroughJob(input(1, titled('Fixture Bad')), NOW);
    const good = await loadThroughJob(input(2, titled('Fixture Good')), NOW);
    expect((await revert(bad)).outcome).toBe('completed');
    expect(await liveTitle()).toBe('Fixture Base');
    // Before the nightly cleanup, so the records of the first load were still there.
    await loadAgain(good, LATER);
    expect(await liveTitle()).toBe('Fixture Good');

    expect((await revert(good)).outcome).toBe('completed');
    expect(await liveTitle()).toBe('Fixture Base');
    expect(await statusOf(bad)).toBe('reverted');
  });

  it('refuses when an older bundle was loaded again over the one to be reverted', async () => {
    const older = await loadThroughJob(input(0, titled('Fixture Older')), NOW);
    const target = await loadThroughJob(input(1, titled('Fixture Target')), NOW);
    await setStatus(target, 'held');
    await loadAgain(older, LATER);
    await loadAgain(target, LATER);
    expect(await liveTitle()).toBe('Fixture Target');
    const before = await snapshotCivic(getTestDb());

    expect((await revert(target)).outcome).toBe('permanent');
    expect(refusals()).toEqual([['warn', target, 'older_bundle_loaded_since', [older]]]);
    expect(await snapshotCivic(getTestDb())).toEqual(before);
    expect(await statusOf(target)).toBe('loaded');
    expect(await revertScoringJobs()).toEqual([]);
    // The older one takes the newer one with it.
    expect((await revert(older)).outcome).toBe('completed');
    expect(await statusOf(older)).toBe('reverted');
    expect(await statusOf(target)).toBe('reverted');
    expect(await count('offices', sql`where retired_at is null`)).toBe(0);
  });

  describe('an older bundle that wrote since, held or rejected with its rows in place', () => {
    /** The older one loaded again between two loads of the target, and left `status`. */
    async function between(status: string): Promise<{ older: string; target: string }> {
      const older = await loadThroughJob(input(1, titled('Fixture Older')), NOW);
      const target = await loadThroughJob(input(3, titled('Fixture Target')), NOW);
      await setStatus(target, 'held');
      await loadAgain(older, LATER);
      await setStatus(older, status);
      await loadAgain(target, LATER);
      expect(await liveTitle()).toBe('Fixture Target');
      return { older, target };
    }

    it.each(['held', 'rejected'])('is undone with the target when %s', async (status) => {
      const base = await loadThroughJob(input(0, titled('Fixture Base')), NOW);
      const { older, target } = await between(status);

      expect((await revert(target)).outcome).toBe('completed');
      expect(refusals()).toEqual([]);
      expect(await liveTitle()).toBe('Fixture Base');
      expect(await statusOf(older)).toBe('reverted');
      expect(await statusOf(target)).toBe('reverted');
      expect(await statusOf(base)).toBe('loaded');
    });

    it('stops the revert when its records are deleted', async () => {
      await loadThroughJob(input(0, titled('Fixture Base')), NOW);
      const { older, target } = await between('rejected');
      await getTestDb().execute(
        sql`update data_bundles set changes_purged_at = now() where id = ${older}::uuid`,
      );
      expect((await revert(target)).outcome).toBe('permanent');
      expect(refusals()).toEqual([['warn', target, 'undo_records_deleted', [older]]]);
      expect(await liveTitle()).toBe('Fixture Target');
      expect(await statusOf(older)).toBe('rejected');
    });

    it('takes in what a loaded one between them wrote over it, by a revert of that one', async () => {
      const base = await loadThroughJob(input(0, titled('Fixture Base')), NOW);
      const older = await loadThroughJob(input(1, titled('Fixture Older')), NOW);
      const middle = await loadThroughJob(input(2, titled('Fixture Middle')), NOW);
      const target = await loadThroughJob(input(3, titled('Fixture Target')), NOW);
      await setStatus(target, 'held');
      await setStatus(middle, 'held');
      await loadAgain(older, LATER);
      await setStatus(older, 'held');
      await setStatus(middle, 'loaded');
      await loadAgain(target, LATER);

      expect((await revert(target)).outcome).toBe('permanent');
      expect(refusals()).toEqual([['warn', target, 'older_bundle_loaded_since', [middle]]]);
      expect(await liveTitle()).toBe('Fixture Target');
      expect((await revert(middle)).outcome).toBe('completed');
      expect(await liveTitle()).toBe('Fixture Base');
      for (const id of [older, middle, target]) {
        expect(await statusOf(id)).toBe('reverted');
      }
      expect(await statusOf(base)).toBe('loaded');
    });
  });

  describe('a bundle loaded since over the content it holds, which leaves no record', () => {
    /** The older one's load finds the target's content in place. */
    async function sameContent(): Promise<{ older: string; target: string }> {
      await loadThroughJob(input(0, titled('Fixture Base')), NOW);
      const older = await waiting(input(1, titled('Fixture Same')));
      const target = await loadThroughJob(input(2, titled('Fixture Same')), NOW);
      await setStatus(target, 'held');
      await loadAgain(older, LATER);
      expect(await changesOf(older)).toBe(0);
      await setStatus(target, 'loaded');
      return { older, target };
    }

    it('refuses for an older one that is loaded', async () => {
      const { older, target } = await sameContent();
      expect((await revert(target)).outcome).toBe('permanent');
      expect(refusals()).toEqual([['warn', target, 'older_bundle_loaded_since', [older]]]);
      expect(await liveTitle()).toBe('Fixture Same');
      expect((await revert(older)).outcome).toBe('completed');
      expect(await liveTitle()).toBe('Fixture Base');
      expect(await statusOf(target)).toBe('reverted');
    });

    it('undoes an older one that is held', async () => {
      const { older, target } = await sameContent();
      await setStatus(older, 'held');
      expect((await revert(target)).outcome).toBe('completed');
      expect(await liveTitle()).toBe('Fixture Base');
      expect(await statusOf(older)).toBe('reverted');
    });

    it('undoes a later one that is rejected', async () => {
      const base = await loadThroughJob(input(0, titled('Fixture Base')), NOW);
      const target = await waiting(input(1, titled('Fixture Same')));
      const later = await loadThroughJob(input(2, titled('Fixture Same')), NOW);
      await setStatus(later, 'rejected');
      // Another one puts the first title back, so that the target has something to write.
      const back = await loadThroughJob(input(3, titled('Fixture Base')), NOW);
      await setStatus(back, 'rejected');
      await loadAgain(target, LATER);
      await setStatus(target, 'held');
      const written = await changesOf(later);
      await loadAgain(later, LATER);
      expect(await changesOf(later)).toBe(written);
      await setStatus(later, 'rejected');
      await setStatus(target, 'loaded');

      expect((await revert(target)).outcome).toBe('completed');
      expect(await liveTitle()).toBe('Fixture Base');
      for (const id of [target, later, back]) {
        expect(await statusOf(id)).toBe('reverted');
      }
      expect(await statusOf(base)).toBe('loaded');
    });
  });

  it('refuses when the older bundle wrote only over a later one that is undone with it', async () => {
    const older = await loadThroughJob(input(0, titled('Fixture Older')), NOW);
    // The target changes nothing.
    const target = await loadThroughJob(input(1, titled('Fixture Older')), NOW);
    const later = await loadThroughJob(input(2, titled('Fixture Later')), NOW);
    await setStatus(target, 'held');
    await setStatus(later, 'held');
    await loadAgain(older, LATER);
    await loadAgain(target, LATER);

    expect((await revert(target)).outcome).toBe('permanent');
    expect(refusals()).toEqual([['warn', target, 'older_bundle_loaded_since', [older]]]);
    expect(await liveTitle()).toBe('Fixture Older');
  });

  it('leaves alone a later rejected bundle without its records that last loaded before', async () => {
    await loadThroughJob(input(0, titled('Fixture Base')), NOW);
    const target = await insertDataBundle(getTestDb(), {
      version: version(1),
      status: 'rejected',
      loadedAt: null,
    });
    await writeFixtureBundle(input(1, titled('Fixture Target')));
    const before = await loadThroughJob(input(2, titled('Fixture Before')), NOW);
    await loadAgain(before, NOW);
    await setStatus(before, 'rejected');
    // Its load was an hour ago by the clock that dates the records, which are gone.
    await getTestDb().execute(
      sql`update data_bundles set loaded_at = now() - interval '1 hour', changes_purged_at = now()
          where id = ${before}::uuid`,
    );
    await getTestDb().execute(sql`delete from bundle_changes where bundle_id = ${before}::uuid`);
    await loadAgain(target.id, LATER);

    expect((await revert(target.id)).outcome).toBe('completed');
    expect(await liveTitle()).toBe('Fixture Before');
    expect(await statusOf(before)).toBe('rejected');

    // Loaded again since the target wrote, it may have written over it.
    await loadAgain(target.id, LATER);
    await getTestDb().execute(
      sql`update data_bundles set loaded_at = now() where id = ${before}::uuid`,
    );
    expect((await revert(target.id)).outcome).toBe('permanent');
    expect(refusals()).toEqual([['warn', target.id, 'undo_records_deleted', [before]]]);
    expect(await liveTitle()).toBe('Fixture Target');
  });

  it('undoes the writes of two bundles in the order they were made when they took turns', async () => {
    await loadThroughJob(input(0, titled('Fixture Base')), NOW);
    // The target changes another title at first; loaded again, it puts the first one back over the
    // held bundle's.
    const files = titled('Fixture Base');
    Object.assign(files.offices?.[1] ?? {}, { title: 'Fixture Second' });
    const target = await loadThroughJob(input(1, files), NOW);
    const held = await loadThroughJob(input(2, titled('Fixture Held')), NOW);
    await setStatus(held, 'held');
    await loadAgain(target, LATER);
    expect(await liveTitle()).toBe('Fixture Base');

    expect((await revert(target)).outcome).toBe('completed');
    expect(await liveTitle()).toBe('Fixture Base');
    expect(await statusOf(target)).toBe('reverted');
    expect(await statusOf(held)).toBe('reverted');
  });

  it('leaves alone a later bundle that wrote nothing, or wrote before the reverted one did', async () => {
    const base = await loadThroughJob(input(0, titled('Fixture Base')), NOW);
    const target = await insertDataBundle(getTestDb(), {
      version: version(1),
      status: 'rejected',
      loadedAt: null,
    });
    await writeFixtureBundle(input(1, titled('Fixture Target')));
    const before = await loadThroughJob(input(2, titled('Fixture Before')), NOW);
    await setStatus(before, 'rejected');
    const unwritten = await insertDataBundle(getTestDb(), {
      version: version(3),
      status: 'held',
      loadedAt: null,
    });
    await loadAgain(target.id, LATER);
    expect(await liveTitle()).toBe('Fixture Target');

    expect((await revert(target.id)).outcome).toBe('completed');
    expect(await liveTitle()).toBe('Fixture Before');
    expect(await statusOf(target.id)).toBe('reverted');
    expect(await statusOf(before)).toBe('rejected');
    expect(await statusOf(unwritten.id)).toBe('held');
    expect(await statusOf(base)).toBe('loaded');
  });

  it.each(['loaded', 'rejected'])(
    'refuses, and undoes nothing, when undo records of a later %s bundle were deleted',
    async (status) => {
      const target = await loadThroughJob(input(0, titled('Fixture Target')), NOW);
      const later = await loadThroughJob(input(1, titled('Fixture Later')), NOW);
      await setStatus(later, status);
      // Loaded now, by the clock that dates the records, and before the newest.
      await getTestDb().execute(
        sql`update data_bundles set loaded_at = now(), changes_purged_at = now()
            where id = ${later}::uuid`,
      );
      const newest = await loadThroughJob(input(2, titled('Fixture Newest')), LATER);
      const before = await snapshotCivic(getTestDb());

      const result = await revert(target);
      expect(result.outcome).toBe('permanent');
      expect(refusals()).toEqual([['warn', target, 'undo_records_deleted', [later]]]);
      expect(await snapshotCivic(getTestDb())).toEqual(before);
      expect(await statusOf(target)).toBe('loaded');
      expect(await statusOf(newest)).toBe('loaded');
      expect(await revertScoringJobs()).toEqual([]);
      // It is refused itself too; the one after it is whole.
      await setStatus(later, 'loaded');
      expect((await revert(later)).outcome).toBe('permanent');
      expect((await revert(newest)).outcome).toBe('completed');
      expect(await liveTitle()).toBe('Fixture Later');
    },
  );
});
