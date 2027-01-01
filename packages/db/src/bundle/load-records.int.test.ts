import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VOTE_BASIS_REVISION, civicId, newId } from '@citizenrun/shared';
import type { CivicTable } from '@citizenrun/shared';
import {
  KindBundleStatsSchema,
  RECORDS_SERVICE_REVISION,
  ROLL_CALL_SOURCE_REVISION,
} from '@citizenrun/shared/kinds';
import { measureSponsorKey, memberVoteKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  fixtureEnqueue,
  getTestDb,
  insertCandidacyFiling,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '../testing/index.ts';
import {
  BASE_MEASURES,
  FIXTURE_DOCUMENT_QUOTE,
  FIXTURE_DOCUMENT_TEXT,
  FIXTURE_HOUSE,
  FIXTURE_LOCAL_BODY,
  FIXTURE_MEASURE_PART,
  FIXTURE_SENATE,
  addLocalBody,
  attendanceRow,
  baseClaimKey,
  baseRecordsRows,
  bodyRow,
  buildRecordsFixture,
  claimRow,
  disclosureDocumentRow,
  ethicsDocumentRow,
  familyOf,
  labelKeyOf,
  labelRow,
  localBodyRow,
  measureKeyOf,
  measureRow,
  memberRow,
  memberVoteRow,
  quoteRow,
  removeRecordsRows,
  replaceRecordsRow,
  rollCallKeyOf,
  rollCallRow,
  summaryHashOf,
  summaryRow,
  versionKeyOf,
  versionRow,
  withRecordsChange,
  withoutRollCall,
  writeRecordsFixture,
} from './__fixtures__/records/build.ts';
import type { RecordsFixtureOptions, RecordsFixtureRows } from './__fixtures__/records/build.ts';
import {
  RECORDS_LOAD_NOW,
  firstFailedGate,
  insertRecordsWorld,
  loadRecordsFixture,
  snapshotRecords,
  stagedCount,
} from './__fixtures__/records/world.ts';
import type { InsertedRecordsWorld } from './__fixtures__/records/world.ts';
import { countOrphanedRecordHolds } from './load-records-after.ts';
import { loadRecordsBundle } from './load-records.ts';
import type { RecordsLoadResult } from './load-records.ts';
import { diskReader } from './reader.ts';

// PIPE-records-loader: loadRecordsBundle on fixture bundles from disk.

/** The tables a records bundle loads by civic id. */
const CIVIC_TABLES = [
  'record_bodies',
  'issue_families',
  'measures',
  'measure_versions',
  'measure_labels',
  'roll_calls',
  'record_body_members',
  'position_claims',
  'person_quotes',
  'label_changes',
] as const satisfies readonly CivicTable[];

type DocumentEntries = NonNullable<RecordsFixtureRows['person_documents']>;

const UNPARTED = [
  'record_bodies/',
  'issue_families/',
  'person_quotes/',
  'label_changes/',
  'override_resolutions/',
  'record_report_resolutions/',
];

let db: Db;
let dir: string;
let world: InsertedRecordsWorld;
let enqueue: Enqueue;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'load-records-'));
  world = await insertRecordsWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

let minute = 0;
function nextVersion(): string {
  minute += 1;
  return `20260601T12${String(minute % 60).padStart(2, '0')}${String(Math.floor(minute / 60) % 60).padStart(2, '0')}Z-records`;
}

async function load(
  rows: RecordsFixtureRows,
  options: { approved?: boolean; fixture?: RecordsFixtureOptions } = {},
) {
  return loadRecordsFixture(
    db,
    dir,
    { rows, options: { version: nextVersion(), ...options.fixture } },
    { enqueue, approved: options.approved ?? false },
  );
}

async function loaded(
  rows: RecordsFixtureRows,
  options: { approved?: boolean; fixture?: RecordsFixtureOptions } = {},
): Promise<RecordsLoadResult> {
  const { bundleId, result } = await load(rows, options);
  expect(firstFailedGate(result)).toBeNull();
  expect(result.status).toBe('loaded');
  expect(await stagedCount(db, bundleId)).toBe(0);
  return result;
}

async function one<T>(query: ReturnType<typeof sql>): Promise<T> {
  const [row] = await db.execute<T & Record<string, unknown>>(query, 'objects');
  if (row === undefined) {
    throw new Error('No row.');
  }
  return row;
}

