import { parseName } from '@citizenrun/shared';
import type { BFiling } from '@citizenrun/shared';
import { NAME_PAIR_NICKNAMES, NAME_PAIRS } from '@citizenrun/shared/testing';
import type { NamePairFixture } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue, EnqueueOptions } from '../queue/enqueue.ts';
import {
  fixtureSurname,
  getTestDb,
  insertBundleChange,
  insertCandidacy,
  insertDataBundle,
  insertGivenNameAlias,
  insertPerson,
  insertPersonAlias,
  insertResult,
} from '../testing/index.ts';
import { revertBundle } from './load.ts';
import { matchFilings } from './match.ts';
import type { MatchResult } from './match.ts';
import {
  fixtureFiling,
  fullSource,
  insertTestMatcher,
  namePairFiling,
  namePairWorld,
  stageFilings,
  stageResult,
  testMatcherModel,
  zzElection,
} from './match.fixtures.ts';
import type { NamePairWorld } from './match.fixtures.ts';
import type { FilingSourceEntry } from './match-staged.ts';

// PIPE-filing-match with a registered filing matcher (L-matcher-model): its probability decides the
// person of a filing row, and nothing else of the match changes.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const REVERTED_AT = new Date('2027-01-16T18:00:00Z');
const ELECTION_DATE = '2027-11-02';
const LIST_URL = 'https://example.test/zz-list';
const RESULTS_URL = 'https://example.test/zz-results';
const VERSION = '20270401-abcdef0';
const TOLERANCE = 1e-12;
/** The cases that build every fixture pair's world. */
const ALL_PAIRS_TIMEOUT_MS = 120_000;

const TEST_MATCHER = testMatcherModel();
const ALIAS_MATCHER = testMatcherModel({ coefs: { name_sim: 10, alias_hit: 3 } });
const SAME_OFFICE_MATCHER = testMatcherModel({
  intercept: 0,
  coefs: { name_sim: 0, same_office: 5 },
});

const ACTIVE = { status: 'active', version: VERSION, reason: null };
const NONE = { status: 'none', version: null, reason: null };

const SIMILAR = 'name_similar_in_jurisdiction';
const LAST_SIMILAR = 'same_office_last_similar';

type Outcome = Pick<NamePairFixture, 'expected' | 'reasons'>;
type Sent = { name: string; payload: unknown; options: EnqueueOptions | undefined };
type Placed = { row: NamePairFixture; world: NamePairWorld; filing: BFiling };

/** The fixture pairs TEST_MATCHER decides another way than the launch rules. */
const CHANGED_BY_MATCHER: ReadonlyMap<number, Outcome> = new Map<number, Outcome>([
  [12, { expected: 'queue', reasons: [SIMILAR] }],
  [13, { expected: 'queue', reasons: [SIMILAR, LAST_SIMILAR] }],
  [14, { expected: 'queue', reasons: [SIMILAR, LAST_SIMILAR] }],
  [15, { expected: 'queue', reasons: [SIMILAR] }],
]);

let db: Db;
let sent: Sent[];

beforeEach(async () => {
  db = getTestDb();
  sent = [];
  for (const pair of NAME_PAIR_NICKNAMES) {
    const [canonical = '', alias = ''] = pair.split('|');
    await insertGivenNameAlias(db, { canonical, alias, source: 'nicknames' });
  }
});

const recordingEnqueue: Enqueue = (name, payload, options) => {
  sent.push({ name, payload, options });
  return Promise.resolve(null);
};

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

/** TEST_MATCHER's probability for a name similarity. */
function pOf(similarity: number): number {
  return sigmoid(10 * (Math.round(similarity * 10_000) / 10_000) - 5);
}

function fixtureRow(id: number): NamePairFixture {
  const row = NAME_PAIRS.find((r) => r.id === id);
  if (row === undefined) {
    throw new Error(`The name-pair fixture has no row ${String(id)}.`);
  }
  return row;
}

