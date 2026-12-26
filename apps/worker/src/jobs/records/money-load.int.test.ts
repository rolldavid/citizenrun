import { gunzipSync } from 'node:zlib';
import type { Enqueue } from '@citizenrun/db';
import {
  MONEY_GATE_CASES,
  MONEY_LIVE_TABLES,
  MONEY_LOAD_NOW,
  baseMoneyRows,
  buildMoneyFixture,
  captureLogs,
  corruptFile,
  fixtureEnqueue,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertDataBundle,
  insertMoneyWorld,
  putMoneyFixture,
  putTestObject,
  resetStorage,
  withChange,
} from '@citizenrun/db/testing';
import type * as Records from '@citizenrun/db/records';
import type {
  InsertedMoneyWorld,
  MoneyFixtureOptions,
  MoneyFixtureRows,
} from '@citizenrun/db/testing';
import { civicId, newId } from '@citizenrun/shared';
import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteKeys } from '../../lib/bucket-ops.ts';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { moneyLoad } from './money-load.ts';
import { MONEY_POINTER_KEY, moneyPoll } from './money-poll.ts';
import { RECORD_OVERRIDES_KEY, recordOverridesExport } from './record-overrides-export.ts';

// TEST-record-jobs: J-money.load over the money load core, on fixture bundles in the test bucket.

// The core's gate limit, which the job leaves at its default of minutes; null keeps the default.
const limit = vi.hoisted(() => ({ ms: null as number | null }));
vi.mock('@citizenrun/db/records', async (importOriginal) => {
  const actual = await importOriginal<typeof Records>();
  const load: typeof actual.loadMoneyBundle = (db, reader, path, opts) =>
    actual.loadMoneyBundle(
      db,
      reader,
      path,
      limit.ms === null ? opts : { ...opts, gateLimitMs: limit.ms },
    );
  return { ...actual, loadMoneyBundle: load };
});

type Mode = 'new' | 'approved' | 'reload';

let world: InsertedMoneyWorld;

beforeEach(async () => {
  limit.ms = null;
  await resetStorage();
  world = await insertMoneyWorld(getTestDb());
});

/** A money version a few seconds after the fixture's, so a greater `n` is a greater version. */
function version(n: number): string {
  return `20260601T1100${String(n).padStart(2, '0')}Z-money`;
}

/** The source key of the giver's direct row of a cycle in the base rows. */
function directKey(cycle: number): string {
  const row = baseMoneyRows(world).money_receipts.find(
    (receipt) => receipt.channel === 'direct' && receipt.cycle === cycle,
  );
  if (row === undefined) {
    throw new Error('The base rows have no direct row of that cycle.');
  }
  return String(row.source_key);
}

/** Puts the bundle into the test bucket and inserts its `loading` row, as J-money.poll does. */
async function publish(
  rows: MoneyFixtureRows,
  n: number,
  options: { fixture?: MoneyFixtureOptions; corrupt?: Parameters<typeof corruptFile>[1] } = {},
): Promise<string> {
  let fx = buildMoneyFixture(rows, { ...options.fixture, version: version(n) });
  if (options.corrupt !== undefined) {
    fx = corruptFile(fx, options.corrupt);
  }
  await putMoneyFixture(fx);
  const id = newId();
  await getTestDb().execute(
    sql`insert into data_bundles (id, version, kind, status)
        values (${id}::uuid, ${fx.version}, 'money', 'loading')`,
  );
  return id;
}

function run(bundleId: string, mode: Mode = 'new', retryCount = 0): Promise<RunJobResult> {
  return runJob(
    moneyLoad,
    { bundleId, mode },
    { clock: new FakeClock(MONEY_LOAD_NOW), retryCount },
  );
}

