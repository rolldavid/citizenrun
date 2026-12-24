import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WI_COUNTIES_FIXTURES,
  WI_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/wi/counties/index.ts';
import {
  BOARD_ONEIDA,
  BOARD_RUSK,
  CLERK_ONEIDA,
  DA_ONEIDA,
  SHERIFF_ONEIDA,
} from '../../__fixtures__/wi/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/wi/counties/offices.ts';
import { federalHolidays, weekdayOf } from '../../dates.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WI_COUNTY_BOARD,
  WI_COUNTY_COMPTROLLER,
  WI_COUNTY_DA,
  WI_COUNTY_EXECUTIVE,
  WI_COUNTY_OFFICER_2006,
  WI_COUNTY_OFFICER_2008,
  WI_COUNTY_PARTISAN,
  WI_COUNTY_RUN_PLAN_TYPES,
  WI_COUNTY_SPRING,
  wiCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('WI', wiCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(WI_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = WI_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wi.wi_county_spring.nonpartisan',
    trackSet: WI_COUNTY_SPRING,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: 2 },
        { field: 'petitionDue', weekday: 2 },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2023, 2024, 2026],
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
      reason:
        'Wis. Stat. 8.10(2)(a) closes the spring papers on the first Tuesday in January, or the next day if that Tuesday is a holiday: only New Year’s Day can fall on it. It did in 2013 and 2019, whose county notices could not be retrieved (each address tried answered 404 or 403); the published 2022, 2023, 2024 and 2026 notices fall on January 4, 3, 2 and 6. 2030 is the next year January 1 is a Tuesday.',
    },
  },
  {
    id: 'wi.wi_county_partisan.party_primary',
    trackSet: WI_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'wi-2024-primary-county-clerk-oneida',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'wi.wi_county_partisan.independent',
    trackSet: WI_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'wi-2024-general-county-clerk-oneida',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WI',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['docs.legis.wisconsin.gov', 'ruskcounty.org', 'www.oneidacountywi.gov'],
  partisanOfficeTypes: [
    'sheriff',
    'district-attorney',
    'county-clerk',
    'county-treasurer',
    'county-row-other',
  ],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string, extra: Partial<OfficeRef> = {}): OfficeRef {
  return { ...fixtureOffice('WI', fixture, id), ...extra };
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef, extra: Partial<OfficeRef> = {}) {
  return rules.filingTracks({ office: office(fixture, 'tracks', extra), contest });
}

