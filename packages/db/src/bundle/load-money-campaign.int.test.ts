import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CAMPAIGN_FIGURES_REVISION,
  COUNTY_SITE_REVISION,
  LOADER_SCHEMA_REVISION,
} from '@citizenrun/shared';
import { personCycleKey } from '@citizenrun/shared/funding';
import { categoryBreakdownKey, moneyReportKey, seatCycleKey } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { fixtureEnqueue, getTestDb } from '../testing/index.ts';
import {
  FIXTURE_CAMPAIGN,
  FIXTURE_CHECKED_AT,
  baseMoneyRows,
  campaignLink,
  personCycle,
  spendingRows,
} from './__fixtures__/money/build.ts';
import type { MoneyFixtureOptions, MoneyFixtureRows } from './__fixtures__/money/build.ts';
import {
  FIXTURE_OFFICE_KEY,
  firstFailedGate,
  insertMoneyWorld,
  loadMoneyFixture,
  snapshotMoney,
} from './__fixtures__/money/world.ts';
import type { InsertedMoneyWorld } from './__fixtures__/money/world.ts';
import type { MoneyLoadResult } from './load-money.ts';

// What CAMPAIGN_FIGURES_REVISION adds, through PIPE-money-loader: the campaign and place figures of a
// period, the winners' median spending, the reports, the campaigns of a seat, the source's own day and
// a local scope on the breakdown and benchmark rows. No real person, office or amount.

let db: Db;
let dir: string;
let world: InsertedMoneyWorld;
let enqueue: Enqueue;
let second = 0;