async function place(row: NamePairFixture): Promise<Placed> {
  const world = await namePairWorld(db, row);
  return { row, world, filing: namePairFiling(world, row) };
}

async function placeAll(rows: readonly NamePairFixture[]): Promise<Placed[]> {
  const placed: Placed[] = [];
  for (const row of rows) {
    placed.push(await place(row));
  }
  return placed;
}

/** A source not read this time, so no missing key means gone. */
function noneSource(source = 'zz-list'): FilingSourceEntry {
  return { source, state: 'ZZ', snapshot: 'none', fetched_at: null, rows: 0, complete: false };
}

async function emptyBundle(): Promise<string> {
  const bundle = await insertDataBundle(db, {
    kind: 'filings',
    stats: {
      gates: [],
      holds: [],
      notices: { deadline_changed: 0, new_candidacies: 0 },
      matched_at: null,
      match: null,
    },
  });
  return bundle.id;
}

async function run(
  rows: readonly BFiling[],
  options: { sources?: readonly FilingSourceEntry[]; approved?: boolean; now?: Date } = {},
): Promise<{ bundleId: string; result: MatchResult }> {
  const bundleId = await emptyBundle();
  await stageFilings(db, bundleId, rows, options.sources ?? [noneSource()]);
  const result = await matchFilings(db, bundleId, {
    approved: options.approved ?? true,
    now: options.now ?? NOW,
    enqueue: recordingEnqueue,
  });
  return { bundleId, result };
}

async function retireMatchers(): Promise<void> {
  await db.execute(
    sql`update model_versions set status = 'retired', retired_at = now()
        where name = 'filing_matcher' and status = 'active'`,
  );
}

async function count(query: ReturnType<typeof sql>): Promise<number> {
  const [row] = await db.execute<{ n: number }>(query, 'objects');
  return row?.n ?? -1;
}

/** The person and confidence of the candidacy a filing became, if it became one. */
async function candidacyOf(
  filing: BFiling,
): Promise<{ personId: string; confidence: number | null } | null> {
  const [row] = await db.execute<{ person_id: string; match_confidence: string | null }>(
    sql`select c.person_id::text as person_id, c.match_confidence::text as match_confidence
        from candidacy_filings f join candidacies c on c.id = f.candidacy_id
        where f.filing_key = ${filing.filing_key}`,
    'objects',
  );
  return row === undefined
    ? null
    : {
        personId: row.person_id,
        confidence: row.match_confidence === null ? null : Number(row.match_confidence),
      };
}

type Suggested = { person_id: string; score: number; reasons: string[] };

async function queuedOf(
  filing: BFiling,
): Promise<{ reason: string | null; suggested: Suggested[]; features: unknown } | null> {
  const [row] = await db.execute<{
    reason: string | null;
    suggested: Suggested[] | null;
    features: unknown;
  }>(
    sql`select reason, suggested, features from unmatched_filings
        where filing_key = ${filing.filing_key}`,
    'objects',
  );
  return row === undefined
    ? null
    : { reason: row.reason, suggested: row.suggested ?? [], features: row.features };
}

/** The database's similarity of a person's name key and the filing's. */
async function similarityOf(personId: string, filing: BFiling): Promise<number> {
  const [row] = await db.execute<{ s: number }>(
    sql`select similarity(name_key, os_name_key(${filing.raw.first_name}::text,
                                                ${filing.raw.last_name}::text)) as s
        from people where id = ${personId}::uuid`,
    'objects',
  );
  return row?.s ?? NaN;
}

async function createdPersonOf(filing: BFiling): Promise<string | undefined> {
  const [row] = await db.execute<{ id: string }>(
    sql`select id::text as id from people where source_key = ${`filing:${filing.filing_key}`}`,
    'objects',
  );
  return row?.id;
}

function expectClose(actual: number | null | undefined, expected: number, label: string): void {
  expect(Math.abs((actual ?? NaN) - expected), label).toBeLessThanOrEqual(TOLERANCE);
}

