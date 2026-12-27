import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NJ_MUNICIPAL_FIXTURES } from '../../__fixtures__/nj/municipal/index.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NJ_MUNI_GENERAL,
  NJ_MUNI_LOCAL,
  NJ_MUNI_NONPARTISAN,
  NJ_MUNI_NONPARTISAN_NOVEMBER,
  NJ_MUNI_PARTISAN,
  mayRunoffContest,
  mayRunoffDay,
  njMunicipalPart,
  novemberRunoffContest,
  novemberRunoffDay,
} from './municipal.ts';

// The family runs alone with the federal holidays (D-950). No fixtured date sits on a holiday of
// New Jersey's list that the federal list lacks (N.J.S.A. 36:1-1 adds Lincoln's Birthday, Good
// Friday and the general election day, none of them on a Monday in late March, a Tuesday in June or
// a Thursday or Monday in late February or early March), so no case waits for the state test.
// `federalHolidays` lists the holidays of 5 U.S.C. 6103 from 2021; the years before are given none.
const FIRST_FEDERAL_LIST_YEAR = 2021;
const familyHolidays: StateHolidays = (year) => ({
  state: 'NJ',
  year,
  holidays: year < FIRST_FEDERAL_LIST_YEAR ? [] : federalHolidays(year),
});
const rules = partRulesForTest('NJ', njMunicipalPart, familyHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_muni_partisan.party_primary',
    trackSet: NJ_MUNI_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The 71st day before a Tuesday primary is a Monday: the primary falls from 2 to 8 June (10 June in 2025, its petitions counted from 3 June), so the deadline falls on a Monday from 23 to 29 March, when no legal holiday of the State or the nation falls',
    },
  },
  {
    id: 'nj.nj_muni_partisan.independent',
    trackSet: NJ_MUNI_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'Direct-nomination petitions are due on the primary day, a Tuesday from 2 to 8 June (10 June in 2025), when no legal holiday of the State or the nation falls',
    },
  },
  {
    id: 'nj.nj_muni_nonpartisan.nonpartisan',
    trackSet: NJ_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The 75th day before the second Tuesday in May (8 to 14 May) is a Thursday from 22 to 28 February, the 64th day before it (in force until 19 July 2023) a Monday from 5 to 11 March, and the 75th day before the November general election (2 to 8 November) a Thursday from 19 to 25 August: no legal holiday of the State or the nation falls on any of them',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NJ',
  rules,
  fixtures: NJ_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['nj.gov', 'njleg.gov', 'njleg.state.nj.us', 'dspace.njstatelib.org'],
  // Officers of the general-law forms are nominated at the primary for the general election (19:13-1).
  partisanOfficeTypes: ['mayor', 'city-council', 'township-board'],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'NJ',
    templateKey: 'borough-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: true,
    schedule: NJ_MUNI_GENERAL,
    trackSet: NJ_MUNI_PARTISAN,
    staggerGroup: null,
    termYears: 3,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const BOROUGH_COUNCIL = office({});
const TOWNSHIP_COMMITTEE = office({
  templateKey: 'township-committee',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  termYears: null,
});
const PATERSON_COUNCIL = office({
  templateKey: 'paterson-council-at-large',
  partisan: false,
  schedule: NJ_MUNI_NONPARTISAN,
  trackSet: NJ_MUNI_NONPARTISAN,
  termYears: null,
});
const TRENTON_COUNCIL = office({
  templateKey: 'municipal-governing-body-nonpartisan-november',
  partisan: false,
  schedule: NJ_MUNI_NONPARTISAN_NOVEMBER,
  trackSet: NJ_MUNI_NONPARTISAN,
  termYears: null,
});
const JERSEY_CITY_COUNCIL = office({
  templateKey: 'municipal-governing-body',
  partisan: null,
  schedule: NJ_MUNI_LOCAL,
  trackSet: NJ_MUNI_LOCAL,
  termYears: null,
});

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const MAY_2026: ContestRef = { date: '2026-05-12', kind: 'general', party: null };

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const tracks = rules.filingTracks({ office: target, contest });
  expect(tracks.map((t) => t.track)).toEqual([kind]);
  const [only] = tracks;
  if (only === undefined) {
    throw new Error('no track');
  }
  return only;
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

describe('New Jersey municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    for (const [name, check] of checks) {
      it(name, async () => {
        await eachZone(() => {
          expect(check(suite)).toEqual([]);
        });
      });
    }
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
    it('the published years', () => {
      const years = new Set(
        NJ_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date.slice(0, 4))),
      );
      expect([...years].sort()).toEqual(['2023', '2024', '2025', '2026', '2027']);
    });
  });

  // That each id is named by an entry of data/templates/nj/municipal.yaml is checked in the
  // pipeline's family test, which reads the fragment.
  it('ids carry the family prefix', () => {
    for (const id of [...njMunicipalPart.schedules, ...njMunicipalPart.trackSets]) {
      expect(id.startsWith('nj_muni_'), id).toBe(true);
    }
    expect(njMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of NJ_MUNICIPAL_FIXTURES) {
      for (const item of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(item.office), contest: item.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, item.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(njMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council', 'township-board']);
    for (const type of njMunicipalPart.runPlanOfficeTypes) {
      for (const kind of ['party_primary', 'independent', 'nonpartisan'] as const) {
        const plan = rules.runPlan(type, kind, '2026-03-01');
        expect(plan, `${type} ${kind}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'NJ');
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
    }
    // An office type of another family has no plan here.
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('the 2026 primary petition deadline', () => {
    // 2026-primary.fixtures.ts: before 4:00 p.m. of the 71st day before 2 June 2026, with the
    // municipal clerk (19:23-6, 19:23-14); declination within three days after (19:23-13).
    const track = trackOf(BOROUGH_COUNCIL, PRIMARY_2026, 'party_primary');
    expect([
      track.opensOn?.value ?? null,
      track.closesOn.value,
      track.petitionDue?.value,
      track.closesTime?.value,
      track.whereToFile?.value,
      track.withdrawalDeadline?.value,
    ]).toEqual([null, '2026-03-23', '2026-03-23', '16:00', 'the municipal clerk', '2026-03-26']);
    expect(track.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track.closesOn.citation.citation).toBe('N.J.S.A. 19:23-14');
    expect(track.withdrawalDeadline?.citation.citation).toBe('N.J.S.A. 19:23-13');
  });

  it('direct nomination petitions', () => {
    // Due before 4:00 p.m. of the primary day, with the county clerk (19:13-3, 19:13-9);
    // declination at least 81 days before the general election (19:13-16).
    const track = trackOf(TOWNSHIP_COMMITTEE, GENERAL_2026, 'independent');
    expect([
      track.closesOn.value,
      track.closesTime?.value,
      track.whereToFile?.value,
      track.signatures,
      track.withdrawalDeadline?.value,
    ]).toEqual(['2026-06-02', '16:00', 'the county clerk', null, '2026-08-14']);
    expect(track.withdrawalDeadline?.citation.citation).toBe('N.J.S.A. 19:13-16');
  });

  it('municipal offices are elected at every general election', () => {
    // 40:45-1: municipal officers are elected on the general election day of each year.
    for (const year of [2026, 2027, 2028]) {
      expect(contestsOf(BOROUGH_COUNCIL, year).map((c) => c[1])).toEqual([
        'primary',
        'primary',
        'general',
      ]);
    }
    expect(contestsOf(TOWNSHIP_COMMITTEE, 2028)).toEqual([
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('one-time primary moves are versions', () => {
    // 2025: P.L.2024, c.107 moved the primary from 3 June to 10 June and kept chapter 23's petition
    // deadlines on 3 June; direct-nomination petitions (chapter 13) followed the primary.
    const in2025 = rules.contests({ office: BOROUGH_COUNCIL, year: 2025 });
    expect(in2025.map((c) => [c.date, c.dateCitation.citation])).toEqual([
      ['2025-06-10', 'P.L.2024, c.107, s.1'],
      ['2025-06-10', 'P.L.2024, c.107, s.1'],
      ['2025-11-04', 'N.J.S.A. 40:45-1'],
    ]);
    const primary = trackOf(
      BOROUGH_COUNCIL,
      { date: '2025-06-10', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([primary.closesOn.value, primary.closesOn.citation.citation]).toEqual([
      '2025-03-24',
      'P.L.2024, c.107, s.1',
    ]);
    const direct = trackOf(
      BOROUGH_COUNCIL,
      { date: '2025-11-04', kind: 'general', party: null },
      'independent',
    );
    expect(direct.closesOn.value).toBe('2025-06-10');
    for (const [year, date] of [
      [2023, '2023-06-06'],
      [2024, '2024-06-04'],
      [2026, '2026-06-02'],
      [2027, '2027-06-08'],
    ] as const) {
      const [first] = rules.contests({ office: BOROUGH_COUNCIL, year });
      expect([first?.date, first?.dateCitation.citation]).toEqual([date, 'N.J.S.A. 19:2-1']);
    }
  });

  it('petition signatures are fixed counts', () => {
    // 19:23-8(c) since 1 January 2025 (P.L.2025, c.20): by the municipality's population.
    const signers = (population: number | null, templateKey = 'borough-council') =>
      trackOf(office({ population, templateKey }), PRIMARY_2026, 'party_primary').signatures
        ?.value ?? null;
    expect(signers(60_000)).toEqual({ kind: 'fixed', count: 100 });
    expect(signers(50_000)).toEqual({ kind: 'fixed', count: 75 });
    expect(signers(25_001)).toEqual({ kind: 'fixed', count: 75 });
    expect(signers(12_000)).toEqual({ kind: 'fixed', count: 50 });
    // Up to 10,000: the lesser of a count and five percent of the party's primary vote.
    expect(signers(9_000)).toBeNull();
    expect(signers(null)).toBeNull();
    // A ward seat counts the ward's population, which the office reference does not carry.
    expect(signers(60_000, 'town-council-ward')).toBeNull();
    // Before 2025 the count was not read.
    expect(
      trackOf(
        office({ population: 60_000 }),
        { date: '2024-06-04', kind: 'primary', party: 'democratic' },
        'party_primary',
      ).signatures,
    ).toBeNull();
    // 40:45-8(a): every population class has a fixed count.
    const may = (population: number) =>
      trackOf(office({ ...PATERSON_COUNCIL, population }), MAY_2026, 'nonpartisan').signatures
        ?.value ?? null;
    expect(may(160_000)).toEqual({ kind: 'fixed', count: 100 });
    expect(may(7_000)).toEqual({ kind: 'fixed', count: 25 });
    expect(may(3_000)).toEqual({ kind: 'fixed', count: 10 });
    expect(may(2_000)).toEqual({ kind: 'fixed', count: 5 });
  });

  it('the May nonpartisan election and its petitions', () => {
    expect(contestsOf(PATERSON_COUNCIL, 2026)).toEqual([['2026-05-12', 'general', null]]);
    expect(contestsOf(PATERSON_COUNCIL, 2027)).toEqual([['2027-05-11', 'general', null]]);
    const track = trackOf(PATERSON_COUNCIL, MAY_2026, 'nonpartisan');
    expect([track.closesOn.value, track.whereToFile?.value]).toEqual([
      '2026-02-26',
      'the municipal clerk',
    ]);
    // A run-off takes no new filing petitions.
    expect(
      rules.filingTracks({
        office: PATERSON_COUNCIL,
        contest: { date: '2027-06-15', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
    // Until 19 July 2023 the petitions were due on the 64th day before the election.
    const in2023 = trackOf(
      PATERSON_COUNCIL,
      { date: '2023-05-09', kind: 'general', party: null },
      'nonpartisan',
    );
    expect([in2023.closesOn.value, in2023.closesOn.citation.validTo]).toEqual([
      '2023-03-06',
      '2023-07-19',
    ]);
  });

  it('no closing hour without a source', () => {
    // 40:45-8 states no hour; the timelines' "4 p.m." is not the statute's.
    expect(trackOf(PATERSON_COUNCIL, MAY_2026, 'nonpartisan').closesTime).toBeNull();
  });

  it('no write-in track without a filing rule', () => {
    for (const [target, contest] of [
      [BOROUGH_COUNCIL, PRIMARY_2026],
      [BOROUGH_COUNCIL, GENERAL_2026],
      [PATERSON_COUNCIL, MAY_2026],
    ] as const) {
      expect(rules.filingTracks({ office: target, contest }).map((t) => t.track)).not.toContain(
        'write_in',
      );
    }
  });

  it('the November nonpartisan election and its petitions have no June primary', () => {
    expect(contestsOf(TRENTON_COUNCIL, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestsOf(TRENTON_COUNCIL, 2027)).toEqual([['2027-11-02', 'general', null]]);
    const track2026 = trackOf(TRENTON_COUNCIL, GENERAL_2026, 'nonpartisan');
    expect([track2026.closesOn.value, track2026.whereToFile?.value]).toEqual([
      '2026-08-20',
      'the municipal clerk',
    ]);
    const track2027 = trackOf(
      TRENTON_COUNCIL,
      { date: '2027-11-02', kind: 'general', party: null },
      'nonpartisan',
    );
    expect([track2027.closesOn.value, track2027.whereToFile?.value]).toEqual([
      '2027-08-19',
      'the municipal clerk',
    ]);
    // A December run-off takes no new filing petitions.
    expect(
      rules.filingTracks({
        office: TRENTON_COUNCIL,
        contest: { date: '2027-12-07', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('the May nonpartisan run-off falls on the fourth Tuesday, or fifth if the fourth is primary day', () => {
    // N.J.S.A. 40:45-19: fourth Tuesday next following the May election, moving to the fifth
    // Tuesday when the fourth Tuesday falls on the June primary day.
    expect(mayRunoffDay(2023)).toBe('2023-06-13'); // 4th Tue June 6 is primary day -> 5th Tue
    expect(mayRunoffDay(2024)).toBe('2024-06-11'); // primary June 4 -> 4th Tue June 11
    expect(mayRunoffDay(2025)).toBe('2025-06-17'); // 4th Tue June 10 is rescheduled primary -> 5th Tue
    expect(mayRunoffDay(2026)).toBe('2026-06-09'); // primary June 2 -> 4th Tue June 9
    expect(mayRunoffDay(2027)).toBe('2027-06-15'); // 4th Tue June 8 is primary day -> 5th Tue
    const runoff2027 = mayRunoffContest(2027);
    expect([
      runoff2027.date,
      runoff2027.kind,
      runoff2027.party,
      runoff2027.dateCitation.citation,
    ]).toEqual(['2027-06-15', 'general_runoff', null, 'N.J.S.A. 40:45-19']);
    expect(rules.contests({ office: PATERSON_COUNCIL, year: 2027 }).map((c) => c.kind)).toEqual([
      'general',
    ]);
  });

  it('the November nonpartisan run-off falls on the Tuesday after the first Monday in December', () => {
    // N.J.S.A. 40:45-19: subsequent Tuesday next after the first Monday in December.
    expect(novemberRunoffDay(2023)).toBe('2023-12-05');
    expect(novemberRunoffDay(2024)).toBe('2024-12-03');
    expect(novemberRunoffDay(2025)).toBe('2025-12-02');
    expect(novemberRunoffDay(2026)).toBe('2026-12-08');
    expect(novemberRunoffDay(2027)).toBe('2027-12-07');
    const runoff2027 = novemberRunoffContest(2027);
    expect([
      runoff2027.date,
      runoff2027.kind,
      runoff2027.party,
      runoff2027.dateCitation.citation,
    ]).toEqual(['2027-12-07', 'general_runoff', null, 'N.J.S.A. 40:45-19']);
  });

  it('a body each unit dates gets no contest', () => {
    expect(contestsOf(JERSEY_CITY_COUNCIL, 2025)).toEqual([]);
    expect(rules.filingTracks({ office: JERSEY_CITY_COUNCIL, contest: GENERAL_2026 })).toEqual([]);
  });

  it('no date is certified', () => {
    expect(
      rules.certificationDate({ office: BOROUGH_COUNCIL, contest: GENERAL_2026 }),
    ).not.toBeNull();
  });
});
