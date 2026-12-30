import { createHash } from 'node:crypto';
import { createFlagReader } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { BundleStatsSchema, emptyStats, insertLoadingBundle } from '@citizenrun/db/bundle';
import {
  captureLogs,
  fixtureFilingRow,
  fixtureFilingSource,
  fixtureSurname,
  fixtureVersion,
  getTestDb,
  getTestObject,
  insertBundleChange,
  insertClaim,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertModelVersion,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
  insertUser,
  putTestObject,
  resetStorage,
  writeFixtureBundle,
} from '@citizenrun/db/testing';
import type { FixtureBundleInput } from '@citizenrun/db/testing';
import {
  civicId,
  newId,
  personSlug,
  filingMatchReceiptKey,
  FilingMatchReceiptSchema,
} from '@citizenrun/shared';
import type { BFiling, BundleManifest, JobPayload, LinearModelFile } from '@citizenrun/shared';
import { CUT_LIST_READ, FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { notifyEvent } from '../notify/event.ts';
import { filingsMatch } from './filings-match.ts';
import { bundleLoad } from './load.ts';
import { bundleRevert } from './revert.ts';

// TEST-filings-match, the job half: filings-only bundles of the fixture state ZZ go through
// J-bundle.load and this job, and the notices it queues through J-notify.event.

const NOW = new Date('2027-01-15T18:00:00Z'); // 2027-01-15 in Pacific/Pago_Pago
const TODAY = '2027-01-15';
const ELECTION_DATE = '2027-11-02';
const LIST_URL = 'https://example.test/zz-list';
const NOTICE_DELAY_MS = 1800 * 1000;
const TIME_TOLERANCE_MS = 60_000;

// A filing matcher whose probability is 1 / (1 + e^-(10 * name_sim - 5)) (L-linear-format).
const TEST_MATCHER: LinearModelFile = {
  format: 'linear-v1',
  name: 'filing_matcher',
  version: '20270401-abcdef0',
  link: 'logit',
  intercept: -5,
  features: [
    { name: 'name_sim', coef: 10, mean: 0, scale: 1, sign: 0 },
    { name: 'same_office', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'same_place', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'alias_hit', coef: 0, mean: 0, scale: 1, sign: 0 },
    { name: 'party_match', coef: 0, mean: 0, scale: 1, sign: 0 },
  ],
  metrics: {},
};

type Seat = { jurisdictionId: string; officeId: string; officeSlug: string; electionId: string };
type MatchPayload = JobPayload<'filings.match'>;

let db: Db;
let minute = 0;

function datePlus(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** A ZZ office with a general election, its filing window open today unless `window` is 'none'. */
async function seat(
  options: { state?: string; jurisdiction?: string; window?: 'open' | 'none' } = {},
): Promise<Seat> {
  const state = options.state ?? 'ZZ';
  const jurisdiction = await insertJurisdiction(db, {
    state,
    name: options.jurisdiction ?? 'Fixture County',
  });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    state,
    title: 'Fixture Council',
  });
  const election = await insertElection(db, {
    officeId: office.id,
    electionDate: ELECTION_DATE,
    kind: 'general',
    party: null,
  });
  if ((options.window ?? 'open') === 'open') {
    await insertFilingTrack(db, {
      electionId: election.id,
      opensOn: datePlus(TODAY, -10),
      closesOn: datePlus(TODAY, 10),
    });
  }
  return {
    jurisdictionId: jurisdiction.id,
    officeId: office.id,
    officeSlug: office.slug,
    electionId: election.id,
  };
}

/** A filing for the seat, named `Fixture <last>`. */
function filing(
  target: Seat | null,
  last: string,
  overrides: { source?: string; state?: string; status?: BFiling['raw']['status'] } = {},
): BFiling {
  return fixtureFilingRow({
    ...(overrides.source === undefined ? {} : { source: overrides.source }),
    ...(overrides.state === undefined ? {} : { state: overrides.state }),
    officeHint: target?.officeSlug ?? null,
    raw: {
      name: `Fixture ${last}`,
      first_name: 'Fixture',
      last_name: last,
      source_url: LIST_URL,
      ...(overrides.status === undefined ? {} : { status: overrides.status }),
    },
  });
}

/** 25 more new candidates of the seat: with one other they are more than a quiet state may have. */
function crowd(target: Seat): BFiling[] {
  return Array.from({ length: 25 }, (_, i) => filing(target, fixtureSurname(i)));
}

/** Publishes a filings-only bundle with the rows and sources and inserts its `loading` row. */
async function publish(
  rows: readonly BFiling[],
  sources?: BundleManifest['filing_sources'],
  reads: NonNullable<FixtureBundleInput['filingReads']> = {},
  manifest: NonNullable<FixtureBundleInput['manifest']> = {},
): Promise<{ id: string; version: string }> {
  minute += 1;
  const version = fixtureVersion(`2027-01-15T07:${String(minute).padStart(2, '0')}:00Z`, 'filings');
  await writeFixtureBundle({
    version,
    kind: 'filings',
    files: { filings: [...rows] },
    filingSources: sources ?? [fixtureFilingSource('zz-list', rows.length)],
    filingReads: reads,
    manifest,
  });
  const id = await db.transaction((tx) => insertLoadingBundle(tx, { version, kind: 'filings' }));
  if (id === null) {
    throw new Error('A bundle of this version already exists.');
  }
  return { id, version };
}

function clock(): FakeClock {
  return new FakeClock(NOW);
}

/** A day of the fixtures: when a source was read, and the clock of the load that follows. */
const DAY_2 = { read: '2027-01-16T05:00:00.000Z', load: new Date('2027-01-16T18:00:00Z') };
const DAY_3 = { read: '2027-01-17T05:00:00.000Z', load: new Date('2027-01-17T18:00:00Z') };

async function match(
  payload: MatchPayload,
  overrides: RunJobOverrides = {},
): Promise<RunJobResult> {
  return runJob(filingsMatch, payload, { clock: clock(), ...overrides });
}

/** J-bundle.load, then this job with the payload the load queued. */
async function loadAndMatch(
  bundleId: string,
  mode: 'new' | 'approved' | 'reload' = 'new',
  at: Date = NOW,
): Promise<RunJobResult> {
  const loaded = await runJob(bundleLoad, { bundleId, mode }, { clock: new FakeClock(at) });
  expect(loaded.outcome, String(loaded.error)).toBe('completed');
  expect(await statusOf(bundleId)).toBe('loaded');
  const queued = (await peekQueue('filings.match')).find(
    (job) => (job.data as MatchPayload).bundleId === bundleId,
  );
  expect(queued).toBeDefined();
  const result = await match(queued?.data as MatchPayload, { clock: new FakeClock(at) });
  expect(result.outcome, String(result.error)).toBe('completed');
  return result;
}

