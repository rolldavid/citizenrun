import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GIFT_FIGURES_REVISION, ISSUE_IDS, civicId, newId } from '@citizenrun/shared';
import { KindBundleStatsSchema } from '@citizenrun/shared/kinds';
import type { CivicTable } from '@citizenrun/shared';
import { entitySpellingKey, labelChangeKey, topicLinkKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue, EnqueueOptions } from '../queue/enqueue.ts';
import {
  MONEY_GATE_CASES,
  fixtureEnqueue,
  getTestDb,
  insertCandidacy,
  insertCandidacyFiling,
  insertElection,
  insertPerson,
  insertRecordOverride,
} from '../testing/index.ts';
import {
  FIXTURE_CAMPAIGN,
  FIXTURE_CONDUIT,
  FIXTURE_GIVER,
  FIXTURE_GROUP,
  FIXTURE_LOCAL_SCOPE,
  FIXTURE_MONEY_CREATED_AT,
  FIXTURE_STATE,
  FIXTURE_STATE_CYCLE,
  TOTALS_AGREE,
  baseMoneyRows,
  buildMoneyFixture,
  campaignLink,
  comparisonRow,
  directReceipt,
  earmarkedReceipt,
  personCycle,
  stateMoneyRows,
  stateOptions,
  topicBundle,
  totalsCheckRows,
  withChange,
  writeMoneyFixture,
} from './__fixtures__/money/build.ts';
import type { MoneyFixtureOptions, MoneyFixtureRows } from './__fixtures__/money/build.ts';
import {
  FIXTURE_ELECTION_DATE,
  MONEY_LOAD_NOW,
  firstFailedGate,
  insertLoadingMoneyBundle,
  insertMoneyWorld,
  loadMoneyFixture,
  snapshotMoney,
  stagedCount,
} from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld } from './__fixtures__/money/world.ts';
import { loadMoneyBundle } from './load-money.ts';
import type { MoneyLoadResult } from './load-money.ts';
import { MoneyGateTimeoutError, withGateLimit } from './money-gate-sets.ts';
import { diskReader } from './reader.ts';

// PIPE-money-loader: loadMoneyBundle on fixture bundles from disk.

const fec = (id: string): string => `fec:${id}`;
const DIRECT_2026 = String(
  directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2026, 90000001).source_key,
);
const DIRECT_2024 = String(
  directReceipt(FIXTURE_GIVER, FIXTURE_CAMPAIGN, 2024, 90000002).source_key,
);

/** The tables a money bundle loads by civic id. */
const CIVIC_TABLES = [
  'entity_groups',
  'donor_entities',
  'entity_links',
  'money_scopes',
  'money_filers',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
  'label_changes',
] as const satisfies readonly CivicTable[];

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;
let second = 0;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-load-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function nextVersion(): string {
  second += 1;
  return `20260601T1100${String(second % 60).padStart(2, '0')}Z-money`;
}

async function load(
  rows: MoneyFixtureRows,
  options: { approved?: boolean; fixture?: MoneyFixtureOptions } = {},
): Promise<{ bundleId: string; result: MoneyLoadResult }> {
  return loadMoneyFixture(
    db,
    dir,
    { rows, options: { version: nextVersion(), ...options.fixture } },
    { enqueue, approved: options.approved ?? false },
  );
}

