import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOADER_SCHEMA_REVISION } from '@citizenrun/shared';
import {
  KindBundleStatsSchema,
  MONEY_KIND_FILES,
  categoryBreakdownKey,
  moneyReportKey,
  seatCycleKey,
} from '@citizenrun/shared/kinds';
import { personCycleKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import {
  fixtureEnqueue,
  getTestDb,
  insertCandidacy,
  insertCandidacyFiling,
  insertPerson,
} from '../testing/index.ts';
import {
  FIXTURE_CAMPAIGN,
  FIXTURE_CHECKED_AT,
  FIXTURE_GIVER,
  TOTALS_AGREE,
  campaignLink,
  personCycle,
  spendingRows,
  topicBundle,
  topicChecks,
  totalsCheckRows,
} from './__fixtures__/money/build.ts';
import type { MoneyFixtureRows } from './__fixtures__/money/build.ts';
import {
  FIXTURE_OFFICE_KEY,
  MONEY_LOAD_NOW,
  firstFailedGate,
  insertMoneyWorld,
  loadMoneyFixture,
  snapshotMoney,
} from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld } from './__fixtures__/money/world.ts';
import { loadMoneyBundle } from './load-money.ts';
import type { MoneyLoadResult } from './load-money.ts';
import { diskReader } from './reader.ts';

// The unchanged files of a money edition (D-1140): left out only with what they are joined to, and
// never with another result than when every file is read.

const LOBBYING_URL = 'https://data.wa.gov/resource/zz-fixture.json';
const TIMEOUT = 120_000;

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;
let second = 0;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-unchanged-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Rows of every money file: the federal and the state base with topics, spending, lobbying and more. */
function everyFile(): Required<MoneyFixtureRows> {
  const topics = topicBundle(world).rows;
  const spending = spendingRows(world);
  const cycle = (year: number): string =>
    personCycleKey({ personKey: world.personA, scope: 'federal', cycle: year });
  return {
    ...totalsCheckRows(world, TOTALS_AGREE),
    entity_topic_links: topics.entity_topic_links ?? [],
    issue_money_lists: topics.issue_money_lists ?? [],
    state_lobbying_rows: [
      {
        source_key: 'lobby:WA:zz-fixture:employer-1',
        scope: 'WA',
        kind: 'employer_year',
        year: 2025,
        period_from: '2025-01-01',
        period_to: '2025-12-31',
        employer_display_name: 'Fixture Employer 1',
        employer_names_as_filed: ['FIXTURE EMPLOYER 1'],
        entity_key: `fec:${FIXTURE_GIVER}`,
        person_key: null,
        official_role_text: null,
        compensation_cents: 1_200_000,
        expenses_cents: 30_000,
        amount_cents: null,
        amount_text: null,
        benefit_kind: null,
        cross_check: 'agrees',
        cross_check_cents: 1_230_000,
        source_url: LOBBYING_URL,
        checked_at: FIXTURE_CHECKED_AT,
      },
    ],
    donor_categories: [
      {
        code: 'naics-11',
        kind: 'industry',
        name: 'Fixture category 10',
        sort: 10,
        basis_source: 'census-naics-2022',
        basis_code: '11',
        basis_url: 'https://www.census.gov/naics/',
        scheme_version: 'fixture-1',
      },
    ],
    money_category_breakdowns: [
      {
        source_key: categoryBreakdownKey('federal', 2026, 'person', world.personA, 'individuals'),
        scope: 'federal',
        cycle: 2026,
        subject_kind: 'person',
        person_key: world.personA,
        entity_key: null,
        givers: 'individuals',
        withheld: null,
        base_cents: 600,
        lines: [{ code: 'naics-11', cents: 600 }],
        smaller_cents: null,
        smaller_includes_not_classified: false,
        not_classified_cents: 0,
        agreement: 'no_second_source',
        second_source_cents: null,
        scheme_version: 'fixture-1',
        source_url: 'https://www.fec.gov/data/receipts/individual-contributions/',
        checked_at: FIXTURE_CHECKED_AT,
      },
    ],
    money_win_benchmarks: [
      {
        source_key: 'federal|us-house|ZZ|2026',
        scope: 'federal',
        office_type_id: 'us-house',
        state: 'ZZ',
        level: 'federal',
        cycles: [2026, 2024],
        sample: 2,
        median_receipts_cents: null,
        group_level: 'state',
        winner_person_cycles: [cycle(2024), cycle(2026)],
        checked_at: FIXTURE_CHECKED_AT,
      },
    ],
    money_spending_lines: spending.money_spending_lines,
    money_spending_payees: spending.money_spending_payees,
    money_reports: [
      {
        source_key: moneyReportKey({
          scope: 'federal',
          cycle: 2026,
          filerId: FIXTURE_CAMPAIGN,
          coverageFrom: '2026-01-01',
          coverageThrough: '2026-03-31',
        }),
        scope: 'federal',
        cycle: 2026,
        filer_kind: 'fec_committee',
        fec_committee_id: FIXTURE_CAMPAIGN,
        state_filer_id: null,
        report_name: null,
        coverage_from: '2026-01-01',
        coverage_through: '2026-03-31',
        filed_on: null,
        receipts_cents: 100,
        spent_cents: 0,
        cash_on_hand_cents: null,
        debts_cents: null,
        source_url: `https://www.fec.gov/data/committee/${FIXTURE_CAMPAIGN}/?cycle=2026`,
        checked_at: FIXTURE_CHECKED_AT,
      },
    ],
    money_seat_cycles: [
      {
        source_key: seatCycleKey({
          scope: 'federal',
          officeKey: FIXTURE_OFFICE_KEY,
          electionDate: '2024-11-05',
          filerId: 'H9ZZ00001',
        }),
        scope: 'federal',
        cycle: 2024,
        office_key: FIXTURE_OFFICE_KEY,
        election_date: '2024-11-05',
        finish: 'winner',
        person_key: world.personA,
        filer_kind: 'fec_candidate',
        fec_candidate_id: 'H9ZZ00001',
        state_filer_id: null,
        total_receipts_cents: 100,
        total_spent_cents: 0,
        through: null,
        source_url: 'https://www.fec.gov/data/candidate/H9ZZ00001/?cycle=2024',
        checked_at: FIXTURE_CHECKED_AT,
      },
    ],
    override_resolutions: [],
    record_report_resolutions: [],
  };
}

