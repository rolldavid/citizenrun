import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  checkLobbyingAdapters,
  DuplicateLobbyingAdapterError,
  STATE_LOBBYING_ADAPTERS,
} from './adapters.ts';
import {
  LOBBYING_EDITIONS_KEY,
  editionsDiffer,
  readLobbyingEditions,
  storedEditions,
  writeStateEditions,
} from './editions.ts';
import { LobbyingReviewSchema } from './review.ts';
import type { LobbyingReview } from './review.ts';
import { StateLobbyingRowSchema, personalFields, plainAmountCents } from './rows.ts';
import type { StateLobbyingRow } from './rows.ts';
import {
  LOBBYING_FIRST_YEAR,
  STATE_LOBBYING_CONFLICTS_FILE,
  STATE_LOBBYING_REPORT_FILE,
  STATE_LOBBYING_ROWS_FILE,
  heldLegislativeOffice,
  lobbyingStates,
  lobbyingYears,
  makeStateLobbyingStage,
  runStateLobbying,
} from './run.ts';
import type { StateLobbyingConflicts, StateLobbyingDeps, StateLobbyingReport } from './run.ts';
import {
  employerYear,
  fixturePeople,
  fixtureReview,
  officialRecord,
  recordingOutput,
  scriptedAdapter,
  streamFetcher,
  term,
} from './testing.ts';
import type { ScriptedAdapterInput } from './testing.ts';

const NOW = new Date('2026-12-13T12:00:00.000Z');

function setup(
  input: ScriptedAdapterInput,
  review: LobbyingReview | null = fixtureReview(),
  people = fixturePeople(),
) {
  const { entry, calls } = scriptedAdapter(input);
  const fetcher = streamFetcher(() => undefined);
  const { log, lines } = captureLogger();
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
  const deps: StateLobbyingDeps = {
    adapters: [entry],
    review: () => review,
    people: () => Promise.resolve(people),
  };
  const out = recordingOutput();
  return { ctx, deps, out, calls, fetcher, lines, bucket };
}

async function run(
  input: ScriptedAdapterInput,
  review?: LobbyingReview | null,
  people = fixturePeople(),
) {
  const s = setup(input, review, people);
  const result = await runStateLobbying(s.ctx, 'ZZ', { out: s.out }, s.deps);
  const rows = (s.out.rows.get(STATE_LOBBYING_ROWS_FILE) ?? []) as StateLobbyingRow[];
  const report = s.out.json.get(STATE_LOBBYING_REPORT_FILE) as StateLobbyingReport | undefined;
  const conflicts = s.out.json.get(STATE_LOBBYING_CONFLICTS_FILE) as
    StateLobbyingConflicts | undefined;
  const dropped = (reason: string): number =>
    report?.dropped.find((d) => d.reason === reason)?.count ?? 0;
  return { ...s, result, rows, report, conflicts, dropped };
}