async function loaded(
  rows: MoneyFixtureRows,
  options: { approved?: boolean; fixture?: MoneyFixtureOptions } = {},
): Promise<MoneyLoadResult> {
  const { result } = await load(rows, options);
  expect(firstFailedGate(result)).toBeNull();
  expect(result.status).toBe('loaded');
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

describe('loadMoneyBundle', () => {
  it('loads every table', async () => {
    const rows = baseMoneyRows(world);
    const { bundleId, result } = await load(rows);
    expect(result.status).toBe('loaded');
    for (const table of [...CIVIC_TABLES, 'donor_entity_names', 'money_filings'] as const) {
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
        expect(row.id).toBe(civicId(table, row.source_key));
      }
    }
    const bundle = await one<{ status: string; stats: unknown; loaded_at: Date | null }>(
      sql`select status, stats, loaded_at from data_bundles where id = ${bundleId}::uuid`,
    );
    expect(bundle.status).toBe('loaded');
    expect(bundle.loaded_at).not.toBeNull();
    const stats = KindBundleStatsSchema.parse(bundle.stats);
    expect(Object.keys(stats.files ?? {})).toHaveLength(14);
    expect(stats.files?.['donor_entities/']).toMatch(/^[0-9a-f]{64}$/);
    expect([...(stats.parts_loaded ?? [])].sort()).toEqual(Object.keys(stats.files ?? {}).sort());
    expect(stats.pending_filings).toBe(0);
    expect(stats.holds).toEqual([]);
    expect(stats.datasets['fec-cm']).toEqual({
      edition: '2026-05-31',
      downloaded_on: '2026-06-01',
    });
    expect(await stagedCount(db, bundleId)).toBe(0);
    const person = await one<{
      person_id: string;
      office_id: string | null;
      election_id: string | null;
    }>(sql`select person_id, office_id, election_id from money_person_cycles where cycle = 2026`);
    expect(person).toEqual({
      person_id: world.personAId,
      office_id: world.officeId,
      election_id: world.electionId,
    });
  });

  it('the same content twice changes nothing', async () => {
    await loaded(baseMoneyRows(world));
    const before = await snapshotMoney(db);
    const again = await loaded(baseMoneyRows(world));
    for (const [table, count] of Object.entries(again.stats.counts)) {
      expect(count.inserted, table).toBe(0);
      expect(count.updated, table).toBe(0);
      expect(count.retired, table).toBe(0);
    }
    expect(await snapshotMoney(db)).toEqual(before);
  });

  it('missing rows are deleted, entities and groups retired', async () => {
    await loaded(baseMoneyRows(world));
    const without = withChange(world, (rows) => {
      rows.entity_links = [];
      rows.money_receipts = rows.money_receipts.filter((row) => row.source_key !== DIRECT_2024);
      rows.entity_groups = [];
      rows.donor_entities = rows.donor_entities.map((row) => ({ ...row, group_key: null }));
    });
    // The 2024 row is a whole closed cycle gone, which money_gate_14 holds; the admin approved it.
    const second = await loaded(without, { approved: true });
    expect(await countRows('entity_links')).toBe(0);
    expect(
      (
        await one<{ n: number }>(
          sql`select count(*)::int as n from money_receipts where cycle = 2024`,
        )
      ).n,
    ).toBe(0);
    const group = await one<{ retired_at: Date | null }>(
      sql`select retired_at from entity_groups where source_key = ${FIXTURE_GROUP}`,
    );
    expect(group.retired_at).not.toBeNull();
    expect(second.stats.counts.entity_groups?.retired).toBe(1);
    expect(second.stats.counts.entity_links?.retired).toBe(1);
    expect(second.stats.counts.money_receipts?.retired).toBe(1);
    await loaded(
      withChange(world, (rows) => {
        rows.money_receipts = rows.money_receipts.filter((row) => row.source_key !== DIRECT_2024);
      }),
    );
    const back = await one<{ retired_at: Date | null }>(
      sql`select retired_at from entity_groups where source_key = ${FIXTURE_GROUP}`,
    );
    expect(back.retired_at).toBeNull();
  });

  it('donor names follow their entity', async () => {
    await loaded(baseMoneyRows(world));
    await loaded(
      withChange(world, (rows) => {
        rows.donor_entity_names = rows.donor_entity_names
          .filter((row) => row.entity_key !== fec(FIXTURE_CONDUIT))
          .concat({
            source_key: entitySpellingKey(fec(FIXTURE_GIVER), 'FIXTURE PAC 1'),
            entity_key: fec(FIXTURE_GIVER),
            spelling: 'FIXTURE PAC 1',
            source: 'fec_master',
          });
      }),
    );
    const names = await db.execute<{ spelling: string }>(
      sql`select n.spelling from donor_entity_names n order by n.spelling`,
      'objects',
    );
    expect(names.map((row) => row.spelling)).toEqual(['FIXTURE PAC 1', 'FIXTURE PAC ONE']);
  });

  it('pending filing keys are skipped and counted', async () => {
    const filingKey = `ZZ|fixture-src|${FIXTURE_ELECTION_DATE}|fixture office|Fixture Person`;
    const personKey = `filing:${filingKey}`;
    const rows = withChange(world, (r) => {
      r.finance_filer_links.push(campaignLink(personKey, 'C99999830', 2026));
      r.money_person_cycles.push(personCycle(personKey, 2026, { linked_committees: [] }));
      r.money_receipts.push(directReceipt(FIXTURE_GIVER, 'C99999830', 2026, 90000001));
    });
    const first = await loaded(rows);
    expect(first.stats.pending_filings).toBe(3);
    expect(await countRows('finance_filer_links')).toBe(3);
    expect(await countRows('money_person_cycles')).toBe(2);
    expect(await countRows('money_receipts')).toBe(3);

    const filing = await insertCandidacyFiling(db, { filingKey });
    const candidacy = await one<{ person_id: string }>(
      sql`select person_id from candidacies where id = ${filing.candidacyId}::uuid`,
    );
    const second = await loaded(rows);
    expect(second.stats.pending_filings).toBe(0);
    expect(await countRows('finance_filer_links')).toBe(4);
    expect(await countRows('money_receipts')).toBe(4);
    const cycle = await one<{ person_id: string }>(
      sql`select person_id from money_person_cycles where source_key like 'filing:%'`,
    );
    expect(cycle.person_id).toBe(candidacy.person_id);
  });

  it('a comparison that counts a campaign of a pending filing waits with it, and no other', async () => {
    const filingKey = `ZZ|fixture-src|${FIXTURE_ELECTION_DATE}|fixture office|Fixture Person`;
    const direct = (cycle: number, campaigns: number) =>
      comparisonRow(fec(FIXTURE_GIVER), cycle, 'direct', 'house', { campaigns_count: campaigns });
    const rows = (...comparisons: Record<string, unknown>[]) =>
      withChange(world, (r) => {
        const personKey = `filing:${filingKey}`;
        r.finance_filer_links.push(campaignLink(personKey, 'C99999830', 2026));
        r.money_person_cycles.push(personCycle(personKey, 2026, { linked_committees: [] }));
        r.money_receipts.push(directReceipt(FIXTURE_GIVER, 'C99999830', 2026, 90000001));
        r.money_comparisons.push(...comparisons);
      });
    const counts = async (): Promise<number[]> =>
      (
        await db.execute<{ n: number }>(
          sql`select campaigns_count as n from money_comparisons
              where channel = 'direct' order by cycle`,
          'objects',
        )
      ).map(({ n }) => n);
    await loaded(withChange(world, (r) => r.money_comparisons.push(direct(2026, 1))));
    expect(await counts()).toEqual([1]);

    // The campaign of 2026 is counted and is not known yet: no count of before stays either.
    const waiting = await loaded(rows(direct(2024, 1), direct(2026, 2)));
    expect(waiting.stats.pending_filings).toBe(4);
    expect(await counts()).toEqual([1]);
    expect(await countRows('money_comparisons')).toBe(2);
    // One that never counted it is right as it stands.
    expect((await loaded(rows(direct(2026, 1)))).stats.pending_filings).toBe(3);
    expect(await counts()).toEqual([1]);
    // Wrong with the campaign and without it, or in a period with nothing pending.
    for (const wrong of [direct(2026, 3), direct(2024, 2)]) {
      const { result } = await load(rows(wrong));
      expect(result.status).toBe('rejected');
      expect(firstFailedGate(result)).toBe('money_gate_13');
    }

    await insertCandidacyFiling(db, { filingKey });
    const known = await loaded(rows(direct(2024, 1), direct(2026, 2)));
    expect(known.stats.pending_filings).toBe(0);
    expect(await counts()).toEqual([1, 2]);
  });

  it('a merged person resolves to the survivor', async () => {
    const survivor = await insertPerson(db);
    await db.execute(
      sql`update people set merged_into = ${survivor.id}::uuid where id = ${world.personAId}::uuid`,
    );
    await loaded(baseMoneyRows(world));
    const people = await db.execute<{ person_id: string }>(
      sql`select person_id from finance_filer_links union all select person_id from money_person_cycles`,
      'objects',
    );
    expect(people.length).toBe(5);
    expect(new Set(people.map((row) => row.person_id))).toEqual(new Set([survivor.id]));
  });

  it('a label change whose report is gone keeps a null report id', async () => {
    await loaded(
      withChange(world, (rows) => {
        rows.label_changes = rows.label_changes.map((row) => ({ ...row, report_id: newId() }));
      }),
    );
    const change = await one<{ report_id: string | null; bundle_kind: string; entity_id: string }>(
      sql`select report_id, bundle_kind, entity_id from label_changes`,
    );
    expect(change).toEqual({
      report_id: null,
      bundle_kind: 'money',
      entity_id: civicId('donor_entities', fec(FIXTURE_GIVER)),
    });
  });

  describe('the change log of a donor that left the bundle', () => {
    const LEFT = fec('C99999998');
    const change = (
      changedOn: string,
      subjectType: 'entity_display_name' | 'entity_platform',
      oldValue: Record<string, unknown> | null,
      newValue: Record<string, unknown> | null,
    ) => ({
      source_key: labelChangeKey({ subjectType, subjectKey: LEFT, changedOn, n: 1 }),
      subject_type: subjectType,
      subject_key: LEFT,
      measure_key: null,
      entity_key: LEFT,
      issue_id: null,
      old_value: oldValue,
      new_value: newValue,
      reason: 'source_correction' as const,
      report_id: null,
      changed_on: changedOn,
    });
    const NAMED = { display_name: 'Fixture Left' };
    const LOG = [
      change('2026-04-01', 'entity_display_name', null, NAMED),
      change('2026-05-01', 'entity_display_name', NAMED, null),
      change('2026-04-01', 'entity_platform', null, { is_platform: true }),
      change('2026-05-01', 'entity_platform', { is_platform: true }, { is_platform: false }),
    ];
    const logOf = () =>
      db.execute<{ entity_id: string }>(
        sql`select entity_id from label_changes where subject_key = ${LEFT}`,
        'objects',
      );
    const withLog = () =>
      withChange(world, (rows) => {
        rows.label_changes.push(...LOG);
      });

    it('loads without the rows when the donor was never here', async () => {
      await loaded(withLog());
      expect(await logOf()).toEqual([]);
      expect(await countRows('label_changes')).toBe(1);
    });

    it('keeps the rows on the retired donor when it was', async () => {
      await loaded(
        withChange(world, (rows) => {
          const giver = rows.donor_entities.find((row) => row.source_key === fec(FIXTURE_GIVER));
          if (giver === undefined) {
            throw new Error('no giver');
          }
          rows.donor_entities.push({ ...giver, source_key: LEFT, fec_committee_id: 'C99999998' });
        }),
      );
      await loaded(withLog());
      expect(await logOf()).toEqual(
        LOG.map(() => ({ entity_id: civicId('donor_entities', LEFT) })),
      );
    });
  });

  describe('the race step', () => {
    it('lowers coverage when one filed candidate is covered and another is not', async () => {
      await insertCandidacy(db, { personId: world.personAId, electionId: world.electionId });
      await insertCandidacy(db, { personId: world.personBId, electionId: world.electionId });
      const result = await loaded(baseMoneyRows(world));
      expect(result.stats.race_downgrades).toBe(1);
      const a = await one<{ coverage: string }>(
        sql`select coverage from money_person_cycles where person_id = ${world.personAId}::uuid and cycle = 2026`,
      );
      expect(a.coverage).toBe('race_pending');
      const old = await one<{ coverage: string }>(
        sql`select coverage from money_person_cycles where person_id = ${world.personAId}::uuid and cycle = 2024`,
      );
      expect(old.coverage).toBe('covered');
    });

    it('changes nothing when both are covered', async () => {
      await insertCandidacy(db, { personId: world.personAId, electionId: world.electionId });
      await insertCandidacy(db, { personId: world.personBId, electionId: world.electionId });
      const result = await loaded(
        withChange(world, (rows) => {
          rows.finance_filer_links.push(campaignLink(world.personB, 'C99999831', 2026));
          rows.money_person_cycles.push(
            personCycle(world.personB, 2026, { election_key: world.electionKey }),
          );
        }),
      );
      expect(result.stats.race_downgrades).toBe(0);
      const covered = await db.execute<{ coverage: string }>(
        sql`select coverage from money_person_cycles where cycle = 2026`,
        'objects',
      );
      expect(covered.map((row) => row.coverage)).toEqual(['covered', 'covered']);
    });

    /** Person B's federal cycle with a known reason for no report, outside any staged race. */
    const withNoReport = () =>
      withChange(world, (rows) => {
        rows.money_person_cycles.push(
          personCycle(world.personB, 2026, {
            coverage: 'no_report',
            no_report_reason: 'declared_under',
            no_report_threshold_cents: 500_000,
            no_report_url: 'https://fixture.example.test/law/1',
            linked_committees: [],
            candidate_ids: [],
          }),
        );
      });
    const reasonOf = async (personId: string) =>
      one<Record<string, unknown>>(
        sql`select coverage, no_report_reason as reason, no_report_threshold_cents::int as threshold,
                   no_report_url as url
            from money_person_cycles where person_id = ${personId}::uuid and cycle = 2026`,
      );

    it('a candidate with a known reason for no report leaves the covered one covered', async () => {
      await insertCandidacy(db, { personId: world.personAId, electionId: world.electionId });
      await insertCandidacy(db, { personId: world.personBId, electionId: world.electionId });
      const result = await loaded(withNoReport(), {
        fixture: { schemaRevision: GIFT_FIGURES_REVISION },
      });
      expect(result.stats.race_downgrades).toBe(0);
      expect((await reasonOf(world.personAId)).coverage).toBe('covered');
      expect(await reasonOf(world.personBId)).toEqual({
        coverage: 'no_report',
        reason: 'declared_under',
        threshold: 500_000,
        url: 'https://fixture.example.test/law/1',
      });
    });

    it('a race another candidate holds back lowers the row with no report and clears its reason', async () => {
      const third = await insertPerson(db);
      for (const personId of [world.personAId, world.personBId, third.id]) {
        await insertCandidacy(db, { personId, electionId: world.electionId });
      }
      const result = await loaded(withNoReport(), {
        fixture: { schemaRevision: GIFT_FIGURES_REVISION },
      });
      expect(result.stats.race_downgrades).toBe(2);
      expect(await reasonOf(world.personBId)).toEqual({
        coverage: 'race_pending',
        reason: null,
        threshold: null,
        url: null,
      });
    });

    it('never touches a past election', async () => {
      const past = await insertElection(db, {
        officeId: world.officeId,
        electionDate: '2026-03-03',
        kind: 'primary',
        sourceKey: 'zz-fixture-us-house|2026-03-03|primary|',
      });
      await insertCandidacy(db, { personId: world.personAId, electionId: past.id });
      await insertCandidacy(db, { personId: world.personBId, electionId: past.id });
      const result = await loaded(baseMoneyRows(world));
      expect(result.stats.race_downgrades).toBe(0);
    });
  });

  describe('resolutions', () => {
    async function insertOverride(targetKey: string, status: 'active' | 'retired' = 'active') {
      const id = newId();
      const retired = status === 'retired';
      await db.execute(
        sql`insert into record_overrides (id, target_type, target_id, target_key, action, value, status, retired_at, retire_reason)
            values (${id}::uuid, 'money_row', ${civicId('money_receipts', targetKey)}::uuid, ${targetKey},
                    'withdraw', '{"target_type":"money_row","action":"withdraw"}'::jsonb, ${status},
                    ${retired ? '2026-05-01T00:00:00Z' : null}::timestamptz, ${retired ? 'withdrawn' : null})`,
      );
      return id;
    }

    function overrideResolution(id: string, targetKey: string, source: 'repository' | 'bucket') {
      return {
        source_key: id,
        override_id: id,
        target_type: 'money_row',
        target_key: targetKey,
        source,
      };
    }

    it('a repository resolution retires its override and a bucket one does not', async () => {
      await loaded(baseMoneyRows(world));
      const carried = await insertOverride(DIRECT_2026);
      const bucket = await insertOverride(DIRECT_2024);
      const { bundleId, result } = await load(
        withChange(world, (rows) => {
          rows.override_resolutions = [
            overrideResolution(carried, DIRECT_2026, 'repository'),
            overrideResolution(bucket, DIRECT_2024, 'bucket'),
          ];
        }),
      );
      expect(result.status).toBe('loaded');
      expect(result.stats.overrides_retired).toBe(1);
      expect(result.ignored.overrideResolutions).toBe(0);
      const rows = await db.execute<{
        id: string;
        status: string;
        retire_reason: string | null;
        retired_by_bundle_id: string | null;
      }>(
        sql`select id, status, retire_reason, retired_by_bundle_id from record_overrides`,
        'objects',
      );
      expect(rows.find((row) => row.id === carried)).toEqual({
        id: carried,
        status: 'retired',
        retire_reason: 'carried_by_bundle',
        retired_by_bundle_id: bundleId,
      });
      expect(rows.find((row) => row.id === bucket)?.status).toBe('active');
    });

    it('a resolution of an override that is not active is ignored and counted', async () => {
      await loaded(baseMoneyRows(world));
      const gone = await insertOverride(DIRECT_2026, 'retired');
      const result = await loaded(
        withChange(world, (rows) => {
          rows.override_resolutions = [overrideResolution(gone, DIRECT_2026, 'repository')];
        }),
      );
      expect(result.stats.overrides_retired).toBe(0);
      expect(result.ignored.overrideResolutions).toBe(1);
      const row = await one<{ retire_reason: string }>(
        sql`select retire_reason from record_overrides where id = ${gone}::uuid`,
      );
      expect(row.retire_reason).toBe('withdrawn');
    });

    async function insertReport(
      options: { status?: 'open' | 'rejected'; withRequest?: boolean } = {},
    ) {
      const requestId = options.withRequest === true ? newId() : null;
      if (requestId !== null) {
        await db.execute(
          sql`insert into removal_requests (id, kind, requester_name, requester_contact, target_type, due_at)
              values (${requestId}::uuid, 'money', 'Fixture Requester', 'requester@example.test',
                      'record_report', '2026-06-08T00:00:00Z')`,
        );
      }
      const reportId = newId();
      const decided = options.status === 'rejected';
      await db.execute(
        sql`insert into record_reports (id, channel, removal_request_id, target_type, target_id, target_key,
                                        source_url, source_host, reason, status, due_at, election_window, decided_at)
            values (${reportId}::uuid, ${requestId === null ? 'app' : 'support_form'}, ${requestId}::uuid,
                    'money_row', ${civicId('money_receipts', DIRECT_2026)}::uuid, ${DIRECT_2026},
                    ${`https://www.fec.gov/data/committee/${FIXTURE_GIVER}/`}, 'www.fec.gov', 'wrong_value',
                    ${options.status ?? 'open'}, '2026-06-08T00:00:00Z', false,
                    ${decided ? '2026-05-20T00:00:00Z' : null}::timestamptz)`,
      );
      if (requestId !== null) {
        await db.execute(
          sql`update removal_requests set target_id = ${reportId}::uuid where id = ${requestId}::uuid`,
        );
      }
      const holdId = newId();
      if (!decided) {
        await db.execute(
          sql`insert into record_holds (id, report_id, target_type, target_id, target_key, placed_by)
              values (${holdId}::uuid, ${reportId}::uuid, 'money_row', ${civicId('money_receipts', DIRECT_2026)}::uuid,
                      ${DIRECT_2026}, 'report')`,
        );
      }
      return { reportId, requestId, holdId };
    }

    function reportResolution(
      reportId: string,
      result: 'fixed' | 'not_supported',
      overrides: Record<string, unknown> = {},
    ) {
      return {
        source_key: reportId,
        report_id: reportId,
        target_key: DIRECT_2026,
        source_check: result === 'fixed' ? 'source_differs' : 'not_supported',
        official_value: result === 'fixed' ? { amount_net_cents: 450_000, count: 2 } : null,
        result,
        checked_at: '2026-06-01T09:00:00.000Z',
        ...overrides,
      };
    }

    it('a fixed resolution upholds the report, releases its hold and decides its request', async () => {
      await loaded(baseMoneyRows(world));
      const { reportId, requestId, holdId } = await insertReport({ withRequest: true });
      const result = await loaded(
        withChange(world, (rows) => {
          rows.record_report_resolutions = [reportResolution(reportId, 'fixed')];
        }),
      );
      expect(result.stats.report_resolutions).toBe(1);
      const report = await one<{
        status: string;
        decided_at: Date | null;
        decided_by: string | null;
        source_check: string;
        source_official_value: unknown;
        source_checked_at: string | null;
        resolution: string;
      }>(
        sql`select status, decided_at, decided_by, source_check, source_official_value, source_checked_at, resolution
            from record_reports where id = ${reportId}::uuid`,
      );
      expect(report.status).toBe('upheld');
      expect(report.decided_at).not.toBeNull();
      expect(report.decided_by).toBeNull();
      expect(report.source_check).toBe('source_differs');
      expect(report.source_official_value).toEqual({ amount_net_cents: 450_000, count: 2 });
      expect(new Date(String(report.source_checked_at)).toISOString()).toBe(
        '2026-06-01T09:00:00.000Z',
      );
      expect(report.resolution).toBe('fixed');
      const hold = await one<{ status: string; release_reason: string }>(
        sql`select status, release_reason from record_holds where id = ${holdId}::uuid`,
      );
      expect(hold).toEqual({ status: 'released', release_reason: 'fixed' });
      const request = await one<{ status: string; decided_at: Date | null }>(
        sql`select status, decided_at from removal_requests where id = ${requestId}::uuid`,
      );
      expect(request.status).toBe('upheld');
      expect(request.decided_at).not.toBeNull();
      const jobs = await db.execute<{ data: unknown }>(
        sql`select data from pgboss.job where name = 'notify.email'`,
        'objects',
      );
      expect(jobs.map((job) => job.data)).toEqual([{ template: 'removal_outcome', requestId }]);
    });

    it('not_supported leaves the report open with its check', async () => {
      await loaded(baseMoneyRows(world));
      const { reportId, holdId } = await insertReport();
      const result = await loaded(
        withChange(world, (rows) => {
          rows.record_report_resolutions = [reportResolution(reportId, 'not_supported')];
        }),
      );
      expect(result.stats.report_resolutions).toBe(1);
      const report = await one<{ status: string; source_check: string; resolution: string }>(
        sql`select status, source_check, resolution from record_reports where id = ${reportId}::uuid`,
      );
      expect(report).toEqual({
        status: 'open',
        source_check: 'not_supported',
        resolution: 'not_supported',
      });
      const hold = await one<{ status: string }>(
        sql`select status from record_holds where id = ${holdId}::uuid`,
      );
      expect(hold.status).toBe('active');
    });

    it('a decided report is never changed', async () => {
      await loaded(baseMoneyRows(world));
      const { reportId } = await insertReport({ status: 'rejected' });
      const result = await loaded(
        withChange(world, (rows) => {
          rows.record_report_resolutions = [reportResolution(reportId, 'fixed')];
        }),
      );
      expect(result.stats.report_resolutions).toBe(0);
      expect(result.ignored.reportResolutions).toBe(1);
      const report = await one<{ status: string; source_check: string | null }>(
        sql`select status, source_check from record_reports where id = ${reportId}::uuid`,
      );
      expect(report).toEqual({ status: 'rejected', source_check: null });
    });

    it('a resolution whose target key differs is ignored', async () => {
      await loaded(baseMoneyRows(world));
      const { reportId } = await insertReport();
      const result = await loaded(
        withChange(world, (rows) => {
          rows.record_report_resolutions = [
            reportResolution(reportId, 'fixed', { target_key: DIRECT_2024 }),
          ];
        }),
      );
      expect(result.ignored.reportResolutions).toBe(1);
      const report = await one<{ status: string; source_check: string | null }>(
        sql`select status, source_check from record_reports where id = ${reportId}::uuid`,
      );
      expect(report).toEqual({ status: 'open', source_check: null });
    });

    describe('the override export send', () => {
      type Sent = { name: string; payload: unknown; options: EnqueueOptions | undefined };
      const EARMARKED_2026 = String(earmarkedReceipt().source_key);
      let sent: Sent[];

      // Wraps the test's enqueue in a recorder that keeps each call, then delegates.
      beforeEach(() => {
        sent = [];
        const send = enqueue;
        enqueue = (name, payload, options) => {
          sent.push({ name, payload, options });
          return send(name, payload, options);
        };
      });

      async function activeOverride(targetKey: string): Promise<string> {
        const row = await insertRecordOverride(db, {
          targetId: civicId('money_receipts', targetKey),
          targetKey,
        });
        return row.id;
      }

      function exportCalls(): Sent[] {
        return sent.filter((call) => call.name === 'record-overrides.export');
      }

      async function exportJobs(): Promise<{ data: unknown; singleton_key: string | null }[]> {
        return db.execute<{ data: unknown; singleton_key: string | null }>(
          sql`select data, singleton_key from pgboss.job where name = 'record-overrides.export'`,
          'objects',
        );
      }

      it("a repository resolution that retires an override sends one override export in the load's transaction", async () => {
        await loaded(baseMoneyRows(world));
        const override = await activeOverride(DIRECT_2026);
        const { bundleId, result } = await load(
          withChange(world, (rows) => {
            rows.override_resolutions = [overrideResolution(override, DIRECT_2026, 'repository')];
          }),
        );
        expect(result.status).toBe('loaded');
        expect(result.stats.overrides_retired).toBe(1);
        const row = await one<{
          status: string;
          retire_reason: string;
          retired_by_bundle_id: string;
        }>(
          sql`select status, retire_reason, retired_by_bundle_id from record_overrides
              where id = ${override}::uuid`,
        );
        expect(row).toEqual({
          status: 'retired',
          retire_reason: 'carried_by_bundle',
          retired_by_bundle_id: bundleId,
        });
        const calls = exportCalls();
        expect(calls).toHaveLength(1);
        expect(calls[0]?.payload).toEqual({});
        expect(calls[0]?.options?.singletonKey).toBe('record-overrides');
        expect(calls[0]?.options?.tx).toBeDefined();
        expect(await exportJobs()).toEqual([{ data: {}, singleton_key: 'record-overrides' }]);
      });

      it('two retired overrides send one export', async () => {
        await loaded(baseMoneyRows(world));
        const direct = await activeOverride(DIRECT_2026);
        const earmarked = await activeOverride(EARMARKED_2026);
        const result = await loaded(
          withChange(world, (rows) => {
            rows.override_resolutions = [
              overrideResolution(direct, DIRECT_2026, 'repository'),
              overrideResolution(earmarked, EARMARKED_2026, 'repository'),
            ];
          }),
        );
        expect(result.stats.overrides_retired).toBe(2);
        expect(exportCalls()).toHaveLength(1);
        expect(await exportJobs()).toHaveLength(1);
      });

      it('a bucket resolution sends nothing', async () => {
        await loaded(baseMoneyRows(world));
        const override = await activeOverride(DIRECT_2026);
        const result = await loaded(
          withChange(world, (rows) => {
            rows.override_resolutions = [overrideResolution(override, DIRECT_2026, 'bucket')];
          }),
        );
        expect(result.stats.overrides_retired).toBe(0);
        const row = await one<{ status: string }>(
          sql`select status from record_overrides where id = ${override}::uuid`,
        );
        expect(row.status).toBe('active');
        expect(exportCalls()).toEqual([]);
        expect(await exportJobs()).toEqual([]);
      });

      it('a resolution of an override that is not active sends nothing', async () => {
        await loaded(baseMoneyRows(world));
        const gone = await insertOverride(DIRECT_2026, 'retired');
        const result = await loaded(
          withChange(world, (rows) => {
            rows.override_resolutions = [overrideResolution(gone, DIRECT_2026, 'repository')];
          }),
        );
        expect(result.ignored.overrideResolutions).toBe(1);
        expect(exportCalls()).toEqual([]);
        expect(await exportJobs()).toEqual([]);
      });

      it('a rejected bundle sends nothing', async () => {
        await loaded(baseMoneyRows(world));
        const override = await activeOverride(DIRECT_2026);
        const gateCase = MONEY_GATE_CASES.find((entry) => entry.gate === 'money_gate_01');
        if (gateCase === undefined) {
          throw new Error('No money_gate_01 case.');
        }
        const built = gateCase.build(world);
        const { result } = await load(
          {
            ...built.rows,
            override_resolutions: [overrideResolution(override, DIRECT_2026, 'repository')],
          },
          built.options === undefined ? {} : { fixture: built.options },
        );
        expect(result.status).toBe('rejected');
        expect(firstFailedGate(result)).toBe('money_gate_01');
        const row = await one<{ status: string }>(
          sql`select status from record_overrides where id = ${override}::uuid`,
        );
        expect(row.status).toBe('active');
        expect(exportCalls()).toEqual([]);
        expect(await exportJobs()).toEqual([]);
      });

      it('a fixed report resolution beside a retired override sends both jobs', async () => {
        await loaded(baseMoneyRows(world));
        const { reportId, requestId } = await insertReport({ withRequest: true });
        const override = await activeOverride(EARMARKED_2026);
        const result = await loaded(
          withChange(world, (rows) => {
            rows.override_resolutions = [
              overrideResolution(override, EARMARKED_2026, 'repository'),
            ];
            rows.record_report_resolutions = [reportResolution(reportId, 'fixed')];
          }),
        );
        expect(result.stats.overrides_retired).toBe(1);
        expect(result.stats.report_resolutions).toBe(1);
        const jobs = await db.execute<{ name: string; data: unknown }>(
          sql`select name, data from pgboss.job order by name`,
          'objects',
        );
        expect(jobs).toEqual([
          { name: 'notify.email', data: { template: 'removal_outcome', requestId } },
          { name: 'record-overrides.export', data: {} },
        ]);
        expect(sent.map((call) => call.name).sort()).toEqual([
          'notify.email',
          'record-overrides.export',
        ]);
      });
    });
  });

  describe('the topic files', () => {
    const giver = fec(FIXTURE_GIVER);
    const linkKey = topicLinkKey({ entityKey: giver, issueId: ISSUE_IDS[0] });

    it('topic tables load and follow the file', async () => {
      const first = await loaded(topicBundle(world).rows, { fixture: topicBundle(world).options });
      expect(await countRows('entity_topic_links')).toBe(1);
      expect(await countRows('issue_money_lists')).toBe(ISSUE_IDS.length);
      expect(first.stats.counts.entity_topic_links).toEqual({
        rows: 1,
        inserted: 1,
        updated: 0,
        retired: 0,
      });
      expect(first.stats.counts.issue_money_lists?.inserted).toBe(19);
      const link = await one<{ id: string; entity_id: string; issue_id: string; status: string }>(
        sql`select id, entity_id, issue_id, status from entity_topic_links`,
      );
      expect(link).toEqual({
        id: civicId('entity_topic_links', linkKey),
        entity_id: civicId('donor_entities', giver),
        issue_id: ISSUE_IDS[0],
        status: 'listed',
      });
      const list = await one<{ id: string; scan_terms: string[]; approved_on: string }>(
        sql`select id, scan_terms, approved_on::text from issue_money_lists where issue_id = ${ISSUE_IDS[0]}`,
      );
      expect(list).toEqual({
        id: civicId('issue_money_lists', ISSUE_IDS[0]),
        scan_terms: ['FIXTURE'],
        approved_on: '2026-11-01',
      });

      const changed = topicBundle(world, (rows) => {
        rows.entity_topic_links = [];
        rows.issue_money_lists = rows.issue_money_lists.map((row) => ({
          ...row,
          subject: `Changed subject ${String(row.issue_id)}`,
        }));
      });
      const second = await loaded(changed.rows, { fixture: changed.options });
      expect(await countRows('entity_topic_links')).toBe(0);
      expect(second.stats.counts.entity_topic_links?.retired).toBe(1);
      expect(second.stats.counts.issue_money_lists).toEqual({
        rows: 19,
        inserted: 0,
        updated: 19,
        retired: 0,
      });
      const subjects = await db.execute<{ subject: string }>(
        sql`select subject from issue_money_lists where subject like 'Changed subject %'`,
        'objects',
      );
      expect(subjects).toHaveLength(19);
    });

    it('an r6 bundle leaves the topic tables untouched', async () => {
      const topics = topicBundle(world);
      await loaded(topics.rows, { fixture: topics.options });
      const before = await snapshotMoney(db);
      const result = await loaded(baseMoneyRows(world));
      expect(result.stats.counts.entity_topic_links).toBeUndefined();
      expect(result.stats.counts.issue_money_lists).toBeUndefined();
      const after = await snapshotMoney(db);
      expect(after.entity_topic_links).toBe(before.entity_topic_links);
      expect(after.issue_money_lists).toBe(before.issue_money_lists);
      expect(await countRows('entity_topic_links')).toBe(1);
      expect(await countRows('issue_money_lists')).toBe(19);
    });

    it('a topic-link label change gets its entity', async () => {
      const topics = topicBundle(world, (rows) => {
        rows.label_changes.push({
          source_key: labelChangeKey({
            subjectType: 'entity_topic_link',
            subjectKey: linkKey,
            changedOn: '2026-11-01',
            n: 1,
          }),
          subject_type: 'entity_topic_link',
          subject_key: linkKey,
          measure_key: null,
          entity_key: giver,
          issue_id: ISSUE_IDS[0],
          old_value: null,
          new_value: { issue_id: ISSUE_IDS[0], status: 'listed', basis: 'name' },
          reason: 'owner_review',
          report_id: null,
          changed_on: '2026-11-01',
        });
      });
      await loaded(topics.rows, { fixture: topics.options });
      const change = await one<{
        bundle_kind: string;
        entity_id: string | null;
        measure_id: string | null;
        issue_id: string | null;
      }>(
        sql`select bundle_kind, entity_id, measure_id, issue_id from label_changes
            where subject_type = 'entity_topic_link'`,
      );
      expect(change).toEqual({
        bundle_kind: 'money',
        entity_id: civicId('donor_entities', giver),
        measure_id: null,
        issue_id: ISSUE_IDS[0],
      });
    });

    it('orphaned topic-link holds are counted and kept', async () => {
      const topics = topicBundle(world);
      await loaded(topics.rows, { fixture: topics.options });
      const holdId = newId();
      await db.execute(
        sql`insert into record_holds (id, target_type, target_id, issue_id, target_key, placed_by)
            values (${holdId}::uuid, 'entity_topic_link',
                    ${civicId('entity_topic_links', linkKey)}::uuid, ${ISSUE_IDS[0]}, ${linkKey},
                    'admin')`,
      );
      const kept = await loaded(topics.rows, { fixture: topics.options });
      expect(kept.stats.holds_orphaned).toBe(0);
      const gone = topicBundle(world, (rows) => {
        rows.entity_topic_links = [];
      });
      const result = await loaded(gone.rows, { fixture: gone.options });
      expect(result.stats.holds_orphaned).toBe(1);
      const hold = await one<{ status: string }>(
        sql`select status from record_holds where id = ${holdId}::uuid`,
      );
      expect(hold.status).toBe('active');
    });
  });

  it('split holds are released after a later build', async () => {
    await loaded(baseMoneyRows(world));
    const link2024 = String(campaignLink(world.personA, FIXTURE_CAMPAIGN, 2024).source_key);
    const link2026 = String(campaignLink(world.personA, FIXTURE_CAMPAIGN, 2026).source_key);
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
    // The bundle's build started at FIXTURE_MONEY_CREATED_AT, between the two holds.
    expect(FIXTURE_MONEY_CREATED_AT).toBe('2026-06-01T11:00:00.000Z');
    await loaded(baseMoneyRows(world));
    const holds = await db.execute<{ id: string; status: string; release_reason: string | null }>(
      sql`select id, status, release_reason from record_holds`,
      'objects',
    );
    expect(holds.find((row) => row.id === before)).toMatchObject({
      status: 'released',
      release_reason: 'recomputed',
    });
    expect(holds.find((row) => row.id === after)).toMatchObject({ status: 'active' });
  });

  it('orphaned holds are counted and kept', async () => {
    await loaded(baseMoneyRows(world));
    const holdId = newId();
    await db.execute(
      sql`insert into record_holds (id, target_type, target_id, target_key, placed_by)
          values (${holdId}::uuid, 'money_row', ${civicId('money_receipts', DIRECT_2024)}::uuid, ${DIRECT_2024}, 'admin')`,
    );
    const result = await loaded(
      withChange(world, (rows) => {
        rows.money_receipts = rows.money_receipts.filter((row) => row.source_key !== DIRECT_2024);
      }),
      { approved: true },
    );
    expect(result.stats.holds_orphaned).toBe(1);
    const hold = await one<{ status: string }>(
      sql`select status from record_holds where id = ${holdId}::uuid`,
    );
    expect(hold.status).toBe('active');
  });

  it('a failed assertion rolls everything back', async () => {
    await loaded(baseMoneyRows(world));
    await db.execute(
      sql`insert into money_receipts (id, source_key, scope, cycle, channel, entity_id, state_filer_id, recipient_kind,
                                      amount_net_cents, gross_cents, voids_cents, refunds_cents, count, count_kind,
                                      small_group, built_from, earmark_text, through, source_files, source_url,
                                      filer_status, checked_at)
          values (${civicId('money_receipts', 'ZZ:2026:ZZ-1:fec:C99999901:state_direct')}::uuid,
                  'ZZ:2026:ZZ-1:fec:C99999901:state_direct', 'ZZ', 2026, 'state_direct',
                  ${civicId('donor_entities', fec(FIXTURE_GIVER))}::uuid, 'ZZ-1', 'campaign',
                  100000, 100000, 0, 0, null, 'none', false, 'state_file', false, '2026-03-31',
                  null, 'https://www.fec.gov/data/', 'complete', now())`,
    );
    const before = await snapshotMoney(db);
    const { bundleId, result } = await load(baseMoneyRows(world));
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('money_gate_01');
    expect(result.stats.gates.find((gate) => gate.name === 'money_gate_01')?.detail).toBe('1 rows');
    expect(await snapshotMoney(db)).toEqual(before);
    expect(await stagedCount(db, bundleId)).toBe(0);
  });

  it('nothing is enqueued', async () => {
    await loaded(baseMoneyRows(world));
    const jobs = await one<{ n: number }>(sql`select count(*)::int as n from pgboss.job`);
    expect(jobs.n).toBe(0);
  });

  it("staging is the kind's own", async () => {
    const otherMoney = newId();
    const full = newId();
    await db.execute(
      sql`insert into staging.money_records_rows (bundle_id, kind, file, part, line, id, source_key, data)
          values (${otherMoney}::uuid, 'money', 'money_scopes', '', 1, null, 'federal', '{}'::jsonb)`,
    );
    await db.execute(
      sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
          values (${full}::uuid, 'offices', 1, null, 'fixture-office', '{}'::jsonb)`,
    );
    await loaded(baseMoneyRows(world));
    expect(await stagedCount(db, otherMoney)).toBe(0);
    const kept = await one<{ n: number }>(
      sql`select count(*)::int as n from staging.bundle_rows where bundle_id = ${full}::uuid`,
    );
    expect(kept.n).toBe(1);
    await db.execute(sql`delete from staging.bundle_rows where bundle_id = ${full}::uuid`);
  });

  it('a sample version loads through every gate', async () => {
    const result = await loaded(baseMoneyRows(world), {
      fixture: { version: 'sample-20261116T120000Z-money' },
    });
    expect(result.stats.gates.every((gate) => gate.passed)).toBe(true);
    expect(result.stats.gates).toHaveLength(22);
  });
});

