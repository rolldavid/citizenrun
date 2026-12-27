// Indiana's composed module (D-950, D-951): every family's fixtures through the shared checker with
// the state's own holidays (IC 1-1-9, as the Election Division's calendars and the State Personnel
// Department's memoranda observe them), and the Indiana cases through the composed module. Every
// expected date is written by hand from the cited sections and the Election Division's published
// calendars and guides, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IN_COUNTIES_STATE_TEST_CASES } from '../__fixtures__/in/counties/index.ts';
import { PROSECUTING_ATTORNEY, SHERIFF } from '../__fixtures__/in/counties/offices.ts';
import {
  APPEALS_FOURTH_DISTRICT_JUDGE,
  CIRCUIT_JUDGE,
  LAKE_SUPERIOR_JUDGE,
  inYear,
} from '../__fixtures__/in/courts/offices.ts';
import { MARION_SUPERIOR_JUDGE } from '../__fixtures__/in/courts/retention-offices.ts';
import { IN_FIXTURES } from '../__fixtures__/in/index.ts';
import { MUNICIPAL_OFFICES } from '../__fixtures__/in/municipal/offices.ts';
import { IN_PARTY_STATE_TEST_CASES } from '../__fixtures__/in/party/index.ts';
import { SCHOOL_BOARD } from '../__fixtures__/in/schools/offices.ts';
import { IN_SPECIAL_DISTRICTS_STATE_FIXTURES } from '../__fixtures__/in/special-districts/index.ts';
import {
  SECRETARY_OF_STATE,
  SENATOR_2022_DISTRICT,
  TREASURER_OF_STATE,
} from '../__fixtures__/in/statewide/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { inRules } from './in.ts';
import { inCountiesPart } from './in/counties.ts';
import { inCourtsPart } from './in/courts.ts';
import { inHolidays } from './in/holidays.ts';
import { inMunicipalPart } from './in/municipal.ts';
import { inPartyPart } from './in/party.ts';
import { IN_SCHOOL_TEXT_FROM, IN_SCHOOL_WINDOW, inSchoolsPart } from './in/schools.ts';
import { inSpecialDistrictsPart } from './in/special-districts.ts';
import { IN_CONVENTION_RUN_PLAN_TYPES, inStatewidePart } from './in/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  inStatewidePart,
  inCountiesPart,
  inMunicipalPart,
  inSchoolsPart,
  inSpecialDistrictsPart,
  inCourtsPart,
  inPartyPart,
] as const;

// The declaration window opens 118 days and closes 88 days before the primary, the first Tuesday
// after the first Monday in May (May 2 to 8): a Wednesday from January 4 to 11 and a Friday from
// February 3 to 10. No holiday of IC 1-1-9 falls on those days, so IC 3-5-4-1.5 never moves them.
const WINDOW_REASON =
  'IC 3-8-2-4: 118 and 88 days before a Tuesday primary from May 2 to 8 give a Wednesday from January 4 to 11 and a Friday from February 3 to 10, days no Indiana holiday takes, so IC 3-5-4-1.5 never moves them';

