import { createHash } from 'node:crypto';
import type { Enqueue } from '@citizenrun/db';
import {
  BundleStatsSchema,
  firstFailedGate,
  insertLoadingBundle,
  revertBundle,
} from '@citizenrun/db/bundle';
import type { BundleStats } from '@citizenrun/db/bundle';
import {
  GATE_FAULTS,
  HOLD_FAULTS,
  captureLogs,
  fixtureEnqueue,
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureVersion,
  getTestDb,
  getTestObject,
  insertDataBundle,
  insertDeclaration,
  insertFollow,
  loadFixture,
  putTestObject,
  resetStorage,
  snapshotCivic,
  writeFixtureBundle,
  zzBundle,
  zzGeometry,
  zzPhotoJpeg,
} from '@citizenrun/db/testing';
import type { FixtureBundleInput, FixtureRows, GateFault } from '@citizenrun/db/testing';
import {
  FILE_FIRST_REVISION,
  LOADER_SCHEMA_REVISION,
  NotifyEventSchema,
  civicId,
  electionKey,
  filingTrackKey,
  newId,
  officeholderKey,
  partBehindCheck,
  stateJurisdictionKey,
  tigerDistrictKey,
} from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { notifyEvent } from '../notify/event.ts';
import { filingsMatch } from './filings-match.ts';
import { bundleLoad } from './load.ts';

// J-bundle.load over the load core: the job's outcomes, alerts, supersession and failure path.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T06:00:00Z');
const LATER = new Date('2027-01-16T06:00:00Z');

type Mode = 'new' | 'approved' | 'reload';

function version(minute: number): string {
  return fixtureVersion(`2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function input(
  minute: number,
  files: FixtureRows = zzBundle({ today: TODAY }),
): FixtureBundleInput {
  return { version: version(minute), files: structuredClone(files), geometry: zzGeometry() };
}

/** A valid ZZ bundle with one photo, as the gate faults expect. */
async function photoInput(minute: number): Promise<FixtureBundleInput> {
  const photo = await zzPhotoJpeg();
  return {
    version: version(minute),
    files: zzBundle({ today: TODAY, photoSha: sha256(photo) }),
    geometry: zzGeometry(),
    assets: [{ kind: 'photo', bytes: photo }],
  };
}

/** Writes the bundle and inserts its `loading` row, as J-bundle.poll does. */
async function publishLoading(bundle: FixtureBundleInput): Promise<string> {
  await writeFixtureBundle(bundle);
  const id = await getTestDb().transaction((tx) =>
    insertLoadingBundle(tx, { version: bundle.version, kind: 'full' }),
  );
  if (id === null) {
    throw new Error('A bundle of this version already exists.');
  }
  return id;
}

function load(
  bundleId: string,
  mode: Mode = 'new',
  at: Date = NOW,
  retryCount = 0,
): Promise<RunJobResult> {
  return runJob(bundleLoad, { bundleId, mode }, { clock: new FakeClock(at), retryCount });
}

/** Publishes and loads a bundle through the job; it must end loaded. */
async function loadThroughJob(bundle: FixtureBundleInput, at: Date = NOW): Promise<string> {
  const bundleId = await publishLoading(bundle);
  const result = await load(bundleId, 'new', at);
  expect(result.outcome).toBe('completed');
  expect(await statusOf(bundleId)).toBe('loaded');
  return bundleId;
}

async function row(bundleId: string): Promise<{ status: string; stats: BundleStats | null }> {
  const [found] = await getTestDb().execute<{ status: string; stats: unknown }>(
    sql`select status, stats from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No such bundle.');
  }
  return {
    status: found.status,
    stats: found.stats === null ? null : BundleStatsSchema.parse(found.stats),
  };
}

async function statusOf(bundleId: string): Promise<string> {
  return (await row(bundleId)).status;
}

/** True when the bundle's rows were written: `loaded_at` is set in their transaction. */
async function rowsInPlace(bundleId: string): Promise<boolean> {
  const [found] = await getTestDb().execute<{ written: boolean }>(
    sql`select loaded_at is not null as written from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return found?.written ?? false;
}

async function changeIds(bundleId: string): Promise<string[]> {
  const rows = await getTestDb().execute<{ id: string }>(
    sql`select id::text as id from bundle_changes where bundle_id = ${bundleId}::uuid order by bundle_changes.id`,
    'objects',
  );
  return rows.map((change) => change.id);
}

async function setStatus(bundleId: string, status: string): Promise<void> {
  await getTestDb().execute(
    sql`update data_bundles set status = ${status} where id = ${bundleId}::uuid`,
  );
}

type AlertData = { kind: string; values: Record<string, unknown> };

async function alerts(kind: string): Promise<AlertData[]> {
  const found: AlertData[] = [];
  for (const job of await peekQueue('ops.alert')) {
    const data = job.data as AlertData; // jobs this file's runs sent through the payload schema
    if (data.kind === kind) {
      found.push(data);
    }
  }
  return found;
}

class FixtureSendError extends Error {
  override readonly name = 'FixtureSendError';
}

/** The fixture enqueue, except that a send to `refused` fails. */
async function refusingEnqueue(refused: string): Promise<Enqueue> {
  const send = await fixtureEnqueue();
  return (name, payload, options) =>
    name === refused
      ? Promise.reject(new FixtureSendError('fixture send refused'))
      : send(name, payload, options);
}

async function allBundleAlerts(): Promise<AlertData[]> {
  return [
    ...(await alerts('bundle_rejected')),
    ...(await alerts('bundle_held')),
    ...(await alerts('bundle_stale')),
  ];
}

async function changesOf(bundleId: string): Promise<number> {
  const [found] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from bundle_changes where bundle_id = ${bundleId}::uuid`,
    'objects',
  );
  return found?.n ?? -1;
}

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

async function expectGateRejects(fault: GateFault): Promise<void> {
  const db = getTestDb();
  let base: FixtureBundleInput;
  if (fault.needsPriorLoad) {
    // The shrink gates compare with 1,000 live rows: office powers and officeholders.
    const files = zzBundle({ today: TODAY, offices: 1000, electionsPerOffice: 1, results: 1 });
    await loadFixture(db, input(0, files), { now: NOW });
    // The prior load's results queued its filings match; these cases are about the gates, so it is
    // settled here, or the next load would wait for it (J-bundle.load step 3).
    await db.execute(
      sql`update pgboss.job set state = 'completed'::pgboss.job_state where name = 'filings.match'`,
    );
    base = input(1, files);
  } else {
    base = await photoInput(1);
  }
  const before = await snapshotCivic(db);
  const bundleId = await publishLoading(fault.build(base));
  const result = await load(bundleId, 'new', LATER);
  expect(result.outcome).toBe('completed');
  const stored = await row(bundleId);
  expect(stored.status).toBe('rejected');
  expect(stored.stats === null ? null : firstFailedGate(stored.stats)?.name).toBe(fault.gate);
  expect(await rowsInPlace(bundleId)).toBe(false);
  const rejected = await alerts('bundle_rejected');
  expect(rejected).toEqual([
    { kind: 'bundle_rejected', values: { bundleId, version: base.version, gate: fault.gate } },
  ]);
  expect(await snapshotCivic(db)).toEqual(before);
  expect(events('bundle.rejected').map((line) => line.gate)).toEqual([fault.gate]);
}