describe('new money', () => {
  /** The base rows with person A's federal total for `cycle` set to `cents`. */
  function withTotal(cycle: number, cents: number): ReturnType<typeof withChange> {
    return withChange(world, (rows) => {
      const row = rows.money_person_cycles.find(
        (entry) => entry.person_key === world.personA && entry.cycle === cycle,
      );
      if (row === undefined) {
        throw new Error('The fixture has no such person cycle.');
      }
      row.total_receipts_cents = cents;
    });
  }

  async function noticeJobs(): Promise<{ data: unknown; delay: number }[]> {
    return db.execute<{ data: unknown; delay: number }>(
      sql`select data, round(extract(epoch from (start_after - created_on)))::int as delay
          from pgboss.job where name = 'notify.event' order by created_on, id`,
      'objects',
    );
  }

  async function newMoneyPeopleOf(bundleId: string) {
    const row = await one<{ stats: unknown }>(
      sql`select stats from data_bundles where id = ${bundleId}::uuid`,
    );
    return KindBundleStatsSchema.parse(row.stats).new_money_people;
  }

  it("a load that raises one person's covered total enqueues one new_money for the scope", async () => {
    await loaded(baseMoneyRows(world));
    const { bundleId, result } = await load(withTotal(2026, 2_500_000));
    expect(firstFailedGate(result)).toBeNull();
    expect(result.stats.new_money_people).toEqual({ federal: [world.personAId] });
    expect(await newMoneyPeopleOf(bundleId)).toEqual({ federal: [world.personAId] });
    expect(await noticeJobs()).toEqual([
      { data: { event: 'new_money', bundleId, scope: 'federal' }, delay: 1800 },
    ]);
  });

  it('an unchanged total enqueues nothing', async () => {
    await loaded(baseMoneyRows(world));
    const { bundleId } = await load(baseMoneyRows(world));
    expect(await newMoneyPeopleOf(bundleId)).toEqual({ federal: [] });
    expect(await noticeJobs()).toEqual([]);
  });

  it("a scope's first load enqueues nothing", async () => {
    const { bundleId } = await load(baseMoneyRows(world));
    expect(await newMoneyPeopleOf(bundleId)).toEqual({ federal: [] });
    expect(await noticeJobs()).toEqual([]);
  });

  it('a changed total of an older cycle or of a row not covered enqueues nothing', async () => {
    await loaded(baseMoneyRows(world));
    const older = await load(withTotal(2024, 3_000_000));
    expect(await newMoneyPeopleOf(older.bundleId)).toEqual({ federal: [] });
    const pending = withTotal(2026, 2_500_000);
    for (const row of pending.money_person_cycles) {
      if (row.cycle === 2026) {
        row.coverage = 'not_covered';
      }
    }
    const notCovered = await load(pending);
    expect(firstFailedGate(notCovered.result)).toBeNull();
    expect(await newMoneyPeopleOf(notCovered.bundleId)).toEqual({ federal: [] });
    expect(await noticeJobs()).toEqual([]);
  });

  /** Loads the same bundle again under its own row, as an admin's reload does. */
  async function reload(
    rows: MoneyFixtureRows,
    version: string,
    bundleId: string,
    now: Date,
    run: { approved: boolean; ends: 'loaded' | 'held' } = { approved: false, ends: 'loaded' },
  ) {
    await db.execute(sql`update data_bundles set status = 'loading' where id = ${bundleId}::uuid`);
    const path = await writeMoneyFixture(buildMoneyFixture(rows, { version }), dir);
    const result = await loadMoneyBundle(db, diskReader(path), path, {
      bundleId,
      approved: run.approved,
      now,
      enqueue,
    });
    expect(result.status).toBe(run.ends);
  }

  it('a bundle loaded again within 7 days keeps its people for the notice still waiting', async () => {
    await loaded(baseMoneyRows(world));
    const version = '20260601T113000Z-money';
    const { bundleId } = await load(withTotal(2026, 2_500_000), { fixture: { version } });
    const later = new Date(MONEY_LOAD_NOW.getTime() + (7 * 24 * 60 + 30) * 60 * 1000);
    await reload(withTotal(2026, 2_500_000), version, bundleId, later);
    expect(await newMoneyPeopleOf(bundleId)).toEqual({ federal: [world.personAId] });
    // The notice of the first load is the only one.
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a bundle held when it is loaded again keeps its people until it is approved', async () => {
    await loaded(baseMoneyRows(world));
    const version = '20260601T113000Z-money';
    const { bundleId } = await load(withTotal(2026, 2_500_000), { fixture: { version } });
    // Another bundle's receipts of a closed cycle, so this one's fewer are held (money_gate_14).
    await db.execute(
      sql`insert into money_receipts
          select (jsonb_populate_record(r, jsonb_build_object(
                    'id', gen_random_uuid(), 'source_key', r.source_key || ':copy',
                    'entity_id', (select id from donor_entities where id <> r.entity_id
                                  order by id limit 1)))).*
          from money_receipts r where r.scope = 'federal' and r.cycle = 2024`,
    );
    const hours = (n: number) => new Date(MONEY_LOAD_NOW.getTime() + n * 60 * 60 * 1000);
    const held = { approved: false, ends: 'held' } as const;
    await reload(withTotal(2026, 2_500_000), version, bundleId, hours(1), held);
    expect(await newMoneyPeopleOf(bundleId)).toEqual({ federal: [world.personAId] });
    const approved = { approved: true, ends: 'loaded' } as const;
    await reload(withTotal(2026, 2_500_000), version, bundleId, hours(30), approved);
    expect(await newMoneyPeopleOf(bundleId)).toEqual({ federal: [world.personAId] });
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a bundle loaded again later than that starts with no people', async () => {
    await loaded(baseMoneyRows(world));
    const version = '20260601T113000Z-money';
    const { bundleId } = await load(withTotal(2026, 2_500_000), { fixture: { version } });
    const later = new Date(MONEY_LOAD_NOW.getTime() + (7 * 24 * 60 + 31) * 60 * 1000);
    await reload(withTotal(2026, 2_500_000), version, bundleId, later);
    expect(Object.values((await newMoneyPeopleOf(bundleId)) ?? {}).flat()).toEqual([]);
    expect(await noticeJobs()).toHaveLength(1);
  });

  it('a rejected load enqueues nothing', async () => {
    await loaded(baseMoneyRows(world));
    // A live receipt with no filer: money_gate_01's assertion fails inside the load transaction.
    await db.execute(
      sql`insert into money_receipts (id, source_key, scope, cycle, channel, entity_id, state_filer_id, recipient_kind,
                                      amount_net_cents, gross_cents, voids_cents, refunds_cents, count, count_kind,
                                      small_group, built_from, earmark_text, through, source_files, source_url,
                                      filer_status, checked_at)
          values (${civicId('money_receipts', 'ZZ:2026:ZZ-1:fec:C99999901:state_direct')}::uuid,
                  'ZZ:2026:ZZ-1:fec:C99999901:state_direct', 'ZZ', 2026, 'state_direct',
                  ${civicId('donor_entities', fec(FIXTURE_GIVER))}::uuid, 'ZZ-1', 'campaign',
                  100000, 100000, 0, 0, null, 'none', false, 'state_file', false, '2026-03-31',
                  null, 'https://www.fec.gov/data/', 'complete', now())`,
    );
    const { bundleId, result } = await load(withTotal(2026, 2_500_000));
    expect(result.status).toBe('rejected');
    expect(firstFailedGate(result)).toBe('money_gate_01');
    expect(await newMoneyPeopleOf(bundleId)).toBeUndefined();
    const total = await one<{ cents: number }>(
      sql`select total_receipts_cents::int as cents from money_person_cycles
          where person_id = ${world.personAId}::uuid and cycle = 2026`,
    );
    expect(total.cents).toBe(2_000_000);
    expect(await noticeJobs()).toEqual([]);
  });
});