const JULY_15_REASON =
  'IC 33-24-2-2, IC 33-25-2-2, IC 33-33-45-42 and IC 33-33-71-43 put the retention statement at noon July 15 of the election year, a day whose weekday varies; the 2022, 2024 and 2026 calendars publish it on a Friday, a Monday and a Wednesday, so no published year shows a move, and the courts part rolls a weekend or holiday to the next business day as it rolls its other July deadlines (IC 3-5-4-1.5)';

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: the 2024 petition's June 30 (a Sunday) and the 2026 write-in's July 3 (the observed
  // Independence Day) moved to the next business day.
  {
    id: 'in.in_partisan.party_primary',
    trackSet: 'in_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'in.in_partisan.independent',
    trackSet: 'in_partisan',
    track: 'independent',
    rolled: {
      caseId: 'in-2024-general-governor-independent-county',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_partisan.write_in',
    trackSet: 'in_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'in-2026-general-senate-write-in',
      field: 'closesOn',
      unrolled: '2026-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_convention_office.independent',
    trackSet: 'in_convention_office',
    track: 'independent',
    rolled: {
      caseId: 'in-2024-general-attorney-general-independent-county',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_convention_office.write_in',
    trackSet: 'in_convention_office',
    track: 'write_in',
    rolled: {
      caseId: 'in-2026-general-secretary-of-state-write-in',
      field: 'closesOn',
      unrolled: '2026-07-03',
      direction: 'next_business_day',
    },
  },
  // Counties: the 2024 petition (June 30, a Sunday) and the 2022 write-in (July 3, a Sunday before
  // the July 4 holiday).
  {
    id: 'in.in_county_partisan.party_primary',
    trackSet: 'in_county_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'in.in_county_partisan.independent',
    trackSet: 'in_county_partisan',
    track: 'independent',
    rolled: {
      caseId: 'in-2024-county-independent-sheriff',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_county_partisan.write_in',
    trackSet: 'in_county_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-county-write-in-sheriff',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
  // Municipal: the 2023 petitions (July 15, a Saturday), the 2022 and 2027 write-ins and the 2027
  // town convention declaration (August 1, a Sunday).
  {
    id: 'in.in_muni_partisan.party_primary',
    trackSet: 'in_muni_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'in.in_muni_partisan.independent',
    trackSet: 'in_muni_partisan',
    track: 'independent',
    rolled: {
      caseId: 'in-2023-independent-city-mayor',
      field: 'closesOn',
      unrolled: '2023-07-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_partisan.write_in',
    trackSet: 'in_muni_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-write-in-township-trustee',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_town_partisan.party_primary',
    trackSet: 'in_muni_town_partisan',
    track: 'party_primary',
    rolled: {
      caseId: 'in-2027-convention-town-council-small',
      field: 'closesOn',
      unrolled: '2027-08-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_town_partisan.independent',
    trackSet: 'in_muni_town_partisan',
    track: 'independent',
    rolled: {
      caseId: 'in-2023-independent-town-council-large',
      field: 'closesOn',
      unrolled: '2023-07-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_muni_town_partisan.write_in',
    trackSet: 'in_muni_town_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'in-2027-write-in-town-council-large',
      field: 'closesOn',
      unrolled: '2027-07-03',
      direction: 'next_business_day',
    },
  },
  // Schools: the window of SEA 177 (P.L. 34-2023), published for 2024 and 2026 only.
  {
    id: 'in.in_school_petition.nonpartisan',
    trackSet: 'in_school_petition',
    track: 'nonpartisan',
    years: {
      newRegime: true,
      since: IN_SCHOOL_TEXT_FROM,
      statute: IN_SCHOOL_WINDOW,
      fields: ['opensOn', 'closesOn'],
      reason:
        'SEA 177 (P.L. 34-2023) moved the school board petition window to the weeks after the primary from 1 July 2023; its first general elections are 2024 and 2026, and 2028 is not yet published',
    },
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The window opens 14 days after the primary (a Tuesday from 2 to 8 May): a Tuesday from 16 to 22 May; it closes 30 days later, a Thursday from 15 to 21 June. Memorial Day is a Monday and no holiday of IC 1-1-9 falls from 15 to 22 May or from 15 to 21 June',
    },
  },
  // Courts.
  {
    id: 'in.in_court_partisan.party_primary',
    trackSet: 'in_court_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'in.in_court_partisan.independent',
    trackSet: 'in_court_partisan',
    track: 'independent',
    rolled: {
      caseId: 'in-2024-general-circuit',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_court_partisan.write_in',
    trackSet: 'in_court_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-general-circuit',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
  {
    id: 'in.in_court_nonpartisan.nonpartisan',
    trackSet: 'in_court_nonpartisan',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  {
    id: 'in.in_court_nonpartisan.write_in',
    trackSet: 'in_court_nonpartisan',
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-general-allen',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
  // Courts: the retention statements. Noon July 15 falls on a Friday, a Monday and a Wednesday in
  // the published years, so no calendar shows a move; the Marion statement is the declaration window.
  {
    id: 'in.in_court_retention.incumbent',
    trackSet: 'in_court_retention',
    track: 'incumbent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason: JULY_15_REASON,
    },
  },
  {
    id: 'in.in_court_marion_retention.incumbent',
    trackSet: 'in_court_marion_retention',
    track: 'incumbent',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
  // Party: the precinct committeemen's declaration, in the same window.
  {
    id: 'in.in_party_precinct_committee.party_primary',
    trackSet: 'in_party_precinct_committee',
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: WINDOW_REASON },
  },
];

const SUITE: StateSuiteInput = {
  state: 'IN',
  rules: inRules,
  fixtures: IN_FIXTURES,
  declaredRules,
  // The Election Division's and the Judicial Branch's host, and the General Assembly's code host.
  officialHosts: ['in.gov', 'www.in.gov', 'iga.in.gov', 'www.scstatehouse.gov'],
  // Nominated at a party primary. The convention offices (the Lieutenant Governor, the Attorney
  // General, the Secretary of State, the State Comptroller, the Treasurer of State; IC 3-8-4-2)
  // are left out as the statewide family left them; school boards file a petition and precinct
  // committeemen have no independent filer.
  partisanOfficeTypes: [
    'governor',
    'state-senate',
    'state-house',
    'sheriff',
    'county-assessor',
    'county-executive',
    'county-commission',
    'county-clerk',
    'county-treasurer',
    'county-row-other',
    'district-attorney',
    'mayor',
    'city-council',
    'city-officer',
    'township-board',
    'township-officer',
    'trial-judge',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

const PRIMARY_2026: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-05-05', 'primary', 'democratic'],
  ['2026-05-05', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];

type Fields = Parameters<typeof fixtureOffice>[1];

function office(fields: Fields, label: string): OfficeRef {
  return fixtureOffice('IN', fields, label);
}

/** A statewide fixture office with the keys the statewide part reads but its fixture leaves out. */
function stateOffice(fields: Partial<OfficeRef>, label: string): OfficeRef {
  return office(
    {
      jurisdictionKind: 'state',
      countyGeoid: null,
      partisan: true,
      staggerGroup: null,
      termYears: null,
      payAnnualCents: null,
      population: null,
      ...fields,
    } as Fields,
    label,
  );
}

function only(of: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = inRules.filingTracks({ office: of, contest }).filter((t) => t.track === kind);
  const [one] = found;
  if (one === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return one;
}

function contests(of: OfficeRef, year: number): [string, string, string | null][] {
  return inRules.contests({ office: of, year }).map((c) => [c.date, c.kind, c.party]);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly kinds: readonly TrackKind[] }[] {
  const out: { id: string; kinds: TrackKind[] }[] = [];
  for (const fixture of IN_FIXTURES) {
    for (const fixtureCase of fixture.cases) {
      const of = office(fixtureCase.office, fixtureCase.id);
      out.push({
        id: fixtureCase.id,
        kinds: inRules
          .filingTracks({ office: of, contest: fixtureCase.contest })
          .map((t) => t.track),
      });
    }
    for (const contest of fixture.contests) {
      const of = office(contest.office, contest.id);
      for (const found of inRules.contests({ office: of, year: contest.year })) {
        out.push({
          id: contest.id,
          kinds: inRules
            .filingTracks({
              office: of,
              contest: { date: found.date, kind: found.kind, party: found.party },
            })
            .map((t) => t.track),
        });
      }
    }
  }
  return out;
}

describe('Indiana composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(inRules.state).toBe('IN');
    expect(inRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(inRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(inRules.holidays(2026)).toEqual(inHolidays(2026));
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a case to the state test: every published roll is over a weekend or a day
      // the federal list also holds.
      expect(IN_COUNTIES_STATE_TEST_CASES).toEqual([]);
      expect(IN_PARTY_STATE_TEST_CASES).toEqual([]);
      expect(IN_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
      // With Indiana's list the 2026 write-in deadline (noon July 3, the observed Independence
      // Day) moves to Monday, July 6, as the 2026 calendar publishes it.
      const writeIn = only(office(SHERIFF, 'sheriff'), GENERAL_2026, 'write_in');
      expect([writeIn.closesOn.value, writeIn.closesTime?.value]).toEqual(['2026-07-06', '12:00']);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, kinds } of all) {
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(50);
    });
  });

  it('the 2026 declaration window closes at the stated hour', async () => {
    await eachZone(() => {
      // 118 days before Tuesday 5 May 2026 is Wednesday 7 January; 88 days before is Friday
      // 6 February, by noon (IC 3-8-2-4; the 2026 calendar).
      const county = only(office(SHERIFF, 'sheriff'), PRIMARY_2026, 'party_primary');
      expect([county.opensOn?.value, county.closesOn.value, county.closesTime?.value]).toEqual([
        '2026-01-07',
        '2026-02-06',
        '12:00',
      ]);
      const senate = only(
        stateOffice(SENATOR_2022_DISTRICT, 'senator'),
        PRIMARY_2026,
        'party_primary',
      );
      expect([senate.opensOn?.value, senate.closesOn.value, senate.closesTime?.value]).toEqual([
        '2026-01-07',
        '2026-02-06',
        '12:00',
      ]);
      expect(senate.whereToFile?.value).toBe('the Indiana Election Division');
    });
  });

  it('the odd-year municipal primary', async () => {
    await eachZone(() => {
      // Cities elect in 2023 and 2027; the 2027 primary is Tuesday 4 May and the municipal
      // election Tuesday 2 November (the 2027 calendar brochure). 2025 is no municipal year.
      const council = office(MUNICIPAL_OFFICES.cityCommonCouncil, 'council');
      expect(contests(council, 2027)).toEqual([
        ['2027-05-04', 'primary', 'democratic'],
        ['2027-05-04', 'primary', 'republican'],
        ['2027-11-02', 'general', null],
      ]);
      expect(contests(council, 2025)).toEqual([]);
      const declaration = only(
        council,
        { date: '2027-05-04', kind: 'primary', party: 'republican' },
        'party_primary',
      );
      expect([declaration.opensOn?.value, declaration.closesOn.value]).toEqual([
        '2027-01-06',
        '2027-02-05',
      ]);
    });
  });

  it('a convention office has no primary', async () => {
    await eachZone(() => {
      for (const fields of [SECRETARY_OF_STATE, TREASURER_OF_STATE]) {
        const officer = stateOffice(fields, fields.templateKey);
        expect(contests(officer, 2026), fields.templateKey).toEqual([
          ['2026-11-03', 'general', null],
        ]);
        expect(
          inRules.filingTracks({ office: officer, contest: PRIMARY_2026 }),
          fields.templateKey,
        ).toEqual([]);
        expect(
          inRules
            .filingTracks({ office: officer, contest: GENERAL_2026 })
            .map((t) => t.track)
            .sort(),
          fields.templateKey,
        ).toEqual(['independent', 'write_in']);
      }
      expect(IN_CONVENTION_RUN_PLAN_TYPES.length).toBeGreaterThan(0);
      for (const type of IN_CONVENTION_RUN_PLAN_TYPES) {
        expect(inRules.runPlan(type, 'party_primary', '2026-03-01'), type).toBeNull();
        const plan = inRules.runPlan(type, null, '2026-03-01');
        if (plan === null) {
          throw new Error(`no convention run plan for ${type}`);
        }
        assertRunPlanTemplate(plan, 'IN');
        const ids = plan.steps.map((s) => s.id).filter((id) => id !== 'register_committee');
        expect(ids).toEqual([
          'check_eligibility',
          'choose_ballot_line',
          'collect_signatures',
          'prepare_declaration',
          'pay_filing_fee',
          'file_paperwork',
          'confirm_on_ballot',
        ]);
        const ballotLine = plan.steps.find((s) => s.id === 'choose_ballot_line');
        expect(ballotLine?.note?.ruleCitation, type).toBe('IC 3-8-4-2');
        expect(ballotLine?.note?.quote, type).toContain(
          'will be nominated at their respective state conventions',
        );
      }
    });
  });

  it('school boards file a nonpartisan petition', async () => {
    await eachZone(() => {
      // The 2026 primary is Tuesday 5 May: the petition window opens 14 days later, Tuesday 19 May,
      // and closes at noon 30 days after that, Thursday 18 June (IC 3-8-2.5-4).
      const board = office(SCHOOL_BOARD, 'school board');
      expect(
        inRules.filingTracks({ office: board, contest: GENERAL_2026 }).map((t) => t.track),
      ).toEqual(['nonpartisan']);
      const petition = only(board, GENERAL_2026, 'nonpartisan');
      expect([
        petition.opensOn?.value,
        petition.closesOn.value,
        petition.closesTime?.value,
      ]).toEqual(['2026-05-19', '2026-06-18', '12:00']);
      expect(petition.opensOn?.citation.citation).toBe('IC 3-8-2.5-4 (SEA 177, P.L. 34-2023)');
    });
  });

  it('retention contests are retention', async () => {
    await eachZone(() => {
      // The Court of Appeals' Fourth District stands for retention statewide on 3 November 2026: one
      // yes-or-no question with no party, and the judge's statement with the Secretary of State by
      // noon Wednesday 15 July (IC 33-24-2-2, IC 33-25-2-2; the 2026 calendar).
      const appeals = office(APPEALS_FOURTH_DISTRICT_JUDGE, 'appeals');
      expect(contests(appeals, 2026)).toEqual([['2026-11-03', 'retention', null]]);
      const [question] = inRules.contests({ office: appeals, year: 2026 });
      expect(question?.electsOutright).toBe(false);
      const statement = (of: OfficeRef, date: string) =>
        inRules
          .filingTracks({ office: of, contest: { date, kind: 'retention', party: null } })
          .map((t) => [
            t.track,
            t.opensOn?.value ?? null,
            t.closesOn.value,
            t.closesTime?.value ?? null,
            t.whereToFile?.value ?? null,
          ]);
      expect(statement(appeals, '2026-11-03')).toEqual([
        ['incumbent', null, '2026-07-15', '12:00', 'the Indiana Secretary of State'],
      ]);
      // A Lake Superior Court judge files with the Secretary of State by the same day.
      const lake = office(inYear(LAKE_SUPERIOR_JUDGE, 2026), 'lake');
      expect(contests(lake, 2026)).toEqual([['2026-11-03', 'retention', null]]);
      expect(statement(lake, '2026-11-03')).toEqual([
        ['incumbent', null, '2026-07-15', '12:00', 'the Indiana Secretary of State'],
      ]);
      // A Marion Superior Court judge files with the clerk and the Secretary of State in the
      // primary's declaration window: 118 and 88 days before Tuesday 5 May 2026 (IC 33-33-49-13.3).
      const marion = office(inYear(MARION_SUPERIOR_JUDGE, 2026), 'marion');
      expect(contests(marion, 2026)).toEqual([['2026-11-03', 'retention', null]]);
      expect(statement(marion, '2026-11-03')).toEqual([
        [
          'incumbent',
          '2026-01-07',
          '2026-02-06',
          '12:00',
          'the Indiana Secretary of State and the Marion County circuit court clerk',
        ],
      ]);
      // 15 July 2034 is a Saturday, and no Indiana holiday falls on Monday 17 July.
      expect(statement(appeals, '2034-11-07')[0]?.[2]).toBe('2034-07-17');
      // A retention track set gives nothing for a contest that is not a retention question.
      expect(inRules.filingTracks({ office: appeals, contest: GENERAL_2026 })).toEqual([]);
    });
  });

  it('no retention without an anchored year', async () => {
    await eachZone(() => {
      // The Fourth District has no calendar year but 2026 and no derived cycle; the Marion Superior
      // Court with no derived cycle has none at all: no question, so the year reads "not known yet".
      const appeals = office(APPEALS_FOURTH_DISTRICT_JUDGE, 'appeals');
      const marion = office(MARION_SUPERIOR_JUDGE, 'marion');
      for (let year = 2022; year <= 2040; year += 1) {
        expect(contests(appeals, year).length, `appeals ${String(year)}`).toBe(
          year === 2026 ? 1 : 0,
        );
        expect(contests(marion, year), `marion ${String(year)}`).toEqual([]);
      }
    });
  });

  it('judicial contests follow their cycle', async () => {
    await eachZone(() => {
      // A circuit seat elected in 2026 and every sixth year: both party primaries and the general in
      // 2026 and 2032 (4 May and 2 November 2032, each the first Tuesday after the first Monday),
      // none in between.
      const circuit = office(inYear(CIRCUIT_JUDGE, 2026), 'circuit');
      expect(contests(circuit, 2026)).toEqual(ELECTED_2026);
      expect(contests(circuit, 2032)).toEqual([
        ['2032-05-04', 'primary', 'democratic'],
        ['2032-05-04', 'primary', 'republican'],
        ['2032-11-02', 'general', null],
      ]);
      for (const year of [2024, 2028, 2030]) {
        expect(contests(circuit, year), String(year)).toEqual([]);
      }
      // A Lake Superior Court seat on the same cycle stands for retention in those years only.
      const lake = office(inYear(LAKE_SUPERIOR_JUDGE, 2026), 'lake');
      expect(contests(lake, 2032)).toEqual([['2032-11-02', 'retention', null]]);
      expect(contests(lake, 2028)).toEqual([]);
    });
  });

  it('a Central county keeps local dates', async () => {
    await eachZone(() => {
      // Lake County (18089) is on Central time: the dates are the same local dates.
      const eastern = office(SHERIFF, 'eastern');
      const central = office({ ...SHERIFF, countyGeoid: '18089' }, 'central');
      for (const [contest, kind] of [
        [PRIMARY_2026, 'party_primary'],
        [GENERAL_2026, 'independent'],
        [GENERAL_2026, 'write_in'],
      ] as const) {
        const east = only(eastern, contest, kind);
        const west = only(central, contest, kind);
        expect([west.opensOn?.value, west.closesOn.value, west.closesTime?.value], kind).toEqual([
          east.opensOn?.value,
          east.closesOn.value,
          east.closesTime?.value,
        ]);
      }
      expect(only(central, PRIMARY_2026, 'party_primary').closesOn.value).toBe('2026-02-06');
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('IN', part, inHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of tracks) {
            const template = inRules.runPlan(officeTypeId, kind, '2026-06-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-06-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'IN');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('run plan for a party-primary filer', () => {
    const plan = inRules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (plan === null) {
      throw new Error('no party-primary run plan for a county council member');
    }
    assertRunPlanTemplate(plan, 'IN');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
  });

  it('run plan for an independent filer', () => {
    const plan = inRules.runPlan('county-commission', 'independent', '2026-01-15');
    if (plan === null) {
      throw new Error('no independent run plan for a county council member');
    }
    assertRunPlanTemplate(plan, 'IN');
    expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.quote).toContain(
      'noon, June 30',
    );
  });

  it('run plan for a school board filer', () => {
    const plan = inRules.runPlan('school-board', 'nonpartisan', '2026-05-19');
    if (plan === null) {
      throw new Error('no run plan for a school board filer');
    }
    assertRunPlanTemplate(plan, 'IN');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'IC 3-8-2.5-2; IC 3-5-7-5',
    );
  });

  it('the prosecuting attorney is a partisan county filer', async () => {
    await eachZone(() => {
      const prosecutor = office(PROSECUTING_ATTORNEY, 'prosecutor');
      expect(only(prosecutor, PRIMARY_2026, 'party_primary').closesOn.value).toBe('2026-02-06');
    });
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml: IN's first 2028 window opens 2028-01-05, computed from statute.
    const text = JSON.stringify(IN_FIXTURES);
    expect(text).not.toContain('2028-01-05');
    expect(text).not.toMatch(/20(2[89]|[3-9]\d)-\d\d-\d\d/);
  });
});
