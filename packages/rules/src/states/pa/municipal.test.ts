import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { PA_MUNICIPAL_FIXTURES } from '../../__fixtures__/pa/municipal/index.ts';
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
  PA_MUNI_BOROUGH_TOWNSHIP,
  PA_MUNI_FIRST_CLASS_CITY,
  PA_MUNI_OTHER,
  PA_MUNI_REGULAR,
  PA_MUNI_THIRD_CLASS_CITY,
  paMunicipalPart,
} from './municipal.ts';

// The family runs alone with the federal holidays (D-950). No fixtured date sits on a holiday of
// Pennsylvania's list that the federal list lacks (the Legal Holiday Law of 1893 adds Good Friday,
// Flag Day and Election Day, none of them in February, March or August), so no case waits for the
// state test. `federalHolidays` lists the holidays of 5 U.S.C. 6103 from 2021; the roll proofs also
// read the calendar of the year before the first fixtured year, 2020, which is given no holiday
// here: no 2020 date is computed by this family.
const FIRST_FEDERAL_LIST_YEAR = 2021;
const familyHolidays: StateHolidays = (year) => ({
  state: 'PA',
  year,
  holidays: year < FIRST_FEDERAL_LIST_YEAR ? [] : federalHolidays(year),
});
const rules = partRulesForTest('PA', paMunicipalPart, familyHolidays);

const PETITION_REASON =
  'Petitions run from the thirteenth to the tenth Tuesday before the municipal primary, the third Tuesday of May (15 to 21 May): Tuesdays from 13 to 19 February and from 6 to 12 March, on which no legal holiday of the Commonwealth or the nation falls';

function papersRolled(caseId: string): RuleDeclaration['rolled'] {
  // August 1, 2021 was a Sunday; the Department published Monday, August 2 (1 Pa.C.S. § 1908).
  return { caseId, field: 'closesOn', unrolled: '2021-08-01', direction: 'next_business_day' };
}

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'pa.pa_muni_borough_township.party_primary',
    trackSet: PA_MUNI_BOROUGH_TOWNSHIP,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: PETITION_REASON,
    },
  },
  {
    id: 'pa.pa_muni_borough_township.independent',
    trackSet: PA_MUNI_BOROUGH_TOWNSHIP,
    track: 'independent',
    rolled: papersRolled('pa-2021-muni-papers-due-boroughCouncil'),
  },
  {
    id: 'pa.pa_muni_third_class_city.party_primary',
    trackSet: PA_MUNI_THIRD_CLASS_CITY,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: PETITION_REASON,
    },
  },
  {
    id: 'pa.pa_muni_third_class_city.independent',
    trackSet: PA_MUNI_THIRD_CLASS_CITY,
    track: 'independent',
    rolled: papersRolled('pa-2021-muni-papers-due-cityController'),
  },
];

const suite: StateSuiteInput = {
  state: 'PA',
  rules,
  fixtures: PA_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['pa.gov', 'legis.state.pa.us', 'palegis.us'],
  // City, borough and township officers are nominated at the municipal primary (25 P.S. § 2754).
  partisanOfficeTypes: [
    'mayor',
    'city-council',
    'township-board',
    'city-officer',
    'township-officer',
  ],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'PA',
    templateKey: 'borough-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: true,
    schedule: PA_MUNI_REGULAR,
    trackSet: PA_MUNI_BOROUGH_TOWNSHIP,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const BOROUGH_COUNCIL = office({});
const THIRD_CLASS_MAYOR = office({
  templateKey: 'city-mayor',
  officeTypeId: 'mayor',
  trackSet: PA_MUNI_THIRD_CLASS_CITY,
});
const PHILADELPHIA_COUNCIL = office({
  templateKey: 'philadelphia-council-district',
  trackSet: PA_MUNI_FIRST_CLASS_CITY,
});
const PLACEHOLDER_MAYOR = office({
  templateKey: 'municipal-mayor',
  officeTypeId: 'mayor',
  trackSet: PA_MUNI_OTHER,
  termYears: null,
});
const SUPERVISORS = office({
  templateKey: 'township-supervisors',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  termYears: 6,
});

const PRIMARY_2027: ContestRef = { date: '2027-05-18', kind: 'primary', party: 'democratic' };
const ELECTION_2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };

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