async function holdCase(label: string): Promise<void> {
  const fault = HOLD_FAULTS.find((candidate) => candidate.label === label);
  if (fault === undefined) {
    throw new Error(`No hold fault ${label}.`);
  }
  const db = getTestDb();
  const files = fault.first(TODAY);
  await loadFixture(db, input(0, files), { now: NOW });
  const bundleId = await publishLoading(fault.build(input(1, files), files));
  const result = await load(bundleId, 'new', LATER);
  expect(result.outcome).toBe('completed');
  const stored = await row(bundleId);
  if (fault.hold === null) {
    expect(stored.status).toBe('loaded');
    expect(await alerts('bundle_held')).toEqual([]);
    return;
  }
  expect(stored.status).toBe('held');
  expect(stored.stats?.holds).toEqual([fault.hold]);
  expect(await rowsInPlace(bundleId)).toBe(false);
  expect(await alerts('bundle_held')).toEqual([
    { kind: 'bundle_held', values: { bundleId, version: version(1) } },
  ]);
  expect(await alerts('bundle_rejected')).toEqual([]);
  expect(events('bundle.held').map((line) => line.holds)).toEqual([[fault.hold]]);
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-bundle.load', () => {
  describe('each gate rejects with one alert', () => {
    for (const fault of GATE_FAULTS) {
      it(`${fault.label} rejects at ${fault.gate}`, async () => {
        await expectGateRejects(fault);
      });
    }
  });

  describe('each hold holds with one alert', () => {
    for (const fault of HOLD_FAULTS) {
      it(`${fault.label} ${fault.hold === null ? 'loads with no alert' : `holds at ${fault.hold}`}`, async () => {
        await holdCase(fault.label);
      });
    }
  });

  it('an approved load skips the holds', async () => {
    const fault = HOLD_FAULTS.find((candidate) => candidate.label === 'offices-over');
    if (fault === undefined) {
      throw new Error('No offices-over fault.');
    }
    const files = fault.first(TODAY);
    await loadFixture(getTestDb(), input(0, files), { now: NOW });
    const bundleId = await publishLoading(fault.build(input(1, files), files));
    await load(bundleId, 'new', LATER);
    expect(await statusOf(bundleId)).toBe('held');
    // E-ADM-04 sets the row to loading in the transaction that sends the approved load.
    await setStatus(bundleId, 'loading');
    const approved = await load(bundleId, 'approved', LATER);
    expect(approved.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    expect(await alerts('bundle_held')).toHaveLength(1);
  });

  it('autoApproveBundleHolds loads a new bundle past holds with no held alert', async () => {
    const fault = HOLD_FAULTS.find((candidate) => candidate.label === 'offices-over');
    if (fault === undefined) {
      throw new Error('No offices-over fault.');
    }
    const files = fault.first(TODAY);
    await loadFixture(getTestDb(), input(0, files), { now: NOW });
    const bundleId = await publishLoading(fault.build(input(1, files), files));
    const result = await runJob(
      bundleLoad,
      { bundleId, mode: 'new' },
      { clock: new FakeClock(LATER), env: { autoApproveBundleHolds: true } },
    );
    expect(result.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    expect(await alerts('bundle_held')).toHaveLength(0);
  });

  it('a reload of a rejected or reverted bundle loads', async () => {
    const db = getTestDb();
    const first = input(0);
    await writeFixtureBundle(first);
    const rejected = await insertDataBundle(db, {
      version: first.version,
      status: 'rejected',
      loadedAt: null,
    });
    // E-ADM-03 sets the row to loading in the transaction that sends the reload.
    await setStatus(rejected.id, 'loading');
    expect((await load(rejected.id, 'reload')).outcome).toBe('completed');
    expect(await statusOf(rejected.id)).toBe('loaded');

    const second = await loadThroughJob(input(1), LATER);
    await revertBundle(db, second, LATER);
    expect(await statusOf(second)).toBe('reverted');
    await setStatus(second, 'loading');
    expect((await load(second, 'reload', LATER)).outcome).toBe('completed');
    expect(await statusOf(second)).toBe('loaded');
    expect(await allBundleAlerts()).toEqual([]);
  });

  it('a reload under a newer loaded bundle is superseded', async () => {
    const db = getTestDb();
    const older = input(0);
    await writeFixtureBundle(older);
    const newer = await loadThroughJob(input(1));
    const before = await snapshotCivic(db);
    const reloaded = await insertDataBundle(db, {
      version: older.version,
      status: 'loading',
      loadedAt: null,
    });
    expect((await load(reloaded.id, 'reload')).outcome).toBe('completed');
    const stored = await row(reloaded.id);
    expect(stored.status).toBe('rejected');
    expect(stored.stats?.gates).toEqual([
      { name: 'superseded', passed: false, detail: version(1) },
    ]);
    expect(await statusOf(newer)).toBe('loaded');
    expect(await snapshotCivic(db)).toEqual(before);
    expect(await allBundleAlerts()).toEqual([]);
  });

  it('a superseded new bundle is rejected', async () => {
    const db = getTestDb();
    await insertDataBundle(db, { version: version(5), status: 'loaded', loadedAt: NOW });
    // A sample- version sorts above every real one and never supersedes (D-458).
    await insertDataBundle(db, {
      version: 'sample-20270101T000000Z-full',
      status: 'loaded',
      loadedAt: NOW,
    });
    const older = await db.transaction((tx) =>
      insertLoadingBundle(tx, { version: version(1), kind: 'full' }),
    );
    if (older === null) {
      throw new Error('No loading row.');
    }
    expect((await load(older)).outcome).toBe('completed');
    const stored = await row(older);
    expect(stored.status).toBe('rejected');
    expect(stored.stats === null ? null : firstFailedGate(stored.stats)).toEqual({
      name: 'superseded',
      passed: false,
      detail: version(5),
    });
    expect(await allBundleAlerts()).toEqual([]);
  });

  it('a row that is not loading is left alone', async () => {
    const db = getTestDb();
    let minute = 0;
    for (const status of ['loaded', 'held', 'rejected'] as const) {
      for (const mode of ['new', 'approved', 'reload'] as const) {
        minute += 1;
        const bundle = await insertDataBundle(db, {
          version: version(minute),
          status,
          loadedAt: status === 'loaded' ? NOW : null,
        });
        const before = await snapshotCivic(db);
        const result = await load(bundle.id, mode);
        expect(result.outcome, `${status} ${mode}`).toBe('completed');
        expect(await row(bundle.id), `${status} ${mode}`).toEqual({ status, stats: null });
        expect(await snapshotCivic(db)).toEqual(before);
      }
    }
    expect(events('bundle.load.skipped')).toHaveLength(9);
    expect(await allBundleAlerts()).toEqual([]);
  });

  it('an unknown bundle is a permanent failure', async () => {
    const result = await load(newId());
    expect(result.outcome).toBe('permanent');
  });

  it('the last failed attempt ends rejected with load_error', async () => {
    const db = getTestDb();
    const bundleId = await publishLoading(input(0));
    await db.execute(
      sql`create function fixture_raise() returns trigger language plpgsql as $$ begin raise exception 'fixture failure'; end $$`,
    );
    await db.execute(
      sql`create trigger fixture_raise before insert on offices for each row execute function fixture_raise()`,
    );
    try {
      for (const retryCount of [0, 1]) {
        const attempt = await load(bundleId, 'new', NOW, retryCount);
        expect(attempt.outcome, `attempt ${String(retryCount + 1)}`).toBe('failed');
        expect(await statusOf(bundleId)).toBe('loading');
        expect(await alerts('bundle_rejected')).toEqual([]);
      }
      const last = await load(bundleId, 'new', NOW, 2);
      expect(last.outcome).toBe('failed');
    } finally {
      await db.execute(sql`drop trigger fixture_raise on offices`);
      await db.execute(sql`drop function fixture_raise()`);
    }
    const stored = await row(bundleId);
    expect(stored.status).toBe('rejected');
    const gate = stored.stats === null ? null : firstFailedGate(stored.stats);
    expect(gate?.name).toBe('load_error');
    // The final-failure hook finds the row settled and adds no gate and no second alert.
    expect(stored.stats?.gates.filter((entry) => !entry.passed)).toHaveLength(1);
    // The error's class, never its message.
    expect(gate?.detail).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
    expect(JSON.stringify(stored.stats)).not.toContain('fixture failure');
    expect(await alerts('bundle_rejected')).toEqual([
      { kind: 'bundle_rejected', values: { bundleId, version: version(0), gate: 'load_error' } },
    ]);
    const raw = captureLogs()
      .lines.map((line) => line.raw)
      .join('\n');
    expect(raw).not.toContain('fixture failure');
  });

  it('a load that fails after its rows were written is rejected and says they are in place', async () => {
    const { bundleId } = await changingBundle(1);
    // The record step sends this after the rows and their notices have committed.
    const enqueue = await refusingEnqueue('score.offices');
    const last = await runJob(
      bundleLoad,
      { bundleId, mode: 'new' },
      { clock: new FakeClock(LATER), retryCount: 2, enqueue },
    );
    expect(last.outcome).toBe('failed');
    expect(await statusOf(bundleId)).toBe('rejected');
    expect(await noticeJobs()).toHaveLength(1);
    expect(await rowsInPlace(bundleId)).toBe(true);
  });

  it('a last attempt that fails outside the core ends rejected with load_failed', async () => {
    const db = getTestDb();
    const bundleId = await publishLoading(input(0));
    // The lock is busy and the re-send fails, so the attempt fails before the core runs.
    const enqueue = await refusingEnqueue('bundle.load');
    const attempt = async (retryCount: number): Promise<RunJobResult> => {
      const held = await withCivicLock(db, () =>
        runJob(
          bundleLoad,
          { bundleId, mode: 'new' },
          { clock: new FakeClock(NOW), retryCount, enqueue },
        ),
      );
      if (!held.ran) {
        throw new Error('The test could not take the civic lock.');
      }
      return held.value;
    };
    for (const retryCount of [0, 1]) {
      const failed = await attempt(retryCount);
      expect(failed.outcome, `attempt ${String(retryCount + 1)}`).toBe('failed');
      expect(await statusOf(bundleId)).toBe('loading');
      expect(await alerts('bundle_rejected')).toEqual([]);
    }
    const last = await attempt(2);
    expect(last.outcome).toBe('failed');
    const stored = await row(bundleId);
    expect(stored.status).toBe('rejected');
    // The error's class, never its message.
    expect(stored.stats?.gates).toEqual([
      { name: 'load_failed', passed: false, detail: 'FixtureSendError' },
    ]);
    expect(await changesOf(bundleId)).toBe(0);
    expect(await alerts('bundle_rejected')).toEqual([
      { kind: 'bundle_rejected', values: { bundleId, version: version(0), gate: 'load_failed' } },
    ]);
    expect(events('bundle.rejected').map((line) => line.gate)).toEqual(['load_failed']);
    const raw = captureLogs()
      .lines.map((line) => line.raw)
      .join('\n');
    expect(raw).not.toContain('fixture send refused');
  });

  it('a busy civic lock re-sends the job', async () => {
    const db = getTestDb();
    const bundleId = await publishLoading(input(0));
    const sentAt = Date.now();
    const held = await withCivicLock(db, () => load(bundleId));
    expect(held.ran).toBe(true);
    if (held.ran) {
      expect(held.value.outcome).toBe('completed');
    }
    expect(await statusOf(bundleId)).toBe('loading');
    expect(await changesOf(bundleId)).toBe(0);
    const jobs = await peekQueue('bundle.load');
    expect(jobs.map((job) => ({ data: job.data, singletonKey: job.singletonKey }))).toEqual([
      { data: { bundleId, mode: 'new' }, singletonKey: null },
    ]);
    const delayMs = (jobs[0]?.startAfter.getTime() ?? 0) - sentAt;
    expect(delayMs).toBeGreaterThan(100_000);
    expect(delayMs).toBeLessThan(140_000);
    const busy = events('civic_lock.busy');
    expect(busy).toHaveLength(1);
    expect(busy[0]?.level).toBe('info');
  });

  it('hostile fixtures reject', async () => {
    for (const label of ['javascript-link', 'outline-markup']) {
      const fault = GATE_FAULTS.find((candidate) => candidate.label === label);
      if (fault === undefined) {
        throw new Error(`No fault ${label}.`);
      }
      await resetStorage();
      const base = await photoInput(label === 'javascript-link' ? 1 : 2);
      const bundleId = await publishLoading(fault.build(base));
      await load(bundleId);
      const stored = await row(bundleId);
      expect(stored.status, label).toBe('rejected');
      expect(stored.stats === null ? null : firstFailedGate(stored.stats)?.name, label).toBe(
        'schema_valid',
      );
    }
    expect(await alerts('bundle_rejected')).toHaveLength(2);
    expect(await getTestDb().execute(sql`select 1 from offices`, 'objects')).toEqual([]);
  });

  it('an override survives a load', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadThroughJob(input(0, files));
    const at = NOW.toISOString();
    await db.execute(
      sql`update offices set title = 'Fixture Corrected Title',
            overrides = jsonb_build_object('title', jsonb_build_object('value', 'Fixture Corrected Title',
              'suppressed', false, 'by', ${newId()}::text, 'role', 'admin', 'at', ${at}::text))
          where slug = 'zz-fixture-seat-001'`,
    );
    await loadThroughJob(input(1, files), LATER);
    const [office] = await db.execute<{ title: string }>(
      sql`select title from offices where slug = 'zz-fixture-seat-001'`,
      'objects',
    );
    expect(office?.title).toBe('Fixture Corrected Title');
  });

  it('a photo asset is written once', async () => {
    const db = getTestDb();
    const first = await photoInput(0);
    const photo = first.assets?.[0]?.bytes;
    if (photo === undefined) {
      throw new Error('No photo.');
    }
    const key = `civic/photos/${sha256(photo)}.jpg`;
    await loadThroughJob(first);
    const stored = await getTestObject('media', key);
    if (stored === null) {
      throw new Error('The photo was not written.');
    }
    const meta = await sharp(stored).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 320, 400]);
    const person = sql`select photo_key, photo_width, photo_height from people where slug = 'fixture-holder-001'`;
    expect(await db.execute(person, 'objects')).toEqual([
      { photo_key: key, photo_width: 320, photo_height: 400 },
    ]);

    // Other bytes under the same key: a second load neither reads nor writes the object.
    const other = new Uint8Array(
      await sharp({
        create: { width: 10, height: 10, channels: 3, background: { r: 1, g: 2, b: 3 } },
      })
        .jpeg()
        .toBuffer(),
    );
    await putTestObject('media', key, other, 'image/jpeg');
    await loadThroughJob({ ...(await photoInput(1)) }, LATER);
    expect(await getTestObject('media', key)).toEqual(other);
    expect(await db.execute(person, 'objects')).toEqual([
      { photo_key: key, photo_width: 320, photo_height: 400 },
    ]);
  });

  it('the same bundle twice changes nothing', async () => {
    const files = zzBundle({ today: TODAY });
    const first = await loadThroughJob(input(0, files));
    expect(await changesOf(first)).toBeGreaterThan(0);
    const before = await snapshotCivic(getTestDb());
    const second = await loadThroughJob(input(1, files), NOW);
    expect(await changesOf(second)).toBe(0);
    expect(await snapshotCivic(getTestDb())).toEqual(before);
  });

  it('is idempotent', async () => {
    const bundleId = await loadThroughJob(input(0));
    const changes = await changesOf(bundleId);
    const scoring = (await peekQueue('score.issues')).length;
    const again = await load(bundleId);
    expect(again.outcome).toBe('completed');
    expect(events('bundle.load.skipped').map((line) => line.status)).toEqual(['loaded']);
    expect(events('bundle.loaded')).toHaveLength(1);
    expect(await changesOf(bundleId)).toBe(changes);
    expect(await peekQueue('score.issues')).toHaveLength(scoring);
  });

  it('a loaded bundle that is short of results says so in the log and stops nothing', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 50 });
    await loadFixture(db, input(0, files), { now: NOW });
    await db.execute(
      sql`update pgboss.job set state = 'completed'::pgboss.job_state where name = 'filings.match'`,
    );
    const short = structuredClone(files);
    short.results = (files.results ?? []).slice(0, 949);
    const bundleId = await publishLoading(input(1, short));
    await load(bundleId, 'new', LATER);
    expect(await statusOf(bundleId)).toBe('loaded');
    expect(events('bundle.results_short')).toMatchObject([
      { level: 'warn', bundleId, detail: 'warning: ZZ rows 949 of live 1000' },
    ]);
    expect(await alerts('bundle_rejected')).toEqual([]);
    expect(await alerts('parts_behind')).toEqual([]);
  });

  it('tells the operators of the states and maps that come from an older bundle for days', async () => {
    const part = { since: '2027-01-13', version: version(0) };
    const base = input(1);
    const bundleId = await loadThroughJob({
      ...base,
      manifest: {
        ...base.manifest,
        checks: [
          partBehindCheck({ ...part, kind: 'map', name: 'NY-city', days: 4 }),
          partBehindCheck({ ...part, kind: 'state', name: 'LA', days: 3 }),
          { name: 'state_fallback:ZZ', passed: true, detail: 'fell back days=1' },
        ],
      },
    });
    expect((await row(bundleId)).stats?.parts_behind).toEqual({ LA: 3, 'NY-city': 4 });
    expect(await alerts('parts_behind')).toEqual([
      {
        kind: 'parts_behind',
        values: { bundleId, parts: 'LA (3 days), NY-city (4 days)' },
      },
    ]);
  });

  it('tells of as many of ten older states as fit, and how many more there are', async () => {
    const states = ['AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA'];
    const base = input(1);
    const bundleId = await loadThroughJob({
      ...base,
      manifest: {
        ...base.manifest,
        checks: states.map((name) =>
          partBehindCheck({
            since: '2027-01-13',
            version: version(0),
            kind: 'state',
            name,
            days: 3,
          }),
        ),
      },
    });
    expect(Object.keys((await row(bundleId)).stats?.parts_behind ?? {})).toHaveLength(10);
    const [alert] = await alerts('parts_behind');
    const shown = states.slice(0, 8).map((name) => `${name} (3 days)`);
    expect(alert?.values['parts']).toBe(`${shown.join(', ')} and 2 more`);
  });

  it('names a state the file has no result of', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY, results: 50 });
    await loadFixture(db, input(0, files), { now: NOW });
    await db.execute(
      sql`update pgboss.job set state = 'completed'::pgboss.job_state where name = 'filings.match'`,
    );
    const bundleId = await publishLoading(input(1, { ...structuredClone(files), results: [] }));
    await load(bundleId, 'new', LATER);
    expect(await statusOf(bundleId)).toBe('loaded');
    expect(await alerts('parts_behind')).toEqual([
      { kind: 'parts_behind', values: { bundleId, parts: 'ZZ (no results)' } },
    ]);
  });

  it('a loaded bundle logs its counts and ids only', async () => {
    const bundleId = await loadThroughJob(input(0));
    const [loaded] = events('bundle.loaded');
    expect(loaded?.bundleId).toBe(bundleId);
    expect(loaded?.counts).toMatchObject({ offices: { inserted: 20, updated: 0, retired: 0 } });
    expect(Object.keys(loaded ?? {}).sort()).toEqual(
      ['bundleId', 'counts', 'event', 'job', 'jobId', 'level', 'service', 'time'].sort(),
    );
  });
});