async function load(
  rows: MoneyFixtureRows,
  options: { now?: Date; approved?: boolean } = {},
): Promise<{ bundleId: string; result: MoneyLoadResult }> {
  second += 1;
  return loadMoneyFixture(
    db,
    dir,
    {
      rows: structuredClone(rows),
      options: {
        version: `20260601T1500${String(second % 60).padStart(2, '0')}Z-money`,
        schemaRevision: LOADER_SCHEMA_REVISION,
        checks: topicChecks(),
        scopes: ['federal', 'ZZ'],
      },
    },
    { enqueue, approved: options.approved ?? false, now: options.now ?? MONEY_LOAD_NOW },
  );
}

async function loaded(
  rows: MoneyFixtureRows,
  options: { now?: Date; approved?: boolean } = {},
): Promise<MoneyLoadResult> {
  const { result } = await load(rows, options);
  expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
  expect(result.status).toBe('loaded');
  return result;
}

/** The files a load read, sorted. */
const readBy = (result: MoneyLoadResult): string[] =>
  (result.stats.parts_loaded ?? []).map((key) => key.replace('/', '')).sort();
const leftOut = (result: MoneyLoadResult): readonly string[] => result.stats.skipped_files ?? [];

/** Every row of the money tables, those snapshotMoney leaves out too. */
async function tables(): Promise<Record<string, string>> {
  const snapshot = await snapshotMoney(db);
  for (const table of ['money_category_breakdowns', 'donor_categories', 'money_win_benchmarks']) {
    const [row] = await db.execute<{ rows: string }>(
      sql`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text), '[]'::jsonb)::text as rows
          from ${sql.identifier(table)} t`,
      'objects',
    );
    snapshot[table] = row?.rows ?? '[]';
  }
  return snapshot;
}

/** Makes the next load read every file, as when the live edition's state is not known. */
async function forgetState(): Promise<void> {
  await db.execute(
    sql`update data_bundles set stats = stats - 'source_state' where kind = 'money'`,
  );
}

const RESOLUTIONS = ['override_resolutions', 'record_report_resolutions'];
const EVERY = [...MONEY_KIND_FILES].sort();