/** Every placed pair has its outcome, and every stored number is `scoreOf` the pair's similarity. */
async function expectOutcomes(
  placed: readonly Placed[],
  outcomeOf: (row: NamePairFixture) => Outcome,
  scoreOf: (similarity: number) => number,
): Promise<void> {
  for (const { row, world, filing } of placed) {
    const label = `row ${String(row.id)}`;
    const { expected, reasons } = outcomeOf(row);
    const candidacy = await candidacyOf(filing);
    const queued = await queuedOf(filing);
    if (expected === 'queue') {
      expect(candidacy, label).toBeNull();
      expect(queued?.reason, label).toBe('queue');
      const suggested = queued?.suggested ?? [];
      expect(suggested.map((s) => s.person_id).sort(), label).toEqual([...world.personIds].sort());
      for (const s of suggested) {
        expect(s.reasons, label).toEqual(reasons);
        expectClose(s.score, scoreOf(await similarityOf(s.person_id, filing)), label);
      }
      continue;
    }
    expect(queued, label).toBeNull();
    if (expected === 'match') {
      const [personId = ''] = world.personIds;
      expect(candidacy?.personId, label).toBe(personId);
      const similarity = await similarityOf(personId, filing);
      expectClose(candidacy?.confidence, scoreOf(similarity), label);
    } else {
      expect(candidacy, label).toEqual({
        personId: await createdPersonOf(filing),
        confidence: null,
      });
    }
  }
}

function launchOutcome(row: NamePairFixture): Outcome {
  return row;
}

function matcherOutcome(row: NamePairFixture): Outcome {
  return CHANGED_BY_MATCHER.get(row.id) ?? row;
}

function same(similarity: number): number {
  return similarity;
}

function filingNamed(name: string, source: string): BFiling {
  const parts = parseName(name);
  return fixtureFiling({
    source,
    raw: {
      name,
      first_name: parts.first,
      middle_name: parts.middle,
      last_name: parts.last,
      suffix: parts.suffix,
    },
  });
}