async function countRows(table: string): Promise<number> {
  return (await one<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)}`)).n;
}

const familyA = (): string => familyOf(world.issueId);
const voteKey = (n: number, person: string): string =>
  memberVoteKey({ rollCallKey: rollCallKeyOf(n), personKey: person });

describe('loadRecordsBundle', () => {
  it('loads every table', async () => {
    const rows = baseRecordsRows(world);
    const { bundleId, result } = await load(rows);
    expect(result.status).toBe('loaded');
    for (const table of [...CIVIC_TABLES, 'measure_sponsors', 'member_votes'] as const) {
      expect(await countRows(table), table).toBe(rows[table].length);
      expect(result.stats.counts[table]?.rows, table).toBe(rows[table].length);
      expect(result.stats.counts[table]?.inserted, table).toBe(rows[table].length);
    }
    for (const table of CIVIC_TABLES) {
      const ids = await db.execute<{ id: string; source_key: string }>(
        sql`select id, source_key from ${sql.identifier(table)}`,
        'objects',
      );
      for (const row of ids) {
        expect(row.id, table).toBe(civicId(table, row.source_key));
      }
    }
    const evidence = await db.execute<{ claim: string; ordinals: number[]; people: number }>(
      sql`select c.source_key as claim, array_agg(e.ordinal order by e.ordinal) as ordinals,
                 count(distinct e.person_id)::int as people
          from position_claim_evidence e join position_claims c on c.id = e.claim_id
          group by c.source_key order by 1`,
      'objects',
    );
    expect(evidence).toHaveLength(2);
    for (const claim of evidence) {
      expect(claim.ordinals).toEqual([1, 2, 3, 4, 5]);
      expect(claim.people).toBe(1);
    }
    expect(await countRows('position_claim_evidence')).toBe(10);
    expect(result.stats.counts.position_claim_evidence?.inserted).toBe(10);
    const row = await one<{ status: string; stats: unknown; loaded_at: Date | null }>(
      sql`select status, stats, loaded_at from data_bundles where id = ${bundleId}::uuid`,
    );
    expect(row.status).toBe('loaded');
    expect(row.loaded_at).not.toBeNull();
    const stats = KindBundleStatsSchema.parse(row.stats);
    // Six unparted, four measure files of ZZ, and five body files of each of the two bodies.
    expect(Object.keys(stats.files ?? {})).toHaveLength(20);
    expect(
      Object.keys(stats.files ?? {})
        .filter((key) => key.endsWith('/'))
        .sort(),
    ).toEqual([...UNPARTED].sort());
    expect(stats.parts_loaded).toHaveLength(20);
    expect(stats.pending_filings).toBe(0);
    expect(stats.race_downgrades).toBeNull();
    expect(stats.holds_orphaned).toBe(0);
    expect(await stagedCount(db, bundleId)).toBe(0);
  });

  it('the same content twice changes nothing and skips every part', async () => {
    await loaded(baseRecordsRows(world));
    const before = await snapshotRecords(db);
    const second = await loaded(baseRecordsRows(world));
    expect([...(second.stats.parts_loaded ?? [])].sort()).toEqual([...UNPARTED].sort());
    for (const [table, count] of Object.entries(second.stats.counts)) {
      expect(count.inserted, table).toBe(0);
      expect(count.updated, table).toBe(0);
      expect(count.retired, table).toBe(0);
    }
    expect(Object.keys(second.stats.files ?? {})).toHaveLength(20);
    expect(await snapshotRecords(db)).toEqual(before);
  });

  it('a changed body part reloads only that body', async () => {
    await loaded(baseRecordsRows(world));
    const result = await loaded(
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(rows, 'member_votes', voteKey(1, world.personB), (row) => ({
          ...row,
          option: 'present',
        }));
      }),
    );
    expect([...(result.stats.parts_loaded ?? [])].sort()).toEqual(
      [...UNPARTED, `member_votes/${FIXTURE_HOUSE}`].sort(),
    );
    expect(result.stats.counts.member_votes).toEqual({
      rows: 10,
      inserted: 0,
      updated: 1,
      retired: 0,
    });
    const vote = await one<{ option: string }>(
      sql`select mv.option from member_votes mv join roll_calls r on r.id = mv.roll_call_id
          where r.source_key = ${rollCallKeyOf(1)} and mv.person_id = ${world.personBId}::uuid`,
    );
    expect(vote.option).toBe('present');
  });

  it('missing rows are deleted, bodies, families and measures retired', async () => {
    await loaded(baseRecordsRows(world));
    const fewer = await loaded(
      withRecordsChange(world, (rows) => {
        withoutRollCall(world, rows, 5);
        rows.record_bodies = rows.record_bodies.filter(
          (entry) => entry.row.source_key !== 'zz-senate',
        );
        removeRecordsRows(rows, 'issue_families', (key) => key === familyOf(world.issueId, 'b'));
      }),
      { approved: true, fixture: { bodies: [FIXTURE_HOUSE] } },
    );
    expect(fewer.stats.counts.roll_calls?.retired).toBe(1);
    expect(fewer.stats.counts.member_votes?.retired).toBe(2);
    expect(await countRows('roll_calls')).toBe(4);
    expect(await countRows('member_votes')).toBe(8);
    expect(await countRows('position_claim_evidence')).toBe(8);
    const retired = await db.execute<{ source_key: string }>(
      sql`select source_key from record_bodies where retired_at is not null
          union all select source_key from issue_families where retired_at is not null`,
      'objects',
    );
    expect(retired.map((row) => row.source_key).sort()).toEqual(
      ['zz-senate', familyOf(world.issueId, 'b')].sort(),
    );

    const noSix = withRecordsChange(world, (rows) => {
      for (const file of ['measures', 'measure_versions', 'measure_labels'] as const) {
        removeRecordsRows(
          rows,
          file,
          (key) =>
            key === measureKeyOf(6) ||
            key === versionKeyOf(6) ||
            key === labelKeyOf(6, world.issueId, familyA()),
        );
      }
    });
    await loaded(noSix);
    const six = await one<{ retired_at: Date | null }>(
      sql`select retired_at from measures where source_key = ${measureKeyOf(6)}`,
    );
    expect(six.retired_at).not.toBeNull();
    expect(await countRows('measure_versions')).toBe(5);
    expect(await countRows('measure_labels')).toBe(5);
    const back = await loaded(baseRecordsRows(world));
    expect(back.stats.counts.measures?.updated).toBe(1);
    const again = await one<{ retired_at: Date | null }>(
      sql`select retired_at from measures where source_key = ${measureKeyOf(6)}`,
    );
    expect(again.retired_at).toBeNull();
    const senate = await one<{ retired_at: Date | null }>(
      sql`select retired_at from record_bodies where source_key = 'zz-senate'`,
    );
    expect(senate.retired_at).toBeNull();
  });

  describe('a bundle that lists only the parts with a row', () => {
    const PARTED = [
      'measure_versions',
      'measure_labels',
      'measure_sponsors',
      'roll_calls',
      'member_votes',
      'record_body_members',
      'position_claims',
      'member_attendance',
    ] as const;

    /** The base bundle, the fixture city's council beside it, and one attendance row of the house. */
    async function withCity(): Promise<RecordsFixtureRows> {
      const jurisdiction = await insertJurisdiction(db, { kind: 'city' });
      return withRecordsChange(world, (rows) => {
        addLocalBody(rows, {
          issueId: world.issueId,
          jurisdictionKey: jurisdiction.sourceKey,
          members: [world.personA, world.personB],
        });
        rows.member_attendance.push({
          part: FIXTURE_HOUSE,
          row: attendanceRow(FIXTURE_HOUSE, world.personA, 'term'),
        });
      });
    }

    /** `rows` with nothing left in the parts of the house and of the state's measures. */
    function withoutHouse(rows: RecordsFixtureRows): RecordsFixtureRows {
      const out: RecordsFixtureRows = { ...rows };
      for (const file of ['measures', ...PARTED] as const) {
        out[file] = (rows[file] ?? []).filter(
          (entry) => entry.part !== FIXTURE_HOUSE && entry.part !== FIXTURE_MEASURE_PART,
        );
      }
      return out;
    }

    const countsOf = async (): Promise<Record<string, number>> =>
      Object.fromEntries(
        await Promise.all(PARTED.map(async (table) => [table, await countRows(table)] as const)),
      );

    it('says the same as one that lists every part, whichever comes first', async () => {
      const rows = await withCity();
      await loaded(rows);
      const before = await snapshotRecords(db);
      const sparse = await loaded(rows, { fixture: { sparse: true } });
      expect([...(sparse.stats.parts_loaded ?? [])].sort()).toEqual([...UNPARTED].sort());
      expect(await snapshotRecords(db)).toEqual(before);
      expect(Object.keys(sparse.stats.files ?? {})).not.toContain('roll_calls/zz-senate');
      await loaded(rows);
      expect(await snapshotRecords(db)).toEqual(before);
    });

    it('empties every part it no longer lists, and leaves the others as they are', async () => {
      const rows = await withCity();
      await loaded(rows);
      const all = await countsOf();
      const fewer = withoutHouse(rows);
      const result = await loaded(fewer, { approved: true, fixture: { sparse: true } });
      for (const table of PARTED) {
        const left = (fewer[table] ?? []).length;
        expect(await countRows(table), table).toBe(left);
        expect(result.stats.counts[table]?.retired, table).toBe((all[table] ?? 0) - left);
        expect(all[table], table).toBeGreaterThan(left);
      }
      const measures = await one<{ live: number; retired: number }>(
        sql`select count(*) filter (where retired_at is null)::int as live,
                   count(*) filter (where retired_at is not null)::int as retired
            from measures`,
      );
      expect(measures).toEqual({ live: (fewer.measures ?? []).length, retired: BASE_MEASURES });
      // The body stays: only what it held is gone.
      const house = await one<{ retired_at: Date | null }>(
        sql`select retired_at from record_bodies where source_key = ${FIXTURE_HOUSE}`,
      );
      expect(house.retired_at).toBeNull();
      expect(result.stats.parts_loaded).toContain(`roll_calls/${FIXTURE_HOUSE}`);
      expect(result.stats.parts_loaded).toContain(`measures/${FIXTURE_MEASURE_PART}`);
      expect(result.stats.parts_loaded).not.toContain(`roll_calls/${FIXTURE_LOCAL_BODY}`);
      // Emptied once: the next one has nothing left to do.
      const again = await loaded(fewer, { fixture: { sparse: true } });
      expect([...(again.stats.parts_loaded ?? [])].sort()).toEqual([...UNPARTED].sort());
    });

    it('is held when a body with votes loses them all by not being listed', async () => {
      const rows = await withCity();
      await loaded(rows);
      const before = await snapshotRecords(db);
      const { result } = await load(withoutHouse(rows), { fixture: { sparse: true } });
      expect(result.status).toBe('held');
      expect(result.stats.holds).toEqual([`records_gate_10:${FIXTURE_HOUSE}`]);
      expect(await snapshotRecords(db)).toEqual(before);
    });

    it('of a revision without attendance leaves the attendance as it is', async () => {
      const rows = await withCity();
      await loaded(rows);
      const result = await loaded(withoutHouse(rows), {
        approved: true,
        fixture: { sparse: true, schemaRevision: RECORDS_SERVICE_REVISION - 1 },
      });
      expect(await countRows('member_attendance')).toBe(1);
      expect(result.stats.parts_loaded).not.toContain(`member_attendance/${FIXTURE_HOUSE}`);
    });

    it('loads with some thousands of bodies that have no row', async () => {
      const jurisdiction = await insertJurisdiction(db, { kind: 'city' });
      const rows = withRecordsChange(world, (r) => {
        for (let n = 0; n < 6000; n += 1) {
          const client = `minutes-fixture-${String(n)}`;
          r.record_bodies.push({
            part: '',
            row: localBodyRow(jurisdiction.sourceKey, {
              source_key: `legistar:${client}`,
              legistar_client: client,
              stage: 'off',
              listed_on: null,
              motion_rules: null,
              motion_rules_version: null,
              sort: 1000 + n,
            }),
          });
        }
      });
      const fixture = buildRecordsFixture(rows, { sparse: true });
      expect(fixture.manifest.bodies).toEqual([FIXTURE_HOUSE]);
      await loaded(rows, { fixture: { sparse: true, checks: [] } });
      expect(await countRows('record_bodies')).toBe(6002);
      expect(await countRows('roll_calls')).toBe(5);
    });
  });

  it('a label change refused by an unloaded claim rejects with references', async () => {
    await loaded(baseRecordsRows(world));
    const before = await snapshotRecords(db);
    const { bundleId, result } = await load(
      withRecordsChange(world, (rows) => {
        removeRecordsRows(
          rows,
          'measure_labels',
          (key) => key === labelKeyOf(1, world.issueId, familyA()),
        );
      }),
    );
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('references');
    expect(result.stats.gates.find((gate) => gate.name === 'references')?.detail).toContain(
      'refused by',
    );
    expect(await snapshotRecords(db)).toEqual(before);
    expect(await stagedCount(db, bundleId)).toBe(0);
  });

  it('pending filing keys are skipped and counted', async () => {
    const filingKey = 'ZZ|fixture-src|2026-11-03|fixture office|Fixture Person';
    const personKey = `filing:${filingKey}`;
    const rows = withRecordsChange(world, (r) => {
      r.record_body_members.push({ part: FIXTURE_HOUSE, row: memberRow(FIXTURE_HOUSE, personKey) });
      for (let n = 1; n <= 5; n += 1) {
        r.member_votes.push({ part: FIXTURE_HOUSE, row: memberVoteRow(n, personKey, 'yes') });
      }
    });
    const first = await loaded(rows);
    expect(first.stats.pending_filings).toBe(6);
    expect(await countRows('record_body_members')).toBe(2);
    expect(await countRows('member_votes')).toBe(10);
    expect(Object.keys(first.stats.files ?? {})).not.toContain(`member_votes/${FIXTURE_HOUSE}`);

    const filing = await insertCandidacyFiling(db, { filingKey });
    const candidacy = await one<{ person_id: string }>(
      sql`select person_id from candidacies where id = ${filing.candidacyId}::uuid`,
    );
    const second = await loaded(rows);
    expect(second.stats.pending_filings).toBe(0);
    expect(await countRows('record_body_members')).toBe(3);
    expect(await countRows('member_votes')).toBe(15);
    const member = await one<{ person_id: string }>(
      sql`select person_id from record_body_members where source_key like ${`${FIXTURE_HOUSE}|filing:%`}`,
    );
    expect(member.person_id).toBe(candidacy.person_id);
  });

  it('a merged person resolves to the survivor', async () => {
    const survivor = await insertPerson(db);
    await db.execute(
      sql`update people set merged_into = ${survivor.id}::uuid where id = ${world.personAId}::uuid`,
    );
    await loaded(baseRecordsRows(world));
    const people = await db.execute<{ person_id: string }>(
      sql`select person_id from position_claims where source_key = ${baseClaimKey(world, world.personA)}
          union all select person_id from measure_sponsors
          union all select person_id from person_quotes
          union all select person_id from record_body_members where source_key = ${`${FIXTURE_HOUSE}|${world.personA}`}`,
      'objects',
    );
    expect(people).toHaveLength(4);
    expect(new Set(people.map((row) => row.person_id))).toEqual(new Set([survivor.id]));
    const votes = await one<{ n: number }>(
      sql`select count(*)::int as n from member_votes where person_id = ${survivor.id}::uuid`,
    );
    expect(votes.n).toBe(5);
  });

  it('a sponsorship claim loads', async () => {
    const result = await loaded(
      withRecordsChange(world, (rows) => {
        rows.position_claims.push({
          part: FIXTURE_HOUSE,
          row: claimRow(rows, {
            personKey: world.personA,
            bodyKey: FIXTURE_HOUSE,
            issueId: world.issueId,
            familyId: familyA(),
            kind: 'sponsorship',
            evidence: [
              {
                type: 'measure',
                key: measureKeyOf(1),
                label: labelKeyOf(1, world.issueId, familyA()),
                yes_means: 'advances',
                counted: true,
              },
            ],
            windowFrom: '2025-02-01',
          }),
        });
      }),
    );
    expect(result.stats.counts.position_claims?.inserted).toBe(3);
    const row = await one<{ person_id: string | null; measure_id: string; vote: string | null }>(
      sql`select e.person_id, e.measure_id, e.vote from position_claim_evidence e
          join position_claims c on c.id = e.claim_id where c.kind = 'sponsorship'`,
    );
    expect(row).toEqual({
      person_id: null,
      measure_id: civicId('measures', measureKeyOf(1)),
      vote: null,
    });
  });

  it('quotes are replaced in one load', async () => {
    await loaded(baseRecordsRows(world));
    const older = baseRecordsRows(world).person_quotes[0]?.row;
    if (older === undefined) {
      throw new Error('no base quote');
    }
    const newer = quoteRow(world.personA, world.issueId, 'Newer fixture words of person A.', {
      page_date: '2026-03-01',
    });
    await loaded(
      withRecordsChange(world, (rows) => {
        rows.person_quotes = [
          { part: '', row: { ...older, replaced_by_key: newer.source_key } },
          { part: '', row: newer },
        ];
      }),
    );
    const quotes = await db.execute<{ source_key: string; replaced_by: string | null }>(
      sql`select source_key, replaced_by from person_quotes order by source_key`,
      'objects',
    );
    expect(quotes).toHaveLength(2);
    expect(
      quotes.filter((quote) => quote.replaced_by === null).map((quote) => quote.source_key),
    ).toEqual([newer.source_key]);
    expect(quotes.find((quote) => quote.source_key === older.source_key)?.replaced_by).toBe(
      civicId('person_quotes', String(newer.source_key)),
    );

    const result = await loaded(
      withRecordsChange(world, (rows) => {
        rows.person_quotes = [{ part: '', row: newer }];
      }),
    );
    expect(result.stats.counts.person_quotes?.retired).toBe(1);
    const left = await db.execute<{ source_key: string }>(
      sql`select source_key from person_quotes`,
      'objects',
    );
    expect(left.map((quote) => quote.source_key)).toEqual([newer.source_key]);
  });

  describe('resolutions', () => {
    const rcOne = (): string => civicId('roll_calls', rollCallKeyOf(1));
    const measureOne = (): string => civicId('measures', measureKeyOf(1));

    async function insertOverride(targetKey: string): Promise<string> {
      const id = newId();
      await db.execute(
        sql`insert into record_overrides (id, target_type, target_id, person_id, measure_id, target_key, action, value)
            values (${id}::uuid, 'member_vote', ${rcOne()}::uuid, ${world.personAId}::uuid, ${measureOne()}::uuid,
                    ${targetKey}, 'withdraw', '{"target_type":"member_vote","action":"withdraw"}'::jsonb)`,
      );
      return id;
    }

    async function insertReport(targetType: 'member_vote' | 'measure_label', withRequest: boolean) {
      const requestId = withRequest ? newId() : null;
      if (requestId !== null) {
        await db.execute(
          sql`insert into removal_requests (id, kind, requester_name, requester_contact, target_type, due_at)
              values (${requestId}::uuid, 'record', 'Fixture Requester', 'requester@example.test',
                      'record_report', '2026-06-08T00:00:00Z')`,
        );
      }
      const memberVote = targetType === 'member_vote';
      const targetKey = memberVote ? voteKey(1, world.personA) : measureKeyOf(1);
      const reportId = newId();
      await db.execute(
        sql`insert into record_reports (id, channel, removal_request_id, target_type, target_id, person_id, measure_id,
                                        target_key, source_url, source_host, reason, status, due_at, election_window)
            values (${reportId}::uuid, ${requestId === null ? 'app' : 'support_form'}, ${requestId}::uuid,
                    ${targetType}, ${memberVote ? rcOne() : measureOne()}::uuid,
                    ${memberVote ? world.personAId : null}::uuid, ${measureOne()}::uuid, ${targetKey},
                    'https://fixture.example.test/roll-calls/1', 'fixture.example.test', 'wrong_value',
                    'open', '2026-06-08T00:00:00Z', false)`,
      );
      if (requestId !== null) {
        await db.execute(
          sql`update removal_requests set target_id = ${reportId}::uuid where id = ${requestId}::uuid`,
        );
      }
      const holdId = newId();
      await db.execute(
        sql`insert into record_holds (id, report_id, target_type, target_id, person_id, measure_id, target_key, placed_by)
            values (${holdId}::uuid, ${reportId}::uuid, ${targetType}, ${memberVote ? rcOne() : measureOne()}::uuid,
                    ${memberVote ? world.personAId : null}::uuid, ${measureOne()}::uuid, ${targetKey}, 'report')`,
      );
      return { reportId, requestId, holdId, targetKey };
    }

    function reportResolution(reportId: string, targetKey: string): Record<string, unknown> {
      return {
        source_key: reportId,
        report_id: reportId,
        target_key: targetKey,
        source_check: 'source_differs',
        official_value: { option: 'no' },
        result: 'fixed',
        checked_at: '2026-06-01T09:00:00.000Z',
      };
    }

    it('a repository resolution retires a record override and enqueues the export', async () => {
      await loaded(baseRecordsRows(world));
      const targetKey = voteKey(1, world.personA);
      const id = await insertOverride(targetKey);
      const { bundleId, result } = await load(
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
      );
      expect(result.status).toBe('loaded');
      expect(result.stats.overrides_retired).toBe(1);
      const override = await one<{
        status: string;
        retire_reason: string;
        retired_by_bundle_id: string;
      }>(
        sql`select status, retire_reason, retired_by_bundle_id from record_overrides where id = ${id}::uuid`,
      );
      expect(override).toEqual({
        status: 'retired',
        retire_reason: 'carried_by_bundle',
        retired_by_bundle_id: bundleId,
      });
      const jobs = await db.execute<{ name: string }>(sql`select name from pgboss.job`, 'objects');
      expect(jobs.map((job) => job.name)).toEqual(['record-overrides.export']);
    });

    it('a fixed resolution on a member vote upholds the report, releases its hold and decides its request', async () => {
      await loaded(baseRecordsRows(world));
      const { reportId, requestId, holdId, targetKey } = await insertReport('member_vote', true);
      const result = await loaded(
        withRecordsChange(world, (rows) => {
          rows.record_report_resolutions = [
            { part: '', row: reportResolution(reportId, targetKey) },
          ];
        }),
      );
      expect(result.stats.report_resolutions).toBe(1);
      expect(result.ignored.reportResolutions).toBe(0);
      const report = await one<{
        status: string;
        decided_by: string | null;
        source_check: string;
        source_official_value: unknown;
        resolution: string;
      }>(
        sql`select status, decided_by, source_check, source_official_value, resolution
            from record_reports where id = ${reportId}::uuid`,
      );
      expect(report).toEqual({
        status: 'upheld',
        decided_by: null,
        source_check: 'source_differs',
        source_official_value: { option: 'no' },
        resolution: 'fixed',
      });
      const hold = await one<{ status: string; release_reason: string }>(
        sql`select status, release_reason from record_holds where id = ${holdId}::uuid`,
      );
      expect(hold).toEqual({ status: 'released', release_reason: 'fixed' });
      const request = await one<{ status: string }>(
        sql`select status from removal_requests where id = ${requestId}::uuid`,
      );
      expect(request.status).toBe('upheld');
      const jobs = await db.execute<{ name: string; data: unknown }>(
        sql`select name, data from pgboss.job`,
        'objects',
      );
      expect(jobs).toEqual([
        { name: 'notify.email', data: { template: 'removal_outcome', requestId } },
      ]);
    });

    it('a fixed resolution on a measure label is ignored and counted', async () => {
      await loaded(baseRecordsRows(world));
      const { reportId, targetKey } = await insertReport('measure_label', false);
      const result = await loaded(
        withRecordsChange(world, (rows) => {
          rows.record_report_resolutions = [
            { part: '', row: { ...reportResolution(reportId, targetKey), official_value: null } },
          ];
        }),
      );
      expect(result.stats.report_resolutions).toBe(0);
      expect(result.ignored.reportResolutions).toBe(1);
      const report = await one<{ status: string; source_check: string | null }>(
        sql`select status, source_check from record_reports where id = ${reportId}::uuid`,
      );
      expect(report).toEqual({ status: 'open', source_check: null });
      const jobs = await one<{ n: number }>(sql`select count(*)::int as n from pgboss.job`);
      expect(jobs.n).toBe(0);
    });
  });

  it('orphaned holds are counted and kept', async () => {
    await loaded(baseRecordsRows(world));
    const holdId = newId();
    await db.execute(
      sql`insert into record_holds (id, target_type, target_id, person_id, measure_id, target_key, placed_by)
          values (${holdId}::uuid, 'member_vote', ${civicId('roll_calls', rollCallKeyOf(5))}::uuid,
                  ${world.personAId}::uuid, ${civicId('measures', measureKeyOf(5))}::uuid,
                  ${voteKey(5, world.personA)}, 'admin')`,
    );
    const result = await loaded(
      withRecordsChange(world, (rows) => {
        withoutRollCall(world, rows, 5);
      }),
      { approved: true },
    );
    expect(result.stats.holds_orphaned).toBe(1);
    const hold = await one<{ status: string }>(
      sql`select status from record_holds where id = ${holdId}::uuid`,
    );
    expect(hold.status).toBe('active');
  });

  it('a hold on a committee seat or an executive act no longer loaded counts as orphaned', async () => {
    await loaded(baseRecordsRows(world));
    const count = (): Promise<number> => db.transaction((tx) => countOrphanedRecordHolds(tx));
    const before = await count();
    await db.execute(
      sql`insert into record_holds (id, target_type, target_id, person_id, target_key, placed_by)
          values (${newId()}::uuid, 'committee_assignment', ${newId()}::uuid,
                  ${world.personAId}::uuid, ${`congress-committee:HSZZ|${world.personA}`}, 'admin'),
                 (${newId()}::uuid, 'executive_action', ${newId()}::uuid, null,
                  'exec:ZZ:governor:gone', 'admin')`,
    );
    expect(await count()).toBe(before + 2);
  });

  it('a failed assertion rolls everything back', async () => {
    await loaded(baseRecordsRows(world));
    const before = await snapshotRecords(db);
    const { bundleId, result } = await load(
      withRecordsChange(world, (rows) => {
        replaceRecordsRow(
          rows,
          'measure_labels',
          labelKeyOf(1, world.issueId, familyA()),
          (row) => ({
            ...row,
            status: 'tagged',
            audited_on: null,
          }),
        );
      }),
    );
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('records_gate_04');
    expect(result.stats.gates.find((gate) => gate.name === 'records_gate_04')?.detail).toBe(
      '2 rows',
    );
    expect(await snapshotRecords(db)).toEqual(before);
    expect(await stagedCount(db, bundleId)).toBe(0);
  });

  it('nothing is enqueued', async () => {
    await loaded(baseRecordsRows(world));
    const jobs = await one<{ n: number }>(sql`select count(*)::int as n from pgboss.job`);
    expect(jobs.n).toBe(0);
  });

  it("staging is the kind's own", async () => {
    const otherRecords = newId();
    const money = newId();
    const full = newId();
    await db.execute(
      sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
          values (${otherRecords}::uuid, 'records', 'record_bodies', '', 1, null, 'zz-house', '{}'::jsonb),
                 (${money}::uuid, 'money', 'money_scopes', '', 1, null, 'federal', '{}'::jsonb)`,
    );
    await db.execute(
      sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
          values (${full}::uuid, 'offices', 1, null, 'fixture-office', '{}'::jsonb)`,
    );
    await loaded(baseRecordsRows(world));
    expect(await stagedCount(db, otherRecords)).toBe(0);
    expect(await stagedCount(db, money)).toBe(1);
    const kept = await one<{ n: number }>(
      sql`select count(*)::int as n from staging.bundle_rows where bundle_id = ${full}::uuid`,
    );
    expect(kept.n).toBe(1);
    await db.execute(sql`delete from staging.bundle_rows where bundle_id = ${full}::uuid`);
    await db.execute(sql`delete from staging.money_records_rows where bundle_id = ${money}::uuid`);
  });

  it('a sample version loads through every gate', async () => {
    const result = await loaded(baseRecordsRows(world), {
      fixture: { version: 'sample-20261116T120000Z-records' },
    });
    expect(result.stats.gates.every((gate) => gate.passed)).toBe(true);
    expect(result.stats.gates).toHaveLength(20);
  });

  it('a local body keyed legistar:<client> loads beside the state chambers', async () => {
    const jurisdiction = await insertJurisdiction(db, { kind: 'city' });
    const local = bodyRow('legistar:fixture-city', {
      name: 'Fixture City Council',
      tier: 'local',
      office_type_ids: ['city-council'],
      jurisdiction_key: jurisdiction.sourceKey,
      legistar_client: 'fixture-city',
      stage: 'off',
      audit_status: 'none',
      audited_on: null,
      listed_on: null,
      directed_on: null,
      composition: null,
      motion_rules: null,
      motion_rules_version: null,
    });
    const rows = baseRecordsRows(world);
    rows.record_bodies = [...rows.record_bodies, { part: '', row: local }];
    await loaded(rows);
    const body = await one<{ tier: string; jurisdiction_id: string | null; stage: string }>(
      sql`select tier, jurisdiction_id, stage from record_bodies where source_key = 'legistar:fixture-city'`,
    );
    expect(body).toEqual({ tier: 'local', jurisdiction_id: jurisdiction.id, stage: 'off' });
    expect(await countRows('record_bodies')).toBe(3);
  });

  describe('person documents', () => {
    const ETHICS_KEY = 'doc:fixture-ethics:statement-1';
    const documents = (): DocumentEntries => [
      { part: '', row: ethicsDocumentRow(world.personA, 'statement-1') },
      { part: '', row: disclosureDocumentRow(world.personA, '10000001') },
      { part: '', row: disclosureDocumentRow(world.personB, '10000002') },
    ];
    const withDocuments = (entries: DocumentEntries): RecordsFixtureRows => ({
      ...baseRecordsRows(world),
      person_documents: entries,
    });
    const documentKeys = async (): Promise<string[]> =>
      (
        await db.execute<{ source_key: string }>(
          sql`select source_key from person_documents`,
          'objects',
        )
      )
        .map((row) => row.source_key)
        .sort();

    it('person documents load, replace and delete', async () => {
      const first = await loaded(withDocuments(documents()));
      expect(first.stats.counts.person_documents).toEqual({
        rows: 3,
        inserted: 3,
        updated: 0,
        retired: 0,
      });
      expect(first.stats.files?.['person_documents/']).toMatch(/^[0-9a-f]{64}$/);
      const ethics = await one<{
        id: string;
        person_id: string;
        family: string;
        kind: string;
        publisher: string;
        quote: string | null;
        published_on: string | null;
        filed_on: string | null;
        checked: boolean;
      }>(
        sql`select id, person_id::text, family, kind, publisher, quote, published_on::text,
                   filed_on::text, checked_at = '2026-06-01T10:00:00.000Z'::timestamptz as checked
            from person_documents where source_key = ${ETHICS_KEY}`,
      );
      expect(ethics).toEqual({
        id: civicId('person_documents', ETHICS_KEY),
        person_id: world.personAId,
        family: 'ethics',
        kind: 'committee_statement',
        publisher: 'fixture-ethics',
        quote: FIXTURE_DOCUMENT_QUOTE,
        published_on: '2026-05-01',
        filed_on: null,
        checked: true,
      });
      const filing = await one<{ person_id: string; quote: string | null; report_year: number }>(
        sql`select person_id::text, quote, report_year from person_documents
            where source_key = 'doc:fixture-ethics:10000002'`,
      );
      expect(filing).toEqual({ person_id: world.personBId, quote: null, report_year: 2025 });

      const again = await loaded(withDocuments(documents()));
      expect(again.stats.counts.person_documents).toEqual({
        rows: 3,
        inserted: 0,
        updated: 0,
        retired: 0,
      });

      const next = documents().slice(0, 2);
      next[1] = {
        part: '',
        row: disclosureDocumentRow(world.personA, '10000001', {
          kind: 'amendment',
          title: 'Fixture amendment',
        }),
      };
      const third = await loaded(withDocuments(next));
      expect(third.stats.counts.person_documents).toEqual({
        rows: 2,
        inserted: 0,
        updated: 1,
        retired: 1,
      });
      expect(await documentKeys()).toEqual(['doc:fixture-ethics:10000001', ETHICS_KEY]);
      const amended = await one<{ kind: string; title: string }>(
        sql`select kind, title from person_documents where source_key = 'doc:fixture-ethics:10000001'`,
      );
      expect(amended).toEqual({ kind: 'amendment', title: 'Fixture amendment' });

      const emptied = await loaded(withDocuments([]));
      expect(emptied.stats.counts.person_documents?.retired).toBe(2);
      expect(await countRows('person_documents')).toBe(0);
    });

    it("records_gate_11 refuses a document host outside its publisher's hosts", async () => {
      const elsewhere: [string, RecordsFixtureRows, RecordsFixtureOptions][] = [
        [
          'document_url',
          withDocuments([
            ...documents().slice(0, 2),
            {
              part: '',
              row: disclosureDocumentRow(world.personB, '10000002', {
                document_url: 'https://elsewhere.example.test/10000002.pdf',
              }),
            },
          ]),
          {},
        ],
        [
          'source_url',
          withDocuments([
            ...documents().slice(0, 2),
            {
              part: '',
              row: disclosureDocumentRow(world.personB, '10000002', {
                source_url: 'https://elsewhere.example.test/',
              }),
            },
          ]),
          {},
        ],
        [
          'a publisher with no hosts',
          withDocuments(documents()),
          { documentPublishers: { 'other-publisher': ['fixture.example.test'] } },
        ],
      ];
      for (const [name, rows, fixture] of elsewhere) {
        const { bundleId, result } = await load(rows, { fixture });
        expect(result.status, name).toBe('rejected');
        expect(firstFailedGate(result), name).toBe('records_gate_11');
        expect(await stagedCount(db, bundleId)).toBe(0);
      }
      const gate = (
        await load(withDocuments(documents()), {
          fixture: { documentPublishers: { 'fixture-ethics': ['elsewhere.example.test'] } },
        })
      ).result.stats.gates.find((entry) => entry.name === 'records_gate_11');
      expect(gate).toEqual({
        name: 'records_gate_11',
        passed: false,
        detail: '3 failing rows: person_documents:1, person_documents:2, person_documents:3',
      });
      expect(await countRows('person_documents')).toBe(0);
    });

    it('records_gate_11 refuses a quote not found in its listed text', async () => {
      const cases: [string, DocumentEntries][] = [
        [
          'a quote the text does not hold',
          [
            {
              part: '',
              row: ethicsDocumentRow(world.personA, 'statement-1', {
                quote: 'The committee found that Fixture Member One broke a fixture rule.',
              }),
            },
          ],
        ],
        [
          'a text the manifest does not list',
          [
            {
              part: '',
              row: ethicsDocumentRow(world.personA, 'statement-1', {
                quote_text_sha256: 'b'.repeat(64),
              }),
            },
          ],
        ],
      ];
      for (const [name, entries] of cases) {
        const { result } = await load(withDocuments(entries));
        expect(result.status, name).toBe('rejected');
        expect(firstFailedGate(result), name).toBe('records_gate_11');
      }
      // A listed text whose bytes are not the ones its hash names, the quote still in them.
      const { result } = await loadRecordsFixture(
        db,
        dir,
        {
          rows: withDocuments(documents()),
          options: { version: nextVersion() },
          edit: (fx) => {
            const path = fx.manifest.document_texts?.[0]?.path ?? '';
            const files = new Map(fx.files);
            files.set(
              path,
              new Uint8Array(Buffer.from(`${FIXTURE_DOCUMENT_TEXT}Changed.\n`, 'utf8')),
            );
            return { ...fx, files };
          },
        },
        { enqueue },
      );
      expect(result.status).toBe('rejected');
      expect(result.stats.gates.find((entry) => entry.name === 'records_gate_11')?.detail).toBe(
        '1 failing rows: person_documents:1',
      );
      expect(await countRows('person_documents')).toBe(0);
    });

    it('a records bundle of the previous revision loads and leaves the table untouched', async () => {
      await loaded(withDocuments(documents()));
      const before = await documentKeys();
      const older = await loaded(baseRecordsRows(world), { fixture: { schemaRevision: 15 } });
      expect(older.stats.counts.person_documents).toEqual({
        rows: 0,
        inserted: 0,
        updated: 0,
        retired: 0,
      });
      expect(older.stats.gates.find((entry) => entry.name === 'records_gate_11')?.passed).toBe(
        true,
      );
      expect(before).toHaveLength(3);
      expect(await documentKeys()).toEqual(before);
    });

    it('a person_documents file without its publishers or texts is refused', async () => {
      for (const field of ['document_publishers', 'document_texts'] as const) {
        const { result } = await loadRecordsFixture(
          db,
          dir,
          {
            rows: withDocuments(documents()),
            options: { version: nextVersion() },
            edit: (fx) => {
              const {
                document_publishers: publishers,
                document_texts: texts,
                ...rest
              } = fx.manifest;
              const kept =
                field === 'document_publishers'
                  ? texts === undefined
                    ? {}
                    : { document_texts: texts }
                  : publishers === undefined
                    ? {}
                    : { document_publishers: publishers };
              return { ...fx, manifest: { ...rest, ...kept } };
            },
          },
          { enqueue },
        );
        expect(result.status, field).toBe('rejected');
        expect(
          result.stats.gates.find((entry) => !entry.passed),
          field,
        ).toEqual({
          name: 'schema_valid',
          passed: false,
          detail: `manifest ${field}`,
        });
      }
    });

    it('a document of a pending filing key is skipped and counted', async () => {
      const personKey = 'filing:ZZ|fixture-src|2026-11-03|fixture office|Fixture Person';
      const result = await loaded(
        withDocuments([
          ...documents(),
          {
            part: '',
            row: disclosureDocumentRow(personKey, '10000003', { kind: 'candidate_report' }),
          },
        ]),
      );
      expect(result.stats.pending_filings).toBe(1);
      expect(await documentKeys()).toHaveLength(3);
    });

    it("a document's hold is orphaned when the document is gone, and kept", async () => {
      await loaded(withDocuments(documents()));
      const holdId = newId();
      await db.execute(
        sql`insert into record_holds (id, target_type, target_id, person_id, target_key, placed_by)
            values (${holdId}::uuid, 'person_document', ${civicId('person_documents', ETHICS_KEY)}::uuid,
                    ${world.personAId}::uuid, ${ETHICS_KEY}, 'admin')`,
      );
      expect((await loaded(withDocuments(documents()))).stats.holds_orphaned).toBe(0);
      const gone = await loaded(withDocuments(documents().slice(1)));
      expect(gone.stats.holds_orphaned).toBe(1);
      const hold = await one<{ status: string }>(
        sql`select status from record_holds where id = ${holdId}::uuid`,
      );
      expect(hold.status).toBe('active');
    });
  });
});

// D-942 O-Q: a roll call read from a body's published minutes carries its vote sentence.
describe('roll calls read from minutes', () => {
  const QUOTE =
    'On the motion to adopt the fixture ordinance, Fixture Member 1 and Fixture Member 2 voted aye.';

  type Source = { source_key: string; read_from: string; source_quote: string | null };
  const sourcesOf = async (): Promise<Source[]> =>
    db.execute<Source>(
      sql`select source_key, read_from, source_quote from roll_calls order by source_key`,
      'objects',
    );
  const withMinutesRow = (fields: Record<string, unknown>): RecordsFixtureRows =>
    withRecordsChange(world, (rows) => {
      replaceRecordsRow(rows, 'roll_calls', rollCallKeyOf(1), (row) => ({ ...row, ...fields }));
    });

  it('a minutes roll call loads with its quote', async () => {
    const first = await loaded(withMinutesRow({ read_from: 'minutes', source_quote: QUOTE }));
    expect(first.stats.counts.roll_calls?.inserted).toBe(5);
    const sources = await sourcesOf();
    expect(sources).toHaveLength(5);
    for (const row of sources) {
      expect(row).toEqual(
        row.source_key === rollCallKeyOf(1)
          ? { source_key: rollCallKeyOf(1), read_from: 'minutes', source_quote: QUOTE }
          : { source_key: row.source_key, read_from: 'structured', source_quote: null },
      );
    }
    // The same content again writes nothing; a changed quote is an update of that one row.
    const again = await loaded(withMinutesRow({ read_from: 'minutes', source_quote: QUOTE }));
    expect(again.stats.counts.roll_calls?.updated ?? 0).toBe(0);
    const changed = `${QUOTE} The motion carried.`;
    const third = await loaded(withMinutesRow({ read_from: 'minutes', source_quote: changed }));
    expect(third.stats.counts.roll_calls?.updated).toBe(1);
    const row = await one<{ source_quote: string }>(
      sql`select source_quote from roll_calls where source_key = ${rollCallKeyOf(1)}`,
    );
    expect(row.source_quote).toBe(changed);
  });

  it('a bundle of the previous revision loads with read_from structured', async () => {
    const rows = baseRecordsRows(world);
    for (const entry of rows.roll_calls) {
      expect('read_from' in entry.row || 'source_quote' in entry.row).toBe(false);
    }
    await loaded(rows, { fixture: { schemaRevision: ROLL_CALL_SOURCE_REVISION - 1 } });
    const sources = await sourcesOf();
    expect(sources).toHaveLength(5);
    for (const row of sources) {
      expect(row).toMatchObject({ read_from: 'structured', source_quote: null });
    }
  });

  it('the gate refuses a minutes row with no quote', async () => {
    const refused: [string, Record<string, unknown>][] = [
      ['a minutes row with no quote', { read_from: 'minutes', source_quote: null }],
      ['a minutes row without the field', { read_from: 'minutes' }],
      ['a minutes row of 19 characters', { read_from: 'minutes', source_quote: 'x'.repeat(19) }],
      [
        'a minutes row of 1,201 characters',
        { read_from: 'minutes', source_quote: 'x'.repeat(1201) },
      ],
      ['a structured row with a quote', { read_from: 'structured', source_quote: QUOTE }],
      ['a quote with no read_from', { source_quote: QUOTE }],
      ['another source', { read_from: 'agenda', source_quote: QUOTE }],
    ];
    for (const [name, fields] of refused) {
      const { bundleId, result } = await load(withMinutesRow(fields));
      expect(result.status, name).toBe('rejected');
      expect(firstFailedGate(result), name).toBe('schema_valid');
      expect(await stagedCount(db, bundleId), name).toBe(0);
    }
    expect(await countRows('roll_calls')).toBe(0);
  });

  it('the database refuses a minutes roll call with no quote', async () => {
    await loaded(baseRecordsRows(world));
    const key = rollCallKeyOf(1);
    const refusedBy = async (statement: ReturnType<typeof sql>): Promise<unknown> => {
      try {
        await db.execute(statement);
      } catch (caught: unknown) {
        let current: unknown = caught;
        while (typeof current === 'object' && current !== null && !('constraint' in current)) {
          current = 'cause' in current ? current.cause : null;
        }
        return typeof current === 'object' && current !== null && 'constraint' in current
          ? current.constraint
          : null;
      }
      return 'accepted';
    };
    expect(
      await refusedBy(sql`update roll_calls set read_from = 'minutes' where source_key = ${key}`),
    ).toBe('roll_calls_source_quote_check');
    expect(
      await refusedBy(sql`update roll_calls set source_quote = ${QUOTE} where source_key = ${key}`),
    ).toBe('roll_calls_source_quote_check');
    expect(
      await refusedBy(sql`update roll_calls set read_from = 'agenda' where source_key = ${key}`),
    ).toBe('roll_calls_read_from_check');
    expect(
      await refusedBy(
        sql`update roll_calls set read_from = 'minutes', source_quote = ${'x'.repeat(19)}
            where source_key = ${key}`,
      ),
    ).toBe('roll_calls_source_quote_check');
    await db.execute(
      sql`update roll_calls set read_from = 'minutes', source_quote = ${QUOTE} where source_key = ${key}`,
    );
    const row = await one<{ read_from: string }>(
      sql`select read_from from roll_calls where source_key = ${key}`,
    );
    expect(row.read_from).toBe('minutes');
  });
});

// D-1138: whether the record names who voted how, or the vote is worked out from its result.
describe('the basis of a vote', () => {
  const VOTE = () => memberVoteKey({ rollCallKey: rollCallKeyOf(5), personKey: world.personA });
  const withBasis = (rollCall: string, vote: string): RecordsFixtureRows =>
    withRecordsChange(world, (rows) => {
      replaceRecordsRow(rows, 'roll_calls', rollCallKeyOf(5), (row) => ({
        ...row,
        vote_basis: rollCall,
      }));
      replaceRecordsRow(rows, 'member_votes', VOTE(), (row) => ({ ...row, vote_basis: vote }));
    });
  const basesOf = async (): Promise<{ rolls: unknown[]; votes: unknown[] }> => ({
    rolls: await db.execute(
      sql`select source_key, vote_basis from roll_calls where vote_basis is not null`,
      'objects',
    ),
    votes: await db.execute(
      sql`select mv.person_id, mv.vote_basis from member_votes mv where mv.vote_basis is not null`,
      'objects',
    ),
  });

  it('is stored as sent, and a changed one is an update of that row', async () => {
    await loaded(baseRecordsRows(world));
    expect(await basesOf()).toEqual({ rolls: [], votes: [] });
    const marked = await loaded(withBasis('named', 'named'));
    expect(marked.stats.counts.roll_calls?.updated).toBe(1);
    expect(marked.stats.counts.member_votes?.updated).toBe(1);
    expect(await basesOf()).toEqual({
      rolls: [{ source_key: rollCallKeyOf(5), vote_basis: 'named' }],
      votes: [{ person_id: world.personAId, vote_basis: 'named' }],
    });
    // The rows of an earlier revision have no basis: none is kept from before.
    await loaded(baseRecordsRows(world), {
      fixture: { schemaRevision: VOTE_BASIS_REVISION - 1 },
    });
    expect(await basesOf()).toEqual({ rolls: [], votes: [] });
  });

  it('another word is refused before anything is loaded', async () => {
    const { result } = await load(withBasis('guessed', 'named'));
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('schema_valid');
  });
});

describe('position summaries', () => {
  type StoredSummary = { source_key: string; input_hash: string; tier: number; sentences: unknown };

  async function summaries(): Promise<StoredSummary[]> {
    return db.execute<StoredSummary>(
      sql`select source_key, input_hash, tier, sentences from position_summaries order by source_key`,
      'objects',
    );
  }

  async function seatPersonA(): Promise<void> {
    const office = await insertOffice(db, { officeTypeId: 'state-house' });
    await insertOfficeholder(db, { personId: world.personAId, officeId: office.id });
  }

  const voteA = (n: number): string =>
    memberVoteKey({ rollCallKey: rollCallKeyOf(n), personKey: world.personA });

  function withSummary(text: string, cites: readonly string[], hash = 1): RecordsFixtureRows {
    return withRecordsChange(world, (rows) => {
      rows.position_summaries = [
        {
          part: '',
          row: summaryRow(world.personA, world.issueId, [{ text, cites }], {
            input_hash: summaryHashOf(hash),
          }),
        },
      ];
    });
  }

  function loadVoteSummary(): Promise<RecordsLoadResult> {
    return loaded(withSummary('Voted yes on the fixture measure.', [voteA(1)]));
  }

  function loadSponsoredSummary(sponsor: string): Promise<RecordsLoadResult> {
    return loaded(
      withSummary('Sponsored the fixture measure and voted yes on it.', [sponsor, voteA(1)], 2),
    );
  }

  it('inserts a summary, skips unchanged content and updates a changed hash in place', async () => {
    await seatPersonA();
    const first = await loadVoteSummary();
    expect(first.stats.counts.position_summaries).toEqual({
      rows: 1,
      inserted: 1,
      updated: 0,
      retired: 0,
    });
    expect(await summaries()).toEqual([
      {
        source_key: `${world.personA}|${world.issueId}`,
        input_hash: summaryHashOf(1),
        tier: 2,
        sentences: [{ text: 'Voted yes on the fixture measure.', cites: [voteA(1)] }],
      },
    ]);
    const row = await db.execute<{ id: string; person_id: string }>(
      sql`select id, person_id from position_summaries`,
      'objects',
    );
    expect(row[0]).toEqual({
      id: civicId('position_summaries', `${world.personA}|${world.issueId}`),
      person_id: world.personAId,
    });

    // The same content again writes nothing; a new hash replaces the row in place.
    const same = await loadVoteSummary();
    expect(same.stats.counts.position_summaries).toMatchObject({ inserted: 0, updated: 0 });
    const sponsor = measureSponsorKey({ measureKey: measureKeyOf(1), personKey: world.personA });
    const next = await loadSponsoredSummary(sponsor);
    expect(next.stats.counts.position_summaries).toMatchObject({ inserted: 0, updated: 1 });
    expect((await summaries()).map((stored) => [stored.input_hash, stored.sentences])).toEqual([
      [
        summaryHashOf(2),
        [
          {
            text: 'Sponsored the fixture measure and voted yes on it.',
            cites: [sponsor, voteA(1)],
          },
        ],
      ],
    ]);
  });

  it('retires a summary on an empty file and reinserts it when the pair returns', async () => {
    await seatPersonA();
    await loadSponsoredSummary(
      measureSponsorKey({ measureKey: measureKeyOf(1), personKey: world.personA }),
    );
    const empty = await loaded(
      withRecordsChange(world, (rows) => {
        rows.position_summaries = [];
      }),
    );
    expect(empty.stats.counts.position_summaries).toMatchObject({ rows: 0, retired: 1 });
    expect(await summaries()).toEqual([]);
    const restored = await loadVoteSummary();
    expect(restored.stats.counts.position_summaries).toMatchObject({ inserted: 1, updated: 0 });
    expect(await summaries()).toHaveLength(1);
  });

  it('retires a loaded summary when the next bundle omits the file', async () => {
    await seatPersonA();
    await loadVoteSummary();
    expect(await summaries()).toHaveLength(1);
    const without = await loaded(baseRecordsRows(world));
    expect(without.stats.counts.position_summaries).toMatchObject({ retired: 1 });
    expect(await summaries()).toEqual([]);
  });

  it('a summary of a pending filing key is skipped and counted', async () => {
    await seatPersonA();
    const pendingKey = 'filing:ZZ|fixture|2026-11-03|fixture office|Fixture Pending';
    const rows = withRecordsChange(world, (r) => {
      r.position_summaries = [
        {
          part: '',
          row: summaryRow(pendingKey, world.issueId, [
            {
              text: 'Voted yes on the fixture measure.',
              cites: [`${rollCallKeyOf(1)}|${pendingKey}`],
            },
          ]),
        },
      ];
    });
    const result = await loaded(rows);
    expect(result.stats.pending_filings).toBe(1);
    expect(await summaries()).toEqual([]);
  });

  it('a person deleted removes the summary', async () => {
    await seatPersonA();
    await loaded(withSummary('Voted yes on the fixture measure.', [voteA(1)]));
    expect(await summaries()).toHaveLength(1);
    const id = world.personAId;
    for (const table of [
      'position_claims',
      'member_votes',
      'measure_sponsors',
      'person_quotes',
      'record_body_members',
      'officeholders',
    ]) {
      await db.execute(sql`delete from ${sql.identifier(table)} where person_id = ${id}::uuid`);
    }
    await db.execute(sql`delete from people where id = ${id}::uuid`);
    expect(await summaries()).toEqual([]);
  });
});

describe('new roll calls', () => {
  // RECORDS_LOAD_NOW is 2026-06-01T12:00Z, 2026-06-01 in the fixture state's fallback zone, so a
  // roll call dated 2026-05-30 or later is new and one dated 2026-05-29 is not.
  const TODAY = '2026-06-01';

  /** The base rows with a roll call in zz-house on each new measure 7, 8, ..., dated as given. */
  function withRollCallsOn(dates: readonly string[]): RecordsFixtureRows {
    return withRecordsChange(world, (rows) => {
      const family = familyOf(world.issueId);
      dates.forEach((date, i) => {
        const n = BASE_MEASURES + 1 + i;
        rows.measures.push({ part: FIXTURE_MEASURE_PART, row: measureRow(n) });
        rows.measure_versions.push({ part: FIXTURE_MEASURE_PART, row: versionRow(n) });
        rows.measure_labels.push({
          part: FIXTURE_MEASURE_PART,
          row: labelRow(n, world.issueId, family),
        });
        rows.roll_calls.push({ part: FIXTURE_HOUSE, row: rollCallRow(n, { vote_date: date }) });
        rows.member_votes.push({
          part: FIXTURE_HOUSE,
          row: memberVoteRow(n, world.personA, 'yes'),
        });
      });
    });
  }

  const rollCallId = (n: number): string => civicId('roll_calls', rollCallKeyOf(n));

  async function noticeJobs(): Promise<{ data: unknown; delay: number }[]> {
    return db.execute<{ data: unknown; delay: number }>(
      sql`select data, round(extract(epoch from (start_after - created_on)))::int as delay
          from pgboss.job where name = 'notify.event' order by created_on, id`,
      'objects',
    );
  }

  async function newRollCallsOf(bundleId: string) {
    const row = await one<{ stats: unknown }>(
      sql`select stats from data_bundles where id = ${bundleId}::uuid`,
    );
    return KindBundleStatsSchema.parse(row.stats).new_roll_calls;
  }

  it('a load adding three roll calls of today enqueues one new_votes for their body', async () => {
    await loaded(baseRecordsRows(world));
    const { bundleId, result } = await load(withRollCallsOn([TODAY, TODAY, TODAY]));
    expect(firstFailedGate(result)).toBeNull();
    expect(result.status).toBe('loaded');
    const expected = [rollCallId(7), rollCallId(8), rollCallId(9)].sort();
    expect([...(result.stats.new_roll_calls?.[FIXTURE_HOUSE] ?? [])].sort()).toEqual(expected);
    const stored = await newRollCallsOf(bundleId);
    expect([...(stored?.[FIXTURE_HOUSE] ?? [])].sort()).toEqual(expected);
    expect(await noticeJobs()).toEqual([
      { data: { event: 'new_votes', bundleId, bodyKey: FIXTURE_HOUSE }, delay: 1800 },
    ]);
  });

  it("a body's first load enqueues nothing", async () => {
    const { bundleId } = await load(withRollCallsOn([TODAY, TODAY, TODAY]));
    expect(await newRollCallsOf(bundleId)).toEqual({ [FIXTURE_HOUSE]: [], [FIXTURE_SENATE]: [] });
    expect(await noticeJobs()).toEqual([]);
  });

  it('a roll call of last month enqueues nothing', async () => {
    await loaded(baseRecordsRows(world));
    const { bundleId } = await load(withRollCallsOn(['2026-05-01']));
    expect(await newRollCallsOf(bundleId)).toEqual({ [FIXTURE_HOUSE]: [] });
    expect(await noticeJobs()).toEqual([]);
  });

  it('two days back is the earliest vote date that is news', async () => {
    await loaded(baseRecordsRows(world));
    const { bundleId } = await load(withRollCallsOn(['2026-05-29', '2026-05-30']));
    expect(await newRollCallsOf(bundleId)).toEqual({ [FIXTURE_HOUSE]: [rollCallId(8)] });
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a roll call already loaded is not news again', async () => {
    await loaded(baseRecordsRows(world));
    await loaded(withRollCallsOn([TODAY]));
    const again = withRollCallsOn([TODAY]);
    replaceRecordsRow(again, 'roll_calls', rollCallKeyOf(BASE_MEASURES + 1), (row) => ({
      ...row,
      yes_count: 61,
    }));
    const { bundleId } = await load(again);
    expect(await newRollCallsOf(bundleId)).toEqual({ [FIXTURE_HOUSE]: [] });
    expect(await noticeJobs()).toHaveLength(1);
  });

  /** Loads the same bundle again under its own row, as an admin's reload does. */
  async function reload(
    rows: RecordsFixtureRows,
    version: string,
    bundleId: string,
    now: Date,
    run: { approved: boolean; ends: 'loaded' | 'held' } = { approved: false, ends: 'loaded' },
  ) {
    await db.execute(sql`update data_bundles set status = 'loading' where id = ${bundleId}::uuid`);
    const path = await writeRecordsFixture(buildRecordsFixture(rows, { version }), dir);
    const result = await loadRecordsBundle(db, diskReader(path), path, {
      bundleId,
      approved: run.approved,
      now,
      enqueue,
    });
    expect(result.status).toBe(run.ends);
  }

  it('a bundle loaded again within 7 days keeps its roll calls for the notice still waiting', async () => {
    await loaded(baseRecordsRows(world));
    const version = '20260601T113000Z-records';
    const { bundleId } = await load(withRollCallsOn([TODAY]), { fixture: { version } });
    const later = new Date(RECORDS_LOAD_NOW.getTime() + (7 * 24 * 60 + 30) * 60 * 1000);
    await reload(withRollCallsOn([TODAY]), version, bundleId, later);
    expect(await newRollCallsOf(bundleId)).toEqual({ [FIXTURE_HOUSE]: [rollCallId(7)] });
    // The notice of the first load is the only one.
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a bundle held when it is loaded again keeps its roll calls until it is approved', async () => {
    await loaded(baseRecordsRows(world));
    const version = '20260601T113000Z-records';
    const { bundleId } = await load(withRollCallsOn([TODAY]), { fixture: { version } });
    // Another bundle's roll calls of the body, so this one's fewer are held (records_gate_10).
    await db.execute(
      sql`insert into roll_calls
          select (jsonb_populate_record(r, jsonb_build_object(
                    'id', gen_random_uuid(), 'source_key', replace(r.source_key, '/0000', '/1000'),
                    'roll_number', r.roll_number || '9'))).*
          from roll_calls r join record_bodies b on b.id = r.body_id
          where b.source_key = ${FIXTURE_HOUSE}`,
    );
    const hours = (n: number) => new Date(RECORDS_LOAD_NOW.getTime() + n * 60 * 60 * 1000);
    const held = { approved: false, ends: 'held' } as const;
    await reload(withRollCallsOn([TODAY]), version, bundleId, hours(1), held);
    expect(await newRollCallsOf(bundleId)).toEqual({ [FIXTURE_HOUSE]: [rollCallId(7)] });
    const approved = { approved: true, ends: 'loaded' } as const;
    await reload(withRollCallsOn([TODAY]), version, bundleId, hours(30), approved);
    expect(await newRollCallsOf(bundleId)).toEqual({ [FIXTURE_HOUSE]: [rollCallId(7)] });
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a bundle loaded again later than that starts with no roll calls', async () => {
    await loaded(baseRecordsRows(world));
    const version = '20260601T113000Z-records';
    const { bundleId } = await load(withRollCallsOn([TODAY]), { fixture: { version } });
    const later = new Date(RECORDS_LOAD_NOW.getTime() + (7 * 24 * 60 + 31) * 60 * 1000);
    await reload(withRollCallsOn([TODAY]), version, bundleId, later);
    expect(Object.values((await newRollCallsOf(bundleId)) ?? {}).flat()).toEqual([]);
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a rejected load enqueues nothing', async () => {
    await loaded(baseRecordsRows(world));
    const before = await snapshotRecords(db);
    const rows = withRollCallsOn([TODAY, TODAY, TODAY]);
    replaceRecordsRow(rows, 'measure_labels', labelKeyOf(1, world.issueId, familyA()), (row) => ({
      ...row,
      status: 'tagged',
      audited_on: null,
    }));
    const { bundleId, result } = await load(rows);
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('records_gate_04');
    expect(await newRollCallsOf(bundleId)).toBeUndefined();
    expect(await snapshotRecords(db)).toEqual(before);
    expect(await noticeJobs()).toEqual([]);
  });
});