describe('the unchanged files of a money edition', () => {
  it(
    'are left out of the next load of the day, and the one after it',
    { timeout: TIMEOUT },
    async () => {
      const first = await loaded(everyFile());
      expect(readBy(first)).toEqual(EVERY);
      expect(first.stats.skipped_files).toBeUndefined();
      const before = await tables();
      for (let n = 0; n < 2; n += 1) {
        const next = await loaded(everyFile());
        expect(readBy(next)).toEqual(RESOLUTIONS);
        expect([...leftOut(next), ...RESOLUTIONS].sort()).toEqual(EVERY);
        // Every checksum is kept, so the load after this one has all to compare with.
        expect(Object.keys(next.stats.files ?? {})).toHaveLength(EVERY.length);
      }
      expect(await tables()).toEqual(before);
      const [row] = await db.execute<{ stats: unknown }>(
        sql`select stats from data_bundles order by loaded_at desc, version desc limit 1`,
        'objects',
      );
      expect(KindBundleStatsSchema.safeParse(row?.stats).success).toBe(true);
      // It says of its tables and its people what a load that reads every file says.
      const partly = await loaded(everyFile());
      await forgetState();
      const whole = await loaded(everyFile());
      expect(readBy(whole)).toEqual(EVERY);
      expect(partly.stats.counts).toEqual(whole.stats.counts);
      expect(partly.stats.new_money_people).toEqual(whole.stats.new_money_people);
      expect(whole.stats.new_money_people).toEqual({ ZZ: [], federal: [] });
    },
  );

  it(
    'whichever file changed, its checks pass and the tables are those of a load that reads all',
    { timeout: 4 * TIMEOUT },
    async () => {
      await loaded(everyFile());
      const before = await tables();
      const partly: string[] = [];
      for (const file of MONEY_KIND_FILES) {
        // Another checksum of the live edition for the same rows: the load takes the file as changed.
        await db.execute(
          sql`update data_bundles set stats = jsonb_set(stats, ${sql.param(['files', `${file}/`])}::text[],
                                                        to_jsonb(repeat('0', 64)))
              where kind = 'money'`,
        );
        const result = await loaded(everyFile());
        expect(readBy(result), file).toContain(file);
        if (leftOut(result).length > 0) {
          partly.push(file);
        }
        for (const [table, counts] of Object.entries(result.stats.counts)) {
          expect([counts.inserted, counts.updated, counts.retired], `${file}: ${table}`).toEqual([
            0, 0, 0,
          ]);
        }
        expect(await tables(), file).toEqual(before);
      }
      // Something is saved for most files, so the loop above looked at loads of a part.
      expect(partly.length).toBeGreaterThan(12);
    },
  );

  it(
    'a changed row is written with the comparisons of its receipts, as when all is read',
    { timeout: TIMEOUT },
    async () => {
      await loaded(everyFile());
      const next = everyFile();
      const spending = next.money_spending_lines[0];
      const lobbying = next.state_lobbying_rows[0];
      if (spending === undefined || lobbying === undefined) {
        throw new Error('No rows.');
      }
      lobbying.employer_display_name = 'Fixture Employer One';
      lobbying.compensation_cents = 1_199_000;
      const partly = await loaded(next);
      expect(partly.stats.counts.state_lobbying_rows?.updated).toBe(1);
      expect(leftOut(partly)).toEqual(
        expect.arrayContaining(['money_receipts', 'money_comparisons']),
      );
      const after = await tables();
      await forgetState();
      const whole = await loaded(next);
      expect(readBy(whole)).toEqual(EVERY);
      expect(
        Object.values(whole.stats.counts).every((c) => c.inserted + c.updated + c.retired === 0),
      ).toBe(true);
      expect(await tables()).toEqual(after);

      // A receipt that no longer fits its comparison is refused: the unchanged comparisons are read.
      const receipts = everyFile();
      receipts.state_lobbying_rows = next.state_lobbying_rows;
      receipts.money_receipts = receipts.money_receipts.filter(
        (row) => row.channel !== 'earmarked_through',
      );
      const { result } = await load(receipts);
      expect(result.status).toBe('rejected');
      expect(firstFailedGate(result)).toBe('money_gate_13');
    },
  );

  it('receipts that are left out hold no load for being fewer', { timeout: TIMEOUT }, async () => {
    await loaded(everyFile());
    const next = everyFile();
    const benchmark = next.money_win_benchmarks[0];
    if (benchmark === undefined) {
      throw new Error('No benchmark.');
    }
    // The cycles are read with their benchmarks, the receipts those cycles are made of are not.
    benchmark.checked_at = '2026-06-01T09:00:00.000Z';
    const result = await loaded(next);
    expect(readBy(result)).toContain('money_person_cycles');
    expect(leftOut(result)).toContain('money_receipts');
    expect(result.stats.holds).toEqual([]);
  });
});