describe('a local scope', () => {
  /** The local variant with person B's total of the scope's window year set to `cents`. */
  function localWithTotal(cents: number): MoneyFixtureRows {
    const rows = stateMoneyRows(world, { scope: FIXTURE_LOCAL_SCOPE });
    for (const row of rows.money_person_cycles) {
      if (row.scope === FIXTURE_LOCAL_SCOPE) {
        row.total_receipts_cents = cents;
      }
    }
    return rows;
  }

  it('a bundle with a ZZ-TOWN scope loads with every gate passing', async () => {
    const result = await loaded(stateMoneyRows(world, { scope: FIXTURE_LOCAL_SCOPE }), {
      fixture: stateOptions(FIXTURE_LOCAL_SCOPE),
    });
    expect(result.stats.gates.every((gate) => gate.passed)).toBe(true);
    const live = await one<Record<string, number>>(
      sql`select
            (select count(*)::int from money_scopes where scope = ${FIXTURE_LOCAL_SCOPE}) as scopes,
            (select count(*)::int from donor_entities
             where scope = ${FIXTURE_LOCAL_SCOPE} and source_key like 'state:ZZ-TOWN:%') as entities,
            (select count(*)::int from finance_filer_links
             where scope = ${FIXTURE_LOCAL_SCOPE} and source_key like '%|ZZ-TOWN:%') as links,
            (select count(*)::int from money_receipts
             where scope = ${FIXTURE_LOCAL_SCOPE} and source_key like 'ZZ-TOWN:%') as receipts,
            (select count(*)::int from money_person_cycles
             where scope = ${FIXTURE_LOCAL_SCOPE} and person_id = ${world.personBId}::uuid
               and cycle = ${FIXTURE_STATE_CYCLE}) as cycles`,
    );
    expect(live).toEqual({ scopes: 1, entities: 1, links: 1, receipts: 2, cycles: 1 });
  });

  it('a raised total of a ZZ-TOWN person enqueues new_money for the local scope', async () => {
    const options = { fixture: stateOptions(FIXTURE_LOCAL_SCOPE) };
    await loaded(localWithTotal(1_000_000), options);
    const { bundleId, result } = await load(localWithTotal(1_200_000), options);
    expect(firstFailedGate(result)).toBeNull();
    expect(result.stats.new_money_people).toEqual({
      federal: [],
      [FIXTURE_LOCAL_SCOPE]: [world.personBId],
    });
    const jobs = await db.execute<{ data: unknown }>(
      sql`select data from pgboss.job where name = 'notify.event' order by created_on, id`,
      'objects',
    );
    expect(jobs.map((job) => job.data)).toEqual([
      { event: 'new_money', bundleId, scope: FIXTURE_LOCAL_SCOPE },
    ]);
  });
});