describe('state lobbying run', () => {
  it('the years run from 2018 to the current calendar year', () => {
    expect(LOBBYING_FIRST_YEAR).toBe(2018);
    expect(lobbyingYears('2026-12-14')).toEqual([
      2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026,
    ]);
    // A fixed floor, not a rolling window: a new year adds one and drops none.
    expect(lobbyingYears('2027-01-01')).toEqual([...lobbyingYears('2026-12-14'), 2027]);
    expect(lobbyingYears('2018-06-30')).toEqual([2018]);
  });

  it('the run asks the adapter for every year from 2018, and a 2018 employer year is a row', async () => {
    const asked: number[][] = [];
    const s = setup({});
    const [entry] = s.deps.adapters;
    if (entry === undefined) throw new Error('no adapter');
    const deps: StateLobbyingDeps = {
      ...s.deps,
      adapters: [
        {
          ...entry,
          create: () => {
            const adapter = entry.create();
            return {
              ...adapter,
              employerYears: async function* (ctx, years) {
                asked.push([...years]);
                yield* adapter.employerYears(ctx, years);
                yield employerYear({ employerId: '11', year: 2018, compensationCents: 7_000 });
              },
              report: () => adapter.report(),
            };
          },
        },
      ],
    };
    await runStateLobbying(s.ctx, 'ZZ', { out: s.out }, deps);
    const years = lobbyingYears(s.ctx.today);
    expect(years[0]).toBe(2018);
    expect(asked).toEqual([years]);
    const report = s.out.json.get(STATE_LOBBYING_REPORT_FILE) as StateLobbyingReport | undefined;
    expect(report?.years).toEqual(years);
    const rows = (s.out.rows.get(STATE_LOBBYING_ROWS_FILE) ?? []) as StateLobbyingRow[];
    expect(rows.find((row) => row.year === 2018)).toMatchObject({
      source_key: 'lobby:ZZ:zz-lobby-employers:11-2018',
      kind: 'employer_year',
      compensation_cents: 7_000,
    });
  });

  it('no reviewed file refuses with no_reviewed_lobbying_table and makes no request', async () => {
    for (const review of [null, fixtureReview({ reviewed_on: null })]) {
      const r = await run({ employerYears: [employerYear({ employerId: '11' })] }, review);
      expect(r.result.skipped).toBe(true);
      expect(r.calls).toEqual([]);
      expect(r.fetcher.requests).toEqual([]);
      expect(r.out.order).toEqual([]);
      expect(r.bucket.keys()).toEqual([]);
      const refused = r.lines.filter((line) => line.parsed['event'] === 'money_lobbying.refused');
      expect(refused.map((line) => [line.parsed['state'], line.parsed['reason']])).toEqual([
        ['ZZ', 'no_reviewed_lobbying_table'],
      ]);
    }
  });

  it('a state with no adapter is refused with no_adapter', async () => {
    const s = setup({});
    const result = await runStateLobbying(s.ctx, 'YY', { out: s.out }, s.deps);
    expect(result.skipped).toBe(true);
    expect(s.lines.some((line) => line.parsed['reason'] === 'no_adapter')).toBe(true);
    expect(s.out.order).toEqual([]);
  });

  it('an unreviewed spelling writes no row and is counted', async () => {
    const r = await run({
      employerYears: [
        employerYear({ employerId: '11' }),
        employerYear({ employerId: '15', employerNameAsFiled: 'Fixture Employer 15' }),
      ],
    });
    expect(r.rows.map((row) => row.employer_display_name)).toEqual(['Fixture Employer One']);
    expect(JSON.stringify(r.rows)).not.toContain('Fixture Employer 15');
    expect(r.dropped('unreviewed_employer')).toBe(1);
  });

  it('a not_organisation spelling writes no row', async () => {
    const r = await run({
      employerYears: [
        employerYear({ employerId: '19', employerNameAsFiled: 'fixture employer 19.' }),
      ],
    });
    expect(r.rows).toEqual([]);
    expect(r.dropped('not_organisation')).toBe(1);
    expect(r.dropped('unreviewed_employer')).toBe(0);
  });

  it('two spellings of one reviewed employer sum into one employer year', async () => {
    const r = await run({
      employerYears: [
        employerYear({
          employerId: '71',
          employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
          compensationCents: 1_000,
          expensesCents: null,
        }),
        employerYear({ employerId: '11', compensationCents: 2_000, expensesCents: null }),
        employerYear({
          employerId: '11',
          year: 2024,
          compensationCents: null,
          expensesCents: null,
        }),
      ],
    });
    const y2025 = r.rows.filter((row) => row.year === 2025);
    expect(y2025).toHaveLength(1);
    expect(y2025[0]).toMatchObject({
      source_key: 'lobby:ZZ:zz-lobby-employers:11-2025',
      kind: 'employer_year',
      employer_display_name: 'Fixture Employer One',
      employer_names_as_filed: ['FIXTURE EMPLOYER 11 INC', 'Fixture Employer 11'],
      compensation_cents: 3_000,
      expenses_cents: null,
      person_key: null,
      cross_check: 'single_source',
      cross_check_cents: null,
      source_url: 'https://example.org/l3/11',
      checked_at: '2026-12-13T12:00:00.000Z',
    });
    const y2024 = r.rows.find((row) => row.year === 2024);
    expect(y2024).toMatchObject({ compensation_cents: null, expenses_cents: null });
  });

  it('totals within a dollar agree, beyond conflict, absent single source', async () => {
    const review = fixtureReview({
      employers: [
        ...fixtureReview().employers,
        {
          key: 'lobby-employer:ZZ:fixture-employer-13',
          display_name: 'Fixture Employer Three',
          spellings: ['Fixture Employer 13'],
          kind: 'organisation',
          entity: null,
        },
      ],
    });
    const r = await run(
      {
        employerYears: [
          employerYear({ employerId: '11', compensationCents: 100_000, expensesCents: 5_000 }),
          employerYear({ employerId: '12', compensationCents: 100_000, expensesCents: 5_000 }),
          employerYear({ employerId: '13', compensationCents: 100_000, expensesCents: 5_000 }),
        ],
        crossChecks: [
          { employerId: '11', year: 2025, totalCents: 105_100 },
          { employerId: '12', year: 2025, totalCents: 105_101 },
        ],
      },
      review,
    );
    const byId = new Map(r.rows.map((row) => [row.source_key, row]));
    expect(byId.get('lobby:ZZ:zz-lobby-employers:11-2025')).toMatchObject({
      cross_check: 'agrees',
      cross_check_cents: 105_100,
    });
    expect(byId.get('lobby:ZZ:zz-lobby-employers:12-2025')).toMatchObject({
      cross_check: 'conflict',
      cross_check_cents: 105_101,
    });
    expect(byId.get('lobby:ZZ:zz-lobby-employers:13-2025')).toMatchObject({
      cross_check: 'single_source',
      cross_check_cents: null,
    });
    expect(r.conflicts).toEqual({
      version: 1,
      state: 'ZZ',
      conflicts: [
        {
          source_key: 'lobby:ZZ:zz-lobby-employers:12-2025',
          total_cents: 105_000,
          cross_check_cents: 105_101,
        },
      ],
    });
    expect(r.report?.conflicts).toBe(1);
  });

  it('an official matched by one entry with an agreeing role writes an official_employment row', async () => {
    const r = await run({ officials: [officialRecord({ recordId: '501' })] });
    expect(r.rows).toEqual([
      {
        source_key: 'lobby:ZZ:zz-lobby-officials:501',
        scope: 'ZZ',
        kind: 'official_employment',
        year: 2025,
        period_from: null,
        period_to: null,
        employer_display_name: 'Fixture Employer One',
        employer_names_as_filed: ['Fixture Employer 11'],
        entity_key: null,
        person_key: 'openstates:zz-member-1',
        official_role_text: 'State Representative',
        compensation_cents: null,
        expenses_cents: null,
        amount_cents: 100_000,
        amount_text: '$1,000.00',
        benefit_kind: 'employment',
        cross_check: 'single_source',
        cross_check_cents: null,
        source_url: 'https://example.org/l7/501',
        checked_at: '2026-12-13T12:00:00.000Z',
      },
    ]);
    expect(JSON.stringify(r.out.json.get(STATE_LOBBYING_REPORT_FILE))).not.toContain(
      'Fixture Member',
    );
    expect(JSON.stringify(r.rows)).not.toContain('Fixture Member');
  });

  it("an entry's own role text agrees with a role that names no legislative office", async () => {
    const r = await run({
      officials: [
        officialRecord({
          recordId: '502',
          officialNameAsFiled: 'fixture  member 2',
          roleText: 'Fixture board member',
          employerNameAsFiled: 'Fixture Employer 12',
        }),
      ],
    });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      person_key: 'openstates:zz-member-2',
      entity_key: 'state:ZZ:fixture-employer-12',
    });
  });

  it('a name matching two entries, no entry, or a disagreeing role writes nothing', async () => {
    const review = fixtureReview({
      officials: [
        ...fixtureReview().officials,
        {
          person_key: 'openstates:zz-member-3',
          filed_names: ['Fixture Member 3'],
          role_text: null,
        },
        {
          person_key: 'openstates:zz-member-4',
          filed_names: ['Fixture Member 3'],
          role_text: null,
        },
      ],
    });
    const people = fixturePeople([
      term({ personKey: 'openstates:zz-member-1', name: 'Fixture Member 1', since: '2025-06-01' }),
      term({ personKey: 'openstates:zz-member-3', name: 'Fixture Member 3' }),
      term({ personKey: 'openstates:zz-member-4', name: 'Fixture Member 3' }),
    ]);
    const r = await run(
      {
        officials: [
          officialRecord({ recordId: '601', officialNameAsFiled: 'Fixture Member 3' }),
          officialRecord({ recordId: '602', officialNameAsFiled: 'Fixture Member 8' }),
          // Fixture Member 1 entered the house in 2025: a 2024 legislator role disagrees.
          officialRecord({ recordId: '603', year: 2024 }),
          // A role that names no legislative office and is not the entry's own.
          officialRecord({ recordId: '604', roleText: 'Fixture commission member' }),
          officialRecord({ recordId: '605', roleText: null }),
          // An unreviewed employer drops the record.
          officialRecord({ recordId: '606', employerNameAsFiled: 'Fixture Employer 16' }),
        ],
      },
      review,
      people,
    );
    expect(r.rows).toEqual([]);
    expect(r.dropped('official_unmatched')).toBe(2);
    expect(r.dropped('official_role_disagrees')).toBe(3);
    expect(r.dropped('unreviewed_employer')).toBe(1);
  });

  it('a plain dollar amount fills amount_cents and words leave it null', async () => {
    expect(plainAmountCents('$170,343.26')).toBe(17_034_326);
    expect(plainAmountCents('8000')).toBe(800_000);
    expect(plainAmountCents('25,000')).toBe(2_500_000);
    expect(plainAmountCents('$225,000/annual')).toBeNull();
    expect(plainAmountCents('Salary')).toBeNull();
    expect(plainAmountCents('12,34')).toBeNull();
    expect(plainAmountCents(null)).toBeNull();
    const r = await run({
      officials: [
        officialRecord({ recordId: '701', amountText: '25,000' }),
        officialRecord({ recordId: '702', amountText: 'Paid at an hourly rate' }),
      ],
    });
    expect(r.rows.map((row) => [row.amount_cents, row.amount_text])).toEqual([
      [2_500_000, '25,000'],
      [null, 'Paid at an hourly rate'],
    ]);
  });

  it('every row parses with the row schema and no output string looks personal', async () => {
    const r = await run({
      employerYears: [employerYear({ employerId: '11' }), employerYear({ employerId: '12' })],
      crossChecks: [{ employerId: '11', year: 2025, totalCents: 105_000 }],
      officials: [
        officialRecord({ recordId: '801' }),
        officialRecord({ recordId: '802', amountText: 'Write to fixture@example.org' }),
      ],
    });
    expect(r.rows).toHaveLength(3);
    for (const row of r.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(personalFields(row)).toEqual([]);
      for (const value of Object.values(row)) {
        if (typeof value === 'string') expect(looksPersonal(value)).toBe(false);
      }
    }
    expect(r.dropped('looks_personal')).toBe(1);
    expect(r.out.order).toEqual([
      STATE_LOBBYING_ROWS_FILE,
      STATE_LOBBYING_REPORT_FILE,
      STATE_LOBBYING_CONFLICTS_FILE,
    ]);
    expect(r.result.checks.every((check) => check.passed)).toBe(true);
  });

  it('the row schema refuses what the table refuses', () => {
    const row: StateLobbyingRow = {
      source_key: 'lobby:ZZ:zz-lobby-employers:11-2025',
      scope: 'ZZ',
      kind: 'employer_year',
      year: 2025,
      period_from: null,
      period_to: null,
      employer_display_name: 'Fixture Employer One',
      employer_names_as_filed: ['Fixture Employer 11'],
      entity_key: null,
      person_key: null,
      official_role_text: null,
      compensation_cents: 1,
      expenses_cents: 1,
      amount_cents: null,
      amount_text: null,
      benefit_kind: null,
      cross_check: 'single_source',
      cross_check_cents: null,
      source_url: 'https://example.org/l3/11',
      checked_at: '2026-12-13T12:00:00.000Z',
    };
    const parses = (patch: Partial<Record<keyof StateLobbyingRow | 'extra', unknown>>): boolean =>
      StateLobbyingRowSchema.safeParse({ ...row, ...patch }).success;
    expect(parses({})).toBe(true);
    expect(parses({ person_key: 'openstates:zz-member-1' })).toBe(false);
    expect(parses({ cross_check: 'conflict' })).toBe(false);
    expect(parses({ source_url: 'http://example.org/l3/11' })).toBe(false);
    expect(parses({ compensation_cents: -1 })).toBe(false);
    expect(parses({ source_key: 'lobby:YY:zz-lobby-employers:11-2025' })).toBe(false);
    expect(parses({ benefit_kind: 'gift' })).toBe(false);
    expect(parses({ extra: 1 })).toBe(false);
    expect(
      parses({
        kind: 'official_employment',
        person_key: 'openstates:zz-member-1',
        benefit_kind: 'employment',
        cross_check: 'agrees',
        cross_check_cents: 1,
      }),
    ).toBe(false);
  });

  it('a failed dataset writes nothing and fails its blocking check', async () => {
    const r = await run({
      employerYears: [employerYear({ employerId: '11' })],
      failOn: 'officialRecords',
    });
    expect(r.out.order).toEqual([]);
    expect(r.result.checks).toEqual([
      { name: 'dataset:zz-lobby-officials', passed: false, detail: 'failed' },
    ]);
    const stage = makeStateLobbyingStage(r.deps);
    expect(stage.blockingChecks).toContain('dataset');
  });

  it('a person holds a legislative office in a year only inside the dates of the term', () => {
    const people = fixturePeople([
      term({ personKey: 'openstates:zz-member-1', since: '2023-01-09', until: '2024-12-31' }),
    ]);
    expect(heldLegislativeOffice(people, 'openstates:zz-member-1', 2023)).toBe(true);
    expect(heldLegislativeOffice(people, 'openstates:zz-member-1', 2024)).toBe(true);
    expect(heldLegislativeOffice(people, 'openstates:zz-member-1', 2025)).toBe(false);
    expect(heldLegislativeOffice(people, 'openstates:zz-member-1', 2022)).toBe(false);
  });

  it('changed is false when every edition matches the stored editions and true when one differs or the state has none', async () => {
    const s = setup({});
    const current = { a: 'edition-1', b: 'edition-2' };
    expect(editionsDiffer(await storedEditions(s.ctx, 'ZZ'), current)).toBe(true);
    await writeStateEditions(s.ctx, 'ZZ', current);
    await writeStateEditions(s.ctx, 'YY', { a: 'edition-9' });
    expect(editionsDiffer(await storedEditions(s.ctx, 'ZZ'), current)).toBe(false);
    expect(editionsDiffer(await storedEditions(s.ctx, 'ZZ'), { ...current, b: 'edition-3' })).toBe(
      true,
    );
    expect(Object.keys((await readLobbyingEditions(s.ctx)).states).sort()).toEqual(['YY', 'ZZ']);
    expect(s.bucket.keys()).toEqual([LOBBYING_EDITIONS_KEY]);
  });

  it("the stage writes the run's editions only after its output is committed", async () => {
    const s = setup({ employerYears: [employerYear({ employerId: '11' })] });
    const stage = makeStateLobbyingStage(s.deps);
    expect(await stage.states(s.ctx)).toEqual(['ZZ']);
    await stage.run(s.ctx, 'ZZ', { dryRun: false, out: s.out });
    expect(await storedEditions(s.ctx, 'ZZ')).toBeNull();
    await stage.afterCommit?.(s.ctx, 'ZZ');
    expect(await storedEditions(s.ctx, 'ZZ')).toEqual({
      'zz-lobby-employers': 'zz-employers-edition-1',
      'zz-lobby-officials': 'zz-officials-edition-1',
    });
  });

  it('--state all takes every registered state with a reviewed table', () => {
    const { entry } = scriptedAdapter({});
    const { entry: other } = scriptedAdapter({ state: 'YY' });
    expect(
      lobbyingStates({
        adapters: [other, entry],
        review: (st) => (st === 'ZZ' ? fixtureReview() : null),
      }),
    ).toEqual(['ZZ']);
    expect(lobbyingStates({ adapters: STATE_LOBBYING_ADAPTERS, review: () => null })).toEqual([]);
  });

  it('two adapters for one state fail at load', () => {
    const { entry } = scriptedAdapter({});
    expect(() => checkLobbyingAdapters([entry, { ...entry, id: 'zz-other' }])).toThrow(
      DuplicateLobbyingAdapterError,
    );
    expect(STATE_LOBBYING_ADAPTERS[0]?.state).toBe('WA');
  });

  it('the reviewed table refuses a spelling under two employers and a filing key', () => {
    const base = fixtureReview();
    expect(LobbyingReviewSchema.safeParse(base).success).toBe(true);
    expect(
      LobbyingReviewSchema.safeParse({
        ...base,
        employers: [
          base.employers[0],
          { ...base.employers[1], spellings: ['fixture employer 11'] },
        ],
      }).success,
    ).toBe(false);
    expect(
      LobbyingReviewSchema.safeParse({
        ...base,
        officials: [
          { person_key: 'filing:zz-1', filed_names: ['Fixture Member 1'], role_text: null },
        ],
      }).success,
    ).toBe(false);
    expect(
      LobbyingReviewSchema.safeParse({ ...base, not_organisation: ['Fixture Employer 12'] })
        .success,
    ).toBe(false);
  });
});