describe('every money file is read', () => {
  it('on the first load of a day', { timeout: TIMEOUT }, async () => {
    // The day turns at 11:00 UTC, in the last zone of the country.
    await loaded(everyFile(), { now: new Date('2026-06-02T10:00:00Z') });
    expect(readBy(await loaded(everyFile(), { now: new Date('2026-06-02T10:59:00Z') }))).toEqual(
      RESOLUTIONS,
    );
    expect(readBy(await loaded(everyFile(), { now: new Date('2026-06-02T11:00:00Z') }))).toEqual(
      EVERY,
    );
  });

  it('when an edition lists other files', { timeout: TIMEOUT }, async () => {
    await loaded(everyFile());
    const fewer: MoneyFixtureRows = everyFile();
    delete fewer.money_spending_payees;
    const listed = EVERY.filter((file) => file !== 'money_spending_payees');
    expect(readBy(await loaded(fewer))).toEqual(listed);
    expect(readBy(await loaded(fewer))).toEqual(RESOLUTIONS);
    expect(readBy(await loaded(everyFile()))).toEqual(EVERY);
  });

  it('when the live edition itself is loaded again', { timeout: TIMEOUT }, async () => {
    const { bundleId, result } = await load(everyFile());
    expect(result.status).toBe('loaded');
    const [bundle] = await db.execute<{ version: string }>(
      sql`select version from data_bundles where id = ${bundleId}::uuid`,
      'objects',
    );
    const path = join(dir, bundle?.version ?? '', 'manifest.json');
    const again = await loadMoneyBundle(db, diskReader(path), path, {
      bundleId,
      approved: false,
      now: MONEY_LOAD_NOW,
      enqueue,
    });
    expect(readBy(again)).toEqual(EVERY);
  });

  it('after an edition that was rejected since', { timeout: TIMEOUT }, async () => {
    const { bundleId } = await load(everyFile());
    // A reload of the live edition was refused: its rows stand, its status says otherwise.
    await db.execute(sql`update data_bundles set status = 'rejected' where id = ${bundleId}::uuid`);
    expect(readBy(await loaded(everyFile()))).toEqual(EVERY);
  });

  it(
    'when a person was merged, a filing found another person or a member of Congress changed',
    { timeout: 2 * TIMEOUT },
    async () => {
      const filing = await insertCandidacyFiling(db);
      await db.execute(sql`update candidacy_filings set created_at = '2026-05-01T00:00:00Z'`);
      await loaded(everyFile());
      expect(leftOut(await loaded(everyFile())).length).toBeGreaterThan(0);

      const survivor = await insertPerson(db);
      const other = await insertPerson(db);
      await db.execute(
        sql`update people set merged_into = ${survivor.id}::uuid where id = ${other.id}::uuid`,
      );
      expect(readBy(await loaded(everyFile()))).toEqual(EVERY);
      expect(leftOut(await loaded(everyFile())).length).toBeGreaterThan(0);

      await db.execute(
        sql`update candidacies set person_id = ${survivor.id}::uuid where id = ${filing.candidacyId}::uuid`,
      );
      expect(readBy(await loaded(everyFile()))).toEqual(EVERY);

      await db.execute(
        sql`insert into officeholders (id, source_key, office_id, person_id)
          values (gen_random_uuid(), 'fixture-member', ${world.officeId}::uuid, ${survivor.id}::uuid)`,
      );
      expect(readBy(await loaded(everyFile()))).toEqual(EVERY);
      // A filing that came after the last load is no reason: no row waited for it.
      await insertCandidacyFiling(db);
      expect(leftOut(await loaded(everyFile())).length).toBeGreaterThan(0);
    },
  );
});