describe('the gift figures, small donor money and machine links (D-1110, D-1117)', () => {
  const FIGURES = {
    gift_donor_count: 5,
    gift_count: 9,
    gift_cents: 450_000,
    gift_median_cents: 40_000,
    gift_through: '2025-06-30',
    small_donor_cents: 90_000,
    itemisation_threshold_cents: 5_000,
  };
  const LAW = 'https://fixture.example.test/law/2';

  /** The state variant with every new field set on its scope, link and person cycle. */
  function withFigures(): MoneyFixtureRows {
    const rows = totalsCheckRows(world, { ...TOTALS_AGREE, ...FIGURES });
    for (const row of rows.money_scopes) {
      if (row.scope === FIXTURE_STATE) {
        row.itemisation_rule_url = LAW;
      }
    }
    for (const row of rows.finance_filer_links) {
      if (row.scope === FIXTURE_STATE) {
        row.method = 'auto_link';
        row.reviewed_on = null;
      }
    }
    return rows;
  }

  async function stored(): Promise<Record<string, unknown>> {
    return one(
      sql`select p.gift_donor_count, p.gift_count, p.gift_cents::int as gift_cents,
                 p.gift_median_cents::int as gift_median_cents, p.gift_through::text as gift_through,
                 p.small_donor_cents::int as small_donor_cents,
                 p.itemisation_threshold_cents::int as itemisation_threshold_cents,
                 s.itemisation_rule_url, l.method, l.reviewed_on::text as reviewed_on
          from money_person_cycles p
          join money_scopes s on s.scope = p.scope
          join finance_filer_links l on l.scope = p.scope and l.person_id = p.person_id
          where p.scope = ${FIXTURE_STATE}`,
    );
  }

  it('an edition with them loads each, and an edition of the revision before then clears them', async () => {
    await loaded(withFigures(), {
      fixture: { ...stateOptions(), schemaRevision: GIFT_FIGURES_REVISION },
    });
    expect(await stored()).toEqual({
      ...FIGURES,
      itemisation_rule_url: LAW,
      method: 'auto_link',
      reviewed_on: null,
    });
    await loaded(totalsCheckRows(world, TOTALS_AGREE), {
      fixture: { ...stateOptions(), schemaRevision: GIFT_FIGURES_REVISION - 1 },
    });
    expect(await stored()).toEqual({
      ...Object.fromEntries(Object.keys(FIGURES).map((field) => [field, null])),
      itemisation_rule_url: null,
      method: 'state_rule',
      reviewed_on: expect.any(String) as string,
    });
  });

  it('five gifts of one donor never load', async () => {
    const rows = withFigures();
    for (const row of rows.money_person_cycles ?? []) {
      if (row.scope === FIXTURE_STATE) {
        row.gift_donor_count = 1;
        row.gift_count = 5;
      }
    }
    const { result } = await load(rows, {
      fixture: { ...stateOptions(), schemaRevision: GIFT_FIGURES_REVISION },
    });
    expect(result.status).toBe('rejected');
    expect(await countRows('money_person_cycles')).toBe(0);
  });
});