async function statusOf(bundleId: string): Promise<string | undefined> {
  const [row] = await db.execute<{ status: string }>(
    sql`select status from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return row?.status;
}

async function statsOf(bundleId: string) {
  const [row] = await db.execute<{ stats: unknown }>(
    sql`select stats from data_bundles where id = ${bundleId}::uuid`,
    'objects',
  );
  return BundleStatsSchema.parse(row?.stats);
}

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const [row] = await db.execute<{ n: number }>(query, 'objects');
  return row?.n ?? -1;
}

async function candidacyStatus(key: string): Promise<string | undefined> {
  const [row] = await db.execute<{ status: string }>(
    sql`select status from candidacies where id = ${civicId('candidacies', key)}::uuid`,
    'objects',
  );
  return row?.status;
}

async function notices(): Promise<{ data: unknown; startAfter: Date }[]> {
  return (await peekQueue('notify.event')).map((job) => ({
    data: job.data,
    startAfter: job.startAfter,
  }));
}

async function alerts(kind: string): Promise<unknown[]> {
  return (await peekQueue('ops.alert'))
    .map((job) => job.data)
    .filter((data) => (data as { kind: string }).kind === kind);
}

/** Inserts `n` live candidacies of source zz-list in the seat's election, keyed as filing() keys `Fixture Runner<i>`. */
async function bulkCandidacies(target: Seat, n: number): Promise<BFiling[]> {
  const rows = Array.from({ length: n }, (_, i) => filing(target, `Runner${String(i + 1)}`));
  await db.execute(
    sql`with src as (
          select k.key, k.name, k.i from unnest(
            ${sql.param(rows.map((row) => row.filing_key))}::text[],
            ${sql.param(rows.map((row) => row.raw.name))}::text[]) with ordinality as k(key, name, i)
        ), p as (
          insert into people (id, source_key, slug, name, first_name, last_name)
          select gen_random_uuid(), 'fixture:bulk:' || src.i, 'fixture-bulk-' || src.i, src.name,
                 'Fixture', 'Runner' || src.i
          from src
          returning id, name
        ), c as (
          insert into candidacies (id, filing_key, source, person_id, election_id, status, raw_name, source_url)
          select gen_random_uuid(), src.key, 'zz-list', p.id, ${target.electionId}::uuid, 'filed', p.name, ${LIST_URL}
          from p join src on src.name = p.name
          returning id, filing_key
        )
        insert into candidacy_filings (filing_key, candidacy_id, source, status, source_url, last_seen_at)
        select filing_key, id, 'zz-list', 'filed', ${LIST_URL}, '2027-01-01T00:00:00Z' from c`,
  );
  return rows;
}

async function activateMatcher(model: Record<string, unknown>): Promise<void> {
  await insertModelVersion(db, {
    name: 'filing_matcher',
    version: '20270401-abcdef0',
    objectKey: 'models/filing_matcher/20270401-abcdef0/model.json',
    model,
    metrics: {},
    status: 'active',
    activatedAt: clock().now(),
  });
}

/** John Smith holds the seat, and a bundle carries John Smyth's filing for it. */
async function smythBundle(): Promise<{ bundleId: string; personId: string; row: BFiling }> {
  const office = await seat();
  const person = await insertPerson(db, {
    name: 'John Smith',
    firstName: 'John',
    lastName: 'Smith',
  });
  await insertOfficeholder(db, { officeId: office.officeId, personId: person.id });
  const row = fixtureFilingRow({
    officeHint: office.officeSlug,
    raw: { name: 'John Smyth', first_name: 'John', last_name: 'Smyth', source_url: LIST_URL },
  });
  const bundle = await publish([row]);
  return { bundleId: bundle.id, personId: person.id, row };
}

/** The filings.* lines captured so far, in order. */
function filingsLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.map((line) => line.parsed)
    .filter((line) => typeof line.event === 'string' && line.event.startsWith('filings.'));
}

beforeEach(async () => {
  db = getTestDb();
  minute = 0;
  await resetStorage();
  await db.execute(sql`delete from staging.bundle_rows`);
});

describe('J-filings.match', () => {
  it('a bundle loaded again after its revert brings its new runner back', async () => {
    const office = await seat();
    const row = filing(office, 'Newcomer');
    const bundle = await publish([row]);
    await loadAndMatch(bundle.id);
    const reverted = await runJob(
      bundleRevert,
      { bundleId: bundle.id, adminId: newId() },
      { clock: clock() },
    );
    expect(reverted.outcome, String(reverted.error)).toBe('completed');
    expect(await candidacyStatus(row.filing_key)).toBeUndefined();

    await db.execute(sql`update data_bundles set status = 'loading' where id = ${bundle.id}::uuid`);
    await db.execute(sql`delete from pgboss.job where name = 'filings.match'`);
    await loadAndMatch(bundle.id, 'reload');
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
    expect(
      await count(
        sql`select count(*)::int as n from people
            where id = ${civicId('people', `filing:${row.filing_key}`)}::uuid and retired_at is null`,
      ),
    ).toBe(1);
    expect((await statsOf(bundle.id)).match).toMatchObject({ created: 1, skipped: 0 });
  });

  it('a revert undoes only the last match of a filings bundle that was reverted and loaded again', async () => {
    const office = await seat();
    // The holder of the office files, so the match writes the candidacy and creates no person.
    const holder = await insertPerson(db, {
      name: 'Fixture Holder',
      firstName: 'Fixture',
      lastName: 'Holder',
    });
    await insertOfficeholder(db, { officeId: office.officeId, personId: holder.id });
    const row = filing(office, 'Holder');
    const older = await publish([row]);
    await loadAndMatch(older.id);
    // What the older bundle wrote is undone, so the newer one inserts the candidacy itself.
    const revert = async (bundleId: string) => {
      const ran = await runJob(bundleRevert, { bundleId, adminId: newId() }, { clock: clock() });
      expect(ran.outcome, String(ran.error)).toBe('completed');
      expect(await statusOf(bundleId)).toBe('reverted');
    };
    // The load is dated by the clock that dates its records, as in production.
    const load = async (bundleId: string, mode: 'new' | 'reload') => {
      const [started] = await db.execute<{ at: string }>(
        sql`select clock_timestamp()::text as at`,
        'objects',
      );
      await loadAndMatch(bundleId, mode);
      await db.execute(
        sql`update data_bundles set loaded_at = ${started?.at ?? ''}::timestamptz
            where id = ${bundleId}::uuid`,
      );
    };
    const loadAgain = async (bundleId: string) => {
      await db.execute(
        sql`update data_bundles set status = 'loading' where id = ${bundleId}::uuid`,
      );
      await db.execute(sql`delete from pgboss.job where name = 'filings.match'`);
      await load(bundleId, 'reload');
    };
    await revert(older.id);
    const newer = await publish([row]);
    await load(newer.id, 'new');
    await revert(newer.id);
    expect(await candidacyStatus(row.filing_key)).toBeUndefined();

    // Now the older one inserts it, and the newer one only sees it again.
    await loadAgain(older.id);
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
    await loadAgain(newer.id);
    await revert(newer.id);
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
    expect(await statusOf(older.id)).toBe('loaded');
  });

  it('a new filing becomes a profile and a notice', async () => {
    const office = await seat();
    const follower = await insertUser(db);
    await insertFollow(db, {
      followerId: follower.id,
      targetType: 'office',
      targetId: office.officeId,
    });
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId: office.officeId });
    const row = filing(office, 'Newcomer');
    const bundle = await publish([row]);
    const sentAt = Date.now();
    await loadAndMatch(bundle.id);

    const candidacyId = civicId('candidacies', row.filing_key);
    const personId = civicId('people', `filing:${row.filing_key}`);
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
    expect(
      await count(sql`select count(*)::int as n from people where id = ${personId}::uuid`),
    ).toBe(1);
    const queued = await notices();
    expect(queued.map((job) => job.data)).toEqual([
      { event: 'new_candidacy', candidacyId, bundleId: bundle.id },
    ]);
    const delay = (queued[0]?.startAfter.getTime() ?? 0) - sentAt;
    expect(delay).toBeGreaterThan(NOTICE_DELAY_MS - TIME_TOLERANCE_MS);
    expect(delay).toBeLessThan(NOTICE_DELAY_MS + TIME_TOLERANCE_MS);
    const stats = await statsOf(bundle.id);
    expect(stats.matched_at).not.toBeNull();
    const bytes = await getTestObject('data', filingMatchReceiptKey(bundle.version));
    expect(bytes).not.toBeNull();
    const text = new TextDecoder().decode(bytes ?? new Uint8Array());
    const receipt = FilingMatchReceiptSchema.parse(JSON.parse(text));
    expect(receipt.version).toBe(bundle.version);
    expect(receipt.status).toBe('matched');
    // The receipt keeps to its six counts, which its readers check strictly.
    expect({ ...receipt.outcome, skipped: 0 }).toEqual(stats.match);
    expect(receipt.inventory.active).toBeGreaterThan(0);
    expect(text).not.toContain(row.filing_key);
    expect(text).not.toContain('Newcomer');
    expect(stats.match).toEqual({
      known: 0,
      matched: 0,
      created: 1,
      queued: 0,
      gone: 0,
      results_closed: 0,
      skipped: 0,
    });
    expect(await count(sql`select count(*)::int as n from staging.bundle_rows`)).toBe(0);
    const matched = captureLogs()
      .lines.filter((line) => line.parsed.event === 'filings.matched')
      .map((line) => line.parsed);
    expect(matched).toEqual([
      expect.objectContaining({
        bundleId: bundle.id,
        status: 'matched',
        created: 1,
        matcher: 'none',
        matcherVersion: null,
      }),
    ]);
    expect(JSON.stringify(matched)).not.toContain('Newcomer');

    const event = await runJob(notifyEvent, queued[0]?.data as JobPayload<'notify.event'>, {
      clock: clock(),
    });
    expect(event.outcome, String(event.error)).toBe('completed');
    await runQueued({ queues: ['notify.walk'], clock: clock() }); // the followers, a page at a time
    const written = await db.execute<{ user_id: string; type: string }>(
      sql`select user_id, type from notifications order by type`,
      'objects',
    );
    expect(written).toEqual([
      { user_id: declarer.id, type: 'claim_prompt' },
      { user_id: follower.id, type: 'new_filing' },
    ]);
  });

  it('the job decides with the active matcher and logs it', async () => {
    await activateMatcher(TEST_MATCHER);
    const { bundleId, personId, row } = await smythBundle();
    await loadAndMatch(bundleId);
    const [queued] = await db.execute<{
      reason: string;
      suggested: { person_id: string; score: number }[];
    }>(
      sql`select reason, suggested from unmatched_filings where filing_key = ${row.filing_key}`,
      'objects',
    );
    expect(queued?.reason).toBe('queue');
    expect(queued?.suggested.map((s) => s.person_id)).toEqual([personId]);
    const p = 1 / (1 + Math.exp(-(10 * 0.5714 - 5)));
    expect(Math.abs((queued?.suggested[0]?.score ?? NaN) - p)).toBeLessThanOrEqual(1e-12);
    expect(await candidacyStatus(row.filing_key)).toBeUndefined();
    expect(filingsLines().filter((line) => line.event === 'filings.matched')).toEqual([
      expect.objectContaining({
        bundleId,
        queued: 1,
        matcher: 'active',
        matcherVersion: '20270401-abcdef0',
      }),
    ]);
    expect(filingsLines().some((line) => line.event === 'filings.matcher_unusable')).toBe(false);
  });

  it('with no active matcher the log says none', async () => {
    const { bundleId, row } = await smythBundle();
    await loadAndMatch(bundleId);
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
    expect(
      await count(
        sql`select count(*)::int as n from people
            where id = ${civicId('people', `filing:${row.filing_key}`)}::uuid`,
      ),
    ).toBe(1);
    expect(filingsLines().filter((line) => line.event === 'filings.matched')).toEqual([
      expect.objectContaining({ bundleId, created: 1, matcher: 'none', matcherVersion: null }),
    ]);
  });

  it('an unusable matcher is logged at warn', async () => {
    const [first, second, ...rest] = TEST_MATCHER.features;
    await activateMatcher({ ...TEST_MATCHER, features: [second, first, ...rest] });
    const { bundleId, row } = await smythBundle();
    await loadAndMatch(bundleId);
    // The launch rules: a new person.
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
    const lines = filingsLines();
    const warnings = lines.filter((line) => line.event === 'filings.matcher_unusable');
    expect(warnings).toEqual([
      expect.objectContaining({
        level: 'warn',
        bundleId,
        version: '20270401-abcdef0',
        reason: 'bad_model',
      }),
    ]);
    const matched = lines.filter((line) => line.event === 'filings.matched');
    expect(matched).toEqual([
      expect.objectContaining({ matcher: 'unusable', matcherVersion: '20270401-abcdef0' }),
    ]);
    expect(lines.indexOf(warnings[0] ?? {})).toBeLessThan(lines.indexOf(matched[0] ?? {}));
    for (const { raw } of captureLogs().lines) {
      for (const secret of ['John', 'Smyth', row.filing_key, 'coef', 'intercept', 'name_sim']) {
        expect(raw.includes(secret), 'a log line holds a name, a key or the model').toBe(false);
      }
    }
    // The stored model's intercept and coefficients, as the value of any field of the job's lines.
    const values = [...warnings, ...matched].flatMap((line) => Object.values(line));
    expect(values.filter((value) => value === -5 || value === 10)).toEqual([]);
  });

  it('a known filing updates status only', async () => {
    const office = await seat();
    const row = filing(office, 'Known');
    await loadAndMatch((await publish([row])).id);
    const again = { ...row, raw: { ...row.raw, status: 'qualified' as const } };
    const second = await publish([again]);
    await loadAndMatch(second.id);
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(1);
    expect(await candidacyStatus(row.filing_key)).toBe('qualified');
    expect(await notices()).toHaveLength(1);
    expect((await statsOf(second.id)).match).toMatchObject({ known: 1, created: 0 });
  });

  it('one candidacy, several keys', async () => {
    const office = await seat();
    const first = filing(office, 'Twofold');
    const other = filing(office, 'Twofold', { source: 'zz-other' });
    await loadAndMatch((await publish([first])).id);
    await loadAndMatch((await publish([other], [fixtureFilingSource('zz-other', 1)])).id);
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(1);
    expect(
      await count(
        sql`select count(*)::int as n from candidacy_filings
            where candidacy_id = ${civicId('candidacies', first.filing_key)}::uuid`,
      ),
    ).toBe(2);
  });

  it('withdrawal by diff: a key the full reads of two days lack withdraws the candidacy', async () => {
    const office = await seat();
    const stays = filing(office, 'Stays');
    const leaves = filing(office, 'Leaves');
    await loadAndMatch((await publish([stays, leaves])).id);
    const without = async (day: typeof DAY_2): Promise<void> => {
      const source = fixtureFilingSource('zz-list', 1, { fetchedAt: day.read });
      await loadAndMatch((await publish([stays], [source])).id, 'new', day.load);
    };
    await without(DAY_2);
    expect(await candidacyStatus(leaves.filing_key)).toBe('filed');
    await without(DAY_3);
    expect(await candidacyStatus(leaves.filing_key)).toBe('withdrawn');
    expect(await candidacyStatus(stays.filing_key)).toBe('filed');
  });

  it(
    'withdrawal behind a gate: 15 of 500 gone rolls that state back, and the other state commits',
    { timeout: 180_000 },
    async () => {
      const office = await seat();
      const other = await seat({ state: 'ZY', jurisdiction: 'Fixture Other County' });
      const rows = await bulkCandidacies(office, 500);
      const newcomer = filing(other, 'Elsewhere', { state: 'ZY' });
      const day2 = { fetchedAt: DAY_2.read };
      const dayBefore = await publish(rows.slice(0, 485), [
        fixtureFilingSource('zz-list', 485, day2),
      ]);
      await loadAndMatch(dayBefore.id, 'new', DAY_2.load);
      expect((await statsOf(dayBefore.id)).gates.filter((gate) => !gate.passed)).toEqual([]);
      const day3 = { fetchedAt: DAY_3.read };
      const bundle = await publish(
        [...rows.slice(0, 485), newcomer],
        [
          fixtureFilingSource('zz-list', 485, day3),
          fixtureFilingSource('zz-list', 1, { state: 'ZY', ...day3 }),
        ],
      );
      await loadAndMatch(bundle.id, 'new', DAY_3.load);
      const stats = await statsOf(bundle.id);
      expect(stats.gates.filter((gate) => !gate.passed)).toEqual([
        { name: 'withdrawal:ZZ', passed: false, detail: null },
      ]);
      expect(stats.matched_at).not.toBeNull();
      expect(
        await count(sql`select count(*)::int as n from candidacies where status = 'withdrawn'`),
      ).toBe(0);
      expect(await candidacyStatus(newcomer.filing_key)).toBe('filed');
      expect(await alerts('filings_withdrawal_gate')).toEqual([
        { kind: 'filings_withdrawal_gate', values: { bundleId: bundle.id, state: 'ZZ' } },
      ]);
    },
  );

  it('one alert a day tells of a state that is stopped, whatever the number of editions', async () => {
    const office = await seat();
    const rows = Array.from({ length: 2 }, (_, i) => filing(office, `Seen${String(i)}`));
    await loadAndMatch((await publish(rows)).id);
    // An edition whose rows are not those its entry counts.
    for (let i = 0; i < 2; i += 1) {
      const next = await publish(rows.slice(1), [fixtureFilingSource('zz-list', 1)]);
      await runJob(bundleLoad, { bundleId: next.id, mode: 'new' }, { clock: clock() });
      await db.execute(
        sql`update staging.bundle_rows set data = data || '{"rows": 2}'::jsonb
            where bundle_id = ${next.id}::uuid and file = 'filing_sources'`,
      );
      const done = await match({ bundleId: next.id, approved: false });
      expect(done.outcome, String(done.error)).toBe('completed');
      expect((await statsOf(next.id)).gates).toContainEqual({
        name: 'withdrawal:ZZ',
        passed: false,
        detail: null,
      });
    }
    expect(await alerts('filings_withdrawal_gate')).toHaveLength(1);
  });

  it('a shrunken list holds one edition with one alert, and an approval ends it', async () => {
    const office = await seat();
    const rows = crowd(office).slice(0, 5);
    await loadAndMatch((await publish(rows)).id);
    const shrunk = async (day: typeof DAY_2) => {
      const source = fixtureFilingSource('zz-list', 2, { fetchedAt: day.read });
      const bundle = await publish(rows.slice(0, 2), [source]);
      await loadAndMatch(bundle.id, 'new', day.load);
      return bundle;
    };
    const held = await shrunk(DAY_2);
    expect(await statusOf(held.id)).toBe('held');
    expect((await statsOf(held.id)).holds).toEqual(['missing_filings:zz-list:ZZ']);
    const next = await shrunk(DAY_3);
    expect(await statusOf(next.id)).toBe('loaded');
    expect(await alerts('bundle_held')).toEqual([
      { kind: 'bundle_held', values: { bundleId: held.id, version: held.version } },
    ]);
    expect(await alerts('filings_withdrawal_gate')).toEqual([]);
    const left = rows[4]?.filing_key ?? '';
    expect(await candidacyStatus(left)).toBe('filed');

    // E-ADM-04 on the held edition, which a newer one has replaced by now.
    await db.execute(sql`update data_bundles set status = 'loading' where id = ${held.id}::uuid`);
    await db.execute(
      sql`insert into admin_actions (id, admin_id, action, target, created_at)
          values (gen_random_uuid(), gen_random_uuid(), 'bundle.approve',
                  ${JSON.stringify({ type: 'data_bundle', id: held.id, holds: ['missing_filings:zz-list:ZZ'] })}::jsonb,
                  ${DAY_3.load.toISOString()}::timestamptz)`,
    );
    await runJob(
      bundleLoad,
      { bundleId: held.id, mode: 'approved' },
      { clock: new FakeClock(DAY_3.load) },
    );
    expect(await statusOf(held.id)).toBe('rejected');
    expect(await candidacyStatus(left)).toBe('filed');
    const last = await shrunk({
      read: '2027-01-18T05:00:00.000Z',
      load: new Date('2027-01-18T18:00:00Z'),
    });
    expect(await statusOf(last.id)).toBe('loaded');
    expect((await statsOf(last.id)).match).toMatchObject({ gone: 3 });
    expect(await candidacyStatus(left)).toBe('withdrawn');
  });

  it('an approval given to the newest edition covers only what that lacked, also after it loads again', async () => {
    const office = await seat();
    const rows = crowd(office).slice(0, 8);
    await loadAndMatch((await publish(rows)).id);
    const edition = async (listed: number, day: { read: string; load: Date }) => {
      const source = fixtureFilingSource('zz-list', listed, { fetchedAt: day.read });
      const bundle = await publish(rows.slice(0, listed), [source]);
      await loadAndMatch(bundle.id, 'new', day.load);
      return bundle;
    };
    const held = await edition(5, DAY_2);
    expect(await statusOf(held.id)).toBe('held');
    const { lists_lacking: lacking } = await statsOf(held.id);
    expect(lacking?.['missing_filings:zz-list:ZZ']?.filings).toHaveLength(3);
    await db.execute(
      sql`insert into admin_actions (id, admin_id, action, target, created_at)
          values (gen_random_uuid(), gen_random_uuid(), 'bundle.approve',
                  ${JSON.stringify({ type: 'data_bundle', id: held.id, holds: ['missing_filings:zz-list:ZZ'] })}::jsonb,
                  ${DAY_2.load.toISOString()}::timestamptz)`,
    );
    for (const mode of ['approved', 'reload'] as const) {
      await db.execute(sql`update data_bundles set status = 'loading' where id = ${held.id}::uuid`);
      await loadAndMatch(held.id, mode, new Date(DAY_2.load.getTime() + 60_000));
      expect(await statusOf(held.id)).toBe('loaded');
      expect((await statsOf(held.id)).lists_lacking).toEqual(lacking);
      expect(await candidacyStatus(rows[7]?.filing_key ?? '')).toBe('withdrawn');
      expect(await candidacyStatus(rows[4]?.filing_key ?? '')).toBe('filed');
    }
    // Everyone is back, and the same list again is a new question.
    await edition(8, DAY_3);
    expect(await candidacyStatus(rows[7]?.filing_key ?? '')).toBe('filed');
    const again = await edition(5, {
      read: '2027-01-18T05:00:00.000Z',
      load: new Date('2027-01-18T18:00:00Z'),
    });
    expect(await statusOf(again.id)).toBe('held');
    expect(await candidacyStatus(rows[7]?.filing_key ?? '')).toBe('filed');
  });

  it('a list that lacks a tenth of its filings is told of once and not held', async () => {
    const office = await seat();
    const rows = crowd(office).slice(0, 12);
    await loadAndMatch((await publish(rows)).id);
    for (const day of [DAY_2, DAY_3]) {
      const source = fixtureFilingSource('zz-list', 9, { fetchedAt: day.read });
      const bundle = await publish(rows.slice(0, 9), [source]);
      await loadAndMatch(bundle.id, 'new', day.load);
      expect(await statusOf(bundle.id)).toBe('loaded');
    }
    expect(await alerts('filings_missing')).toEqual([
      expect.objectContaining({
        kind: 'filings_missing',
        values: expect.objectContaining({
          source: 'zz-list',
          state: 'ZZ',
          missing: 3,
          known: 12,
        }) as unknown,
      }),
    ]);
    expect(await candidacyStatus(rows[11]?.filing_key ?? '')).toBe('withdrawn');
  });

  it('a filing its list has no status for is not gone, however often the list is read', async () => {
    const office = await seat();
    const [stays, unstated] = [filing(office, 'Stays'), filing(office, 'Leaves')];
    await loadAndMatch((await publish([stays, unstated])).id);
    const hash = createHash('sha256').update(unstated.filing_key).digest('hex').slice(0, 16);
    for (const day of [DAY_2, DAY_3]) {
      const source = fixtureFilingSource('zz-list', 1, { fetchedAt: day.read });
      const bundle = await publish([stays], [source], { 'zz-list': { unstated: [hash] } });
      await loadAndMatch(bundle.id, 'new', day.load);
    }
    expect(await candidacyStatus(unstated.filing_key)).toBe('filed');
  });

  it('a list with no complete read for a week is told of with its unread rows', async () => {
    const office = await seat();
    const read = (since: string) => ({
      'zz-list': { complete: false, incomplete: { since, bad_rows: 20 } },
    });
    const rows = [filing(office, 'Stays')];
    const early = await publish(rows, undefined, read('2027-01-10T05:00:00.000Z'));
    await loadAndMatch(early.id);
    expect(await alerts('filings_incomplete')).toEqual([]);
    const late = await publish(rows, undefined, read('2027-01-07T05:00:00.000Z'));
    await loadAndMatch(late.id);
    expect(await alerts('filings_incomplete')).toEqual([
      {
        kind: 'filings_incomplete',
        values: { bundleId: late.id, source: 'zz-list', state: 'ZZ', badRows: 20, days: 8 },
      },
    ]);
    // The edition remembers that it told of the list, also when it loads again.
    const { lists_incomplete: told } = await statsOf(late.id);
    expect(told).toEqual({ 'zz-list': NOW.toISOString() });
    await db.execute(sql`update data_bundles set status = 'loading' where id = ${late.id}::uuid`);
    await loadAndMatch(late.id, 'reload', new Date(NOW.getTime() + 60_000));
    expect((await statsOf(late.id)).lists_incomplete).toEqual(told);
  });

  it('a source marked none or absent sets nothing gone', async () => {
    const office = await seat();
    const stays = filing(office, 'Stays');
    const leaves = filing(office, 'Leaves');
    await loadAndMatch((await publish([stays, leaves])).id);
    await loadAndMatch(
      (await publish([stays], [fixtureFilingSource('zz-list', 1, { snapshot: 'none' })])).id,
    );
    await loadAndMatch(
      (
        await publish(
          [filing(office, 'Third', { source: 'zz-other' })],
          [fixtureFilingSource('zz-other', 1)],
        )
      ).id,
    );
    expect(await candidacyStatus(leaves.filing_key)).toBe('filed');
  });

  it('a changed first name on a list with a row left out waits for an admin (D-1147)', async () => {
    const place = await seat();
    const named = (first: string) =>
      fixtureFilingRow({
        officeHint: place.officeSlug,
        raw: { name: `${first} Quillfeather`, first_name: first, last_name: 'Quillfeather' },
      });
    const [ana, bo] = [filing(place, 'Abernathy'), filing(place, 'Umberland')];
    const [robert, bob] = [named('Robert'), named('Bob')];
    const shown = async () => {
      const rows = await db.execute<{ name: string; status: string }>(
        sql`select p.name, c.status from candidacies c join people p on p.id = c.person_id
            order by p.name`,
        'objects',
      );
      return rows.map((row) => `${row.name} ${row.status}`);
    };
    const first = await publish([ana, bo, robert]);
    await loadAndMatch(first.id);
    const before = ['Fixture Abernathy filed', 'Fixture Umberland filed'];
    expect(await shown()).toEqual([...before, 'Robert Quillfeather filed']);
    // The second night leaves a row out, and the two after it have every row again.
    const cut = await publish([ana, bob], [...CUT_LIST_READ.filing_sources], {}, CUT_LIST_READ);
    await loadAndMatch(cut.id, 'new', DAY_2.load);
    expect(await shown()).toEqual([...before, 'Robert Quillfeather filed']);
    const DAY_4 = { read: '2027-01-18T05:00:00.000Z', load: new Date('2027-01-18T18:00:00Z') };
    for (const day of [DAY_3, DAY_4]) {
      const whole = await publish(
        [ana, bo, bob],
        [fixtureFilingSource('zz-list', 3, { fetchedAt: day.read })],
      );
      await loadAndMatch(whole.id, 'new', day.load);
      expect(await shown()).toEqual([...before, 'Robert Quillfeather filed']);
    }
    expect(
      await count(sql`select count(*)::int as n from unmatched_filings
                      where filing_key = ${bob.filing_key} and reason = 'queue' and resolved_at is null`),
    ).toBe(1);
  });

  describe('results close races', () => {
    /** A loaded full bundle whose only staged file is one result of the seat's election. */
    async function resultBundle(
      office: Seat,
      certified: boolean,
      candidates: { name: string; party: string | null; votes: number; winner: boolean }[],
    ): Promise<string> {
      minute += 1;
      const version = fixtureVersion(
        `2027-01-15T06:${String(minute).padStart(2, '0')}:00Z`,
        'full',
      );
      // A contest holds one result: a later bundle's result replaces the earlier one.
      await db.execute(
        sql`delete from results
            where office_id = ${office.officeId}::uuid and election_date = ${ELECTION_DATE}::date
              and kind = 'general'`,
      );
      const result = await insertResult(db, {
        officeId: office.officeId,
        electionId: office.electionId,
        electionDate: ELECTION_DATE,
        kind: 'general',
        certified,
        candidates,
        sourceUrl: 'https://example.test/zz-results',
      });
      const data = {
        source_key: result.sourceKey,
        office_key: office.officeSlug,
        election_date: ELECTION_DATE,
        kind: 'general',
        candidates,
        certified,
      };
      // The manifest the job reads to count the staged rows: one results row.
      await writeFixtureBundle({ version, files: { results: [data] } });
      const bundle = await insertDataBundle(db, { version, status: 'loaded', loadedAt: NOW });
      await db.execute(
        sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
            values (${bundle.id}::uuid, 'results', 1, ${result.id}::uuid, ${result.sourceKey},
                    ${JSON.stringify(data)}::jsonb)`,
      );
      await insertBundleChange(db, {
        bundleId: bundle.id,
        tableName: 'results',
        rowKey: { id: result.id },
        op: 'insert',
        before: null,
      });
      return bundle.id;
    }

    it('a results file the load left out as unchanged is not read again', async () => {
      const office = await seat({ window: 'none' });
      const entries = [{ name: 'Fixture Closing', party: null, votes: 10, winner: true }];
      const loaded = async (leftOut: boolean): Promise<string> => {
        const id = await resultBundle(office, true, entries);
        await db.execute(sql`delete from staging.bundle_rows where bundle_id = ${id}::uuid`);
        const [row] = await db.execute<{ version: string }>(
          sql`update data_bundles
              set stats = case when ${leftOut} then ${JSON.stringify({ ...emptyStats(), skipped_files: ['results'] })}::jsonb
                               else ${JSON.stringify(emptyStats())}::jsonb end
              where id = ${id}::uuid returning version`,
          'objects',
        );
        // Reading the file fails for good, so a match that completes did not read it.
        await putTestObject(
          'data',
          `bundles/${row?.version ?? ''}/results.ndjson.gz`,
          Buffer.from('not the loaded bytes'),
          'application/gzip',
        );
        return id;
      };
      const skipping = await match({ bundleId: await loaded(true), approved: false });
      expect(skipping.outcome, String(skipping.error)).toBe('completed');
      expect((await match({ bundleId: await loaded(false), approved: false })).outcome).toBe(
        'permanent',
      );
    });

    it('a certified result sets won and lost, an unofficial one does nothing, an unmatched name is queued', async () => {
      const office = await seat({ window: 'none' });
      const winner = filing(office, 'Winner');
      const loser = filing(office, 'Loser');
      await loadAndMatch((await publish([winner, loser])).id, 'approved');

      const unofficial = await resultBundle(office, false, [
        { name: 'Fixture Winner', party: null, votes: 10, winner: true },
      ]);
      expect((await match({ bundleId: unofficial, approved: false })).outcome).toBe('completed');
      expect(await candidacyStatus(winner.filing_key)).toBe('filed');

      const certified = await resultBundle(office, true, [
        { name: 'Fixture Winner', party: null, votes: 10, winner: true },
        { name: 'Fixture Loser', party: null, votes: 5, winner: false },
        { name: 'Fixture Stranger', party: null, votes: 1, winner: false },
      ]);
      expect((await match({ bundleId: certified, approved: false })).outcome).toBe('completed');
      expect(await candidacyStatus(winner.filing_key)).toBe('won');
      expect(await candidacyStatus(loser.filing_key)).toBe('lost');
      const [result] = await db.execute<{ filing_key: string; kind: string }>(
        sql`select filing_key, kind from unmatched_filings`,
        'objects',
      );
      expect(result?.kind).toBe('result');
      expect(result?.filing_key).toMatch(/^result\|.+\|Fixture Stranger$/);
      // The fixture's full bundle row carries only the stats the job writes, so read the one count.
      expect(
        await count(
          sql`select (stats -> 'match' ->> 'results_closed')::int as n from data_bundles
              where id = ${certified}::uuid`,
        ),
      ).toBe(2);
    });
  });

  it('"Is this you?": once, then new_filing after a claim, and new_filing with tools off', async () => {
    const office = await seat();
    const declarer = await insertUser(db);
    await insertDeclaration(db, { userId: declarer.id, officeId: office.officeId });
    const flags = createFlagReader(db, clock());

    const runNotices = async (): Promise<void> => {
      for (const job of await peekQueue('notify.event')) {
        const result = await runJob(notifyEvent, job.data as JobPayload<'notify.event'>, {
          clock: clock(),
          flags,
        });
        expect(result.outcome, String(result.error)).toBe('completed');
        await db.execute(sql`delete from pgboss.job where id = ${job.id}::uuid`);
      }
    };
    const typesFor = async (personKey: string): Promise<string[]> =>
      (
        await db.execute<{ type: string }>(
          sql`select type from notifications
              where user_id = ${declarer.id}::uuid
                and (target ->> 'candidacy_id') = ${civicId('candidacies', personKey)}`,
          'objects',
        )
      ).map((row) => row.type);

    const first = filing(office, 'First');
    await loadAndMatch((await publish([first])).id);
    await runNotices();
    expect(await typesFor(first.filing_key)).toEqual(['claim_prompt']);

    // A pending claim on the next filer's person, made before its notice runs: no prompt for them.
    const second = filing(office, 'Second');
    await loadAndMatch((await publish([first, second])).id);
    await insertClaim(db, {
      userId: declarer.id,
      personId: civicId('people', `filing:${second.filing_key}`),
      status: 'pending',
    });
    await runNotices();
    expect(await typesFor(second.filing_key)).toEqual(['new_filing']);

    // Candidate tools off in the state, read through the flag helper with its cache cleared.
    await db.execute(sql`update state_rules set candidate_tools = false where state = 'ZZ'`);
    flags.invalidate();
    const third = filing(office, 'Third');
    await loadAndMatch((await publish([first, second, third])).id);
    await runNotices();
    expect(await typesFor(third.filing_key)).toEqual(['new_filing']);
  });

  it('the match steps', async () => {
    const office = await seat();
    // The jurisdiction by its exact name, case and accents aside, when no office hint is given.
    const exact = fixtureFilingRow({
      raw: {
        name: 'Fixture Exact',
        first_name: 'Fixture',
        last_name: 'Exact',
        jurisdiction_text: 'FIXTURE COUNTY',
        office_text: 'Fixture Council',
      },
    });
    // The jurisdiction by trigram, at 0.80 or more.
    const near = fixtureFilingRow({
      raw: {
        name: 'Fixture Near',
        first_name: 'Fixture',
        last_name: 'Near',
        jurisdiction_text: 'Fixture Countyy',
        office_text: 'Fixture Council',
      },
    });
    const [similar] = await db.execute<{ s: number }>(
      sql`select similarity('Fixture County', 'Fixture Countyy')::float8 as s`,
      'objects',
    );
    expect(similar?.s).toBeGreaterThanOrEqual(0.8);
    const noJurisdiction = fixtureFilingRow({
      raw: { name: 'Fixture Lost', jurisdiction_text: 'Fixture Nowhere At All' },
    });
    const noOffice = fixtureFilingRow({
      raw: { name: 'Fixture Officeless', office_text: 'Fixture Harbor Commission Seat' },
    });
    const noElection = fixtureFilingRow({
      officeHint: office.officeSlug,
      raw: { name: 'Fixture Dateless', election_date: '2029-11-06' },
    });
    await loadAndMatch(
      (await publish([exact, near, noJurisdiction, noOffice, noElection])).id,
      'approved',
    );
    expect(await candidacyStatus(exact.filing_key)).toBe('filed');
    expect(await candidacyStatus(near.filing_key)).toBe('filed');
    const reasons = await db.execute<{ filing_key: string; reason: string }>(
      sql`select filing_key, reason from unmatched_filings order by reason`,
      'objects',
    );
    expect(reasons).toEqual([
      { filing_key: noElection.filing_key, reason: 'no_election' },
      { filing_key: noJurisdiction.filing_key, reason: 'no_jurisdiction' },
      { filing_key: noOffice.filing_key, reason: 'no_office' },
    ]);
    const [person] = await db.execute<{ slug: string }>(
      sql`select slug from people where id = ${civicId('people', `filing:${exact.filing_key}`)}::uuid`,
      'objects',
    );
    expect(person?.slug).toBe(personSlug('Fixture Exact', `filing:${exact.filing_key}`));
    expect(await peekQueue('score.offices')).toEqual([]);
  });

  it('counts compatible open rows without attaching a person, reopening a rejection or accepting raw drift', async () => {
    const target = await seat();
    const missing = (last: string) =>
      fixtureFilingRow({
        raw: { name: 'Fixture ' + last, last_name: last, jurisdiction_text: null },
      });
    const ready = missing('Ready');
    const drift = missing('Drift');
    const rejected = missing('Rejected');
    const otherKind = missing('Another');
    const unrelated = missing('Unknown');
    await loadAndMatch(
      (await publish([ready, drift, rejected, otherKind, unrelated])).id,
      'approved',
    );
    await db.execute(
      sql`update unmatched_filings set resolution='rejected', resolved_at=now() where filing_key=${rejected.filing_key}`,
    );
    const place = (row: BFiling) => ({ ...row, office_hint: target.officeSlug });
    const second = await publish([
      place(ready),
      { ...place(drift), raw: { ...drift.raw, status: 'qualified' } },
      place(rejected),
      { ...place(otherKind), election_kind: 'special' },
      unrelated,
    ]);
    await loadAndMatch(second.id, 'approved');
    const bytes = await getTestObject('data', filingMatchReceiptKey(second.version));
    const receipt = FilingMatchReceiptSchema.parse(
      JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())),
    );
    expect(receipt.recheck).toEqual([{ state: 'ZZ', checked: 3, offices: 2, contests: 1 }]);
    expect(
      await count(
        sql`select count(*)::int as n from unmatched_filings where resolution is null and reason='no_jurisdiction'`,
      ),
    ).toBe(4);
    expect(
      await count(
        sql`select count(*)::int as n from unmatched_filings where resolution='rejected'`,
      ),
    ).toBe(1);
    expect(await count(sql`select count(*)::int as n from candidacy_filings`)).toBe(0);
    expect(await notices()).toEqual([]);
  });

  it('a held bundle alerts and an approved run skips the hold', async () => {
    const office = await seat({ window: 'none' });
    const row = filing(office, 'Held');
    const bundle = await publish([row, ...crowd(office)]);
    await loadAndMatch(bundle.id);
    expect(await statusOf(bundle.id)).toBe('held');
    expect((await statsOf(bundle.id)).holds).toEqual(['new_candidacies:ZZ']);
    expect(await candidacyStatus(row.filing_key)).toBeUndefined();
    expect(await alerts('bundle_held')).toEqual([
      { kind: 'bundle_held', values: { bundleId: bundle.id, version: bundle.version } },
    ]);
    // E-ADM-04: the row back to loading and an approved load, then the approved match.
    await db.execute(sql`update data_bundles set status = 'loading' where id = ${bundle.id}::uuid`);
    await db.execute(sql`delete from pgboss.job where name = 'filings.match'`);
    await loadAndMatch(bundle.id, 'approved');
    expect(await statusOf(bundle.id)).toBe('loaded');
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
  });

  it('notices of a filings bundle loaded again after a full one, and held, wait', async () => {
    const heldSeat = await seat({ window: 'none' });
    const open = await seat({ state: 'ZY', jurisdiction: 'Fixture Other County' });
    const fan = await insertUser(db);
    await insertFollow(db, {
      followerId: fan.id,
      targetType: 'office',
      targetId: open.officeId,
    });
    const rows = [
      filing(heldSeat, 'Held'),
      ...crowd(heldSeat),
      filing(open, 'Matched', { state: 'ZY', source: 'zy-list' }),
    ];
    const bundle = await publish(rows, [
      fixtureFilingSource('zz-list', 26),
      fixtureFilingSource('zy-list', 1, { state: 'ZY' }),
    ]);
    // Rejected before its rows were written; a full bundle of a later time then loaded.
    await db.execute(
      sql`update data_bundles set status = 'rejected' where id = ${bundle.id}::uuid`,
    );
    const full = (time: string, loadedAt: number) =>
      insertDataBundle(db, {
        kind: 'full',
        version: fixtureVersion(time, 'full'),
        status: 'loaded',
        loadedAt: new Date(loadedAt),
      });
    await full('2027-01-15T09:00:00Z', NOW.getTime() - 3_600_000);

    // E-ADM-03: the row back to loading and a reload, whose match holds it.
    await db.execute(sql`update data_bundles set status = 'loading' where id = ${bundle.id}::uuid`);
    await loadAndMatch(bundle.id, 'reload');
    expect(await statusOf(bundle.id)).toBe('held');
    const notify = async (): Promise<number> => {
      const queued = await notices();
      expect(queued).toHaveLength(1);
      await db.execute(sql`delete from pgboss.job where name = 'notify.event'`);
      const ran = await runJob(notifyEvent, queued[0]?.data as JobPayload<'notify.event'>, {
        clock: clock(),
      });
      expect(ran.outcome, String(ran.error)).toBe('completed');
      await runQueued({ queues: ['notify.walk'], clock: clock() });
      return count(
        sql`select count(*)::int as n from notifications where user_id = ${fan.id}::uuid`,
      );
    };
    expect(await notify()).toBe(0);
    // The next full bundle holds these rows.
    await full('2027-01-15T10:00:00Z', NOW.getTime() + 3_600_000);
    expect(await notify()).toBe(1);
    expect(await notices()).toEqual([]);
  });

  it('the job re-stages after a crash', async () => {
    const office = await seat();
    const row = filing(office, 'Restaged');
    const bundle = await publish([row]);
    const loaded = await runJob(
      bundleLoad,
      { bundleId: bundle.id, mode: 'new' },
      { clock: clock() },
    );
    expect(loaded.outcome).toBe('completed');
    await db.execute(sql`truncate staging.bundle_rows`);
    const result = await match({ bundleId: bundle.id, approved: false });
    expect(result.outcome, String(result.error)).toBe('completed');
    expect(await candidacyStatus(row.filing_key)).toBe('filed');
  });

  it('a bundle whose files changed after the load is a permanent failure', async () => {
    const office = await seat();
    const bundle = await publish([filing(office, 'Changed')]);
    await runJob(bundleLoad, { bundleId: bundle.id, mode: 'new' }, { clock: clock() });
    await db.execute(sql`truncate staging.bundle_rows`);
    await putTestObject(
      'data',
      `bundles/${bundle.version}/filings.ndjson.gz`,
      Buffer.from('not the loaded bytes'),
      'application/gzip',
    );
    expect((await match({ bundleId: bundle.id, approved: false })).outcome).toBe('permanent');
  });

  it('is idempotent', async () => {
    const office = await seat();
    const row = filing(office, 'Idempotent');
    const bundle = await publish([row]);
    await loadAndMatch(bundle.id);
    const second = await match({ bundleId: bundle.id, approved: false });
    expect(second.outcome).toBe('completed');
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(1);
    expect(await count(sql`select count(*)::int as n from candidacy_filings`)).toBe(1);
    expect(await notices()).toHaveLength(1);
  });

  it('the same payload twice changes nothing', async () => {
    const office = await seat();
    const bundle = await publish([filing(office, 'Twice')]);
    await loadAndMatch(bundle.id);
    const before = await statsOf(bundle.id);
    const again = await match({ bundleId: bundle.id, approved: false });
    expect(again.outcome).toBe('completed');
    expect(await statsOf(bundle.id)).toEqual(before);
    expect(await notices()).toHaveLength(1);
  });

  it('a bundle not loaded or already matched is left alone', async () => {
    const office = await seat();
    const bundle = await publish([filing(office, 'Waiting')]);
    const skipped = (): number =>
      captureLogs().lines.filter((line) => line.parsed.event === 'filings.match.skipped').length;
    // Still loading: nothing is matched.
    expect((await match({ bundleId: bundle.id, approved: false })).outcome).toBe('completed');
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(0);
    expect(skipped()).toBe(1);
    // Matched already: left alone.
    await loadAndMatch(bundle.id);
    expect((await match({ bundleId: bundle.id, approved: false })).outcome).toBe('completed');
    expect(skipped()).toBe(2);
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(1);
  });

  it('a busy civic lock re-sends after 120 seconds', async () => {
    const office = await seat();
    const bundle = await publish([filing(office, 'Locked')]);
    await runJob(bundleLoad, { bundleId: bundle.id, mode: 'new' }, { clock: clock() });
    await db.execute(sql`delete from pgboss.job where name = 'filings.match'`);
    const sentAt = Date.now();
    const held = await withCivicLock(db, () => match({ bundleId: bundle.id, approved: false }));
    expect(held.ran).toBe(true);
    const jobs = await peekQueue('filings.match');
    expect(jobs.map((job) => job.data)).toEqual([{ bundleId: bundle.id, approved: false }]);
    const delay = (jobs[0]?.startAfter.getTime() ?? 0) - sentAt;
    expect(delay).toBeGreaterThan(100_000);
    expect(delay).toBeLessThan(140_000);
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(0);
  });

  it('an older pending match makes the job re-send', async () => {
    const office = await seat();
    const older = await publish([filing(office, 'Older')]);
    await runJob(bundleLoad, { bundleId: older.id, mode: 'new' }, { clock: clock() });
    // The older bundle's match is still queued; the newer bundle loaded before it ran.
    const newer = await publish([filing(office, 'Newer')]);
    await db.execute(
      sql`update data_bundles set status = 'loaded', stats = ${JSON.stringify({
        ...(await statsOf(older.id)),
      })}::jsonb where id = ${newer.id}::uuid`,
    );
    const result = await match({ bundleId: newer.id, approved: false });
    expect(result.outcome).toBe('completed');
    expect(
      (await peekQueue('filings.match')).map((job) => (job.data as MatchPayload).bundleId),
    ).toEqual([older.id, newer.id]);
    expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(0);
  });

  it('a database error is retried', async () => {
    const office = await seat();
    const bundle = await publish([filing(office, 'Retried')]);
    await runJob(bundleLoad, { bundleId: bundle.id, mode: 'new' }, { clock: clock() });
    // A database whose transactions fail, as a lost connection would make them.
    const failing = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'transaction') {
          return () => Promise.reject(new Error('fixture database failure'));
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    const result = await match({ bundleId: bundle.id, approved: false }, { db: failing });
    expect(result.outcome).toBe('failed');
    expect(await statusOf(bundle.id)).toBe('loaded');
    expect((await statsOf(bundle.id)).matched_at).toBeNull();
  });
});