// Forms (B-forms) and the deadline-change notices (PIPE-loader-change-events).

const DAY_MS = 24 * 60 * 60 * 1000;
const FORM_DELAY_SECONDS = 1800;

function datePlus(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Bytes that start with '%PDF-', different for each label. */
function fixturePdf(label: string): Uint8Array {
  return new Uint8Array(Buffer.from(`%PDF-1.7\n% fixture form ${label}\n%%EOF\n`, 'utf8'));
}

/** A link-only declaration form of ZZ whose file is the asset of `sha`. */
function formRow(n: number, sha: string, overrides: Record<string, unknown> = {}) {
  const url = `https://example.test/fixture-form-${String(n)}.pdf`;
  return {
    source_key: `ZZ|${url}`,
    state: 'ZZ',
    office_type_id: null,
    jurisdiction_key: null,
    kind: 'declaration',
    ballot_line: null,
    title: `Fixture Form ${String(n)}`,
    source_url: url,
    asset: `../../assets/forms/${sha}.pdf`,
    sha256: sha,
    field_map: null,
    status: 'link_only',
    check_by_hand: false,
    checked_at: `${TODAY}T00:00:00.000Z`,
    ...overrides,
  };
}

function withForms(
  minute: number,
  forms: Record<string, unknown>[],
  pdfs: Uint8Array[],
): FixtureBundleInput {
  return {
    ...input(minute, { ...zzBundle({ today: TODAY }), forms }),
    assets: pdfs.map((bytes) => ({ kind: 'form' as const, bytes })),
  };
}

type FormLive = { source_key: string; sha256: string; object_key: string; status: string };

async function liveForms(): Promise<FormLive[]> {
  return getTestDb().execute<FormLive>(
    sql`select source_key, sha256, object_key, status from forms order by source_key`,
    'objects',
  );
}

async function formChanges(
  bundleId: string,
): Promise<{ op: string; row_key: unknown; before: Record<string, unknown> | null }[]> {
  return getTestDb().execute(
    sql`select op, row_key, before from bundle_changes
        where bundle_id = ${bundleId}::uuid and table_name = 'forms' order by id`,
    'objects',
  );
}

async function rejectedAt(bundle: FixtureBundleInput): Promise<string | null> {
  const bundleId = await publishLoading(bundle);
  await load(bundleId, 'new', LATER);
  const stored = await row(bundleId);
  expect(stored.status).toBe('rejected');
  return stored.stats === null ? null : (firstFailedGate(stored.stats)?.name ?? null);
}

/** The general election of a fixture seat: its id, key and date. */
async function generalOf(
  slug: string,
): Promise<{ id: string; officeId: string; key: string; date: string }> {
  const [found] = await getTestDb().execute<{
    id: string;
    office_id: string;
    source_key: string;
    election_date: string;
  }>(
    sql`select e.id, e.office_id, e.source_key, e.election_date::text as election_date
        from elections e join offices o on o.id = e.office_id
        where o.slug = ${slug} and e.kind = 'general'`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No general election.');
  }
  return {
    id: found.id,
    officeId: found.office_id,
    key: found.source_key,
    date: found.election_date,
  };
}

/** The fixture rows with the closing date of one election's track moved five days later. */
function movedClosing(
  files: FixtureRows,
  electionKey: string,
): { files: FixtureRows; old: string; moved: string } {
  const copy = structuredClone(files);
  const target = copy.filing_tracks?.find((track) => track.election_key === electionKey);
  if (target === undefined || typeof target.closes_on !== 'string') {
    throw new Error('No such track.');
  }
  const old = target.closes_on;
  const moved = datePlus(old, 5);
  target.closes_on = moved;
  return { files: copy, old, moved };
}

/** `count` users, each with an open declaration of the office for the election. */
async function declareMany(officeId: string, electionId: string, count: number): Promise<void> {
  const db = getTestDb();
  await db.execute(
    sql`with u as (insert into users (id) select gen_random_uuid() from generate_series(1, ${count}::int) returning id)
        insert into declarations (id, user_id, office_id, election_id)
        select gen_random_uuid(), u.id, ${officeId}::uuid, ${electionId}::uuid from u`,
  );
}

type QueuedNotice = { data: unknown; delaySeconds: number };

/** The queued deadline notices; the news of the load itself is newsJobs. */
async function noticeJobs(): Promise<QueuedNotice[]> {
  return (await eventJobs()).filter((job) => !isOfficeNews(job.data));
}

function isOfficeNews(data: unknown): boolean {
  return (data as { event?: unknown }).event === 'office_news';
}

async function newsJobs(): Promise<QueuedNotice[]> {
  return (await eventJobs()).filter((job) => isOfficeNews(job.data));
}

async function eventJobs(): Promise<QueuedNotice[]> {
  const rows = await getTestDb().execute<{ data: unknown; delay: number }>(
    sql`select data, extract(epoch from start_after - created_on)::float8 as delay
        from pgboss.job where name = 'notify.event' order by created_on, id`,
    'objects',
  );
  return rows.map((found) => ({ data: found.data, delaySeconds: found.delay }));
}

/** A first load, then the same rows with seat 001's general closing date moved, published as `loading`. */
async function changingBundle(declarations: number): Promise<{
  bundleId: string;
  officeId: string;
  electionId: string;
  files: FixtureRows;
  old: string;
  moved: string;
}> {
  const files = zzBundle({ today: TODAY });
  await loadThroughJob(input(0, files));
  const general = await generalOf('zz-fixture-seat-001');
  if (declarations === 1) {
    await insertDeclaration(getTestDb(), { officeId: general.officeId, electionId: general.id });
  } else {
    await declareMany(general.officeId, general.id, declarations);
  }
  const changed = movedClosing(files, general.key);
  const bundleId = await publishLoading(input(1, changed.files));
  return {
    bundleId,
    officeId: general.officeId,
    electionId: general.id,
    files: changed.files,
    old: changed.old,
    moved: changed.moved,
  };
}

describe('J-bundle.load: the news of a load', () => {
  const HOUR_MS = 3_600_000;
  const DAY = '2026-12-15';
  const FIRST_DAY = '2027-01-11';
  const SLUG = 'zz-fixture-seat-001';

  /** A page that stated `quote` when it was read on `day`. */
  function proofOf(quote: string, day = TODAY) {
    return {
      source_url: 'https://example.test/fixture-members',
      quote,
      confidence: 'medium' as const,
      checked_at: `${day}T18:00:00.000Z`,
    };
  }

  /** The fixture bundle with names that can be told apart, and one term about to end. */
  function named(): FixtureRows {
    const files = zzBundle({ today: TODAY, results: 1 });
    files.people = (files.people ?? []).map((person, i) => ({
      ...person,
      first_name: `Fixture${String.fromCharCode(65 + i)}`,
      last_name: `Holder${String.fromCharCode(65 + i)}`,
    }));
    files.officeholders = (files.officeholders ?? []).map((holder) =>
      holder.office_key === SLUG
        ? {
            ...holder,
            term_end: FIRST_DAY,
            field_meta: { term_end: proofOf('The term ends on January 11, 2027.') },
          }
        : holder,
    );
    return files;
  }

  /** The same bundle after an election: seat 001 has a certified result and a new holder. */
  function afterElection(readOn = TODAY): FixtureRows {
    const files = named();
    const [first] = files.results ?? [];
    const [person] = files.people ?? [];
    if (first === undefined || person === undefined) {
      throw new Error('the fixture bundle has no result or person');
    }
    files.results?.push({
      ...first,
      source_key: electionKey(SLUG, DAY, 'general', null),
      election_date: DAY,
    });
    const key = `${String(person.source_key)}-next`;
    files.people?.push({
      ...person,
      source_key: key,
      slug: 'fixture-newcomer',
      name: 'Fixture Newcomer',
      first_name: 'Newly',
      last_name: 'Chosen',
      origin: { created_by: 'bundle', key, datasets: ['census-gus'] },
    });
    files.officeholders = (files.officeholders ?? []).map((holder) =>
      holder.office_key === SLUG
        ? {
            ...holder,
            source_key: officeholderKey(SLUG, key, null),
            person_key: key,
            since: FIRST_DAY,
            term_end: null,
            field_meta: { since: proofOf('Took office on January 11, 2027.', readOn) },
          }
        : holder,
    );
    return files;
  }

  /** Loads a bundle, then runs the match its results bring, which the next load waits for. */
  async function loadAndMatch(bundle: FixtureBundleInput, at: Date): Promise<string> {
    const bundleId = await loadThroughJob(bundle, at);
    for (const job of await peekQueue('filings.match')) {
      const matched = await runJob(filingsMatch, job.data as never, { clock: new FakeClock(at) });
      expect(matched.outcome, String(matched.error)).toBe('completed');
    }
    return bundleId;
  }

  async function runNews(data: unknown, at: Date): Promise<void> {
    const result = await runJob(notifyEvent, data as never, { clock: new FakeClock(at) });
    expect(result.outcome, String(result.error)).toBe('completed');
  }

  async function toldTypes(): Promise<string[]> {
    const rows = await getTestDb().execute<{ type: string }>(
      sql`select type from notifications order by type`,
      'objects',
    );
    return rows.map((found) => found.type);
  }

  it('the first load tells nothing, the next one its result and its new holder, once', async () => {
    const db = getTestDb();
    await loadAndMatch(input(0, named()), NOW);
    const [officeRow] = await db.execute<{ id: string }>(
      sql`select id from offices where slug = ${SLUG}`,
      'objects',
    );
    await insertFollow(db, { targetType: 'office', targetId: officeRow?.id ?? '' });
    const [first] = await newsJobs();
    expect(first?.delaySeconds).toBe(1800);

    const second = await loadAndMatch(input(1, afterElection()), LATER);
    const [, news] = await newsJobs();
    expect(news?.data).toEqual({ event: 'office_news', bundleId: second });
    const at = new Date(LATER.getTime() + HOUR_MS);
    // The first load's own look comes after the second load, and still tells nothing.
    await runNews(first?.data, at);
    expect(await toldTypes()).toEqual([]);
    await runNews(news?.data, at);
    expect(await toldTypes()).toEqual(['holder_changed', 'result_certified']);

    // The same rows in the next edition, a repeated load of this one and a second look add nothing.
    await loadAndMatch(input(2, afterElection()), LATER);
    await setStatus(second, 'loading');
    await load(second, 'reload', LATER);
    for (const job of await newsJobs()) {
      await runNews(job.data, at);
    }
    expect(await toldTypes()).toEqual(['holder_changed', 'result_certified']);
  }, 60_000);

  it('a holder read on their first day is told by the edition that reads the day again', async () => {
    const db = getTestDb();
    await loadAndMatch(input(0, named()), NOW);
    const [officeRow] = await db.execute<{ id: string }>(
      sql`select id from offices where slug = ${SLUG}`,
      'objects',
    );
    await insertFollow(db, { targetType: 'office', targetId: officeRow?.id ?? '' });
    const tellAll = async (at: Date) => {
      for (const job of await newsJobs()) {
        await runNews(job.data, at);
      }
      return (await toldTypes()).filter((type) => type === 'holder_changed');
    };
    await loadAndMatch(input(1, afterElection(FIRST_DAY)), LATER);
    expect(await tellAll(new Date(LATER.getTime() + HOUR_MS))).toEqual([]);
    // Another edition says the same again, and a third is from a read four days later.
    const third = new Date(LATER.getTime() + 24 * HOUR_MS);
    await loadAndMatch(input(2, afterElection(FIRST_DAY)), third);
    expect(await tellAll(new Date(third.getTime() + HOUR_MS))).toEqual([]);
    const fourth = new Date(LATER.getTime() + 5 * 24 * HOUR_MS);
    await loadAndMatch(input(3, afterElection('2027-01-15')), fourth);
    expect(await tellAll(new Date(fourth.getTime() + HOUR_MS))).toEqual(['holder_changed']);
  }, 60_000);

  it('a holder one edition drops and the next brings back is not told of', async () => {
    const db = getTestDb();
    await loadAndMatch(input(0, afterElection()), NOW);
    const all = await db.execute<{ id: string }>(sql`select id from offices`, 'objects');
    for (const { id } of all) {
      await insertFollow(db, { targetType: 'office', targetId: id });
    }
    const without = afterElection();
    without.officeholders = (without.officeholders ?? []).filter(
      (holder) => holder.office_key !== SLUG,
    );
    await loadAndMatch(input(1, without), LATER);
    const held = await db.execute(
      sql`select 1 from officeholders h join offices o on o.id = h.office_id where o.slug = ${SLUG}`,
      'objects',
    );
    expect(held).toHaveLength(0);
    await loadAndMatch(input(2, afterElection()), new Date(LATER.getTime() + HOUR_MS));
    for (const job of await newsJobs()) {
      await runNews(job.data, new Date(LATER.getTime() + 2 * HOUR_MS));
    }
    expect(await toldTypes()).toEqual([]);
  }, 60_000);

  it('an edition that brings a whole history of results and holders at once tells nothing', async () => {
    const db = getTestDb();
    const bare = named();
    bare.results = [];
    bare.officeholders = [];
    await loadAndMatch(input(0, bare), NOW);
    const all = await db.execute<{ id: string }>(sql`select id from offices`, 'objects');
    for (const { id } of all) {
      await insertFollow(db, { targetType: 'office', targetId: id });
    }
    // So many new rows are held for a person's yes.
    const history = await publishLoading(input(1, afterElection()));
    await load(history, 'approved', LATER);
    expect(await statusOf(history)).toBe('loaded');
    for (const job of await newsJobs()) {
      await runNews(job.data, new Date(LATER.getTime() + HOUR_MS));
    }
    expect(await toldTypes()).toEqual([]);
  }, 60_000);
});

describe('J-bundle.load: forms and deadline notices', () => {
  it('forms load, update and delete', async () => {
    const one = fixturePdf('one');
    const two = fixturePdf('two');
    const [shaOne, shaTwo] = [sha256(one), sha256(two)];
    const idOf = (n: number) =>
      civicId('forms', `ZZ|https://example.test/fixture-form-${String(n)}.pdf`);
    // Twenty forms, so dropping one stays within the shrink gate (19 of 20 is 95%).
    const forms = Array.from({ length: 20 }, (_, i) => formRow(i + 1, shaOne));
    const first = await loadThroughJob(withForms(0, forms, [one]));
    const loaded = await liveForms();
    expect(loaded).toHaveLength(20);
    for (const form of loaded) {
      expect(form).toMatchObject({ sha256: shaOne, object_key: `civic/forms/${shaOne}.pdf` });
    }
    const inserted = await formChanges(first);
    expect(inserted).toHaveLength(20);
    expect(inserted.every((change) => change.op === 'insert' && change.before === null)).toBe(true);
    expect(inserted.map((change) => change.row_key)).toEqual(
      expect.arrayContaining([{ id: idOf(1) }, { id: idOf(2) }]),
    );
    expect((await row(first)).stats?.counts.forms).toEqual({
      rows: 20,
      inserted: 20,
      updated: 0,
      retired: 0,
    });

    // Form 1 gets a new file and form 2 is gone.
    const next = [formRow(1, shaTwo), ...forms.slice(2)];
    const second = await loadThroughJob(withForms(1, next, [one, two]), LATER);
    const after = await liveForms();
    expect(after).toHaveLength(19);
    expect(after.find((form) => form.source_key.endsWith('fixture-form-1.pdf'))).toMatchObject({
      sha256: shaTwo,
      object_key: `civic/forms/${shaTwo}.pdf`,
    });
    expect(after.some((form) => form.source_key.endsWith('fixture-form-2.pdf'))).toBe(false);
    const changes = await formChanges(second);
    expect(changes.map((change) => [change.op, change.row_key])).toEqual([
      ['update', { id: idOf(1) }],
      ['delete', { id: idOf(2) }],
    ]);
    expect(changes[0]?.before).toMatchObject({
      sha256: shaOne,
      object_key: `civic/forms/${shaOne}.pdf`,
    });
    expect(Object.keys(changes[1]?.before ?? {}).sort()).toEqual([
      'ballot_line',
      'check_by_hand',
      'checked_at',
      'field_map',
      'jurisdiction_id',
      'kind',
      'object_key',
      'office_type_id',
      'sha256',
      'source_key',
      'source_url',
      'state',
      'status',
      'title',
    ]);
    expect((await row(second)).stats?.counts.forms).toEqual({
      rows: 19,
      inserted: 0,
      updated: 1,
      retired: 0,
    });

    // A revert brings both back as they were.
    await revertBundle(getTestDb(), second, LATER);
    expect(await liveForms()).toEqual(loaded);
  });

  it('forms shrink gate', async () => {
    const db = getTestDb();
    const pdf = fixturePdf('shrink');
    const sha = sha256(pdf);
    const forms = Array.from({ length: 100 }, (_, i) => formRow(i, sha));
    await loadThroughJob(withForms(0, forms, [pdf]));
    const before = await snapshotCivic(db);
    expect(await rejectedAt(withForms(1, forms.slice(0, 94), [pdf]))).toBe('shrink:forms');
    expect(await snapshotCivic(db)).toEqual(before);
    await loadThroughJob(withForms(2, forms.slice(0, 95), [pdf]), LATER);
    expect(await liveForms()).toHaveLength(95);
  });

  it('forms references', async () => {
    const pdf = fixturePdf('references');
    const sha = sha256(pdf);
    expect(
      await rejectedAt(
        withForms(0, [formRow(1, sha, { jurisdiction_key: 'fixture:no-such-place' })], [pdf]),
      ),
    ).toBe('references');
    expect(
      await rejectedAt(withForms(1, [formRow(1, sha, { office_type_id: 'no-such-type' })], [pdf])),
    ).toBe('reference_ids');
    // Known keys pass both gates.
    await loadThroughJob(
      withForms(
        2,
        [
          formRow(1, sha, {
            jurisdiction_key: stateJurisdictionKey('ZZ'),
            office_type_id: 'county-commission',
          }),
        ],
        [pdf],
      ),
    );
    expect(await liveForms()).toHaveLength(1);
  });

  it('form assets are copied once', async () => {
    const pdf = fixturePdf('copied');
    const sha = sha256(pdf);
    const key = `civic/forms/${sha}.pdf`;
    await loadThroughJob(withForms(0, [formRow(1, sha)], [pdf]));
    expect(Buffer.from((await getTestObject('media', key)) ?? [])).toEqual(Buffer.from(pdf));
    // Other bytes under the same key: a second load neither reads nor writes the object.
    const other = new Uint8Array(Buffer.from('%PDF-1.7 other bytes', 'utf8'));
    await putTestObject('media', key, other, 'application/pdf');
    await loadThroughJob(withForms(1, [formRow(1, sha)], [pdf]), LATER);
    expect(Buffer.from((await getTestObject('media', key)) ?? [])).toEqual(Buffer.from(other));

    // Bytes that are no PDF, with their own hash.
    const notPdf = new Uint8Array(Buffer.from('<html>fixture</html>', 'utf8'));
    expect(await rejectedAt(withForms(2, [formRow(2, sha256(notPdf))], [notPdf]))).toBe('assets');
    // A manifest hash that is not the bytes' hash.
    const listedAs = sha256(fixturePdf('listed'));
    expect(
      await rejectedAt({
        ...withForms(3, [formRow(3, listedAs)], []),
        assets: [{ kind: 'form', bytes: fixturePdf('actual'), sha256: listedAs }],
      }),
    ).toBe('assets');
    expect(await getTestObject('media', `civic/forms/${listedAs}.pdf`)).toBeNull();
    expect(await getTestObject('media', `civic/forms/${sha256(notPdf)}.pdf`)).toBeNull();
  });

  it('deadline changes are announced', async () => {
    const { bundleId, officeId, electionId, old, moved } = await changingBundle(1);
    const [declaration] = await getTestDb().execute<{ id: string }>(
      sql`select id from declarations`,
      'objects',
    );
    expect((await load(bundleId, 'new', LATER)).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    const jobs = await noticeJobs();
    expect(jobs).toHaveLength(1);
    expect(NotifyEventSchema.parse(jobs[0]?.data)).toEqual({
      event: 'deadline_changed',
      declarationId: declaration?.id,
      officeId,
      electionId,
      bundleId,
      changes: [
        {
          field: 'closes_on',
          old,
          new: moved,
          formId: null,
          places: [{ at: 'nonpartisan', old, new: moved }],
        },
      ],
    });
    expect(jobs[0]?.delaySeconds).toBeGreaterThanOrEqual(FORM_DELAY_SECONDS);
    expect((await row(bundleId)).stats?.notices?.deadline_changed).toBe(1);
    const lines = events('bundle.deadline_changes').filter((line) => line.bundleId === bundleId);
    expect(lines.map((line) => [line.bundleId, line.declarations, line.notices])).toEqual([
      [bundleId, 1, 1],
    ]);
  });

  it('the deadline-notice hold', async () => {
    const db = getTestDb();
    const { bundleId, officeId, electionId, files } = await changingBundle(501);
    const before = await snapshotCivic(db);
    expect((await load(bundleId, 'new', LATER)).outcome).toBe('completed');
    const stored = await row(bundleId);
    expect(stored.status).toBe('held');
    expect(stored.stats?.holds).toEqual(['deadline_notices']);
    expect(await alerts('bundle_held')).toHaveLength(1);
    expect(await noticeJobs()).toEqual([]);
    expect(await snapshotCivic(db)).toEqual(before);

    // 500 is not more than 500: the same change loads and sends 500 notices.
    await db.execute(
      sql`update declarations set ended_at = now()
          where id = (select id from declarations where office_id = ${officeId}::uuid and election_id = ${electionId}::uuid order by id limit 1)`,
    );
    const again = await publishLoading(input(2, files));
    expect((await load(again, 'new', LATER)).outcome).toBe('completed');
    expect(await statusOf(again)).toBe('loaded');
    expect(await noticeJobs()).toHaveLength(500);
    expect((await row(again)).stats?.notices?.deadline_changed).toBe(500);
  });

  it('an approved load skips the hold and sends', async () => {
    const { bundleId } = await changingBundle(501);
    await load(bundleId, 'new', LATER);
    expect(await statusOf(bundleId)).toBe('held');
    // E-ADM-04 sets the row to loading in the transaction that sends the approved load.
    await setStatus(bundleId, 'loading');
    expect((await load(bundleId, 'approved', LATER)).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    expect(await noticeJobs()).toHaveLength(501);
    expect((await row(bundleId)).stats?.notices?.deadline_changed).toBe(501);
  });

  /** The fixture rows with a sourced last day for the government of the first seat's office. */
  async function endingBundle(declarations: number) {
    const files = zzBundle({ today: TODAY });
    await loadThroughJob(input(0, files));
    const general = await generalOf('zz-fixture-seat-001');
    await declareMany(general.officeId, general.id, declarations);
    const [place] = await getTestDb().execute<{ key: string }>(
      sql`select j.source_key as key from offices o join jurisdictions j on j.id = o.jurisdiction_id
          where o.id = ${general.officeId}::uuid`,
      'objects',
    );
    const copy = structuredClone(files);
    const target = copy.jurisdictions?.find((each) => each.source_key === place?.key);
    if (target === undefined) {
      throw new Error('No such government.');
    }
    target.ended_on = datePlus(general.date, 30);
    target.field_meta = {
      ...(target.field_meta as Record<string, unknown>),
      ended_on: {
        source_url: 'https://example.test/fixture-order',
        quote: 'Fixture government ends.',
        confidence: 'high',
        checked_at: '2027-01-15T03:00:00.000Z',
      },
    };
    const bundleId = await publishLoading(input(1, copy));
    return { bundleId, officeId: general.officeId, files: copy };
  }

  it('the first last day of a government is told to its runners once', async () => {
    const { bundleId, officeId, files } = await endingBundle(1);
    const [declaration] = await getTestDb().execute<{ id: string }>(
      sql`select id from declarations`,
      'objects',
    );
    expect((await load(bundleId, 'new', LATER)).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    const jobs = await noticeJobs();
    expect(jobs.map((job) => NotifyEventSchema.parse(job.data))).toEqual([
      { event: 'government_ends', declarationId: declaration?.id, officeId, bundleId },
    ]);
    expect(jobs[0]?.delaySeconds).toBeGreaterThanOrEqual(FORM_DELAY_SECONDS);
    // Not a changed deadline, so not counted as one.
    expect((await row(bundleId)).stats?.notices?.deadline_changed).toBe(0);

    // The next edition states the same day: nothing more.
    const next = await publishLoading(input(2, files));
    await load(next, 'new', LATER);
    expect(await statusOf(next)).toBe('loaded');
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('an edition that ends the government of more than 500 runs is held', async () => {
    const { bundleId } = await endingBundle(501);
    await load(bundleId, 'new', LATER);
    const stored = await row(bundleId);
    expect(stored.status).toBe('held');
    expect(stored.stats?.holds).toEqual(['deadline_notices']);
    expect(await noticeJobs()).toEqual([]);
  });

  it('a revert cancels the notices', async () => {
    const db = getTestDb();
    const { bundleId } = await changingBundle(1);
    await load(bundleId, 'new', LATER);
    const [job] = await noticeJobs();
    expect(job).toBeDefined();
    await revertBundle(db, bundleId, LATER);
    const ran = await runJob(notifyEvent, job?.data as never, { clock: new FakeClock(LATER) });
    expect(ran.outcome).toBe('completed');
    expect(await db.execute(sql`select 1 from notifications`, 'objects')).toEqual([]);
  });

  // Load, approve, revert and load again, each of the 501 notices held for an admin.
  it("a notice of a reverted load is not sent again beside the next bundle's", async () => {
    const db = getTestDb();
    const { bundleId, files } = await changingBundle(501);
    await load(bundleId, 'new', LATER);
    await setStatus(bundleId, 'loading');
    await load(bundleId, 'approved', LATER);
    const [early] = await noticeJobs();
    const notice = NotifyEventSchema.parse(early?.data);
    await db.execute(sql`delete from pgboss.job where name = 'notify.event'`);
    await revertBundle(db, bundleId, LATER);
    expect(await rowsInPlace(bundleId)).toBe(false);

    await setStatus(bundleId, 'loading');
    await load(bundleId, 'reload', LATER);
    expect(await statusOf(bundleId)).toBe('held');
    // Held before its rows were written: the first load's notice waits, and a rejection drops it.
    const run = (data: unknown) =>
      runJob(notifyEvent, data as never, { clock: new FakeClock(LATER) });
    expect((await run(notice)).outcome).toBe('completed');
    const [waiting] = await noticeJobs();
    await db.execute(sql`delete from pgboss.job where name = 'notify.event'`);
    await setStatus(bundleId, 'rejected');
    await run(waiting?.data);
    expect(await noticeJobs()).toEqual([]);

    // Were its last look only after the next bundle, that one's own notice would still be the only one.
    const next = await publishLoading(input(2, files));
    await load(next, 'approved', LATER);
    const told = (await noticeJobs()).map((job) => NotifyEventSchema.parse(job.data));
    const own = told.find(
      (each) =>
        each.event === 'deadline_changed' &&
        notice.event === 'deadline_changed' &&
        each.declarationId === notice.declarationId,
    );
    expect(own).toBeDefined();
    await run(waiting?.data);
    await run(own);
    const rows = await db.execute<{ bundle: string }>(
      sql`select target ->> 'bundle_id' as bundle from notifications`,
      'objects',
    );
    expect(rows).toEqual([{ bundle: next }]);
  }, 60_000);

  describe('what a runner is told when one place of the plan changes', () => {
    type Rows = Record<string, unknown>[];

    /** Seat 001 as a partisan seat, its general election with a party and an independent track. */
    async function partisanSeat(ballotLine: string | null) {
      const files = zzBundle({ today: TODAY });
      const office = files.offices?.find((each) => each.slug === 'zz-fixture-seat-001');
      const key = files.elections?.find(
        (each) => each.office_key === 'zz-fixture-seat-001' && each.kind === 'general',
      )?.source_key;
      const track = files.filing_tracks?.find((each) => each.election_key === key);
      if (office === undefined || typeof key !== 'string' || track === undefined) {
        throw new Error('No such seat.');
      }
      office.partisan = true;
      office.filing_fee_cents = 5000;
      const tracks: Rows = (['party_primary', 'independent'] as const).map((kind) => ({
        ...track,
        source_key: filingTrackKey(key, kind),
        track: kind,
        fee_cents: 5000,
      }));
      const withTracks = (edited: Rows): FixtureRows => ({
        ...files,
        filing_tracks: [...(files.filing_tracks ?? []).filter((each) => each !== track), ...edited],
      });
      const editing = (kind: string, change: Record<string, unknown>): Rows =>
        tracks.map((each) => (each.track === kind ? { ...each, ...change } : each));
      await loadThroughJob(input(0, withTracks(tracks)));
      const general = await generalOf('zz-fixture-seat-001');
      await insertDeclaration(getTestDb(), {
        officeId: general.officeId,
        electionId: general.id,
        ballotLine,
      });
      return { tracks, withTracks, editing };
    }

    /** Runs every queued notice; the fields, old and new values of each row it wrote. */
    async function toldRows() {
      for (const job of await noticeJobs()) {
        const ran = await runJob(notifyEvent, job.data as never, { clock: new FakeClock(LATER) });
        expect(ran.outcome, String(ran.error)).toBe('completed');
      }
      return getTestDb().execute<{ fields: string[]; old: unknown[]; new: unknown[] }>(
        sql`select target -> 'fields' as fields, target -> 'old' as old, target -> 'new' as new
            from notifications order by created_at, id`,
        'objects',
      );
    }

    it("the independent fee became unknown, the party's and the office's did not", async () => {
      const seat = await partisanSeat('independent');
      const files = seat.withTracks(seat.editing('independent', { fee_cents: null }));
      await loadThroughJob(input(1, files), LATER);
      expect(await toldRows()).toEqual([{ fields: ['fee_cents'], old: [5000], new: [null] }]);
    });

    it('one of two tracks that close on one day has no closing day any more', async () => {
      const seat = await partisanSeat(null);
      const old = seat.tracks[0]?.closes_on;
      const files = seat.withTracks(seat.editing('independent', { closes_on: null }));
      await loadThroughJob(input(1, files), LATER);
      expect(await toldRows()).toEqual([{ fields: ['closes_on'], old: [old], new: [null] }]);
    });

    it.each([
      ['a runner with no ballot line', null],
      ['the independent runner', 'independent'],
    ])('the independent track is gone, for %s', async (_, ballotLine) => {
      const seat = await partisanSeat(ballotLine);
      const files = seat.withTracks(seat.tracks.filter((each) => each.track !== 'independent'));
      await loadThroughJob(input(1, files), LATER);
      expect((await toldRows()).map((each) => each.fields)).toEqual([
        ['opens_on', 'closes_on', 'fee_cents'],
      ]);
    });

    it('two tracks moved and the next bundle put one back: the other is still told', async () => {
      const seat = await partisanSeat(null);
      const old = String(seat.tracks[0]?.closes_on);
      const moved = datePlus(old, 5);
      const both = seat.tracks.map((each) => ({ ...each, closes_on: moved }));
      await loadThroughJob(input(1, seat.withTracks(both)), LATER);
      const later = seat.withTracks(seat.editing('independent', { closes_on: moved }));
      await loadThroughJob(input(2, later), LATER);
      expect(await toldRows()).toEqual([
        { fields: ['closes_on'], old: [old], new: [moved] },
        { fields: ['closes_on'], old: [moved], new: [old] },
      ]);
    });

    it('a value the next bundle put back is told once, by that bundle', async () => {
      const seat = await partisanSeat('independent');
      const gone = seat.withTracks(seat.editing('independent', { fee_cents: null }));
      await loadThroughJob(input(1, gone), LATER);
      await loadThroughJob(input(2, seat.withTracks(seat.tracks)), LATER);
      expect(await toldRows()).toEqual([{ fields: ['fee_cents'], old: [null], new: [5000] }]);
    });
  });

  it('notices survive a retry after the upsert committed', async () => {
    const db = getTestDb();
    const files = zzBundle({ today: TODAY });
    await loadThroughJob(input(0, files));
    const general = await generalOf('zz-fixture-seat-001');
    await insertDeclaration(db, { officeId: general.officeId, electionId: general.id });
    // A new shape for the city, so the geometry step has a district to rewrite.
    const boxes = { [tigerDistrictKey('place', '9900100')]: [-40.8, 29.8, -40.5, 30.2] as const };
    const changed = movedClosing(zzBundle({ today: TODAY, boxes }), general.key);
    const bundleId = await publishLoading({
      version: version(1),
      files: changed.files,
      geometry: zzGeometry({ version: fixtureVersion('2027-01-10T00:00:00Z', 'geometry'), boxes }),
    });
    await db.execute(sql`create sequence fixture_fail_once`);
    await db.execute(
      sql`create function fixture_raise_once() returns trigger language plpgsql as $$
          begin
            if nextval('fixture_fail_once') = 1 then raise exception 'fixture failure'; end if;
            return new;
          end $$`,
    );
    await db.execute(
      sql`create trigger fixture_raise_once before update of geom_hash on districts
          for each row execute function fixture_raise_once()`,
    );
    try {
      const attempt = await load(bundleId, 'new', LATER, 0);
      expect(attempt.outcome).toBe('failed');
      expect(await statusOf(bundleId)).toBe('loading');
      expect(await noticeJobs()).toHaveLength(1);
      // What the first attempt recorded is this load's own: the retry keeps it for a revert.
      const recorded = await changeIds(bundleId);
      expect(recorded).not.toEqual([]);
      const retry = await load(bundleId, 'new', LATER, 1);
      expect(retry.outcome).toBe('completed');
      expect(await changeIds(bundleId)).toEqual(recorded);
    } finally {
      await db.execute(sql`drop trigger fixture_raise_once on districts`);
      await db.execute(sql`drop function fixture_raise_once()`);
      await db.execute(sql`drop sequence fixture_fail_once`);
    }
    expect(await statusOf(bundleId)).toBe('loaded');
    const jobs = await noticeJobs();
    expect(jobs).toHaveLength(1);
    expect(NotifyEventSchema.parse(jobs[0]?.data)).toMatchObject({
      bundleId,
      changes: [{ field: 'closes_on', old: changed.old, new: changed.moved, formId: null }],
    });
    expect((await row(bundleId)).stats?.notices?.deadline_changed).toBe(1);
  });

  it('a bundle without a forms file leaves forms untouched', async () => {
    const pdf = fixturePdf('kept');
    await loadThroughJob(withForms(0, [formRow(1, sha256(pdf)), formRow(2, sha256(pdf))], [pdf]));
    const before = await liveForms();
    const second = await loadThroughJob(input(1), LATER);
    expect(await liveForms()).toEqual(before);
    expect(await formChanges(second)).toEqual([]);
    expect((await row(second)).stats?.counts.forms).toBeUndefined();
  });

  it('reloading the same bundle finds no change', async () => {
    const { bundleId } = await changingBundle(1);
    await load(bundleId, 'new', LATER);
    expect(await noticeJobs()).toHaveLength(1);
    // E-ADM-03 sets the row to loading in the transaction that sends the reload.
    await setStatus(bundleId, 'loading');
    expect((await load(bundleId, 'reload', LATER)).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    expect(await noticeJobs()).toHaveLength(1);
    expect((await row(bundleId)).stats?.notices?.deadline_changed).toBe(1);
  });
});

// TEST-bundle-loader: the revisions the loader accepts (08 section 3.4 rules 3
// and 5). The revisions follow LOADER_SCHEMA_REVISION, so the cases read 4, 5 and 6 once the
// constant is 5.
describe('J-bundle.load: schema revisions', () => {
  const CURRENT = LOADER_SCHEMA_REVISION;
  const PREVIOUS = Math.max(CURRENT - 1, 0);

  /** The ZZ files a bundle of `revision` may carry. */
  function filesOf(revision: number): FixtureRows {
    const files = zzBundle({ today: TODAY });
    for (const name of Object.keys(files) as (keyof FixtureRows)[]) {
      if (FILE_FIRST_REVISION[name] > revision) {
        Reflect.deleteProperty(files, name);
      }
    }
    return files;
  }

  function atRevision(minute: number, revision: number): FixtureBundleInput {
    return { ...input(minute, filesOf(revision)), manifest: { schema_revision: revision } };
  }

  it(`accepts revisions ${String(PREVIOUS)} and ${String(CURRENT)}`, async () => {
    const first = await loadThroughJob(atRevision(0, PREVIOUS));
    expect((await row(first)).stats?.gates.every((gate) => gate.passed)).toBe(true);
    const second = await loadThroughJob(atRevision(1, CURRENT), LATER);
    expect((await row(second)).stats?.gates.every((gate) => gate.passed)).toBe(true);
    expect(await allBundleAlerts()).toEqual([]);
  });

  it(`rejects revision ${String(CURRENT + 1)}`, async () => {
    const before = await snapshotCivic(getTestDb());
    const bundle = atRevision(0, CURRENT + 1);
    const bundleId = await publishLoading(bundle);
    expect((await load(bundleId)).outcome).toBe('completed');
    const stored = await row(bundleId);
    expect(stored.status).toBe('rejected');
    expect(stored.stats === null ? null : firstFailedGate(stored.stats)?.name).toBe(
      'schema_compatible',
    );
    expect(await alerts('bundle_rejected')).toEqual([
      {
        kind: 'bundle_rejected',
        values: { bundleId, version: bundle.version, gate: 'schema_compatible' },
      },
    ]);
    expect(await snapshotCivic(getTestDb())).toEqual(before);
  });

  it(`a revision ${String(CURRENT)} bundle without the resolutions file loads`, async () => {
    const bundle = atRevision(0, CURRENT);
    const bundleId = await loadThroughJob(bundle);
    const stored = await row(bundleId);
    expect(stored.stats?.counts.field_reports).toBeUndefined();
    // Every office the load wrote has its completeness label (PIPE-loader-completeness).
    const [unlabelled] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from offices where retired_at is null and completeness is null`,
      'objects',
    );
    expect(unlabelled?.n).toBe(0);
    expect(FILE_FIRST_REVISION.field_report_resolutions).toBe(5);
  });
});

describe('J-bundle.load: the order of loads and filing matches', () => {
  const HOUR_MS = 3_600_000;

  /** An older loaded bundle whose filings match has not run, with or without an open match job. */
  async function pendingMatch(openJob: boolean): Promise<{ id: string; jobId: string | null }> {
    const older = await insertDataBundle(getTestDb(), {
      version: fixtureVersion('2027-01-14T06:00:00Z', 'full'),
      status: 'loaded',
      loadedAt: NOW,
    });
    const send = await fixtureEnqueue();
    const jobId = openJob
      ? await send('filings.match', { bundleId: older.id, approved: false })
      : null;
    return { id: older.id, jobId };
  }

  /** Writes a filings-only bundle at `at` and inserts its `loading` row, as J-filings.poll does. */
  async function publishFilings(at: string): Promise<{ id: string; version: string }> {
    const filingsVersion = fixtureVersion(at, 'filings');
    await writeFixtureBundle({
      version: filingsVersion,
      kind: 'filings',
      files: { filings: [fixtureFilingRow()] },
      filingSources: [fixtureFilingSource('zz-list', 1)],
    });
    const id = await getTestDb().transaction((tx) =>
      insertLoadingBundle(tx, { version: filingsVersion, kind: 'filings' }),
    );
    if (id === null) {
      throw new Error('A bundle of this version already exists.');
    }
    return { id, version: filingsVersion };
  }

  async function resent(bundleId: string): Promise<{ startAfter: Date }[]> {
    return (await peekQueue('bundle.load')).filter(
      (job) => (job.data as { bundleId: string }).bundleId === bundleId,
    );
  }

  it("a newer load waits for an older bundle's pending match", async () => {
    await pendingMatch(true);
    const bundleId = await publishLoading(input(0));
    const sentAt = Date.now();
    // The job's clock is the row's own creation time: well inside 6 hours.
    expect((await load(bundleId, 'new', new Date(sentAt))).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loading');
    expect(await changesOf(bundleId)).toBe(0);
    const jobs = await resent(bundleId);
    expect(jobs).toHaveLength(1);
    const delayMs = (jobs[0]?.startAfter.getTime() ?? 0) - sentAt;
    expect(delayMs).toBeGreaterThan(100_000);
    expect(delayMs).toBeLessThan(140_000);
    expect(await alerts('bundle_blocked')).toEqual([]);
  });

  it('after 6 hours the wait raises bundle_blocked, throttled to one', async () => {
    await pendingMatch(true);
    const bundleId = await publishLoading(input(0));
    const late = new Date(Date.now() + 7 * HOUR_MS);
    expect((await load(bundleId, 'new', late)).outcome).toBe('completed');
    expect((await load(bundleId, 'new', late)).outcome).toBe('completed');
    expect(await alerts('bundle_blocked')).toEqual([
      { kind: 'bundle_blocked', values: { bundleId } },
    ]);
    expect(await statusOf(bundleId)).toBe('loading');
  });

  it('a dead-lettered match no longer blocks', async () => {
    const { jobId } = await pendingMatch(true);
    await getTestDb().execute(
      sql`update pgboss.job set state = 'failed'::pgboss.job_state where id = ${jobId}::uuid`,
    );
    const bundleId = await publishLoading(input(0));
    expect((await load(bundleId)).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
  });

  it('a bundle loaded before matches existed never blocks', async () => {
    await pendingMatch(false);
    const bundleId = await publishLoading(input(0));
    expect((await load(bundleId)).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
  });

  it('a filings bundle waits for an older filings bundle still loading', async () => {
    const older = await publishFilings('2027-01-15T07:00:00Z');
    const newer = await publishFilings('2027-01-15T07:05:00Z');
    expect((await load(newer.id)).outcome).toBe('completed');
    expect(await statusOf(newer.id)).toBe('loading');
    expect(await resent(newer.id)).toHaveLength(1);
    // The older one is not held back by the newer one.
    expect((await load(older.id)).outcome).toBe('completed');
    expect(await statusOf(older.id)).toBe('loaded');
  });

  it('a filings bundle no later than the newest loaded full bundle is superseded', async () => {
    const full = fixtureVersion('2027-01-15T07:00:00Z', 'full');
    await insertDataBundle(getTestDb(), { version: full, status: 'loaded', loadedAt: NOW });
    const same = await publishFilings('2027-01-15T07:00:00Z');
    expect((await load(same.id)).outcome).toBe('completed');
    const stored = await row(same.id);
    expect(stored.status).toBe('rejected');
    expect(stored.stats === null ? null : firstFailedGate(stored.stats)).toEqual({
      name: 'superseded',
      passed: false,
      detail: full,
    });
    const later = await publishFilings('2027-01-15T07:30:00Z');
    expect((await load(later.id)).outcome).toBe('completed');
    expect(await statusOf(later.id)).toBe('loaded');
  });

  it('a filings bundle loaded again after the full one, held and approved, loads', async () => {
    const at = (hour: number): Date => new Date(NOW.getTime() + hour * HOUR_MS);
    const filings = await publishFilings('2027-01-15T07:00:00Z');
    const full = fixtureVersion('2027-01-15T07:30:00Z', 'full');
    await insertDataBundle(getTestDb(), { version: full, status: 'loaded', loadedAt: at(2) });
    // An admin asks for it by hand; its match then holds it, and the admin approves it.
    expect((await load(filings.id, 'reload', at(3))).outcome).toBe('completed');
    expect(await statusOf(filings.id)).toBe('loaded');
    await setStatus(filings.id, 'loading');
    expect((await load(filings.id, 'approved', at(4))).outcome).toBe('completed');
    expect(await statusOf(filings.id)).toBe('loaded');
    expect((await peekQueue('filings.match')).map((job) => job.data)).toContainEqual({
      bundleId: filings.id,
      approved: true,
    });
  });

  it.each([
    ['full', 'full', '2027-01-15T07:30:00Z'],
    ['newer filings', 'filings', '2027-01-15T07:15:00Z'],
  ] as const)(
    'an approved filings bundle is superseded when a %s bundle loaded after it',
    async (_name, kind, publishedAt) => {
      const at = (hour: number): Date => new Date(NOW.getTime() + hour * HOUR_MS);
      const filings = await publishFilings('2027-01-15T07:00:00Z');
      expect((await load(filings.id, 'new', at(2))).outcome).toBe('completed');
      const newer = fixtureVersion(publishedAt, kind);
      await insertDataBundle(getTestDb(), {
        kind,
        version: newer,
        status: 'loaded',
        loadedAt: at(3),
      });
      await setStatus(filings.id, 'loading');
      expect((await load(filings.id, 'approved', at(4))).outcome).toBe('completed');
      const stored = await row(filings.id);
      expect(stored.status).toBe('rejected');
      expect(stored.stats === null ? null : firstFailedGate(stored.stats)).toMatchObject({
        name: 'superseded',
        detail: newer,
      });
    },
  );

  it('a loaded filings bundle queues its match', async () => {
    const filings = await publishFilings('2027-01-15T07:00:00Z');
    expect((await load(filings.id, 'approved')).outcome).toBe('completed');
    expect(await statusOf(filings.id)).toBe('loaded');
    expect((await peekQueue('filings.match')).map((job) => job.data)).toEqual([
      { bundleId: filings.id, approved: true },
    ]);
  });
});