describe('the time limit of a gate', () => {
  it('names the gate, and the same version loads afterwards', async () => {
    const { bundleId, path } = await prepared();
    const options = { bundleId, approved: false, now: MONEY_LOAD_NOW, enqueue };
    // money_gate_14 is the one check that reads the live receipts, so a lock there holds it up.
    const stopped = await db.transaction(async (tx) => {
      await tx.execute(sql`lock table money_receipts in access exclusive mode`);
      return loadMoneyBundle(db, diskReader(path), path, { ...options, gateLimitMs: 2_000 });
    });
    expect(stopped.status).toBe('rejected');
    expect(stopped.stopped).toEqual({ gate: 'money_gate_14', limitMs: 2_000 });
    expect(stopped.stats.gates.filter((gate) => !gate.passed)).toEqual([
      {
        name: 'money_gate_14',
        passed: false,
        detail:
          'not judged: the check was stopped after 0.03 minutes; reload this edition once the check is faster',
      },
    ]);
    expect(await stagedCount(db, bundleId)).toBe(0);
    const [row] = await db.execute<{ status: string }>(
      sql`select status from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    expect(row?.status).toBe('rejected');

    // The admin's reload sets the same row back to loading.
    await db.execute(
      sql`update data_bundles set status = 'loading', stats = null where id = ${bundleId}::uuid`,
    );
    const again = await loadMoneyBundle(db, diskReader(path), path, options);
    expect(again.status).toBe('loaded');
    expect(again.stopped).toBeNull();
  });

  it('keeps the failures found before it, which come first', async () => {
    const gateCase = MONEY_GATE_CASES.find((entry) => entry.gate === 'money_gate_01');
    if (gateCase === undefined) {
      throw new Error('money_gate_01 has no case.');
    }
    const { bundleId, path } = await prepared(gateCase.build(world).rows);
    // money_gate_11 is the first check that reads the live scopes.
    const stopped = await db.transaction(async (tx) => {
      await tx.execute(sql`lock table money_scopes in access exclusive mode`);
      return loadMoneyBundle(db, diskReader(path), path, {
        bundleId,
        approved: false,
        now: MONEY_LOAD_NOW,
        enqueue,
        gateLimitMs: 2_000,
      });
    });
    expect(stopped.status).toBe('rejected');
    expect(stopped.stopped).toEqual({ gate: 'money_gate_11', limitMs: 2_000 });
    const { gates } = stopped.stats;
    expect(gates.filter((gate) => !gate.passed)).toEqual([
      {
        name: 'money_gate_01',
        passed: false,
        detail: expect.stringMatching(/^\d+ failing rows: /) as string,
      },
      // A reload would not help this edition, so nothing asks for one.
      {
        name: 'money_gate_11',
        passed: false,
        detail: 'not judged: the check was stopped after 0.03 minutes',
      },
    ]);
    expect(gates.filter((gate) => gate.passed).map(({ name }) => name)).toEqual(
      expect.arrayContaining(['references', 'money_gate_02', 'money_gate_10']),
    );
  });

  it('covers the live check of the load transaction, which rolls back', async () => {
    const { bundleId, path } = await prepared();
    const before = await snapshotMoney(db);
    // Once the comparisons are in, the live links are read through a view that answers after 30 s.
    await db.execute(sql`
      create function fixture_slow_links() returns trigger language plpgsql as $$
      begin
        create temporary view finance_filer_links as
          select l.* from public.finance_filer_links l
          join (select 1 from pg_sleep(30) offset 0) s on true;
        return null;
      end $$`);
    try {
      await db.execute(sql`
        create trigger fixture_slow_links after insert on money_comparisons
        for each statement execute function fixture_slow_links()`);
      const stopped = await loadMoneyBundle(db, diskReader(path), path, {
        bundleId,
        approved: false,
        now: MONEY_LOAD_NOW,
        enqueue,
        gateLimitMs: 2_000,
      });
      expect(stopped.status).toBe('rejected');
      expect(stopped.stopped).toEqual({ gate: 'money_gate_01', limitMs: 2_000 });
      expect(stopped.stats.gates.filter((gate) => !gate.passed).map(({ name }) => name)).toEqual([
        'money_gate_01',
      ]);
    } finally {
      await db.execute(sql`drop function fixture_slow_links() cascade`);
    }
    expect(await snapshotMoney(db)).toEqual(before);
  });

  it('stops one slow statement, keeps other errors and leaves the session as it was', async () => {
    const slow = withGateLimit(db, 'money_gate_13', 100, (tx) =>
      tx.execute(sql`select pg_sleep(30)`),
    );
    await expect(slow).rejects.toThrow(new MoneyGateTimeoutError('money_gate_13', 100));
    const canceled = withGateLimit(db, 'money_gate_13', 60_000, (tx) =>
      tx.execute(sql`select pg_cancel_backend(pg_backend_pid())`),
    );
    await expect(canceled).rejects.not.toBeInstanceOf(MoneyGateTimeoutError);
    // The database's clock and this one can differ by a few milliseconds.
    const endedAfter = async (ms: number): Promise<unknown> => {
      const now = vi.spyOn(performance, 'now').mockReturnValueOnce(0).mockReturnValue(ms);
      try {
        return await withGateLimit(db, 'money_gate_13', 1_000, (tx) =>
          tx.execute(sql`select pg_cancel_backend(pg_backend_pid())`),
        ).catch((error: unknown) => error);
      } finally {
        now.mockRestore();
      }
    };
    expect(await endedAfter(995)).toBeInstanceOf(MoneyGateTimeoutError);
    expect(await endedAfter(980)).not.toBeInstanceOf(MoneyGateTimeoutError);
    await db.transaction(async (tx) => {
      const setting = async (): Promise<string | undefined> =>
        (
          await tx.execute<{ v: string }>(
            sql`select current_setting('statement_timeout') as v`,
            'objects',
          )
        )[0]?.v;
      const before = await setting();
      expect(await withGateLimit(tx, 'money_gate_13', 100, setting)).toBe('100ms');
      expect(await setting()).toBe(before);
      await expect(
        withGateLimit(tx, 'money_gate_13', 100, (inner) => inner.execute(sql`select pg_sleep(30)`)),
      ).rejects.toBeInstanceOf(MoneyGateTimeoutError);
      expect(await setting()).toBe(before);
    });
  });
});

/** A bundle on disk, of the base rows by default, and its `loading` row, ready for loadMoneyBundle. */
async function prepared(
  rows: MoneyFixtureRows = baseMoneyRows(world),
): Promise<{ bundleId: string; path: string }> {
  const fx = buildMoneyFixture(rows, { version: nextVersion() });
  return {
    path: await writeMoneyFixture(fx, dir),
    bundleId: await insertLoadingMoneyBundle(db, fx.version),
  };
}
