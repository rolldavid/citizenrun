import { BMoneyPersonCycleSchema, BMoneyScopeSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { laElectionYear, laFilerFileNames } from '../../sources/states/la-ethics.ts';
import { ncSbeCfProfile } from '../../sources/states/nc-sbe-cf.ts';
import { txTecProfile } from '../../sources/states/tx-tec.ts';
import { vaElectionYear } from '../../sources/states/va-elect.ts';
import { waPdcProfile } from '../../sources/states/wa-pdc.ts';
import type { BMoneyPersonCycle } from '../types.ts';
import type { StatePerson } from './inputs.ts';
import { proposeLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import type { PersonTotals } from './rows.ts';
import {
  ProfileInvalidError,
  STATE_MONEY_FIRST_YEAR,
  assertStatewideProfile,
  buildStatePersonCycles,
  datedCyclesSince,
  stateFinanceLinks,
  stateScopeRow,
  windowDates,
  windowsFor,
} from './scope.ts';
import type {
  Chamber,
  StateAdapterProfile,
  StateFiler,
  StateScopeEntry,
  StateWindowRule,
} from './types.ts';

function link(personKey: string, filerId: string, cycle: number): UsedLink {
  return {
    personKey,
    filerId,
    cycle,
    method: 'state_rule',
    reviewedOn: '2026-02-01',
    committeeName: 'Fixture Committee',
  };
}

describe('state windows', () => {
  it('window dates: latest_campaign 2024 is 2023-01-01 to 2024-12-31; two_year_dated 2026 is 2025-01-01 to 2026-12-31; election_cycle_by_chamber with a two-year house term ending 2025 is 2024-01-01 to 2025-12-31 and a four-year senate term ending 2023 is 2020-01-01 to 2023-12-31', () => {
    expect(windowDates('latest_campaign', 2024, null, null)).toEqual({
      from: '2023-01-01',
      to: '2024-12-31',
    });
    expect(windowDates('two_year_dated', 2026, null, null)).toEqual({
      from: '2025-01-01',
      to: '2026-12-31',
    });
    const terms = { house: 2, senate: 4 };
    expect(windowDates('election_cycle_by_chamber', 2025, 'house', terms)).toEqual({
      from: '2024-01-01',
      to: '2025-12-31',
    });
    expect(windowDates('election_cycle_by_chamber', 2023, 'senate', terms)).toEqual({
      from: '2020-01-01',
      to: '2023-12-31',
    });
  });

  it('a profile with election_cycle_by_chamber and no termYears fails with profile_invalid; a two_year_dated cycle is even', () => {
    expect(() => windowDates('election_cycle_by_chamber', 2025, 'house', null)).toThrow(
      ProfileInvalidError,
    );
    expect(() =>
      windowsFor({
        rule: 'election_cycle_by_chamber',
        links: [],
        chamberOf: () => 'house',
        termYears: null,
      }),
    ).toThrow(ProfileInvalidError);
    expect(() => windowDates('two_year_dated', 2025, null, null)).toThrow(RangeError);
  });

  it("windowsFor makes one window per distinct cycle, and per chamber under election_cycle_by_chamber, each with its used links' filer ids ascending and distinct", () => {
    const links = [
      link('openstates:ocd-person/zz-c', 'F30', 2024),
      link('openstates:ocd-person/zz-a', 'F10', 2024),
      link('openstates:ocd-person/zz-b', 'F10', 2024),
      link('openstates:ocd-person/zz-d', 'F02', 2022),
      link('openstates:ocd-person/zz-e', 'F20', 2024),
    ];
    expect(
      windowsFor({ rule: 'latest_campaign', links, chamberOf: () => 'house', termYears: null }),
    ).toEqual([
      {
        rule: 'latest_campaign',
        cycle: 2022,
        from: '2021-01-01',
        to: '2022-12-31',
        chamber: null,
        filerIds: ['F02'],
      },
      {
        rule: 'latest_campaign',
        cycle: 2024,
        from: '2023-01-01',
        to: '2024-12-31',
        chamber: null,
        filerIds: ['F10', 'F20', 'F30'],
      },
    ]);

    const chambers: Readonly<Record<string, Chamber>> = {
      'openstates:ocd-person/zz-a': 'senate',
      'openstates:ocd-person/zz-b': 'senate',
      'openstates:ocd-person/zz-c': 'house',
      'openstates:ocd-person/zz-d': 'house',
      'openstates:ocd-person/zz-e': 'house',
    };
    const byChamber = windowsFor({
      rule: 'election_cycle_by_chamber',
      links,
      chamberOf: (key) => chambers[key] ?? 'house',
      termYears: { house: 2, senate: 4 },
    });
    expect(byChamber.map((w) => [w.cycle, w.chamber, w.from, w.to, w.filerIds])).toEqual([
      [2022, 'house', '2021-01-01', '2022-12-31', ['F02']],
      [2024, 'house', '2023-01-01', '2024-12-31', ['F20', 'F30']],
      [2024, 'senate', '2021-01-01', '2024-12-31', ['F10']],
    ]);
    expect(
      windowsFor({ rule: 'two_year_dated', links: [], chamberOf: () => 'house', termYears: null }),
    ).toEqual([]);
  });
});

const NOW = '2026-06-01T12:00:00.000Z';

function statePerson(personKey: string, extra: Partial<StatePerson> = {}): StatePerson {
  return {
    personKey,
    role: 'officeholder',
    name: 'Fixture Person',
    firstName: 'Fixture',
    lastName: 'Person',
    officeKey: 'zz-house-district-1',
    chamber: 'house',
    district: 1,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function totals(extra: Partial<PersonTotals> = {}): PersonTotals {
  return {
    totalCents: 200_000,
    organisationCents: 100_000,
    partyCaucusCents: 50_000,
    individualCents: 40_000,
    unclassifiedCents: 0,
    firstDate: '2025-02-01',
    lastDate: '2025-11-30',
    rows: 6,
    ...extra,
  };
}

const NO_ROWS: PersonTotals = {
  totalCents: null,
  organisationCents: null,
  partyCaucusCents: null,
  individualCents: null,
  unclassifiedCents: null,
  firstDate: null,
  lastDate: null,
  rows: 0,
};

function cycles(input: {
  persons: StatePerson[];
  links: UsedLink[];
  rule?: StateWindowRule;
  totalsOf?: (personKey: string, cycle: number) => PersonTotals;
  partyClassFiled?: boolean;
  termYears?: Readonly<Record<Chamber, number>> | null;
  state?: string;
}) {
  return buildStatePersonCycles({
    state: input.state ?? 'ZZ',
    rule: input.rule ?? 'latest_campaign',
    persons: input.persons,
    links: input.links,
    termYears: input.termYears ?? null,
    totalsOf: input.totalsOf ?? (() => totals()),
    partyClassFiled: input.partyClassFiled ?? true,
    now: NOW,
  });
}

const LA_ENTRY: StateScopeEntry = {
  scope: 'LA',
  topic_lines_live: false,
  window_rule: 'election_cycle_by_chamber',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: true,
  state_site_url: 'https://fixture.example/la-search',
};

const A = 'openstates:ocd-person/zz-fixture-a';
const B = 'filing:zz-sos:fixture-b';
const C = 'openstates:ocd-person/zz-fixture-c';
const RACE = 'zz-house-district-1|2026-11-03|general';

function only(rows: readonly BMoneyPersonCycle[], key: string): BMoneyPersonCycle {
  const found = rows.find((row) => row.source_key === key);
  if (found === undefined) throw new Error(`no person cycle ${key}`);
  return found;
}

describe('statewide windows', () => {
  const terms = { house: 2, senate: 4 };
  const SEATS: Readonly<Record<string, Chamber | null>> = {
    'openstates:ocd-person/zz-house': 'house',
    'openstates:ocd-person/zz-senate': 'senate',
    'openstates:ocd-person/zz-governor': null,
    'roster:zz-attorney-general:fixture': null,
  };
  const links = [
    link('openstates:ocd-person/zz-governor', 'F-GOV', 2026),
    link('roster:zz-attorney-general:fixture', 'F-AG', 2026),
    link('openstates:ocd-person/zz-senate', 'F-SEN', 2026),
    link('openstates:ocd-person/zz-house', 'F-HOU', 2026),
  ];
  const chamberOf = (key: string): Chamber | null => SEATS[key] ?? null;

  it('a four-year statewide window under election_cycle_by_chamber', () => {
    expect(windowDates('election_cycle_by_chamber', 2026, null, terms, 4)).toEqual({
      from: '2023-01-01',
      to: '2026-12-31',
    });
    const windows = windowsFor({
      rule: 'election_cycle_by_chamber',
      links,
      chamberOf,
      termYears: terms,
      statewideTermYears: 4,
    });
    expect(windows).toEqual([
      {
        rule: 'election_cycle_by_chamber',
        cycle: 2026,
        from: '2025-01-01',
        to: '2026-12-31',
        chamber: 'house',
        seatGroup: 'house',
        filerIds: ['F-HOU'],
      },
      {
        rule: 'election_cycle_by_chamber',
        cycle: 2026,
        from: '2023-01-01',
        to: '2026-12-31',
        chamber: 'senate',
        seatGroup: 'senate',
        filerIds: ['F-SEN'],
      },
      {
        rule: 'election_cycle_by_chamber',
        cycle: 2026,
        from: '2023-01-01',
        to: '2026-12-31',
        chamber: null,
        seatGroup: 'statewide',
        filerIds: ['F-AG', 'F-GOV'],
      },
    ]);
    // Under the other rules the seat group changes nothing: one window per cycle.
    expect(
      windowsFor({ rule: 'two_year_dated', links, chamberOf, termYears: null }).map((w) => [
        w.cycle,
        w.from,
        w.chamber,
        w.seatGroup,
        w.filerIds,
      ]),
    ).toEqual([[2026, '2025-01-01', null, undefined, ['F-AG', 'F-GOV', 'F-HOU', 'F-SEN']]]);
    // A statewide person cycle spans the statewide term.
    const governor = statePerson('openstates:ocd-person/zz-governor', {
      officeKey: 'zz-governor',
      chamber: null,
      officeTypeId: 'governor',
      district: null,
    });
    const built = buildStatePersonCycles({
      state: 'ZZ',
      rule: 'election_cycle_by_chamber',
      persons: [governor],
      links: [link(governor.personKey, 'F-GOV', 2026)],
      termYears: terms,
      statewideTermYears: 4,
      totalsOf: () => totals(),
      partyClassFiled: true,
      now: NOW,
    });
    expect(
      built.personCycles.map((row) => [
        row.office_key,
        row.window_from,
        row.window_to,
        row.coverage,
      ]),
    ).toEqual([['zz-governor', '2023-01-01', '2026-12-31', 'covered']]);
  });

  it('statewide filers without statewideTermYears fail profile_invalid', () => {
    const statewideOfficeOf = (text: string | null): string | null =>
      text === 'Governor' ? 'governor' : null;
    const governor: StateFiler = {
      filerId: 'F-GOV',
      officeText: 'Governor',
      district: null,
      candidateName: 'Gwen Fixtureholt',
      electionYear: 2026,
    };
    const house: StateFiler = { ...governor, filerId: 'F-HOU', officeText: 'State Representative' };
    expect(() => {
      assertStatewideProfile('election_cycle_by_chamber', { statewideOfficeOf }, [house, governor]);
    }).toThrow(ProfileInvalidError);
    expect(() => {
      assertStatewideProfile(
        'election_cycle_by_chamber',
        { statewideOfficeOf, statewideTermYears: null },
        [governor],
      );
    }).toThrow(/profile_invalid/u);
    // A term, another rule, no statewide filer or no statewideOfficeOf: nothing to check.
    for (const [rule, profile, filers] of [
      ['election_cycle_by_chamber', { statewideOfficeOf, statewideTermYears: 4 }, [governor]],
      ['two_year_dated', { statewideOfficeOf }, [governor]],
      ['latest_campaign', { statewideOfficeOf }, [governor]],
      ['election_cycle_by_chamber', { statewideOfficeOf }, [house]],
      ['election_cycle_by_chamber', {}, [governor]],
    ] as const) {
      expect(() => {
        assertStatewideProfile(rule, profile, filers);
      }).not.toThrow();
    }
    // A statewide link with no statewide term fails the windows too.
    expect(() =>
      windowsFor({ rule: 'election_cycle_by_chamber', links, chamberOf, termYears: terms }),
    ).toThrow(ProfileInvalidError);
    expect(() => windowDates('election_cycle_by_chamber', 2026, null, terms, null)).toThrow(
      ProfileInvalidError,
    );
  });
});

describe('state person cycles, finance links and the scope row', () => {
  it('the scope row copies official_hosts, state_site_url and totals_as_filed, keeps topic_lines_live false and has rule_m null', () => {
    const { personCycles } = cycles({
      state: 'LA',
      rule: 'election_cycle_by_chamber',
      termYears: { house: 4, senate: 4 },
      persons: [statePerson(A, { officeKey: 'la-house-district-5' })],
      links: [link(A, 'LA-1', 2023)],
    });
    const row = stateScopeRow({
      state: 'LA',
      entry: LA_ENTRY,
      personCycles,
      periods: new Map([[2023, { summaryThrough: '2023-02-01', spendingThrough: null }]]),
      now: NOW,
    });
    expect(row).toEqual({
      source_key: 'LA',
      scope: 'LA',
      topic_lines_live: false,
      topics_matched_on: null,
      cycles: [2023],
      current_cycle: 2023,
      through: '2023-02-01',
      periods: [{ cycle: 2023, summary_through: '2023-02-01', spending_through: null }],
      window_rule: 'election_cycle_by_chamber',
      rule_m: null,
      official_hosts: ['fixture.example'],
      totals_as_filed: true,
      state_site_url: 'https://fixture.example/la-search',
      itemisation_rule_url: null,
      checked_at: NOW,
    });
    expect(BMoneyScopeSchema.parse(row)).toEqual(row);
    expect(
      stateScopeRow({
        state: 'LA',
        entry: LA_ENTRY,
        personCycles: [],
        periods: new Map(),
        now: NOW,
      }),
    ).toBeNull();
  });

  it("cycles are the person cycles' cycles ascending and current_cycle is the greatest; periods follow cycles", () => {
    const { personCycles } = cycles({
      persons: [statePerson(A), statePerson(C)],
      links: [link(A, 'F1', 2026), link(C, 'F3', 2022), link(C, 'F2', 2024)],
    });
    const row = stateScopeRow({
      state: 'ZZ',
      entry: {
        ...LA_ENTRY,
        scope: 'ZZ',
        window_rule: 'latest_campaign',
        totals_as_filed: false,
        state_site_url: 'https://fixture.example/search',
      },
      personCycles,
      periods: new Map([
        [2026, { summaryThrough: '2025-11-30', spendingThrough: '2026-05-01' }],
        [2022, { summaryThrough: '2022-10-01', spendingThrough: null }],
      ]),
      now: NOW,
    });
    expect(row?.cycles).toEqual([2022, 2024, 2026]);
    expect(row?.current_cycle).toBe(2026);
    expect(row?.periods).toEqual([
      { cycle: 2022, summary_through: '2022-10-01', spending_through: null },
      { cycle: 2024, summary_through: null, spending_through: null },
      { cycle: 2026, summary_through: '2025-11-30', spending_through: '2026-05-01' },
    ]);
    expect(row?.through).toBe('2025-11-30');
    expect(row?.totals_as_filed).toBe(false);
    expect(BMoneyScopeSchema.safeParse(row).success).toBe(true);
  });

  it('a race with one filed candidate without a reviewed link makes every candidate of the race race_pending for that year', () => {
    const persons = [
      statePerson(A, { role: 'both', raceKey: RACE, electionKey: `${RACE}|`, electionYear: 2026 }),
      statePerson(B, {
        role: 'candidate',
        raceKey: RACE,
        electionKey: `${RACE}|`,
        electionYear: 2026,
      }),
    ];
    const result = cycles({ persons, links: [link(A, 'F1', 2026), link(A, 'F0', 2022)] });
    expect(result.racesPending).toEqual([RACE]);
    const a = only(result.personCycles, `${A}|ZZ|2026`);
    expect(a.coverage).toBe('race_pending');
    expect(a.linked_committees).toEqual([{ filer_id: 'F1', link_kind: 'campaign' }]);
    expect(a.total_receipts_cents).toBe(200_000);
    expect(a.election_key).toBe(`${RACE}|`);
    // An officeholder's earlier cycle is unaffected.
    expect(only(result.personCycles, `${A}|ZZ|2022`).coverage).toBe('covered');
    const b = only(result.personCycles, `${B}|ZZ|2026`);
    expect(b).toMatchObject({
      coverage: 'race_pending',
      role: 'candidate',
      linked_committees: [],
      total_receipts_cents: null,
      committee_money_cents: null,
      individual_itemised_cents: null,
      type_breakdown: null,
      campaign_report_filed: false,
      window_from: '2025-01-01',
      window_to: '2026-12-31',
      through: null,
    });
    for (const row of result.personCycles)
      expect(BMoneyPersonCycleSchema.safeParse(row).success).toBe(true);
  });

  it('a race whose candidates are all linked is covered', () => {
    const persons = [
      statePerson(A, { role: 'both', raceKey: RACE, electionYear: 2026 }),
      statePerson(B, { role: 'candidate', raceKey: RACE, electionYear: 2026 }),
    ];
    const result = cycles({ persons, links: [link(A, 'F1', 2026), link(B, 'F2', 2026)] });
    expect(result.racesPending).toEqual([]);
    expect(result.personCycles.map((row) => [row.person_key, row.coverage])).toEqual([
      [B, 'covered'],
      [A, 'covered'],
    ]);
    // Under two_year_dated a race of an odd year is held in the even cycle that ends its period.
    const odd = cycles({
      rule: 'two_year_dated',
      persons: [statePerson(B, { role: 'candidate', raceKey: RACE, electionYear: 2025 })],
      links: [link(B, 'F2', 2026)],
    });
    expect(odd.racesPending).toEqual([]);
    expect(odd.personCycles.map((row) => [row.cycle, row.coverage])).toEqual([[2026, 'covered']]);
  });

  it('an official with no used link gets no person cycle', () => {
    const result = cycles({
      persons: [statePerson(A), statePerson(C)],
      links: [link(A, 'F1', 2026)],
    });
    expect(result.personCycles.map((row) => row.person_key)).toEqual([A]);
    expect(
      result.personCycles.some(
        (row) => row.coverage === 'not_covered' || row.coverage === 'no_data_source',
      ),
    ).toBe(false);
    // A link whose person is not a covered person makes no person cycle either.
    expect(cycles({ persons: [], links: [link(A, 'F1', 2026)] }).personCycles).toEqual([]);
  });

  it('a state person cycle has candidate_ids [], window_from and window_to set, and parses with BMoneyPersonCycleSchema', () => {
    const latest = cycles({
      persons: [statePerson(A)],
      links: [link(A, 'F2', 2026), link(A, 'F1', 2026)],
    });
    const row = only(latest.personCycles, `${A}|ZZ|2026`);
    expect(row).toMatchObject({
      scope: 'ZZ',
      cycle: 2026,
      window_first_cycle: 2026,
      candidate_ids: [],
      candidate_ids_checked: true,
      platform_totals: [],
      seat_class: null,
      elections_in_cycle: null,
      campaign_report_filed: true,
      // latest_campaign: the rows' own first and last dates.
      window_from: '2025-02-01',
      window_to: '2025-11-30',
      through: '2025-11-30',
      linked_committees: [
        { filer_id: 'F1', link_kind: 'campaign' },
        { filer_id: 'F2', link_kind: 'campaign' },
      ],
    });
    expect(BMoneyPersonCycleSchema.parse(row)).toEqual(row);
    const byChamber = cycles({
      rule: 'election_cycle_by_chamber',
      termYears: { house: 2, senate: 4 },
      persons: [statePerson(C, { chamber: 'senate' })],
      links: [link(C, 'F3', 2023)],
    });
    expect(byChamber.personCycles.map((r) => [r.window_from, r.window_to])).toEqual([
      ['2020-01-01', '2023-12-31'],
    ]);
  });

  it('committee_money_cents is organisations plus party and caucus, and individual_itemised_cents the individual total', () => {
    const row = cycles({ persons: [statePerson(A)], links: [link(A, 'F1', 2026)] }).personCycles[0];
    expect(row?.total_receipts_cents).toBe(200_000);
    expect(row?.committee_money_cents).toBe(150_000);
    expect(row?.individual_itemised_cents).toBe(40_000);
    expect(row?.individual_unitemised_cents).toBeNull();
    expect(row?.lobbyist_pac_cents).toBeNull();
  });

  it("a profile with a party class and no party money stores [{ fec_kind: 'party', cents: 0 }]", () => {
    const row = cycles({
      persons: [statePerson(A)],
      links: [link(A, 'F1', 2026)],
      totalsOf: () => totals({ partyCaucusCents: 0 }),
    }).personCycles[0];
    expect(row?.type_breakdown).toEqual([{ fec_kind: 'party', cents: 0 }]);
  });

  it('a profile with a party class stores the party and caucus sum as the one party entry', () => {
    const row = cycles({
      persons: [statePerson(A)],
      links: [link(A, 'F1', 2026)],
      totalsOf: () => totals({ partyCaucusCents: 120_000 }),
    }).personCycles[0];
    expect(row?.type_breakdown).toEqual([{ fec_kind: 'party', cents: 120_000 }]);
  });

  it('a profile with no party class stores type_breakdown null with the other totals set', () => {
    const row = cycles({
      persons: [statePerson(A)],
      links: [link(A, 'F1', 2026)],
      partyClassFiled: false,
    }).personCycles[0];
    expect(row?.type_breakdown).toBeNull();
    expect(row?.total_receipts_cents).not.toBeNull();
    expect(row?.committee_money_cents).not.toBeNull();
    expect(row?.individual_itemised_cents).not.toBeNull();
  });

  it('null totals store type_breakdown null', () => {
    const noRows = cycles({
      persons: [statePerson(A)],
      links: [link(A, 'F1', 2026)],
      totalsOf: () => NO_ROWS,
    }).personCycles[0];
    expect(noRows?.type_breakdown).toBeNull();
    expect(noRows?.total_receipts_cents).toBeNull();
    expect(noRows?.campaign_report_filed).toBe(false);
    expect([noRows?.window_from, noRows?.window_to]).toEqual(['2025-01-01', '2026-12-31']);
    const pending = cycles({
      persons: [
        statePerson(A, { role: 'both', raceKey: RACE, electionYear: 2026 }),
        statePerson(B, { role: 'candidate', raceKey: RACE, electionYear: 2026 }),
      ],
      links: [link(A, 'F1', 2026)],
    });
    expect(only(pending.personCycles, `${B}|ZZ|2026`).type_breakdown).toBeNull();
    expect(only(pending.personCycles, `${A}|ZZ|2026`).type_breakdown).toEqual([
      { fec_kind: 'party', cents: 50_000 },
    ]);
  });

  it('every person cycle carries the totals check: agrees or conflict from the second source, no_second_source without one, and parses with BMoneyPersonCycleSchema', () => {
    const url = 'https://fixture.example/report/R9';
    const built = buildStatePersonCycles({
      state: 'ZZ',
      rule: 'latest_campaign',
      persons: [
        statePerson(A, { role: 'both', raceKey: RACE, electionYear: 2026 }),
        statePerson(B, { role: 'candidate', raceKey: RACE, electionYear: 2026 }),
        statePerson(C),
      ],
      links: [link(A, 'F1', 2026), link(C, 'F3', 2026)],
      termYears: null,
      totalsOf: () => totals(),
      partyClassFiled: true,
      secondSourceOf: (personKey) =>
        personKey === A ? { cents: 202_000, url } : personKey === C ? null : { cents: 1, url },
      now: NOW,
    });
    const a = only(built.personCycles, `${A}|ZZ|2026`);
    expect([
      a.coverage,
      a.total_receipts_cents,
      a.second_source_cents,
      a.second_source_url,
    ]).toEqual(['race_pending', 200_000, 202_000, url]);
    expect(a.totals_agreement).toBe('conflict');
    expect(a.committee_money_cents).toBe(150_000);
    const b = only(built.personCycles, `${B}|ZZ|2026`);
    expect([b.totals_agreement, b.second_source_cents, b.second_source_url]).toEqual([
      'no_second_source',
      null,
      null,
    ]);
    const c = only(built.personCycles, `${C}|ZZ|2026`);
    expect(c.totals_agreement).toBe('no_second_source');
    const agreeing = cycles({ persons: [statePerson(A)], links: [link(A, 'F1', 2026)] });
    expect(agreeing.personCycles[0]?.totals_agreement).toBe('no_second_source');
    for (const row of built.personCycles) {
      expect(BMoneyPersonCycleSchema.safeParse(row).success, row.source_key).toBe(true);
    }
  });

  it('a finance link per used link, with the state filer and the link method', () => {
    const rows = stateFinanceLinks(
      'ZZ',
      [link(A, 'F1', 2026), { ...link(C, 'F3', 2024), method: 'name_match', reviewedOn: null }],
      NOW,
    );
    expect(
      rows.map((r) => [r.source_key, r.filer_kind, r.state_filer_id, r.method, r.reviewed_on]),
    ).toEqual([
      [`${A}|ZZ:F1|2026`, 'state_filer', 'F1', 'state_rule', '2026-02-01'],
      [`${C}|ZZ:F3|2024`, 'state_filer', 'F3', 'name_match', null],
    ]);
    expect(rows[0]).toMatchObject({
      committee_name: 'Fixture Committee',
      link_kind: 'campaign',
      campaign_group: null,
      fec_candidate_id: null,
    });
  });
});

describe('the state money floor', () => {
  const holder = (chamber: Chamber, district: number | null): StatePerson => ({
    personKey: 'openstates:ocd-person/zz-floor-1',
    role: 'officeholder',
    name: 'Jane Fixture',
    firstName: 'Jane',
    lastName: 'Fixture',
    officeKey: 'zz-floor-seat',
    chamber,
    district,
    raceKey: null,
    electionKey: null,
    electionYear: null,
  });
  const firstCycle = (
    profile: StateAdapterProfile,
    rule: StateWindowRule,
    filers: readonly StateFiler[],
    person: StatePerson,
    today: string,
  ): number | null => {
    const cycles = proposeLinks({
      persons: [person],
      filers,
      profile,
      rule,
      pairs: new Set(),
      today,
    })
      .proposals.map((p) => p.cycle)
      .filter((cycle): cycle is number => cycle !== null);
    return cycles.length === 0 ? null : Math.min(...cycles);
  };

  it('the floor is 2018, and the two-year cycles since it run from 2018 to the last one given', () => {
    expect(STATE_MONEY_FIRST_YEAR).toBe(2018);
    expect(datedCyclesSince(2026)).toEqual([2018, 2020, 2022, 2024, 2026]);
    expect(datedCyclesSince(2018)).toEqual([2018]);
    expect(datedCyclesSince(2016)).toEqual([]);
    expect(() => datedCyclesSince(2025)).toThrow(RangeError);
  });

  it("each adapter's first year is 2018", () => {
    // WA: every campaign since 2018 for the seat held; a 2016 campaign is never matched.
    const wa = (filerId: string, year: number): StateFiler => ({
      filerId,
      officeText: 'STATE REPRESENTATIVE',
      district: '7',
      candidateName: 'Jane Fixture',
      electionYear: year,
    });
    const waFilers = [wa('W2016', 2016), wa('W2018', 2018), wa('W2022', 2022)];
    expect(
      firstCycle(waPdcProfile, 'latest_campaign', waFilers, holder('house', 7), '2026-12-14'),
    ).toBe(2018);
    expect(
      firstCycle(
        waPdcProfile,
        'latest_campaign',
        [wa('W2016', 2016)],
        holder('house', 7),
        '2026-12-14',
      ),
    ).toBeNull();

    // TX and NC: a seat held reads every two-year period since 2018, in any year of the run.
    const tx: StateFiler = {
      filerId: '00012345',
      officeText: 'STATEREP',
      district: '7',
      candidateName: 'Fixture, Jane',
      electionYear: null,
    };
    expect(firstCycle(txTecProfile, 'two_year_dated', [tx], holder('house', 7), '2026-12-14')).toBe(
      2018,
    );
    expect(firstCycle(txTecProfile, 'two_year_dated', [tx], holder('house', 7), '2030-03-01')).toBe(
      2018,
    );
    const nc: StateFiler = {
      filerId: 'STA-ZZ0001-C-001',
      officeText: 'N.C. HOUSE',
      district: null,
      candidateName: 'Jane Fixture',
      electionYear: null,
    };
    expect(
      firstCycle(ncSbeCfProfile, 'two_year_dated', [nc], holder('house', 7), '2026-12-14'),
    ).toBe(2018);

    // VA: a committee's election year is searched down to 2018, not six years back.
    expect(vaElectionYear('house', ['2018-06-30'], '2030-12-14')).toBe(2019);
    expect(vaElectionYear('senate', ['2019-10-26'], '2026-12-14')).toBe(2019);
    expect(vaElectionYear('house', ['2017-06-30'], '2026-12-14')).toBeNull();

    // LA: an election year is searched down to 2018, not eight years back, and every range file
    // from the Board's first (2020) is read; none before it is asked for.
    expect(laElectionYear(new Set([2016]), '2031-11-16')).toBe(2019);
    expect(laElectionYear(new Set([2014]), '2031-11-16')).toBeNull();
    expect(laFilerFileNames('2026-11-16')).toEqual([
      'Contributions_2020_to_2023.csv',
      'Contributions_2024_to_2027.csv',
    ]);
    expect(laFilerFileNames('2031-01-05')).toEqual([
      'Contributions_2020_to_2023.csv',
      'Contributions_2024_to_2027.csv',
      'Contributions_2028_to_2031.csv',
    ]);
  });
});
