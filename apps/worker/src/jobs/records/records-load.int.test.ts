import type { Enqueue } from '@citizenrun/db';
import {
  FIXTURE_HOUSE,
  RECORDS_GATE_CASES,
  RECORDS_LIVE_TABLES,
  RECORDS_LOAD_NOW,
  baseClaimKey,
  baseRecordsRows,
  buildRecordsFixture,
  captureLogs,
  corruptRecordsFile,
  fixtureEnqueue,
  getTestBucket,
  getTestDb,
  insertDataBundle,
  insertRecordsWorld,
  measureKeyOf,
  putRecordsFixture,
  putTestObject,
  removeRecordsRows,
  replaceRecordsRow,
  resetStorage,
  rollCallKeyOf,
  snapshotRecords,
  withRecordsChange,
} from '@citizenrun/db/testing';
import type {
  InsertedRecordsWorld,
  RecordsFixtureOptions,
  RecordsFixtureRows,
  RecordsGateCase,
} from '@citizenrun/db/testing';
import { civicId, newId } from '@citizenrun/shared';
import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import { memberVoteKey } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteKeys } from '../../lib/bucket-ops.ts';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { recordsLoad, versionTimeOf } from './records-load.ts';
import { RECORDS_POINTER_KEY, recordsPoll } from './records-poll.ts';

// TEST-record-jobs: J-records.load over the records load core, on fixture bundles in the test bucket.

type Mode = 'new' | 'approved' | 'reload';
type Built = ReturnType<RecordsGateCase['build']>;

let world: InsertedRecordsWorld;

beforeEach(async () => {
  await resetStorage();
  world = await insertRecordsWorld(getTestDb());
});

/** A records version a few seconds after the fixture's, so a greater `n` is a greater version. */
function version(n: number): string {
  return `20260601T1100${String(n).padStart(2, '0')}Z-records`;
}

/** Puts the bundle into the test bucket and inserts its `loading` row, as J-records.poll does. */
async function publish(
  rows: RecordsFixtureRows,
  n: number,
  options: { fixture?: RecordsFixtureOptions; corrupt?: Built['corrupt'] } = {},
): Promise<string> {
  let fx = buildRecordsFixture(rows, { ...options.fixture, version: version(n) });
  if (options.corrupt !== undefined) {
    fx = corruptRecordsFile(fx, options.corrupt[0], options.corrupt[1]);
  }
  await putRecordsFixture(fx);
  const id = newId();
  await getTestDb().execute(
    sql`insert into data_bundles (id, version, kind, status)
        values (${id}::uuid, ${fx.version}, 'records', 'loading')`,
  );
  return id;
}

function run(bundleId: string, mode: Mode = 'new', retryCount = 0): Promise<RunJobResult> {
  return runJob(
    recordsLoad,
    { bundleId, mode },
    { clock: new FakeClock(RECORDS_LOAD_NOW), retryCount },
  );
}

/** Publishes and loads a bundle through the job; it must end loaded. */
async function loadThroughJob(
  rows: RecordsFixtureRows,
  n: number,
  mode: Mode = 'new',
): Promise<string> {
  const bundleId = await publish(rows, n);
  const result = await run(bundleId, mode);
  expect(result.outcome).toBe('completed');
  expect(await statusOf(bundleId)).toBe('loaded');
  return bundleId;
}