beforeEach(async () => {
  db = getTestDb();
  dir = await mkdtemp(join(tmpdir(), 'money-campaign-'));
  world = await insertMoneyWorld(db);
  enqueue = await fixtureEnqueue();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const CAMPAIGN = {
  total_spent_cents: 0,
  candidate_loans_repaid_cents: 30_000,
  cash_on_hand_cents: -500,
  debts_cents: 0,
  balances_as_of: '2026-03-31',
  covered_from: '2025-01-01',
};
const PLACE = {
  place_base_cents: 900_000,
  home_state_cents: 500_000,
  home_district_cents: 200_000,
  district_unsure_cents: 0,
  place_gift_count: 140,
  place_min_donors: 6,
};
/** The gift figures the place shares are a part of: six gifts have no state on file. */
const GIFTS = {
  gift_donor_count: 90,
  gift_count: 146,
  gift_cents: 905_000,
  gift_median_cents: 5_000,
  gift_through: '2026-03-31',
};
const FIGURES = { ...CAMPAIGN, ...GIFTS, ...PLACE };
const COMMITTEE_URL = `https://www.fec.gov/data/committee/${FIXTURE_CAMPAIGN}/?cycle=2026`;

function report(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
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
    report_name: 'April quarterly',
    coverage_from: '2026-01-01',
    coverage_through: '2026-03-31',
    filed_on: '2026-04-15',
    receipts_cents: 100_000,
    spent_cents: 0,
    cash_on_hand_cents: -500,
    debts_cents: null,
    source_url: COMMITTEE_URL,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

function seat(
  overrides: Record<string, unknown> & { office_key?: string; fec_candidate_id?: string } = {},
): Record<string, unknown> {
  const filerId = overrides.fec_candidate_id ?? 'H9ZZ00001';
  return {
    source_key: seatCycleKey({
      scope: 'federal',
      officeKey: overrides.office_key ?? FIXTURE_OFFICE_KEY,
      electionDate: '2024-11-05',
      filerId,
    }),
    scope: 'federal',
    cycle: 2024,
    office_key: FIXTURE_OFFICE_KEY,
    election_date: '2024-11-05',
    finish: 'winner',
    person_key: world.personA,
    filer_kind: 'fec_candidate',
    fec_candidate_id: filerId,
    state_filer_id: null,
    total_receipts_cents: 2_000_000,
    total_spent_cents: 1_900_000,
    through: '2024-12-31',
    source_url: `https://www.fec.gov/data/candidate/${filerId}/?cycle=2024`,
    checked_at: FIXTURE_CHECKED_AT,
    ...overrides,
  };
}

/** The base rows with every figure and file of the revision. */
function withCampaign(): MoneyFixtureRows {
  const rows: MoneyFixtureRows = { ...structuredClone(baseMoneyRows(world)) };
  rows.money_person_cycles = [
    personCycle(world.personA, 2026, {
      office_key: world.officeKey,
      election_key: world.electionKey,
      ...FIGURES,
    }),
    personCycle(world.personA, 2024),
  ];
  for (const scope of rows.money_scopes ?? []) {
    scope.source_changed_on = '2026-05-30';
  }
  rows.money_reports = [report()];
  rows.money_seat_cycles = [
    seat(),
    seat({
      fec_candidate_id: 'H9ZZ00002',
      finish: 'runner_up',
      person_key: null,
      total_spent_cents: null,
    }),
  ];
  return rows;
}

async function load(
  rows: MoneyFixtureRows,
  options: MoneyFixtureOptions = {},
): Promise<MoneyLoadResult> {
  second += 1;
  const { result } = await loadMoneyFixture(
    db,
    dir,
    {
      rows,
      options: {
        version: `20260601T1600${String(second % 60).padStart(2, '0')}Z-money`,
        schemaRevision: CAMPAIGN_FIGURES_REVISION,
        ...options,
      },
    },
    { enqueue },
  );
  return result;
}

async function loaded(rows: MoneyFixtureRows, options: MoneyFixtureOptions = {}): Promise<void> {
  const result = await load(rows, options);
  expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
  expect(result.status).toBe('loaded');
}

/** Loads the bundle, expects `gate` to refuse it with every live table as it was, and gives the detail. */
async function refused(rows: MoneyFixtureRows, gate: string): Promise<string> {
  const before = await snapshotMoney(db);
  const result = await load(rows);
  expect(result.status).toBe('rejected');
  expect(firstFailedGate(result)).toBe(gate);
  expect(await snapshotMoney(db)).toEqual(before);
  return result.stats.gates.find((found) => found.name === gate)?.detail ?? '';
}

async function rowsOf(table: string): Promise<Record<string, unknown>[]> {
  const found = await db.execute<{ row: Record<string, unknown> }>(
    sql`select to_jsonb(t) as row from ${sql.identifier(table)} t order by t.source_key`,
    'objects',
  );
  return found.map(({ row }) => row);
}

describe('a money bundle of CAMPAIGN_FIGURES_REVISION', () => {
  it('loads every figure and file, a filed zero as zero, and one of the revision before clears the figures', async () => {
    await loaded(withCampaign());
    const [before, now] = await rowsOf('money_person_cycles');
    expect(now).toMatchObject(FIGURES);
    expect(before).toMatchObject(
      Object.fromEntries(Object.keys(FIGURES).map((field) => [field, null])),
    );
    expect(await rowsOf('money_reports')).toEqual([
      expect.objectContaining({
        fec_committee_id: FIXTURE_CAMPAIGN,
        coverage_through: '2026-03-31',
        filed_on: '2026-04-15',
        spent_cents: 0,
        cash_on_hand_cents: -500,
        debts_cents: null,
      }),
    ]);
    expect(await rowsOf('money_seat_cycles')).toEqual([
      expect.objectContaining({
        office_id: world.officeId,
        finish: 'winner',
        person_id: world.personAId,
        total_spent_cents: 1_900_000,
      }),
      expect.objectContaining({ finish: 'runner_up', person_id: null, total_spent_cents: null }),
    ]);
    expect((await rowsOf('money_scopes')).map((row) => row.source_changed_on)).toEqual([
      '2026-05-30',
    ]);

    // An edition of the revision the writer sends today has none of them; the files it does not list
    // leave their tables as they are.
    await loaded(
      { ...structuredClone(baseMoneyRows(world)) },
      {
        schemaRevision: COUNTY_SITE_REVISION,
      },
    );
    for (const row of await rowsOf('money_person_cycles')) {
      expect(row).toMatchObject(
        Object.fromEntries(Object.keys(FIGURES).map((field) => [field, null])),
      );
    }
    expect(await rowsOf('money_reports')).toHaveLength(1);
    expect(await rowsOf('money_seat_cycles')).toHaveLength(2);
  });

  it('the next edition replaces the reports and the campaigns of a seat', async () => {
    await loaded(withCampaign());
    await loaded({ ...withCampaign(), money_reports: [], money_seat_cycles: [seat()] });
    expect(await rowsOf('money_reports')).toEqual([]);
    expect(await rowsOf('money_seat_cycles')).toHaveLength(1);
  });

  it('a file of it is refused in an edition of the revision before, and a later revision always', async () => {
    const early = await load(withCampaign(), { schemaRevision: COUNTY_SITE_REVISION });
    expect(early.status).toBe('rejected');
    expect(firstFailedGate(early)).toBe('schema_valid');
    const unknown = await load(withCampaign(), { schemaRevision: LOADER_SCHEMA_REVISION + 1 });
    expect(unknown.status).toBe('rejected');
    expect(firstFailedGate(unknown)).toBe('schema_compatible');
    expect(await rowsOf('money_person_cycles')).toEqual([]);
  });

  it('place shares with a part of four donors never load', async () => {
    const rows = withCampaign();
    Object.assign(rows.money_person_cycles?.[0] ?? {}, { place_min_donors: 4 });
    await refused(rows, 'schema_valid');
  });

  it('place shares that leave one gift without a state never load', async () => {
    const rows = withCampaign();
    Object.assign(rows.money_person_cycles?.[0] ?? {}, { gift_count: 141 });
    await refused(rows, 'schema_valid');
  });

  it('the reports and spending of a campaign whose one filing is not known yet are skipped and counted', async () => {
    const other = 'C99999899';
    const spending = spendingRows(world);
    const ofOther = (list: readonly Record<string, unknown>[]): Record<string, unknown>[] =>
      list.map(
        (row) =>
          JSON.parse(JSON.stringify(row).replaceAll(FIXTURE_CAMPAIGN, other)) as Record<
            string,
            unknown
          >,
      );
    const lines = ofOther(spending.money_spending_lines);
    const payees = ofOther(spending.money_spending_payees);
    const rows = (...links: Record<string, unknown>[]): MoneyFixtureRows => {
      const base = withCampaign();
      return {
        ...base,
        finance_filer_links: [...(base.finance_filer_links ?? []), ...links],
        money_reports: [report(), ...ofOther([report()])],
        money_spending_lines: [...spending.money_spending_lines, ...lines],
        money_spending_payees: [...spending.money_spending_payees, ...payees],
      };
    };
    const link = campaignLink('filing:zz-fixture-later', other, 2026);
    const result = await load(rows(link));
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.status).toBe('loaded');
    // The link itself, its report, its lines and their payees; the other campaign's rows load.
    expect(result.stats.pending_filings).toBe(2 + lines.length + payees.length);
    expect((await rowsOf('money_reports')).map((row) => row.fec_committee_id)).toEqual([
      FIXTURE_CAMPAIGN,
    ]);
    expect(await rowsOf('money_spending_lines')).toHaveLength(spending.money_spending_lines.length);
    expect(await rowsOf('money_spending_payees')).toHaveLength(
      spending.money_spending_payees.length,
    );

    // No link at all, or only a pending one that is not of an own campaign: still refused, though
    // another filing is pending.
    const elsewhere = campaignLink('filing:zz-fixture-later', 'C99999898', 2026);
    const joint = campaignLink('filing:zz-fixture-later', other, 2026, {
      fec_designation: 'J',
      link_kind: 'jfc',
      campaign_group: null,
    });
    for (const links of [[elsewhere], [elsewhere, joint]]) {
      const detail = await refused(rows(...links), 'money_gate_18');
      expect(detail).toContain(
        `fec:2026:${other}:report:2026-01-01:2026-03-31: no own campaign link`,
      );
    }
  });

  it('a report of a filer with no link, and an address off the money hosts, fail money_gate_18', async () => {
    const other = 'C99999899';
    const rows = withCampaign();
    rows.money_reports = [
      report({
        fec_committee_id: other,
        source_key: String(report().source_key).replace(FIXTURE_CAMPAIGN, other),
      }),
      report({ source_url: 'https://fixture.example.test/report' }),
    ];
    rows.money_seat_cycles = [seat({ source_url: 'https://fixture.example.test/seat' })];
    const detail = await refused(rows, 'money_gate_18');
    expect(detail).toContain(
      `fec:2026:${other}:report:2026-01-01:2026-03-31: no own campaign link`,
    );
    expect(detail).toContain(`${String(report().source_key)}: source_url is off the money hosts`);
    expect(detail).toContain(`${String(seat().source_key)}: source_url is off the money hosts`);
  });

  it('a seat whose office or person is not in the data fails references, and a filing not known yet waits', async () => {
    const at = (change: Parameters<typeof seat>[0]): MoneyFixtureRows => ({
      ...withCampaign(),
      money_seat_cycles: [seat(change)],
    });
    await refused(at({ office_key: 'zz-fixture-no-office' }), 'references');
    await refused(at({ person_key: 'fixture:nobody' }), 'references');
    await loaded(at({ person_key: 'filing:zz-fixture-later' }));
    expect(await rowsOf('money_seat_cycles')).toEqual([]);
  });
});

describe("the winners' median spending", () => {
  /** The two covered periods of person A, only the later of which has a spending total. */
  function benchmark(overrides: Record<string, unknown>): Record<string, unknown> {
    const key = (cycle: number) =>
      personCycleKey({ personKey: world.personA, scope: 'federal', cycle });
    return {
      source_key: 'federal|us-house|ZZ|2026',
      scope: 'federal',
      office_type_id: 'us-house',
      state: 'ZZ',
      level: 'federal',
      cycles: [2026, 2024],
      sample: 2,
      median_receipts_cents: null,
      spent_sample: 1,
      median_spent_cents: null,
      group_level: 'state',
      winner_person_cycles: [key(2024), key(2026)],
      checked_at: FIXTURE_CHECKED_AT,
      ...overrides,
    };
  }

  it('counts the winners with a spending total, a filed zero included', async () => {
    await loaded({ ...withCampaign(), money_win_benchmarks: [benchmark({})] });
    expect(await rowsOf('money_win_benchmarks')).toEqual([
      expect.objectContaining({ spent_sample: 1, median_spent_cents: null }),
    ]);
  });

  it('a benchmark with a winner whose filing is not known yet waits, and one with an unknown winner is refused', async () => {
    const later = 'filing:zz-fixture-later';
    const pending = personCycleKey({ personKey: later, scope: 'federal', cycle: 2026 });
    const known = benchmark({});
    const rows = (winners: string[]): MoneyFixtureRows => {
      const base = withCampaign();
      const waits = benchmark({
        source_key: 'federal|us-house|US|2026',
        state: null,
        group_level: 'national',
        sample: winners.length,
        winner_person_cycles: [...winners].sort(),
      });
      return {
        ...base,
        money_person_cycles: [
          ...(base.money_person_cycles ?? []),
          personCycle(later, 2026, { linked_committees: [] }),
        ],
        money_win_benchmarks: [known, waits],
      };
    };
    const winners = known.winner_person_cycles as string[];
    const result = await load(rows([...winners, pending]));
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(result.status).toBe('loaded');
    // The person cycle and the national benchmark; the state's own names no pending winner.
    expect(result.stats.pending_filings).toBe(2);
    expect((await rowsOf('money_win_benchmarks')).map((row) => row.source_key)).toEqual([
      known.source_key,
    ]);

    const nobody = personCycleKey({
      personKey: 'filing:zz-fixture-none',
      scope: 'federal',
      cycle: 2026,
    });
    expect(await refused(rows([...winners, nobody]), 'money_gate_17')).toContain(
      'a winner is no staged person cycle',
    );
  });

  it('a sample that is not the number of them fails money_gate_17', async () => {
    const detail = await refused(
      { ...withCampaign(), money_win_benchmarks: [benchmark({ spent_sample: 2 })] },
      'money_gate_17',
    );
    expect(detail).toContain('the spending median does not recompute');
  });

  it('a local scope loads on a benchmark and on a breakdown', async () => {
    const scope = 'ZZ-TOWN';
    const rows = withCampaign();
    rows.money_win_benchmarks = [
      benchmark({
        source_key: `${scope}|us-house|ZZ|2025`,
        scope,
        level: 'local',
        cycles: [2025],
        sample: 0,
        spent_sample: null,
        winner_person_cycles: [],
      }),
    ];
    rows.donor_categories = [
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
    ];
    rows.money_category_breakdowns = [
      {
        source_key: categoryBreakdownKey(scope, 2025, 'person', world.personA, 'committees'),
        scope,
        cycle: 2025,
        subject_kind: 'person',
        person_key: world.personA,
        entity_key: null,
        givers: 'committees',
        withheld: null,
        base_cents: 600,
        lines: [{ code: 'naics-11', cents: 600 }],
        smaller_cents: null,
        smaller_includes_not_classified: false,
        not_classified_cents: 0,
        agreement: 'no_second_source',
        second_source_cents: null,
        scheme_version: 'fixture-1',
        source_url: 'https://money.example.test/report/1',
        checked_at: FIXTURE_CHECKED_AT,
      },
    ];
    await loaded(rows);
    for (const table of ['money_win_benchmarks', 'money_category_breakdowns']) {
      expect((await rowsOf(table)).map((row) => row.scope)).toEqual([scope]);
    }
  });
});