describe('Pennsylvania municipal family', () => {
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
    it('municipal offices are elected in odd years only', () => {
      // 25 P.S. § 2752: city, borough and township officers are elected at the municipal election
      // of odd years, so the 2024 and 2026 calendars carry no contest of this family; the fixtures
      // are the published municipal years.
      const years = new Set(
        PA_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date.slice(0, 4))),
      );
      expect([...years].sort()).toEqual(['2021', '2023', '2025', '2027']);
      expect(contestsOf(BOROUGH_COUNCIL, 2024)).toEqual([]);
      expect(contestsOf(BOROUGH_COUNCIL, 2026)).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/pa/municipal.yaml is checked in the
  // pipeline's family test, which reads the fragment.
  it('ids carry the family prefix', () => {
    for (const id of [...paMunicipalPart.schedules, ...paMunicipalPart.trackSets]) {
      expect(id.startsWith('pa_muni_'), id).toBe(true);
    }
    expect(paMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of PA_MUNICIPAL_FIXTURES) {
      for (const item of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(item.office), contest: item.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, item.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(paMunicipalPart.runPlanOfficeTypes).toEqual([
      'mayor',
      'city-council',
      'township-board',
      'city-officer',
      'township-officer',
    ]);
    for (const type of paMunicipalPart.runPlanOfficeTypes) {
      for (const kind of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, kind, '2027-02-16');
        expect(plan, `${type} ${kind}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'PA');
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
      // No nonpartisan ballot exists for these offices.
      expect(rules.runPlan(type, 'nonpartisan', '2027-02-16')).toBeNull();
    }
  });

  it('the 2027 petition window', () => {
    // 2027-municipal-primary.fixtures.ts: the thirteenth and tenth Tuesdays before 18 May 2027.
    const track = trackOf(BOROUGH_COUNCIL, PRIMARY_2027, 'party_primary');
    expect([
      track.petitionOpens?.value,
      track.opensOn?.value,
      track.petitionDue?.value,
      track.closesOn.value,
      track.closesTime,
    ]).toEqual(['2027-02-16', '2027-02-16', '2027-03-09', '2027-03-09', null]);
    expect(track.withdrawalDeadline?.value).toBe('2027-03-24');
    expect(track.whereToFile?.value).toBe('the county board of elections');
  });

  it('the 2027 independent papers close in August', () => {
    // The tenth Wednesday before the primary, and August 1, 2027, a Sunday, moved to Monday.
    const track = trackOf(BOROUGH_COUNCIL, ELECTION_2027, 'independent');
    expect([track.opensOn?.value, track.closesOn.value, track.petitionDue?.value]).toEqual([
      '2027-03-10',
      '2027-08-02',
      '2027-08-02',
    ]);
    expect(track.closesOn.citation.citation).toBe('1 Pa.C.S. § 1908');
    // 2025: Friday, August 1 stands, cited to the Department's calendar.
    const in2025 = trackOf(
      BOROUGH_COUNCIL,
      { date: '2025-11-04', kind: 'general', party: null },
      'independent',
    );
    expect([in2025.closesOn.value, in2025.closesOn.citation.citation]).toEqual([
      '2025-08-01',
      '25 P.S. §§ 2872.2 and 2911',
    ]);
    // A Saturday moves too: August 1, 2037 is a Saturday, so the papers are due Monday, August 3.
    const in2037 = trackOf(
      BOROUGH_COUNCIL,
      { date: '2037-11-03', kind: 'general', party: null },
      'independent',
    );
    expect(in2037.closesOn.value).toBe('2037-08-03');
  });

  it('the municipal primary and election of odd years', () => {
    expect(contestsOf(BOROUGH_COUNCIL, 2027)).toEqual([
      ['2027-05-18', 'primary', 'democratic'],
      ['2027-05-18', 'primary', 'republican'],
      ['2027-11-02', 'general', null],
    ]);
    expect(contestsOf(SUPERVISORS, 2029)).toEqual([
      ['2029-05-15', 'primary', 'democratic'],
      ['2029-05-15', 'primary', 'republican'],
      ['2029-11-06', 'general', null],
    ]);
    expect(contestsOf(SUPERVISORS, 2028)).toEqual([]);
  });

  it('signers and fees by the class of the municipality', () => {
    const borough = trackOf(BOROUGH_COUNCIL, PRIMARY_2027, 'party_primary');
    expect([borough.signatures?.value, borough.fee?.value]).toEqual([
      { kind: 'fixed', count: 10 },
      { kind: 'none' },
    ]);
    // A paper never carries less than $5 (25 P.S. § 2914).
    expect(trackOf(BOROUGH_COUNCIL, ELECTION_2027, 'independent').fee?.value).toEqual({
      kind: 'fixed',
      cents: 500,
    });
    const city = trackOf(THIRD_CLASS_MAYOR, PRIMARY_2027, 'party_primary');
    expect([city.signatures?.value, city.fee?.value]).toEqual([
      { kind: 'fixed', count: 100 },
      { kind: 'fixed', cents: 2500 },
    ]);
    const philadelphia = trackOf(PHILADELPHIA_COUNCIL, PRIMARY_2027, 'party_primary');
    expect([philadelphia.signatures?.value, philadelphia.fee?.value]).toEqual([
      { kind: 'fixed', count: 750 },
      { kind: 'fixed', cents: 10000 },
    ]);
    expect(philadelphia.signatures?.citation.citation).toBe('25 P.S. § 2872.1(31)');
    const philadelphiaAtLarge = trackOf(
      office({
        templateKey: 'philadelphia-council-at-large',
        trackSet: PA_MUNI_FIRST_CLASS_CITY,
      }),
      PRIMARY_2027,
      'party_primary',
    );
    expect(philadelphiaAtLarge.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(philadelphiaAtLarge.signatures?.citation.citation).toBe('25 P.S. § 2872.1(17)');
    const philadelphiaMayor = trackOf(
      office({
        templateKey: 'philadelphia-mayor',
        officeTypeId: 'mayor',
        trackSet: PA_MUNI_FIRST_CLASS_CITY,
      }),
      PRIMARY_2027,
      'party_primary',
    );
    expect(philadelphiaMayor.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
    // An office of a city this family does not place keeps the windows with no fee or count.
    const other = trackOf(PLACEHOLDER_MAYOR, PRIMARY_2027, 'party_primary');
    expect([other.closesOn.value, other.signatures, other.fee]).toEqual(['2027-03-09', null, null]);
  });

  it('no date is certified', () => {
    expect(
      rules.certificationDate({ office: BOROUGH_COUNCIL, contest: ELECTION_2027 }),
    ).not.toBeNull();
  });
});