async function row(bundleId: string): Promise<{ status: string; stats: unknown }> {
  const [found] = await getTestDb().execute<{ status: string; stats: unknown }>(
    sql`select status, stats from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No such bundle.');
  }
  return found;
}

async function statusOf(bundleId: string): Promise<string> {
  return (await row(bundleId)).status;
}

async function setStatus(bundleId: string, status: string): Promise<void> {
  await getTestDb().execute(
    sql`update data_bundles set status = ${status} where id = ${bundleId}::uuid`,
  );
}

/** The first failed gate of the row's stats, read through the kinds' stats schema. */
async function failedGate(bundleId: string): Promise<string | null> {
  const stats = KindBundleStatsSchema.parse((await row(bundleId)).stats);
  return stats.gates.find((gate) => !gate.passed)?.name ?? null;
}

async function alerts(): Promise<{ data: unknown; singletonKey: string | null }[]> {
  return (await peekQueue('ops.alert')).map((job) => ({
    data: job.data,
    singletonKey: job.singletonKey,
  }));
}

/** Every job in the queue table, of any state and queue. */
async function allJobs(): Promise<{ name: string; data: unknown }[]> {
  return getTestDb().execute<{ name: string; data: unknown }>(
    sql`select name, data from pgboss.job order by created_on`,
    'objects',
  );
}

function events(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

/** Every row of every record table without its created_at, to compare loads of the same content. */
async function recordsContent(): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  for (const table of RECORDS_LIVE_TABLES) {
    const [found] = await getTestDb().execute<{ rows: string }>(
      sql`select coalesce(jsonb_agg(c order by c::text), '[]'::jsonb)::text as rows
          from (select to_jsonb(t) - 'created_at' as c from ${sql.identifier(table)} t) s`,
      'objects',
    );
    snapshot[table] = found?.rows ?? '[]';
  }
  return snapshot;
}

type Hold = {
  id: string;
  status: string;
  release_reason: string | null;
  released_at: string | null;
};

/** Places an active hold on every claim of a person, as a split or an admin does. */
async function claimHold(
  personKey: string,
  personId: string,
  createdAt: string,
  placedBy: 'split' | 'admin' = 'split',
): Promise<string> {
  const id = newId();
  await getTestDb().execute(
    sql`insert into record_holds (id, target_type, person_id, target_key, placed_by, created_at)
        values (${id}::uuid, 'claim', ${personId}::uuid, ${`${personKey}|*`}, ${placedBy},
                ${createdAt}::timestamptz)`,
  );
  return id;
}

async function holdOf(id: string): Promise<Hold> {
  const [found] = await getTestDb().execute<Hold>(
    sql`select id, status, release_reason, released_at::text as released_at
        from record_holds where id = ${id}::uuid`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No such hold.');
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

/** The stats the job writes for a bundle it rejects itself: one failed gate and nothing else. */
const SUPERSEDED_STATS = {
  schema_version: null,
  geometry_version: null,
  counts: {},
  gates: [{ name: 'superseded', passed: false, detail: null }],
  holds: [],
  datasets: {},
  two_source_fields: null,
  notices: { deadline_changed: 0, new_candidacies: 0 },
  matched_at: null,
  match: null,
  files: null,
  parts_loaded: null,
  pending_filings: null,
  race_downgrades: null,
  overrides_retired: null,
  report_resolutions: null,
  holds_orphaned: null,
};

function heldCase(): RecordsGateCase & { preload: NonNullable<RecordsGateCase['preload']> } {
  const held = RECORDS_GATE_CASES.find((gateCase) => gateCase.outcome === 'held');
  if (held?.preload === undefined) {
    throw new Error('No held gate case.');
  }
  return { ...held, preload: held.preload };
}

describe('J-records.load', () => {
  it('loads a bundle', async () => {
    const bundleId = await loadThroughJob(baseRecordsRows(world), 1);
    const loaded = events('bundle.loaded');
    expect(loaded).toHaveLength(1);
    const line = loaded[0] ?? {};
    expect(line.level).toBe('info');
    expect(line.kind).toBe('records');
    expect(line.bundleId).toBe(bundleId);
    expect(typeof line.rows).toBe('number');
    expect(line.rows).toBeGreaterThan(0);
    expect(line.inserted).toBe(line.rows);
    expect(line.updated).toBe(0);
    expect(line.retired).toBe(0);
    expect(line.partsLoaded).toBeGreaterThan(0);
    expect(line.pendingFilings).toBe(0);
    expect(line.overridesRetired).toBe(0);
    expect(line.reportResolutions).toBe(0);
    expect(line.holdsOrphaned).toBe(0);
    expect(line.splitHoldsReleased).toBe(0);
    // Counts only: no key, quote or URL in any log line of the load.
    const raw = captureLogs()
      .lines.map((entry) => entry.raw)
      .join('\n');
    expect(raw).not.toMatch(/ocd-bill|ocd-vote|zz-house|Fixture words|https?:\/\//);
    // The record of the edition: its one lane, and when the load began (D-1135).
    const [record] = await getTestDb().execute<{ lanes: string[]; started: boolean }>(
      sql`select array(select jsonb_object_keys(lanes)) as lanes, load_started_at is not null as started
          from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(record).toEqual({ lanes: ['records'], started: true });
    const [claims] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from position_claims`,
      'objects',
    );
    expect(claims?.n).toBe(2);
  });

  describe('each records gate case rejects with one alert, and gate 10 holds', () => {
    for (const gateCase of RECORDS_GATE_CASES) {
      it(gateCase.gate, async () => {
        if (gateCase.preload !== undefined) {
          await loadThroughJob(gateCase.preload(world), 1);
        }
        const built = gateCase.build(world);
        const bundleId = await publish(built.rows, 2, {
          ...(built.options === undefined ? {} : { fixture: built.options }),
          ...(built.corrupt === undefined ? {} : { corrupt: built.corrupt }),
        });
        const result = await run(bundleId);
        expect(result.outcome).toBe('completed');
        expect(await statusOf(bundleId)).toBe(gateCase.outcome);
        const expected =
          gateCase.outcome === 'held'
            ? { kind: 'bundle_held', values: { kind: 'records', bundleId, version: version(2) } }
            : {
                kind: 'bundle_rejected',
                values: { kind: 'records', bundleId, version: version(2), gate: gateCase.gate },
              };
        expect(await alerts()).toEqual([{ data: expected, singletonKey: `records:${bundleId}` }]);
        if (gateCase.outcome === 'rejected') {
          expect(await failedGate(bundleId)).toBe(gateCase.gate);
        }
        // The last good data stays, and nothing but the alert is queued.
        expect((await allJobs()).map((job) => job.name)).toEqual(['ops.alert']);
        expect(events('bundle.loaded')).toHaveLength(gateCase.preload === undefined ? 0 : 1);
      });
    }
  });

  it('a body directed without a passed audit is rejected', async () => {
    // The row schema refuses it before records_gate_07 runs; the gate's own case above is a claim
    // on a body that is not directed.
    const bundleId = await publish(
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (body) => ({
          ...body,
          audit_status: 'none',
          audited_on: null,
        }));
      }),
      1,
    );
    expect((await run(bundleId)).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('rejected');
    expect(await failedGate(bundleId)).toBe('schema_valid');
    expect(await alerts()).toEqual([
      {
        data: {
          kind: 'bundle_rejected',
          values: { kind: 'records', bundleId, version: version(1), gate: 'schema_valid' },
        },
        singletonKey: `records:${bundleId}`,
      },
    ]);
    const [bodies] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from record_bodies`,
      'objects',
    );
    expect(bodies?.n).toBe(0);
  });

  it('an approved load of a held bundle loads', async () => {
    const held = heldCase();
    await loadThroughJob(held.preload(world), 1);
    const bundleId = await publish(held.build(world).rows, 2);
    await run(bundleId);
    expect(await statusOf(bundleId)).toBe('held');
    // As E-ADM-04 leaves it: the row back to loading, an approved job queued.
    await setStatus(bundleId, 'loading');
    const result = await run(bundleId, 'approved');
    expect(result.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    // One held alert from the first run; the approved load sends none.
    expect((await alerts()).map((alert) => alert.singletonKey)).toEqual([`records:${bundleId}`]);
  });

  it('a superseded bundle that had loaded keeps the ids its waiting notices read', async () => {
    const db = getTestDb();
    await insertDataBundle(db, {
      version: version(5),
      kind: 'records',
      status: 'loaded',
      loadedAt: RECORDS_LOAD_NOW,
    });
    const v1 = await publish(baseRecordsRows(world), 1);
    const ids = { 'us-house': ['00000000-0000-4000-8000-000000000001'] };
    await db.execute(
      sql`update data_bundles set stats = ${JSON.stringify({ new_roll_calls: ids })}::jsonb
          where id = ${v1}::uuid`,
    );
    expect((await run(v1, 'approved')).outcome).toBe('completed');
    expect(await row(v1)).toEqual({
      status: 'rejected',
      stats: { ...SUPERSEDED_STATS, new_roll_calls: ids },
    });
  });

  it('a superseded bundle is rejected', async () => {
    await insertDataBundle(getTestDb(), {
      version: version(5),
      kind: 'records',
      status: 'loaded',
      loadedAt: RECORDS_LOAD_NOW,
    });
    const v1 = await publish(baseRecordsRows(world), 1);
    expect((await run(v1, 'new')).outcome).toBe('completed');
    expect(await row(v1)).toEqual({ status: 'rejected', stats: SUPERSEDED_STATS });

    for (const mode of ['approved', 'reload'] as const) {
      // The row set to loading by the test, while v5 is loaded.
      await setStatus(v1, 'loading');
      expect((await run(v1, mode)).outcome, mode).toBe('completed');
      expect(await row(v1), mode).toEqual({ status: 'rejected', stats: SUPERSEDED_STATS });
    }
    expect(await alerts()).toEqual([]);
    const [claims] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from position_claims`,
      'objects',
    );
    expect(claims?.n).toBe(0);
  });

  it('a loaded money bundle or sample version supersedes nothing', async () => {
    for (const [v, kind] of [
      ['sample-20991231T000000Z-records', 'records'],
      ['20991231T000000Z-money', 'money'],
    ] as const) {
      await insertDataBundle(getTestDb(), {
        version: v,
        kind,
        status: 'loaded',
        loadedAt: RECORDS_LOAD_NOW,
      });
    }
    await loadThroughJob(baseRecordsRows(world), 1);
  });

  it('a reload after an undo loads', async () => {
    const db = getTestDb();
    const v1 = await loadThroughJob(baseRecordsRows(world), 1);
    const first = await recordsContent();
    const v2 = await loadThroughJob(
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (body) => ({
          ...body,
          as_of: '2026-06-01',
        }));
      }),
      2,
    );
    expect(await recordsContent()).not.toEqual(first);

    // As E-ADM-03 leaves the rows for the undo (D-587): v2 reverted, v1 loading, a reload queued.
    await setStatus(v2, 'reverted');
    await setStatus(v1, 'loading');
    const result = await run(v1, 'reload');
    expect(result.outcome).toBe('completed');
    expect(await statusOf(v1)).toBe('loaded');
    expect(await statusOf(v2)).toBe('reverted');
    expect(await recordsContent()).toEqual(first);

    // The undone version is never loaded again: the poll compares with every status.
    await putTestObject(
      'data',
      RECORDS_POINTER_KEY,
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'records',
          version: version(2),
          manifest: `bundles/${version(2)}/manifest.json`,
          published_at: '2026-06-01T11:30:00.000Z',
        }),
      ),
      'application/json',
    );
    const polled = await runJob(recordsPoll, {}, { clock: new FakeClock(RECORDS_LOAD_NOW) });
    expect(polled.outcome).toBe('completed');
    const [bundles] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from data_bundles`,
      'objects',
    );
    expect(bundles?.n).toBe(2);
    expect(await peekQueue('records.load')).toEqual([]);
  });

  it('a busy civic lock re-sends the job', async () => {
    const db = getTestDb();
    const bundleId = await publish(baseRecordsRows(world), 1);
    const sentAt = Date.now();
    const held = await withCivicLock(db, () => run(bundleId));
    expect(held.ran).toBe(true);
    if (held.ran) {
      expect(held.value.outcome).toBe('completed');
    }
    expect(await statusOf(bundleId)).toBe('loading');
    const jobs = await peekQueue('records.load');
    expect(jobs.map((job) => job.data)).toEqual([{ bundleId, mode: 'new' }]);
    const delayMs = (jobs[0]?.startAfter.getTime() ?? 0) - sentAt;
    expect(delayMs).toBeGreaterThan(100_000);
    expect(delayMs).toBeLessThan(140_000);
    const busy = events('civic_lock.busy');
    expect(busy).toHaveLength(1);
    expect(busy[0]?.level).toBe('info');
    expect(await alerts()).toEqual([]);
  });

  describe('split claim holds', () => {
    it('the version names the instant its build started', () => {
      expect(versionTimeOf('20260601T110002Z-records')?.toISOString()).toBe(
        '2026-06-01T11:00:02.000Z',
      );
      expect(versionTimeOf('sample-20260601T110002Z-records')).toBeNull();
    });

    it("a split's claim hold is released after a later build of that person's claims", async () => {
      await loadThroughJob(baseRecordsRows(world), 1);
      // Placed after the first build, before the second's (11:00:02).
      const hold = await claimHold(world.personA, world.personAId, '2026-06-01T11:00:01.500Z');
      await loadThroughJob(baseRecordsRows(world), 2);
      expect(await holdOf(hold)).toMatchObject({
        status: 'released',
        release_reason: 'recomputed',
      });
      const [released] = await getTestDb().execute<{ at: string }>(
        sql`select released_at as at from record_holds where id = ${hold}::uuid`,
        'objects',
      );
      expect(new Date(released?.at ?? 0).toISOString()).toBe(RECORDS_LOAD_NOW.toISOString());
      expect(events('bundle.loaded').at(-1)?.splitHoldsReleased).toBe(1);
      expect(await allJobs()).toEqual([]);
    });

    it('a hold on a person with no claim is released by a bundle built after it', async () => {
      await loadThroughJob(baseRecordsRows(world), 1);
      const hold = await claimHold(world.personB, world.personBId, '2026-06-01T10:30:00Z');
      await loadThroughJob(
        withRecordsChange(world, (rows) => {
          const key = baseClaimKey(world, world.personB);
          removeRecordsRows(rows, 'position_claims', (k) => k === key);
        }),
        2,
      );
      const [claims] = await getTestDb().execute<{ n: number }>(
        sql`select count(*)::int as n from position_claims where person_id = ${world.personBId}::uuid`,
        'objects',
      );
      expect(claims?.n).toBe(0);
      expect(await holdOf(hold)).toMatchObject({
        status: 'released',
        release_reason: 'recomputed',
      });
    });

    it("a hold placed after the bundle's build stays", async () => {
      await loadThroughJob(baseRecordsRows(world), 1);
      const after = await claimHold(world.personA, world.personAId, '2026-06-01T11:30:00Z');
      // An admin's hold of the same form is never this job's to release.
      const admin = await claimHold(
        world.personB,
        world.personBId,
        '2026-06-01T10:30:00Z',
        'admin',
      );
      await loadThroughJob(baseRecordsRows(world), 2);
      expect(await holdOf(after)).toMatchObject({ status: 'active', release_reason: null });
      expect(await holdOf(admin)).toMatchObject({ status: 'active', release_reason: null });
      expect(events('bundle.loaded').at(-1)?.splitHoldsReleased).toBe(0);
    });

    it('a held or rejected bundle releases nothing', async () => {
      const held = heldCase();
      await loadThroughJob(held.preload(world), 1);
      const hold = await claimHold(world.personA, world.personAId, '2026-06-01T10:30:00Z');
      const bundleId = await publish(held.build(world).rows, 2);
      await run(bundleId);
      expect(await statusOf(bundleId)).toBe('held');
      expect(await holdOf(hold)).toMatchObject({ status: 'active' });
    });
  });

  it('a retired override queues one record-overrides.export', async () => {
    const db = getTestDb();
    await loadThroughJob(baseRecordsRows(world), 1);
    const targetKey = memberVoteKey({ rollCallKey: rollCallKeyOf(1), personKey: world.personA });
    const id = newId();
    await db.execute(
      sql`insert into record_overrides (id, target_type, target_id, person_id, measure_id, target_key, action, value)
          values (${id}::uuid, 'member_vote', ${civicId('roll_calls', rollCallKeyOf(1))}::uuid,
                  ${world.personAId}::uuid, ${civicId('measures', measureKeyOf(1))}::uuid, ${targetKey},
                  'withdraw', '{"target_type":"member_vote","action":"withdraw"}'::jsonb)`,
    );
    await loadThroughJob(
      withRecordsChange(world, (rows) => {
        rows.override_resolutions = [
          {
            part: '',
            row: {
              source_key: id,
              override_id: id,
              target_type: 'member_vote',
              target_key: targetKey,
              source: 'repository',
            },
          },
        ];
      }),
      2,
    );
    const [override] = await db.execute<{ status: string }>(
      sql`select status from record_overrides where id = ${id}::uuid`,
      'objects',
    );
    expect(override?.status).toBe('retired');
    expect(events('bundle.loaded').at(-1)?.overridesRetired).toBe(1);
    const jobs = await db.execute<{ name: string; data: unknown; singleton_key: string | null }>(
      sql`select name, data, singleton_key from pgboss.job`,
      'objects',
    );
    expect(jobs).toEqual([
      { name: 'record-overrides.export', data: {}, singleton_key: 'record-overrides' },
    ]);
  });

  it('the job queue holds nothing else after a load', async () => {
    await loadThroughJob(baseRecordsRows(world), 1);
    await loadThroughJob(
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (body) => ({
          ...body,
          as_of: '2026-06-01',
        }));
      }),
      2,
    );
    // No score.*, notify.*, tiles.prewarm, sitemap.build or any other job (INV-85).
    expect(await allJobs()).toEqual([]);
  });

  it('a body moved to directed queues no notice and no notification', async () => {
    const db = getTestDb();
    // First the house only listed, with no claims (a claim needs a directed body).
    await loadThroughJob(
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (body) => ({
          ...body,
          stage: 'listed',
          audit_status: 'none',
          audited_on: null,
          directed_on: null,
        }));
        rows.position_claims = [];
      }),
      1,
    );
    await loadThroughJob(baseRecordsRows(world), 2);
    const [body] = await db.execute<{ stage: string }>(
      sql`select stage from record_bodies where id = ${civicId('record_bodies', FIXTURE_HOUSE)}::uuid`,
      'objects',
    );
    expect(body?.stage).toBe('directed');
    expect(await allJobs()).toEqual([]);
    const [notifications] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from notifications`,
      'objects',
    );
    expect(notifications?.n).toBe(0);
  });

  describe('the new_votes notice (D-945 item 4)', () => {
    // The house listed with no claims, and roll call 5 left out of the first load.
    function listed(rows: RecordsFixtureRows): void {
      replaceRecordsRow(rows, 'record_bodies', FIXTURE_HOUSE, (body) => ({
        ...body,
        stage: 'listed',
        audit_status: 'none',
        audited_on: null,
        directed_on: null,
      }));
      rows.position_claims = [];
    }

    function withoutFive(rows: RecordsFixtureRows): void {
      removeRecordsRows(rows, 'roll_calls', (key) => key === rollCallKeyOf(5));
      removeRecordsRows(
        rows,
        'member_votes',
        (_key, member) => member.roll_call_key === rollCallKeyOf(5),
      );
    }

    async function loadFiveOn(voteDate: string): Promise<string> {
      await loadThroughJob(
        withRecordsChange(world, (rows) => {
          listed(rows);
          withoutFive(rows);
        }),
        1,
      );
      // A body's first load is a backfill: no notice.
      expect(await allJobs()).toEqual([]);
      return loadThroughJob(
        withRecordsChange(world, (rows) => {
          listed(rows);
          replaceRecordsRow(rows, 'roll_calls', rollCallKeyOf(5), (rollCall) => ({
            ...rollCall,
            vote_date: voteDate,
          }));
        }),
        2,
      );
    }

    it("a roll call of the load's day enqueues one new_votes for its body, 30 minutes on", async () => {
      const bundleId = await loadFiveOn('2026-06-01');
      const stats = (await row(bundleId)).stats as { new_roll_calls?: unknown };
      expect(stats.new_roll_calls).toEqual({
        [FIXTURE_HOUSE]: [civicId('roll_calls', rollCallKeyOf(5))],
      });
      const queued = await peekQueue('notify.event');
      expect(queued.map((job) => job.data)).toEqual([
        { event: 'new_votes', bundleId, bodyKey: FIXTURE_HOUSE },
      ]);
      // A revert within the half hour cancels it.
      expect(queued[0]?.startAfter.getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
      expect((await allJobs()).map((job) => job.name)).toEqual(['notify.event']);
    });

    it('a roll call of last month enqueues nothing', async () => {
      await loadFiveOn('2026-05-01');
      expect(await allJobs()).toEqual([]);
    });
  });

  it('the same bundle loaded twice changes nothing', async () => {
    const bundleId = await loadThroughJob(baseRecordsRows(world), 1);
    const before = await snapshotRecords(getTestDb());
    const stored = await row(bundleId);
    for (const attempt of [1, 2]) {
      const again = await run(bundleId, 'new');
      expect(again.outcome, `run ${String(attempt)}`).toBe('completed');
    }
    expect(await row(bundleId)).toEqual(stored);
    expect(await snapshotRecords(getTestDb())).toEqual(before);
    expect(events('bundle.load.skipped')).toHaveLength(2);
    expect(events('bundle.loaded')).toHaveLength(1);
    expect(await allJobs()).toEqual([]);
  });

  it('is idempotent', async () => {
    // The same payload twice on a bundle a gate rejects: one rejection, one alert, nothing more.
    const rejected = RECORDS_GATE_CASES.find(
      (gateCase) => gateCase.outcome === 'rejected' && gateCase.preload === undefined,
    );
    if (rejected === undefined) {
      throw new Error('a rejected gate case with no preload is missing');
    }
    const built = rejected.build(world);
    const bundleId = await publish(built.rows, 1, {
      ...(built.options === undefined ? {} : { fixture: built.options }),
      ...(built.corrupt === undefined ? {} : { corrupt: built.corrupt }),
    });
    expect((await run(bundleId)).outcome).toBe('completed');
    const stored = await row(bundleId);
    expect(stored.status).toBe('rejected');
    const firstAlerts = await alerts();
    expect(firstAlerts).toHaveLength(1);
    expect((await run(bundleId)).outcome).toBe('completed');
    expect(await row(bundleId)).toEqual(stored);
    expect(await alerts()).toEqual(firstAlerts);
    expect(events('bundle.load.skipped')).toHaveLength(1);
    expect(events('bundle.loaded')).toHaveLength(0);
    expect((await allJobs()).map((job) => job.name)).toEqual(['ops.alert']);
  });

  it('the last attempt of a failing load rejects with load_error', async () => {
    const bundleId = await publish(baseRecordsRows(world), 1);
    await deleteKeys(await getTestBucket('data'), [`bundles/${version(1)}/manifest.json`]);
    for (const retryCount of [0, 1]) {
      const attempt = await run(bundleId, 'new', retryCount);
      expect(attempt.outcome, `attempt ${String(retryCount + 1)}`).toBe('failed');
      expect(await statusOf(bundleId)).toBe('loading');
      expect(await alerts()).toEqual([]);
    }
    const last = await run(bundleId, 'new', 2);
    expect(last.outcome).toBe('failed');
    expect(await row(bundleId)).toEqual({
      status: 'rejected',
      stats: {
        ...SUPERSEDED_STATS,
        gates: [{ name: 'load_error', passed: false, detail: null }],
      },
    });
    expect(await alerts()).toEqual([
      {
        data: {
          kind: 'bundle_rejected',
          values: { kind: 'records', bundleId, version: version(1), gate: 'load_error' },
        },
        singletonKey: `records:${bundleId}`,
      },
    ]);
  });

  it('a last attempt that fails outside the core ends rejected with load_failed', async () => {
    const db = getTestDb();
    const bundleId = await publish(baseRecordsRows(world), 1);
    // The lock is busy and the re-send fails, so the attempt fails before the core runs.
    const enqueue = await refusingEnqueue('records.load');
    const attempt = async (retryCount: number): Promise<RunJobResult> => {
      const held = await withCivicLock(db, () =>
        runJob(
          recordsLoad,
          { bundleId, mode: 'new' },
          { clock: new FakeClock(RECORDS_LOAD_NOW), retryCount, enqueue },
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
      expect(await alerts()).toEqual([]);
    }
    expect((await attempt(2)).outcome).toBe('failed');
    expect(await row(bundleId)).toEqual({
      status: 'rejected',
      stats: {
        ...SUPERSEDED_STATS,
        gates: [{ name: 'load_failed', passed: false, detail: 'FixtureSendError' }],
      },
    });
    expect(await alerts()).toEqual([
      {
        data: {
          kind: 'bundle_rejected',
          values: { kind: 'records', bundleId, version: version(1), gate: 'load_failed' },
        },
        singletonKey: `records:${bundleId}`,
      },
    ]);
  });

  it('a row that is not loading is left alone', async () => {
    const db = getTestDb();
    const bundleId = await publish(baseRecordsRows(world), 1);
    for (const status of ['loaded', 'held', 'rejected', 'reverted']) {
      await setStatus(bundleId, status);
      for (const mode of ['new', 'approved', 'reload'] as const) {
        const result = await run(bundleId, mode);
        expect(result.outcome, `${status} ${mode}`).toBe('completed');
        expect(await row(bundleId), `${status} ${mode}`).toEqual({ status, stats: null });
      }
    }
    // A loading row of another kind is not this job's.
    const money = await insertDataBundle(db, {
      version: '20260601T100000Z-money',
      kind: 'money',
      status: 'loading',
      loadedAt: null,
    });
    expect((await run(money.id)).outcome).toBe('completed');
    expect(await statusOf(money.id)).toBe('loading');
    // An unknown id is left alone too.
    expect((await run(newId())).outcome).toBe('completed');
    expect(events('bundle.load.skipped')).toHaveLength(14);
    const [count] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from roll_calls`,
      'objects',
    );
    expect(count?.n).toBe(0);
    expect(await allJobs()).toEqual([]);
  });
});