function trackOf(
  fixture: FixtureOffice,
  contest: ContestRef,
  kind: TrackKind,
  extra: Partial<OfficeRef> = {},
) {
  const found = tracksOf(fixture, contest, extra).find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

function contestsOf(fixture: FixtureOffice, year: number, extra: Partial<OfficeRef> = {}) {
  return rules
    .contests({ office: office(fixture, 'contests', extra), year })
    .map((c) => [c.date, c.kind, c.party]);
}

const SPRING_2026: ContestRef = { date: '2026-04-07', kind: 'general', party: null };
const PRIMARY_2026: ContestRef = { date: '2026-08-11', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2024: ContestRef = { date: '2024-08-13', kind: 'primary', party: 'democratic' };
const GENERAL_2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };

const EXECUTIVE: FixtureOffice = {
  ...BOARD_ONEIDA,
  templateKey: 'county-executive',
  officeTypeId: 'county-executive',
  schedule: WI_COUNTY_EXECUTIVE,
  termYears: 4,
};
const COMPTROLLER: FixtureOffice = {
  ...BOARD_ONEIDA,
  templateKey: 'comptroller',
  officeTypeId: 'county-row-other',
  schedule: WI_COUNTY_COMPTROLLER,
  termYears: 4,
  countyGeoid: '55079',
  population: 924740,
};

function allCases() {
  return WI_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('Wisconsin counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    expect(WI_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(wiCountiesPart.family).toBe('counties');
    expect(wiCountiesPart.schedules).toEqual([
      WI_COUNTY_BOARD,
      WI_COUNTY_EXECUTIVE,
      WI_COUNTY_COMPTROLLER,
      WI_COUNTY_OFFICER_2006,
      WI_COUNTY_OFFICER_2008,
      WI_COUNTY_DA,
    ]);
    expect(wiCountiesPart.trackSets).toEqual([WI_COUNTY_SPRING, WI_COUNTY_PARTISAN]);
    // The pipeline's wi.counties test checks that the fragment names each id.
    for (const id of [...wiCountiesPart.schedules, ...wiCountiesPart.trackSets]) {
      expect(id.startsWith('wi_county_'), id).toBe(true);
    }
    // 59.22(1)(a)1 and 59.10(3)(f): each county board sets its officers' and supervisors' pay.
    expect(wiCountiesPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixtureCase of allCases()) {
      const kinds = rules
        .filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })
        .map((track) => track.track);
      expect(kinds, fixtureCase.id).toHaveLength(1);
    }
  });

  it('nomination papers circulate from December 1', () => {
    // The 2026 spring fixture: December 1, 2025 to 5:00 p.m. on Tuesday, January 6, 2026.
    const tracks = tracksOf(BOARD_ONEIDA, SPRING_2026);
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    const [track] = tracks;
    expect(track?.petitionOpens?.value).toBe('2025-12-01');
    expect(track?.petitionOpens?.citation.sourceUrl).toBe(
      'https://docs.legis.wisconsin.gov/statutes/statutes/8/10',
    );
    expect(track?.closesOn.value).toBe('2026-01-06');
    expect(track?.petitionDue?.value).toBe('2026-01-06');
    expect(track?.opensOn).toBeNull();
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.closesTime?.citation.citation).toBe('Wis. Stat. 8.10(2)(a)');
    expect(track?.closesTime?.citation.quote).toContain('no later than 5 p.m.');
    expect(track?.whereToFile?.value).toBe('the county clerk or board of election commissioners');
    expect(track?.whereToFile?.citation.citation).toBe('Wis. Stat. 8.10(6)(b)');
    // Wisconsin requires nomination papers and no filing fee for county offices.
    expect(track?.fee?.value).toEqual({ kind: 'none' });
  });

  it('signatures are a range', () => {
    // 8.10(3)(h): supervisors in counties under 100,000 (Oneida, 38,175), 20 to 100.
    const track = trackOf(BOARD_ONEIDA, SPRING_2026, 'nonpartisan');
    expect(track.signatures?.value).toEqual({ kind: 'range', min: 20, max: 100 });
    expect(track.signatures?.citation.citation).toBe('Wis. Stat. 8.10(3)(h)');
    if (track.signatures === null) {
      throw new Error('no signatures');
    }
    expect(
      evaluateSignatures(track.signatures.value, { office: office(BOARD_ONEIDA, 'sig') }),
    ).toBe(20);
    const range = (fixture: FixtureOffice, contest: ContestRef, population: number | null) => {
      const tracks = tracksOf(fixture, contest, { population });
      return tracks[0]?.signatures?.value ?? null;
    };
    // 8.10(3)(f), (g): supervisors over 750,000 and between 100,000 and 750,000.
    expect(range(BOARD_ONEIDA, SPRING_2026, 924740)).toEqual({ kind: 'range', min: 200, max: 400 });
    expect(range(BOARD_ONEIDA, SPRING_2026, 588347)).toEqual({ kind: 'range', min: 100, max: 200 });
    // On a bound the paragraphs leave open, or with no population, not known yet.
    expect(range(BOARD_ONEIDA, SPRING_2026, 100000)).toBeNull();
    expect(range(BOARD_ONEIDA, SPRING_2026, null)).toBeNull();
    // 8.10(3)(cm), (d), (e): county executives.
    expect(range(EXECUTIVE, SPRING_2026, 924740)).toEqual({ kind: 'range', min: 2000, max: 4000 });
    expect(range(EXECUTIVE, SPRING_2026, 588347)).toEqual({ kind: 'range', min: 500, max: 1000 });
    expect(range(EXECUTIVE, SPRING_2026, 38175)).toEqual({ kind: 'range', min: 200, max: 400 });
    // 8.10(3)(cs): the comptroller of a county of at least 750,000.
    expect(range(COMPTROLLER, SPRING_2026, 924740)).toEqual({ kind: 'range', min: 500, max: 1000 });
    // 8.15(6)(e) and (dm), and 8.20(4) for independents: 200 to 400 at 100,000 or less.
    expect(range(SHERIFF_ONEIDA, PRIMARY_2026, 38175)).toEqual({
      kind: 'range',
      min: 200,
      max: 400,
    });
    expect(range(SHERIFF_ONEIDA, PRIMARY_2026, 100000)).toEqual({
      kind: 'range',
      min: 200,
      max: 400,
    });
    expect(range(SHERIFF_ONEIDA, GENERAL_2026, 588347)).toEqual({
      kind: 'range',
      min: 500,
      max: 1000,
    });
    expect(trackOf(DA_ONEIDA, PRIMARY_2024, 'party_primary').signatures?.citation.citation).toBe(
      'Wis. Stat. 8.15(6)(dm)',
    );
    expect(trackOf(DA_ONEIDA, GENERAL_2024, 'independent').signatures?.citation.citation).toBe(
      'Wis. Stat. 8.20(4)',
    );
  });

  it("the deadline on New Year's Day", () => {
    // No county notice of 2013 or 2019 could be retrieved (the record lists each request); 8.10(2)(a)
    // gives "the next day if Tuesday is a holiday", worked by hand for 2030 (the declaration above).
    const board2030 = trackOf(
      BOARD_RUSK,
      { date: '2030-04-02', kind: 'general', party: null },
      'nonpartisan',
    );
    expect(weekdayOf('2030-01-01')).toBe(2);
    expect(board2030.closesOn.value).toBe('2030-01-02');
    expect(board2030.petitionOpens?.value).toBe('2029-12-01');
    // The published years whose first Tuesday was not a holiday stay on it.
    for (const [year, closes] of [
      [2022, '2022-01-04'],
      [2024, '2024-01-02'],
      [2026, '2026-01-06'],
      [2028, '2028-01-04'],
    ] as const) {
      const spring = rules.contests({ office: office(BOARD_RUSK, 'y'), year })[0];
      if (spring === undefined) {
        throw new Error(`no spring election in ${String(year)}`);
      }
      expect(trackOf(BOARD_RUSK, spring, 'nonpartisan').closesOn.value).toBe(closes);
    }
  });

  it('the spring primary is not a contest', () => {
    // 8.11(5): the supervisors' primary is held only when three or more file.
    expect(contestsOf(BOARD_ONEIDA, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contestsOf(BOARD_ONEIDA, 2027)).toEqual([]);
    expect(contestsOf(BOARD_ONEIDA, 2028)).toEqual([['2028-04-04', 'general', null]]);
    const cited = (templateKey: string) =>
      rules.contests({ office: office(BOARD_ONEIDA, 'cite', { templateKey }), year: 2026 })[0]
        ?.dateCitation.citation;
    expect(cited('board-of-supervisors')).toBe('Wis. Stat. 59.10(3)(d)');
    expect(cited('board-of-supervisors-milwaukee')).toBe('Wis. Stat. 59.10(2)(b)');
    expect(() => rules.contests({ office: office(BOARD_ONEIDA, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
  });

  it('the partisan cycle', () => {
    const parties2026 = ['constitution', 'democratic', 'green', 'libertarian', 'republican'];
    const year2026 = [
      ...parties2026.map((party) => ['2026-08-11', 'primary', party]),
      ['2026-11-03', 'general', null],
    ];
    // 59.20(2)(b): sheriffs from 2006, every four years; 59.20(2)(a) and 978.01(1): from 2008.
    expect(contestsOf(SHERIFF_ONEIDA, 2026)).toEqual(year2026);
    expect(contestsOf(SHERIFF_ONEIDA, 2028)).toEqual([]);
    expect(contestsOf(CLERK_ONEIDA, 2026)).toEqual([]);
    expect(contestsOf(DA_ONEIDA, 2028)).toEqual([
      ...parties2026.map((party) => ['2028-08-08', 'primary', party]),
      ['2028-11-07', 'general', null],
    ]);
    expect(contestsOf(SHERIFF_ONEIDA, 2027)).toEqual([]);
    // The party primary files the party's papers, the general election the independents'.
    expect(tracksOf(SHERIFF_ONEIDA, PRIMARY_2026).map((t) => t.track)).toEqual(['party_primary']);
    expect(tracksOf(SHERIFF_ONEIDA, GENERAL_2026).map((t) => t.track)).toEqual(['independent']);
    const party = trackOf(SHERIFF_ONEIDA, PRIMARY_2026, 'party_primary');
    expect(party.closesOn.citation.citation).toBe('Wis. Stat. 8.15(1)');
    expect(party.whereToFile?.citation.citation).toBe('Wis. Stat. 8.15(8)(b)');
    const independent = trackOf(SHERIFF_ONEIDA, GENERAL_2026, 'independent');
    expect(independent.closesOn.citation.citation).toBe('Wis. Stat. 8.20(8)(a)');
    expect(independent.whereToFile?.citation.citation).toBe('Wis. Stat. 8.20(7)');
    // 990.001(4)(c): June 1, 2030 is a Saturday, so the papers are due on Monday, June 3.
    expect(
      trackOf(
        SHERIFF_ONEIDA,
        { date: '2030-08-13', kind: 'primary', party: 'republican' },
        'party_primary',
      ).closesOn.value,
    ).toBe('2030-06-03');
  });

  it('a county executive has contests only on a derived cycle', () => {
    // No section read gives each county's year (D-923).
    expect(contestsOf(EXECUTIVE, 2026)).toEqual([]);
    const derivedCycle = {
      first: 2025,
      every: 4,
      citation: {
        citation: 'a certified spring election result',
        sourceUrl: 'https://docs.legis.wisconsin.gov/',
        quote: 'a result',
        validFrom: '2022-01-01',
        validTo: null,
      },
    };
    expect(contestsOf(EXECUTIVE, 2029, { derivedCycle })).toEqual([
      ['2029-04-03', 'general', null],
    ]);
    expect(contestsOf(EXECUTIVE, 2027, { derivedCycle })).toEqual([]);
    // 59.20(2)(am): the comptroller from 2012, every four years, at the spring election.
    expect(contestsOf(COMPTROLLER, 2028)).toEqual([['2028-04-04', 'general', null]]);
    expect(contestsOf(COMPTROLLER, 2026)).toEqual([]);
  });

  it('no closing hour without a source', () => {
    // Every track of every fixture case states 5 p.m. beside the section that says so.
    for (const fixtureCase of allCases()) {
      for (const track of rules.filingTracks({
        office: office(fixtureCase.office, fixtureCase.id),
        contest: fixtureCase.contest,
      })) {
        expect(track.closesTime?.value, fixtureCase.id).toBe('17:00');
        expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('5 p.m.');
        expect(fixtureCase.quote, fixtureCase.id).toContain('5:00 p.m.');
        expect(['Wis. Stat. 8.10(2)(a)', 'Wis. Stat. 8.15(1)', 'Wis. Stat. 8.20(8)(a)']).toContain(
          track.closesTime?.citation.citation,
        );
      }
    }
  });

  it('certification', () => {
    const cert = (fixture: FixtureOffice, contest: ContestRef) =>
      rules.certificationDate({ office: office(fixture, 'cert'), contest });
    // 7.70(3)(a): the commission's canvass of a state office (the district attorney, 5.02(23)).
    expect(cert(DA_ONEIDA, PRIMARY_2024)?.value).toBe('2024-08-28');
    expect(cert(DA_ONEIDA, GENERAL_2024)?.value).toBe('2024-12-01');
    expect(cert(DA_ONEIDA, GENERAL_2024)?.citation.citation).toBe('Wis. Stat. 7.70(3)(a)');
    // 7.60 gives the county board of canvassers no day.
    expect(cert(SHERIFF_ONEIDA, GENERAL_2026)).not.toBeNull();
    expect(cert(BOARD_ONEIDA, SPRING_2026)).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(wiCountiesPart.runPlanOfficeTypes).toEqual(WI_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of WI_COUNTY_RUN_PLAN_TYPES) {
      const filers: readonly TrackKind[] =
        officeTypeId === 'county-commission' || officeTypeId === 'county-executive'
          ? ['nonpartisan']
          : officeTypeId === 'county-row-other'
            ? ['party_primary', 'independent', 'nonpartisan']
            : ['party_primary', 'independent'];
      for (const on of ['2024-01-15', '2026-01-15', '2026-08-01']) {
        for (const track of filers) {
          const template = rules.runPlan(officeTypeId, track, on);
          if (template === null) {
            throw new Error(`no ${track} run plan for ${officeTypeId}`);
          }
          expect(() => {
            assertRunPlanTemplate(template, 'WI');
          }).not.toThrow();
        }
        expect(rules.runPlan(officeTypeId, null, on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
        expect(rules.runPlan(officeTypeId, 'incumbent', on)).toBeNull();
      }
    }
    expect(rules.runPlan('mayor', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plans for a spring nonpartisan, a partisan primary and an independent filer', () => {
    const generic = [
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ];
    const plan = (officeTypeId: string, track: TrackKind) => {
      const template = rules.runPlan(officeTypeId, track, '2026-02-01');
      if (template === null) {
        throw new Error(`no ${track} run plan`);
      }
      assertRunPlanTemplate(template, 'WI');
      expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(generic);
      return template;
    };
    const cited = (template: ReturnType<typeof plan>, id: string): string | null | undefined =>
      template.steps.find((s) => s.id === id)?.note?.ruleCitation;
    const spring = plan('county-commission', 'nonpartisan');
    expect(cited(spring, 'check_eligibility')).toBe('Wis. Stat. 59.20(1)');
    expect(cited(spring, 'choose_ballot_line')).toBeUndefined();
    expect(cited(spring, 'collect_signatures')).toBe('Wis. Stat. 8.10(2)(a)');
    expect(cited(spring, 'prepare_declaration')).toBe('Wis. Stat. 8.21(1)');
    expect(cited(spring, 'register_committee')).toBe('Wis. Stat. 11.0202(1)(a)');
    expect(cited(spring, 'file_paperwork')).toBe('Wis. Stat. 8.10(6)(b)');
    const party = plan('sheriff', 'party_primary');
    expect(cited(party, 'choose_ballot_line')).toBe('Wis. Stat. 8.15(7)');
    expect(cited(party, 'collect_signatures')).toBe('Wis. Stat. 8.15(1)');
    expect(cited(party, 'file_paperwork')).toBe('Wis. Stat. 8.15(8)(b)');
    const independent = plan('sheriff', 'independent');
    expect(cited(independent, 'choose_ballot_line')).toBe('Wis. Stat. 8.20(1)');
    expect(cited(independent, 'collect_signatures')).toBe('Wis. Stat. 8.20(8)(a)');
    expect(cited(independent, 'file_paperwork')).toBe('Wis. Stat. 8.20(7)');
    const da = plan('district-attorney', 'party_primary');
    expect(cited(da, 'check_eligibility')).toBe('Wis. Stat. 978.02');
  });

  it('no spring deadline falls on a weekend, and only New Year’s Day moves one', () => {
    for (let year = 2022; year <= 2060; year += 2) {
      const spring = rules.contests({ office: office(BOARD_RUSK, 'walk'), year })[0];
      if (spring === undefined) {
        throw new Error(`no spring election in ${String(year)}`);
      }
      const closes = trackOf(BOARD_RUSK, spring, 'nonpartisan').closesOn.value;
      const holidays = federalHolidays(year).map((h) => h.date);
      expect(holidays.includes(closes), closes).toBe(false);
      expect(weekdayOf(closes) === 2 || closes === `${String(year)}-01-02`, closes).toBe(true);
    }
  });
});