describe('matchFilings with a filing matcher', () => {
  it(
    'with an active matcher the name pairs decide by p',
    { timeout: ALL_PAIRS_TIMEOUT_MS },
    async () => {
      await insertTestMatcher(db, TEST_MATCHER);
      const placed = await placeAll(NAME_PAIRS);
      const { result } = await run(placed.map((p) => p.filing));
      expect(result.status).toBe('matched');
      expect(result.matcher).toEqual(ACTIVE);
      await expectOutcomes(placed, matcherOutcome, pOf);
    },
  );

  it(
    'with the matcher deactivated the launch outcomes return',
    { timeout: ALL_PAIRS_TIMEOUT_MS },
    async () => {
      await insertTestMatcher(db, TEST_MATCHER, { status: 'retired' });
      const placed = await placeAll(NAME_PAIRS);
      const { result } = await run(placed.map((p) => p.filing));
      expect(result.matcher).toEqual(NONE);
      await expectOutcomes(placed, launchOutcome, same);
    },
  );

  it(
    'an unusable matcher keeps the launch rules and says so',
    { timeout: ALL_PAIRS_TIMEOUT_MS },
    async () => {
      const [first, second, ...rest] = TEST_MATCHER.features;
      await insertTestMatcher(db, { ...TEST_MATCHER, features: [second, first, ...rest] });
      const placed = await placeAll(NAME_PAIRS);
      const { result } = await run(placed.map((p) => p.filing));
      expect(result.matcher).toEqual({ status: 'unusable', version: VERSION, reason: 'bad_model' });
      await expectOutcomes(placed, launchOutcome, same);
    },
  );

  it('an alias hit carries a pair past 0.92 through the core', async () => {
    const aliased = async (): Promise<Placed> => {
      const placed = await place(fixtureRow(11));
      const [personId = ''] = placed.world.personIds;
      await insertPersonAlias(db, { personId, alias: 'Jon Smith' });
      return placed;
    };
    await insertTestMatcher(db, ALIAS_MATCHER);
    const withModel = await aliased();
    await run([withModel.filing]);
    const candidacy = await candidacyOf(withModel.filing);
    expect(candidacy?.personId).toBe(withModel.world.personIds[0]);
    expectClose(candidacy?.confidence, sigmoid(10 * 0.6154 - 5 + 3), 'confidence');

    await retireMatchers();
    const without = await aliased();
    const { result } = await run([without.filing]);
    expect(result.matcher).toEqual(NONE);
    expect(await candidacyOf(without.filing)).toBeNull();
    expect((await queuedOf(without.filing))?.reason).toBe('queue');
  });

  it('a nickname hit never auto-matches through the core', async () => {
    await insertTestMatcher(db, ALIAS_MATCHER);
    const { world, filing } = await place(fixtureRow(17));
    const [personId = ''] = world.personIds;
    await insertPersonAlias(db, { personId, alias: 'Bill Johnson' });
    await run([filing]);
    const queued = await queuedOf(filing);
    expect(queued?.reason).toBe('queue');
    expect(queued?.suggested).toHaveLength(1);
    expect(queued?.suggested[0]).toMatchObject({
      person_id: personId,
      reasons: [SIMILAR, 'nickname_same_last'],
    });
    expect(queued?.suggested[0]?.score).toBeGreaterThan(0.92);
    expect(
      await count(
        sql`select count(*)::int as n from candidacies where person_id = ${personId}::uuid`,
      ),
    ).toBe(0);
  });

  it('a split pair never matches through the core', async () => {
    await insertTestMatcher(db, TEST_MATCHER);
    const { world, filing } = await place(fixtureRow(21));
    const [splitId = ''] = world.personIds;
    await run([filing]);
    const created = await createdPersonOf(filing);
    expect(created).toBeDefined();
    expect(created).not.toBe(splitId);
    expect(await candidacyOf(filing)).toEqual({ personId: created, confidence: null });
    expect(
      await count(
        sql`select count(*)::int as n from candidacies where person_id = ${splitId}::uuid`,
      ),
    ).toBe(0);
  });

  it('writes, counts and notices are unchanged with a matcher', async () => {
    const rows = [1, 13, 24].map(fixtureRow);
    const twin = async () => {
      sent = [];
      const placed = await placeAll(rows);
      const { bundleId, result } = await run(placed.map((p) => p.filing));
      const expected = {
        known: 0,
        matched: 0,
        created: 2,
        queued: 1,
        gone: 0,
        results_closed: 0,
        skipped: 0,
      };
      expect(result.match).toEqual(expected);
      const [bundle] = await db.execute<{ match: unknown }>(
        sql`select stats -> 'match' as match from data_bundles where id = ${bundleId}::uuid`,
        'objects',
      );
      expect(bundle?.match).toEqual(expected);
      expect(sent.map((job) => job.name)).toEqual(['notify.event', 'notify.event']);
      for (const job of sent) {
        expect(job.payload).toMatchObject({ event: 'new_candidacy', bundleId });
        expect(job.options?.startAfter).toBe(1800);
        expect(job.options?.tx).toBeDefined();
      }
      const queued = placed.find((p) => p.row.id === 13);
      const stored = queued === undefined ? null : await queuedOf(queued.filing);
      expect(stored?.reason).toBe('queue');
      expect(stored?.features).toBeNull();
      const changes = await db.execute<{ table_name: string; op: string; n: number }>(
        sql`select table_name, op, count(*)::int as n from bundle_changes
            where bundle_id = ${bundleId}::uuid group by table_name, op order by table_name, op`,
        'objects',
      );
      return { status: result.matcher.status, changes: [...changes] };
    };
    await insertTestMatcher(db, TEST_MATCHER);
    const decided = await twin();
    await retireMatchers();
    const launch = await twin();
    expect([decided.status, launch.status]).toEqual(['active', 'none']);
    expect(decided.changes.length).toBeGreaterThan(0);
    expect(decided.changes).toEqual(launch.changes);
  });

  it(
    'the withdrawal gate and the hold are unchanged with a matcher',
    { timeout: ALL_PAIRS_TIMEOUT_MS },
    async () => {
      await insertTestMatcher(db, TEST_MATCHER);
      const zz = await zzElection(db, {
        today: TODAY,
        jurisdictionName: 'Fixture County',
        officeTitle: 'Fixture Council',
        electionDate: ELECTION_DATE,
      });

      // One open window and no recent candidacy: 26 new candidacies are one too many.
      const newcomers = Array.from({ length: 26 }, (_, i) =>
        filingNamed(`Jane ${fixtureSurname(i)}`, 'zz-new'),
      );
      const held = await run(newcomers, { sources: [noneSource('zz-new')], approved: false });
      expect(held.result).toMatchObject({
        status: 'held',
        holds: ['new_candidacies:ZZ'],
        matcher: ACTIVE,
      });
      expect(await count(sql`select count(*)::int as n from candidacies`)).toBe(0);
      const [heldRow] = await db.execute<{ status: string; matched_at: unknown }>(
        sql`select status, stats -> 'matched_at' as matched_at from data_bundles
            where id = ${held.bundleId}::uuid`,
        'objects',
      );
      expect(heldRow).toEqual({ status: 'held', matched_at: null });
      const approved = await run(newcomers, { sources: [noneSource('zz-new')] });
      expect(approved.result).toMatchObject({ status: 'matched', holds: [], matcher: ACTIVE });
      expect(approved.result.match.created).toBe(26);

      // 500 filed candidacies of zz-list, of which its next full list lacks 15.
      const runners = Array.from({ length: 500 }, (_, i) =>
        filingNamed(`Fixture Runner ${String(i + 1)}`, 'zz-list'),
      );
      await db.execute(
        sql`with src as (
              select k.key, k.name, k.i from unnest(
                ${sql.param(runners.map((r) => r.filing_key))}::text[],
                ${sql.param(runners.map((r) => r.raw.name))}::text[]) with ordinality as k(key, name, i)
            ), p as (
              insert into people (id, source_key, slug, name, first_name, last_name)
              select gen_random_uuid(), 'fixture:bulk:' || src.i, 'fixture-bulk-' || src.i, src.name,
                     'Fixture', 'Runner ' || src.i
              from src
              returning id, name
            ), c as (
              insert into candidacies (id, filing_key, source, person_id, election_id, status, raw_name,
                                       source_url)
              select gen_random_uuid(), src.key, 'zz-list', p.id, ${zz.electionId}::uuid, 'filed',
                     p.name, ${LIST_URL}
              from p join src on src.name = p.name
              returning id, filing_key
            )
            insert into candidacy_filings (filing_key, candidacy_id, source, status, source_url,
                                           last_seen_at)
            select filing_key, id, 'zz-list', 'filed', ${LIST_URL}, '2027-01-01T00:00:00Z' from c`,
      );
      await run(runners.slice(0, 485), { sources: [fullSource('zz-list', 'ZZ', 485)] });
      const gated = await run(runners.slice(0, 485), {
        sources: [fullSource('zz-list', 'ZZ', 485, '2027-01-16T05:00:00.000Z')],
        now: new Date('2027-01-16T18:00:00Z'),
      });
      expect(gated.result).toMatchObject({
        status: 'matched',
        failedGates: ['withdrawal:ZZ'],
        matcher: ACTIVE,
      });
      expect(gated.result.match).toMatchObject({ known: 0, gone: 0 });
      expect(
        await count(
          sql`select count(*)::int as n from candidacy_filings where gone_at is not null`,
        ),
      ).toBe(0);
      expect(
        await count(sql`select count(*)::int as n from candidacies where status = 'withdrawn'`),
      ).toBe(0);
      const [gates] = await db.execute<{ gates: unknown }>(
        sql`select stats -> 'gates' as gates from data_bundles where id = ${gated.bundleId}::uuid`,
        'objects',
      );
      expect(gates?.gates).toEqual([{ name: 'withdrawal:ZZ', passed: false, detail: null }]);
    },
  );

  it('a revert undoes a load the matcher decided', { timeout: ALL_PAIRS_TIMEOUT_MS }, async () => {
    await insertTestMatcher(db, TEST_MATCHER);
    const placed = await placeAll(NAME_PAIRS);
    const { bundleId, result } = await run(placed.map((p) => p.filing));
    expect(result.matcher).toEqual(ACTIVE);
    const people = await db.execute<{ id: string }>(
      sql`select row_key ->> 'id' as id from bundle_changes
            where bundle_id = ${bundleId}::uuid and table_name = 'people' and op = 'insert'`,
      'objects',
    );
    expect(people.length).toBeGreaterThan(0);
    const tables = ['candidacies', 'candidacy_filings', 'person_aliases', 'unmatched_filings'];
    for (const table of tables) {
      expect(
        await count(sql`select count(*)::int as n from ${sql.identifier(table)}`),
        table,
      ).toBeGreaterThan(0);
    }

    expect(await revertBundle(db, bundleId, REVERTED_AT)).toEqual({ keptCandidacies: 0 });

    // The worlds hold officeholders only, so every row of these tables came from the bundle.
    for (const table of tables) {
      expect(await count(sql`select count(*)::int as n from ${sql.identifier(table)}`), table).toBe(
        0,
      );
    }
    const ids = sql`${sql.param(people.map((p) => p.id))}::uuid[]`;
    expect(
      await count(
        sql`select count(*)::int as n from people where id = any(${ids}) and retired_at is not null`,
      ),
    ).toBe(people.length);
    expect(
      await count(sql`select count(*)::int as n from people where retired_at is not null`),
    ).toBe(people.length);
    expect(
      await count(
        sql`select count(*)::int as n from data_bundles
              where id = ${bundleId}::uuid and status = 'reverted'`,
      ),
    ).toBe(1);
  });

  it('certified results keep the name rules', async () => {
    await insertTestMatcher(db, SAME_OFFICE_MATCHER);
    const electionDate = '2026-11-03';
    const zz = await zzElection(db, { today: TODAY, electionDate, window: 'none' });
    const person = await insertPerson(db, {
      name: 'John Smith',
      firstName: 'John',
      lastName: 'Smith',
    });
    const candidacy = await insertCandidacy(db, {
      personId: person.id,
      electionId: zz.electionId,
    });
    const statusOf = async () => {
      const [row] = await db.execute<{ status: string; status_history: unknown }>(
        sql`select status, status_history from candidacies where id = ${candidacy.id}::uuid`,
        'objects',
      );
      return row;
    };
    const before = await statusOf();
    expect(before).toBeDefined();
    const candidates = [{ name: 'Joan Smith', party: null, votes: 900, winner: true }];
    const bundleId = await emptyBundle();
    const stored = await insertResult(db, {
      officeId: zz.officeId,
      electionId: zz.electionId,
      electionDate,
      kind: 'general',
      certified: true,
      candidates,
      sourceUrl: RESULTS_URL,
    });
    await stageResult(db, bundleId, 1, stored.id, {
      source_key: stored.sourceKey,
      office_key: zz.officeSlug,
      election_date: electionDate,
      kind: 'general',
      candidates,
      certified: true,
    });
    await insertBundleChange(db, {
      bundleId,
      tableName: 'results',
      rowKey: { id: stored.id },
      op: 'insert',
      before: null,
    });
    const result = await matchFilings(db, bundleId, {
      approved: true,
      now: NOW,
      enqueue: recordingEnqueue,
    });
    expect(result.matcher).toEqual(ACTIVE);
    expect(result.match.results_closed).toBe(0);
    expect(await statusOf()).toEqual(before);
    const unmatched = await db.execute<{ kind: string; filing_key: string }>(
      sql`select kind, filing_key from unmatched_filings`,
      'objects',
    );
    expect([...unmatched]).toEqual([
      { kind: 'result', filing_key: `result|${stored.sourceKey}|Joan Smith` },
    ]);
  });
});