describe('what waits is read again', () => {
  it('rows of a person whose filing was not known', { timeout: TIMEOUT }, async () => {
    const filingKey = 'ZZ|fixture-src|2026-11-03|fixture office|Fixture Person';
    const rows = everyFile();
    rows.state_lobbying_rows.push({
      ...rows.state_lobbying_rows[0],
      source_key: 'lobby:WA:zz-fixture-l7:official-2',
      kind: 'official_employment',
      period_from: null,
      period_to: null,
      entity_key: null,
      person_key: `filing:${filingKey}`,
      official_role_text: 'Legislator',
      compensation_cents: null,
      expenses_cents: null,
      amount_cents: 500_000,
      amount_text: '$5,000 per year',
      benefit_kind: 'employment',
      cross_check: 'single_source',
      cross_check_cents: null,
    });
    expect((await loaded(rows)).stats.pending_filings).toBe(1);
    await insertCandidacyFiling(db, { filingKey });
    const next = await loaded(rows);
    expect(next.stats.pending_filings).toBe(0);
    expect(next.stats.counts.state_lobbying_rows?.inserted).toBe(1);
    expect(leftOut(await loaded(rows))).toContain('state_lobbying_rows');
  });

  it('the campaign of a seat whose person was not known', { timeout: TIMEOUT }, async () => {
    const filingKey = 'ZZ|fixture-src|2026-11-03|fixture office|Fixture Person';
    const rows = everyFile();
    rows.money_seat_cycles = rows.money_seat_cycles.map((row) => ({
      ...row,
      person_key: `filing:${filingKey}`,
    }));
    expect((await loaded(rows)).stats.pending_filings).toBe(1);
    await insertCandidacyFiling(db, { filingKey });
    const next = await loaded(rows);
    expect(next.stats.pending_filings).toBe(0);
    expect(next.stats.counts.money_seat_cycles?.inserted).toBe(1);
    expect(leftOut(await loaded(rows))).toContain('money_seat_cycles');
  });

  it(
    'the spending, its payees and the reports of a campaign whose person was not known',
    { timeout: TIMEOUT },
    async () => {
      const filingKey = 'ZZ|fixture-src|2026-11-03|fixture office|Fixture Person';
      const other = 'C99999830';
      const rows = everyFile();
      // The campaign's rows again, for a committee linked to that person alone.
      const ofOther = (list: Record<string, unknown>[]): Record<string, unknown>[] =>
        list.map(
          (row) =>
            JSON.parse(JSON.stringify(row).replaceAll(FIXTURE_CAMPAIGN, other)) as Record<
              string,
              unknown
            >,
        );
      rows.finance_filer_links.push(campaignLink(`filing:${filingKey}`, other, 2026));
      const campaign = {
        money_spending_lines: ofOther(rows.money_spending_lines),
        money_spending_payees: ofOther(rows.money_spending_payees),
        money_reports: ofOther(rows.money_reports),
      };
      rows.money_spending_lines.push(...campaign.money_spending_lines);
      rows.money_spending_payees.push(...campaign.money_spending_payees);
      rows.money_reports.push(...campaign.money_reports);
      const waiting = Object.values(campaign).flat().length;
      expect((await loaded(rows)).stats.pending_filings).toBe(waiting + 1);

      await insertCandidacyFiling(db, { filingKey });
      const next = await loaded(rows);
      expect(next.stats.pending_filings).toBe(0);
      for (const [file, waited] of Object.entries(campaign)) {
        expect(waited.length, file).toBeGreaterThan(0);
        expect(next.stats.counts[file]?.inserted, file).toBe(waited.length);
      }
      expect(leftOut(await loaded(rows))).toEqual(expect.arrayContaining(Object.keys(campaign)));
    },
  );

  it('the benchmark of a winner whose filing was not known', { timeout: TIMEOUT }, async () => {
    const filingKey = 'ZZ|fixture-src|2026-11-03|fixture office|Fixture Person';
    const personKey = `filing:${filingKey}`;
    const rows = everyFile();
    rows.finance_filer_links.push(campaignLink(personKey, 'C99999830', 2026));
    rows.money_person_cycles.push(personCycle(personKey, 2026, { linked_committees: [] }));
    rows.money_win_benchmarks = rows.money_win_benchmarks.map((row) => ({
      ...row,
      sample: 3,
      winner_person_cycles: [
        ...(row.winner_person_cycles as string[]),
        personCycleKey({ personKey, scope: 'federal', cycle: 2026 }),
      ].sort(),
    }));
    const first = await loaded(rows);
    expect(first.stats.pending_filings).toBe(3);
    expect(first.stats.counts.money_win_benchmarks?.inserted).toBe(0);
    await insertCandidacyFiling(db, { filingKey });
    const next = await loaded(rows);
    expect(next.stats.pending_filings).toBe(0);
    expect(next.stats.counts.money_win_benchmarks?.inserted).toBe(1);
    expect(leftOut(await loaded(rows))).toContain('money_win_benchmarks');
  });

  it('the coverage a race held back', { timeout: TIMEOUT }, async () => {
    const coverage = async (): Promise<string | undefined> => {
      const [row] = await db.execute<{ coverage: string }>(
        sql`select coverage from money_person_cycles
            where person_id = ${world.personAId}::uuid and cycle = 2026 and scope = 'federal'`,
        'objects',
      );
      return row?.coverage;
    };
    await insertCandidacy(db, { personId: world.personAId, electionId: world.electionId });
    const rival = await insertCandidacy(db, {
      personId: world.personBId,
      electionId: world.electionId,
    });
    expect((await loaded(everyFile())).stats.race_downgrades).toBe(1);
    expect(await coverage()).toBe('race_pending');
    await db.execute(sql`update candidacies set status = 'withdrawn' where id = ${rival.id}::uuid`);
    const next = await loaded(everyFile());
    expect(readBy(next)).toContain('money_person_cycles');
    expect(leftOut(next)).toContain('money_receipts');
    expect(next.stats.race_downgrades).toBe(0);
    expect(await coverage()).toBe('covered');
  });
});