/** Publishes and loads a bundle through the job; it must end loaded. */
async function loadThroughJob(
  rows: MoneyFixtureRows,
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

/** Every row of every money table without its created_at, to compare loads of the same content. */
async function moneyContent(): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  for (const table of MONEY_LIVE_TABLES) {
    const [found] = await getTestDb().execute<{ rows: string }>(
      sql`select coalesce(jsonb_agg(c order by c::text), '[]'::jsonb)::text as rows
          from (select to_jsonb(t) - 'created_at' as c from ${sql.identifier(table)} t) s`,
      'objects',
    );
    snapshot[table] = found?.rows ?? '[]';
  }
  return snapshot;
}

/** The superseded stats of the job: one failed gate and nothing else. */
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

describe('J-money.load', () => {
  it('loads a bundle', async () => {
    const bundleId = await loadThroughJob(baseMoneyRows(world), 1);
    const loaded = events('bundle.loaded');
    expect(loaded).toHaveLength(1);
    const line = loaded[0] ?? {};
    expect(line.kind).toBe('money');
    expect(line.bundleId).toBe(bundleId);
    expect(typeof line.rows).toBe('number');
    expect(line.rows).toBeGreaterThan(0);
    expect(line.inserted).toBe(line.rows);
    expect(line.updated).toBe(0);
    expect(line.retired).toBe(0);
    expect(line.pendingFilings).toBe(0);
    expect(line.ignoredOverrideResolutions).toBe(0);
    expect(line.ignoredReportResolutions).toBe(0);
    // Counts only: no key, committee id or URL in any log line of the load.
    const raw = captureLogs()
      .lines.map((entry) => entry.raw)
      .join('\n');
    expect(raw).not.toMatch(/fec:|C9999|H9ZZ|https?:\/\//);
    // The record of the edition: its one lane, and when the load began (D-1135).
    const [record] = await getTestDb().execute<{ lanes: string[]; started: boolean }>(
      sql`select array(select jsonb_object_keys(lanes)) as lanes, load_started_at is not null as started
          from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(record).toEqual({ lanes: ['money'], started: true });
    // After a load the queue holds no other job (INV-73).
    expect(await allJobs()).toEqual([]);
  });

  describe('each gate case rejects or holds with one alert', () => {
    for (const gateCase of MONEY_GATE_CASES) {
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
            ? { kind: 'bundle_held', values: { kind: 'money', bundleId, version: version(2) } }
            : {
                kind: 'bundle_rejected',
                values: { kind: 'money', bundleId, version: version(2), gate: gateCase.gate },
              };
        expect(await alerts()).toEqual([{ data: expected, singletonKey: `money:${bundleId}` }]);
        if (gateCase.outcome === 'rejected') {
          expect(await failedGate(bundleId)).toBe(gateCase.gate);
        }
      });
    }
  });

  it('an approved load of a held bundle loads', async () => {
    const held = MONEY_GATE_CASES.find((gateCase) => gateCase.outcome === 'held');
    if (held?.preload === undefined) {
      throw new Error('No held gate case.');
    }
    await loadThroughJob(held.preload(world), 1);
    const bundleId = await publish(held.build(world).rows, 2);
    await run(bundleId);
    expect(await statusOf(bundleId)).toBe('held');
    // As E-ADM-04 leaves it: the row back to loading, an approved job queued.
    await setStatus(bundleId, 'loading');
    const result = await run(bundleId, 'approved');
    expect(result.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
  });

  it('an approved job loads a held row the admin approved', async () => {
    const held = MONEY_GATE_CASES.find((gateCase) => gateCase.outcome === 'held');
    if (held?.preload === undefined) {
      throw new Error('No held gate case.');
    }
    await loadThroughJob(held.preload(world), 1);
    const bundleId = await publish(held.build(world).rows, 2);
    // E-ADM-04 on a held money row: status loading, money.load { mode: 'approved' }.
    await setStatus(bundleId, 'held');
    await setStatus(bundleId, 'loading');
    const result = await run(bundleId, 'approved');
    expect(result.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
    expect(events('bundle.held')).toEqual([]);
  });

  it('a superseded bundle is rejected', async () => {
    await insertDataBundle(getTestDb(), {
      version: version(5),
      kind: 'money',
      status: 'loaded',
      loadedAt: MONEY_LOAD_NOW,
    });
    const v1 = await publish(baseMoneyRows(world), 1);
    expect((await run(v1, 'new')).outcome).toBe('completed');
    expect(await row(v1)).toEqual({ status: 'rejected', stats: SUPERSEDED_STATS });

    // A reload of v1, the row set to loading by the test, while v5 is loaded.
    await setStatus(v1, 'loading');
    expect((await run(v1, 'reload')).outcome).toBe('completed');
    expect(await row(v1)).toEqual({ status: 'rejected', stats: SUPERSEDED_STATS });
    expect(await alerts()).toEqual([]);
  });

  it('a superseded bundle that had loaded keeps the ids its waiting notices read', async () => {
    const db = getTestDb();
    await insertDataBundle(db, {
      version: version(5),
      kind: 'money',
      status: 'loaded',
      loadedAt: MONEY_LOAD_NOW,
    });
    const v1 = await publish(baseMoneyRows(world), 1);
    const ids = { federal: ['00000000-0000-4000-8000-000000000001'] };
    await db.execute(
      sql`update data_bundles set stats = ${JSON.stringify({ new_money_people: ids })}::jsonb
          where id = ${v1}::uuid`,
    );
    expect((await run(v1, 'approved')).outcome).toBe('completed');
    expect(await row(v1)).toEqual({
      status: 'rejected',
      stats: { ...SUPERSEDED_STATS, new_money_people: ids },
    });
  });

  it('a loaded sample version supersedes nothing', async () => {
    await insertDataBundle(getTestDb(), {
      version: 'sample-20991231T000000Z-money',
      kind: 'money',
      status: 'loaded',
      loadedAt: MONEY_LOAD_NOW,
    });
    await loadThroughJob(baseMoneyRows(world), 1);
  });

  it('a busy civic lock re-sends the job', async () => {
    const db = getTestDb();
    const bundleId = await publish(baseMoneyRows(world), 1);
    const sentAt = Date.now();
    const held = await withCivicLock(db, () => run(bundleId));
    expect(held.ran).toBe(true);
    if (held.ran) {
      expect(held.value.outcome).toBe('completed');
    }
    expect(await statusOf(bundleId)).toBe('loading');
    const jobs = await peekQueue('money.load');
    expect(jobs.map((job) => job.data)).toEqual([{ bundleId, mode: 'new' }]);
    const delayMs = (jobs[0]?.startAfter.getTime() ?? 0) - sentAt;
    expect(delayMs).toBeGreaterThan(100_000);
    expect(delayMs).toBeLessThan(140_000);
    const busy = events('civic_lock.busy');
    expect(busy).toHaveLength(1);
    expect(busy[0]?.level).toBe('info');
  });

  describe('resolutions', () => {
    async function insertOverride(targetKey: string): Promise<string> {
      const id = newId();
      await getTestDb().execute(
        sql`insert into record_overrides (id, target_type, target_id, target_key, action, value)
            values (${id}::uuid, 'money_row', ${civicId('money_receipts', targetKey)}::uuid, ${targetKey},
                    'withdraw', '{"target_type":"money_row","action":"withdraw"}'::jsonb)`,
      );
      return id;
    }

    it('override resolutions', async () => {
      await loadThroughJob(baseMoneyRows(world), 1);
      const direct2026 = directKey(2026);
      const direct2024 = directKey(2024);
      const carried = await insertOverride(direct2026);
      const bucket = await insertOverride(direct2024);
      const bundleId = await loadThroughJob(
        withChange(world, (rows) => {
          rows.override_resolutions = [
            {
              source_key: carried,
              override_id: carried,
              target_type: 'money_row',
              target_key: direct2026,
              source: 'repository',
            },
            {
              source_key: bucket,
              override_id: bucket,
              target_type: 'money_row',
              target_key: direct2024,
              source: 'bucket',
            },
          ];
        }),
        2,
      );
      const overrides = await getTestDb().execute<{
        id: string;
        status: string;
        retired_by_bundle_id: string | null;
      }>(sql`select id, status, retired_by_bundle_id from record_overrides`, 'objects');
      expect(overrides.find((entry) => entry.id === carried)).toEqual({
        id: carried,
        status: 'retired',
        retired_by_bundle_id: bundleId,
      });
      expect(overrides.find((entry) => entry.id === bucket)?.status).toBe('active');
      expect(events('bundle.loaded').at(-1)?.overridesRetired).toBe(1);
      // The retirement sends the override export, and nothing else.
      expect(await allJobs()).toEqual([{ name: 'record-overrides.export', data: {} }]);
    });

    it('the job queue holds no job but record-overrides.export after a load', async () => {
      await loadThroughJob(baseMoneyRows(world), 1);
      const direct2026 = directKey(2026);
      const carried = await insertOverride(direct2026);
      await loadThroughJob(
        withChange(world, (rows) => {
          rows.override_resolutions = [
            {
              source_key: carried,
              override_id: carried,
              target_type: 'money_row',
              target_key: direct2026,
              source: 'repository',
            },
          ];
        }),
        2,
      );
      // runJob runs the money.load handler in process, so no money.load row of the run is queued.
      const jobs = await getTestDb().execute<{
        name: string;
        data: unknown;
        singleton_key: string | null;
      }>(
        sql`select name, data, singleton_key from pgboss.job where name <> 'money.load'`,
        'objects',
      );
      expect(jobs).toEqual([
        { name: 'record-overrides.export', data: {}, singleton_key: 'record-overrides' },
      ]);

      const queued = await peekQueue('record-overrides.export');
      expect(queued).toHaveLength(1);
      const exported = await runJob(
        recordOverridesExport,
        {},
        { clock: new FakeClock(MONEY_LOAD_NOW), jobId: queued[0]?.id ?? newId() },
      );
      expect(exported.outcome).toBe('completed');
      const bytes = await getTestObject('data', RECORD_OVERRIDES_KEY);
      expect(bytes).not.toBeNull();
      const text = gunzipSync(bytes ?? new Uint8Array()).toString('utf8');
      expect(text).toBe('');
      expect(text).not.toContain(carried);
    });

    it('a load that retires no override queues no export', async () => {
      await insertOverride(directKey(2026));
      await loadThroughJob(baseMoneyRows(world), 1);
      expect(await peekQueue('record-overrides.export')).toEqual([]);
      const jobs = await getTestDb().execute<{ name: string }>(
        sql`select name from pgboss.job where name <> 'money.load'`,
        'objects',
      );
      expect(jobs).toEqual([]);
    });

    it('a fixed resolution decides its correction-form request', async () => {
      const db = getTestDb();
      await loadThroughJob(baseMoneyRows(world), 1);
      const target = directKey(2026);
      const requestId = newId();
      const reportId = newId();
      const holdId = newId();
      await db.execute(
        sql`insert into removal_requests (id, kind, requester_name, requester_contact, target_type, due_at)
            values (${requestId}::uuid, 'money', 'Fixture Requester', 'requester@example.test',
                    'record_report', '2026-06-08T00:00:00Z')`,
      );
      await db.execute(
        sql`insert into record_reports (id, channel, removal_request_id, target_type, target_id, target_key,
                                        source_url, source_host, reason, status, due_at, election_window)
            values (${reportId}::uuid, 'support_form', ${requestId}::uuid, 'money_row',
                    ${civicId('money_receipts', target)}::uuid, ${target},
                    'https://www.fec.gov/data/committee/C99999901/', 'www.fec.gov', 'wrong_value', 'open',
                    '2026-06-08T00:00:00Z', false)`,
      );
      await db.execute(
        sql`update removal_requests set target_id = ${reportId}::uuid where id = ${requestId}::uuid`,
      );
      await db.execute(
        sql`insert into record_holds (id, report_id, target_type, target_id, target_key, placed_by)
            values (${holdId}::uuid, ${reportId}::uuid, 'money_row',
                    ${civicId('money_receipts', target)}::uuid, ${target}, 'report')`,
      );
      await loadThroughJob(
        withChange(world, (rows) => {
          rows.record_report_resolutions = [
            {
              source_key: reportId,
              report_id: reportId,
              target_key: target,
              source_check: 'source_differs',
              official_value: { amount_net_cents: 450_000, count: 2 },
              result: 'fixed',
              checked_at: '2026-06-01T09:00:00.000Z',
            },
          ];
        }),
        2,
      );
      const [report] = await db.execute<{ status: string; decided_by: string | null }>(
        sql`select status, decided_by from record_reports where id = ${reportId}::uuid`,
        'objects',
      );
      expect(report).toEqual({ status: 'upheld', decided_by: null });
      const [hold] = await db.execute<{ status: string; release_reason: string | null }>(
        sql`select status, release_reason from record_holds where id = ${holdId}::uuid`,
        'objects',
      );
      expect(hold).toEqual({ status: 'released', release_reason: 'fixed' });
      const [request] = await db.execute<{ status: string }>(
        sql`select status from removal_requests where id = ${requestId}::uuid`,
        'objects',
      );
      expect(request?.status).toBe('upheld');
      // The outcome email is the only job the load sent.
      expect(await allJobs()).toEqual([
        { name: 'notify.email', data: { template: 'removal_outcome', requestId } },
      ]);
    });
  });

  it('a split finance-link hold is released after a later build', async () => {
    const db = getTestDb();
    await loadThroughJob(baseMoneyRows(world), 1);
    const links = baseMoneyRows(world).finance_filer_links.filter(
      (link) => link.person_key === world.personA && link.filer_kind === 'fec_committee',
    );
    const keyOf = (cycle: number): string => {
      const link = links.find((entry) => entry.cycle === cycle);
      if (link === undefined) {
        throw new Error('The base rows have no campaign link of that cycle.');
      }
      return String(link.source_key);
    };
    const link2024 = keyOf(2024);
    const link2026 = keyOf(2026);
    const before = newId();
    const after = newId();
    for (const [id, key, created] of [
      [before, link2024, '2026-05-01T00:00:00Z'],
      [after, link2026, '2026-06-01T11:30:00Z'],
    ] as const) {
      await db.execute(
        sql`insert into record_holds (id, target_type, target_id, person_id, target_key, placed_by, created_at)
            values (${id}::uuid, 'finance_link', ${civicId('finance_filer_links', key)}::uuid,
                    ${world.personAId}::uuid, ${key}, 'split', ${created}::timestamptz)`,
      );
    }
    // The second bundle's build started at 11:00, between the two holds.
    await loadThroughJob(baseMoneyRows(world), 2);
    const holds = await db.execute<{ id: string; status: string; release_reason: string | null }>(
      sql`select id, status, release_reason from record_holds`,
      'objects',
    );
    expect(holds.find((hold) => hold.id === before)).toMatchObject({
      status: 'released',
      release_reason: 'recomputed',
    });
    expect(holds.find((hold) => hold.id === after)).toMatchObject({ status: 'active' });
    expect(await allJobs()).toEqual([]);
  });

  describe('the new_money notice (D-948)', () => {
    it('a changed covered total enqueues one new_money for its scope, 30 minutes on', async () => {
      await loadThroughJob(baseMoneyRows(world), 1);
      // A scope's first load is a backfill: no notice.
      expect(await allJobs()).toEqual([]);
      const bundleId = await loadThroughJob(
        withChange(world, (rows) => {
          rows.money_person_cycles = rows.money_person_cycles.map((cycle) =>
            cycle.cycle === 2026 ? { ...cycle, total_receipts_cents: 2_500_000 } : cycle,
          );
        }),
        2,
      );
      const stats = (await row(bundleId)).stats as { new_money_people?: unknown };
      expect(stats.new_money_people).toEqual({ federal: [world.personAId] });
      const queued = await peekQueue('notify.event');
      expect(queued.map((job) => job.data)).toEqual([
        { event: 'new_money', bundleId, scope: 'federal' },
      ]);
      // A revert within the half hour cancels it.
      expect(queued[0]?.startAfter.getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
    });

    it('an unchanged total enqueues nothing', async () => {
      await loadThroughJob(baseMoneyRows(world), 1);
      await loadThroughJob(baseMoneyRows(world), 2);
      expect(await allJobs()).toEqual([]);
    });
  });

  it('the same bundle twice changes nothing', async () => {
    const bundleId = await loadThroughJob(baseMoneyRows(world), 1);
    const content = await moneyContent();
    const stored = await row(bundleId);
    const again = await run(bundleId, 'new');
    expect(again.outcome).toBe('completed');
    expect(await row(bundleId)).toEqual(stored);
    expect(await moneyContent()).toEqual(content);
    expect(events('bundle.load.skipped')).toHaveLength(1);
    expect(events('bundle.loaded')).toHaveLength(1);
    expect(await allJobs()).toEqual([]);
  });

  it('is idempotent', async () => {
    const bundleId = await loadThroughJob(baseMoneyRows(world), 1);
    const content = await moneyContent();
    const stored = await row(bundleId);
    expect(stored.status).toBe('loaded');
    const again = await run(bundleId, 'new');
    const third = await run(bundleId, 'new');
    expect(again.outcome).toBe('completed');
    expect(third.outcome).toBe('completed');
    expect(await row(bundleId)).toEqual(stored);
    expect(await moneyContent()).toEqual(content);
    expect(events('bundle.loaded')).toHaveLength(1);
    expect(await allJobs()).toEqual([]);
  });

  it('the last attempt records load_error', async () => {
    const bundleId = await publish(baseMoneyRows(world), 1);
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
          values: { kind: 'money', bundleId, version: version(1), gate: 'load_error' },
        },
        singletonKey: `money:${bundleId}`,
      },
    ]);
  });

  it('a gate that runs into its time limit names itself, and a reload loads the version', async () => {
    const bundleId = await publish(baseMoneyRows(world), 1);
    limit.ms = 2_000;
    // money_gate_14 reads the live receipts, so a lock there holds it up.
    const stopped = await getTestDb().transaction(async (tx) => {
      await tx.execute(sql`lock table money_receipts in access exclusive mode`);
      return run(bundleId);
    });
    expect(stopped.outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('rejected');
    expect(await failedGate(bundleId)).toBe('money_gate_14');
    expect(events('bundle.gate_timeout')).toEqual([
      expect.objectContaining({
        level: 'error',
        kind: 'money',
        bundleId,
        gate: 'money_gate_14',
        limitSeconds: 2,
      }),
    ]);
    expect(await alerts()).toEqual([
      {
        data: {
          kind: 'bundle_rejected',
          values: { kind: 'money', bundleId, version: version(1), gate: 'money_gate_14' },
        },
        singletonKey: `money:${bundleId}`,
      },
    ]);

    limit.ms = null;
    await setStatus(bundleId, 'loading');
    expect((await run(bundleId, 'reload')).outcome).toBe('completed');
    expect(await statusOf(bundleId)).toBe('loaded');
  });

  it('the alert names a gate that truly failed before one that ran into its time limit', async () => {
    const gateCase = MONEY_GATE_CASES.find((entry) => entry.gate === 'money_gate_01');
    if (gateCase === undefined) {
      throw new Error('No money_gate_01 case.');
    }
    const bundleId = await publish(gateCase.build(world).rows, 1);
    limit.ms = 2_000;
    // money_gate_11 is the first check that reads the live scopes.
    await getTestDb().transaction(async (tx) => {
      await tx.execute(sql`lock table money_scopes in access exclusive mode`);
      expect((await run(bundleId)).outcome).toBe('completed');
    });
    expect(await statusOf(bundleId)).toBe('rejected');
    expect(events('bundle.gate_timeout').map((line) => line.gate)).toEqual(['money_gate_11']);
    expect((await alerts()).map((alert) => alert.data)).toEqual([
      {
        kind: 'bundle_rejected',
        values: { kind: 'money', bundleId, version: version(1), gate: 'money_gate_01' },
      },
    ]);
  });

  it('a last attempt that fails outside the core ends rejected with load_failed', async () => {
    const db = getTestDb();
    const bundleId = await publish(baseMoneyRows(world), 1);
    // The lock is busy and the re-send fails, so the attempt fails before the core runs.
    const enqueue = await refusingEnqueue('money.load');
    const attempt = async (retryCount: number): Promise<RunJobResult> => {
      const held = await withCivicLock(db, () =>
        runJob(
          moneyLoad,
          { bundleId, mode: 'new' },
          { clock: new FakeClock(MONEY_LOAD_NOW), retryCount, enqueue },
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
          values: { kind: 'money', bundleId, version: version(1), gate: 'load_failed' },
        },
        singletonKey: `money:${bundleId}`,
      },
    ]);
  });

  it('a row that is not loading is left alone', async () => {
    const db = getTestDb();
    const bundleId = await publish(baseMoneyRows(world), 1);
    for (const status of ['loaded', 'held', 'rejected', 'reverted']) {
      await setStatus(bundleId, status);
      for (const mode of ['new', 'approved', 'reload'] as const) {
        const result = await run(bundleId, mode);
        expect(result.outcome, `${status} ${mode}`).toBe('completed');
        expect(await row(bundleId), `${status} ${mode}`).toEqual({ status, stats: null });
      }
    }
    // A loading row of another kind is not this job's.
    const full = await insertDataBundle(db, {
      version: '20260601T100000Z-full',
      status: 'loading',
      loadedAt: null,
    });
    expect((await run(full.id)).outcome).toBe('completed');
    expect(await statusOf(full.id)).toBe('loading');
    // An unknown id is left alone too.
    expect((await run(newId())).outcome).toBe('completed');
    expect(events('bundle.load.skipped')).toHaveLength(14);
    const [count] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from money_receipts`,
      'objects',
    );
    expect(count?.n).toBe(0);
    expect(await allJobs()).toEqual([]);
  });

  it('the undo end to end', async () => {
    const db = getTestDb();
    const v1 = await loadThroughJob(baseMoneyRows(world), 1);
    const first = await moneyContent();
    const v2 = await loadThroughJob(
      withChange(world, (rows) => {
        rows.donor_entity_names = rows.donor_entity_names.slice(1);
      }),
      2,
    );
    expect(await moneyContent()).not.toEqual(first);

    // As E-ADM-03 leaves the rows for the undo (D-587): v2 reverted, v1 loading, a reload queued.
    await setStatus(v2, 'reverted');
    await setStatus(v1, 'loading');
    const result = await run(v1, 'reload');
    expect(result.outcome).toBe('completed');
    expect(await statusOf(v1)).toBe('loaded');
    expect(await statusOf(v2)).toBe('reverted');
    expect(await moneyContent()).toEqual(first);

    // The undone version is never loaded again: the poll compares with every status.
    await putTestObject(
      'data',
      MONEY_POINTER_KEY,
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'money',
          version: version(2),
          manifest: `bundles/${version(2)}/manifest.json`,
          published_at: '2026-06-01T11:30:00.000Z',
        }),
      ),
      'application/json',
    );
    const polled = await runJob(moneyPoll, {}, { clock: new FakeClock(MONEY_LOAD_NOW) });
    expect(polled.outcome).toBe('completed');
    const [bundles] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from data_bundles`,
      'objects',
    );
    expect(bundles?.n).toBe(2);
    expect(await peekQueue('money.load')).toEqual([]);
  });
});
