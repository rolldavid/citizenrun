import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  KY_COUNTIES_FIXTURES,
  KY_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ky/counties/index.ts';
import {
  ADAIR_MAGISTRATES,
  ADAIR_SHERIFF,
  BOONE_COMMISSIONER,
  COMMONWEALTHS_ATTORNEY_CIRCUIT_8,
  JEFFERSON_COUNTY_CLERK,
  PARTISAN_FIXTURE_OFFICES,
  WARREN_CIRCUIT_COURT_CLERK,
  WARREN_COUNTY_CLERK,
} from '../../__fixtures__/ky/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ky/counties/offices.ts';
import { TUESDAY, WEDNESDAY } from '../../dates.ts';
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
  KY_COUNTY_PARTISAN,
  KY_COUNTY_PARTISAN_TYPES,
  KY_COUNTY_QUADRENNIAL,
  kyCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-951); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('KY', kyCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(KY_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = KY_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ky.ky_county_partisan.party_primary',
    trackSet: KY_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      // The opening day, the first Wednesday after the first Monday in November (November 3 to 9),
      // is a weekday no federal holiday reaches either; the proof walks the closing day, whose
      // calendars the federal list holds from the first served year.
      fields: ['closesOn'],
      reason:
        'KRS 118.165 closes the window on the first Friday after the first Monday in January (January 5 to 11), and 2022 Ky. Acts ch. 1 on Tuesday January 25, 2022: always weekdays, no holiday of the federal list falls on those days, and no section moves them.',
    },
  },
  {
    id: 'ky.ky_county_partisan.independent',
    trackSet: KY_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'opensOn', weekday: WEDNESDAY },
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // Worked by hand from KRS 118.367(1): April 1, 2034 is a Saturday, the office is closed,
      // and the statement may be filed on the next business day, Monday April 3, 2034.
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-04-01', expected: '2034-04-03' },
      reason:
        'The statement of candidacy is due April 1, moved to the next business day when the office is closed (KRS 118.367(1)); April 1 fell on a Friday, a Monday and a Wednesday in the three published years, so no published calendar shows the move.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'KY',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['elect.ky.gov', 'apps.legislature.ky.gov'],
  partisanOfficeTypes: [...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('KY', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${fixture.templateKey} on ${contest.date}`);
  }
  return found;
}

const GENERIC_STEPS = [
  ['check_eligibility', 'always', null],
  ['choose_ballot_line', 'partisan', null],
  ['collect_signatures', 'signatures', 'petition_due'],
  ['prepare_declaration', 'always', 'closes_on'],
  ['pay_filing_fee', 'fee', 'closes_on'],
  ['file_paperwork', 'always', 'closes_on'],
  ['confirm_on_ballot', 'always', null],
];

const GENERIC_FORMS = [[], [], ['petition'], ['declaration'], [], [], []];

describe('Kentucky counties family rules', () => {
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
  });

  it('ids carry the family prefix', () => {
    expect(kyCountiesPart.family).toBe('counties');
    const ids = [...kyCountiesPart.schedules, ...kyCountiesPart.trackSets];
    expect(ids).toEqual([KY_COUNTY_PARTISAN, KY_COUNTY_QUADRENNIAL, KY_COUNTY_PARTISAN]);
    // Each id is named by an entry of data/templates/ky/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/ky.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('ky_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of KY_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(kyCountiesPart.runPlanOfficeTypes).toEqual(KY_COUNTY_PARTISAN_TYPES);
    for (const officeTypeId of KY_COUNTY_PARTISAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'KY');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('the primary filing window', () => {
    // From the 2026 fixture: Wednesday November 5, 2025 to 4:00 pm Friday January 9, 2026, with the
    // county clerk; the hour is the one KRS 118.165 states.
    const party = trackOf(
      ADAIR_SHERIFF,
      { date: '2026-05-19', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
      '2025-11-05',
      '2026-01-09',
      '16:00',
    ]);
    expect(party.closesOn.citation.citation).toBe('KRS 118.165(1)');
    expect(party.closesTime?.citation.quote).toContain('no later than 4 p.m. local time');
    expect(party.whereToFile?.value).toBe('The county clerk of the county');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    expect(party.fee?.citation.citation).toBe('KRS 64.012(1)(v)');
    // Worked by hand for 2030: the first Monday in November 2029 is November 5, so the window opens
    // Wednesday November 7, 2029; the first Monday in January 2030 is January 7, so it closes
    // Friday January 11, 2030.
    const party2030 = trackOf(
      ADAIR_SHERIFF,
      { date: '2030-05-21', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([party2030.opensOn?.value, party2030.closesOn.value]).toEqual([
      '2029-11-07',
      '2030-01-11',
    ]);
  });

  it('the 2022 deadline was set by its own act', () => {
    const party = trackOf(
      WARREN_COUNTY_CLERK,
      { date: '2022-05-17', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(party.closesOn.value).toBe('2022-01-25');
    expect(party.closesOn.citation.citation).toBe('2022 Ky. Acts ch. 1 (HB 172), sec. 1(1)');
    expect(party.closesOn.citation.validTo).toBe('2022-12-31');
    expect(party.closesTime?.citation.quote).toContain('4 p.m. local time');
  });

  it('county offices on their cycle', () => {
    // From the 2026 fixture: each party's primary on May 19 and the general on November 3.
    const clerk = office(WARREN_COUNTY_CLERK, 'cycle');
    expect(refs(rules.contests({ office: clerk, year: 2026 }))).toEqual([
      { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      { date: '2026-05-19', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(rules.contests({ office: clerk, year: 2027 })).toEqual([]);
    const [primary, , general] = rules.contests({ office: clerk, year: 2026 });
    expect(primary?.dateCitation.citation).toBe('KRS 118.025(3)');
    expect(general?.dateCitation.citation).toBe('KRS 118.025(4)');
  });

  it('a placeholder fiscal court and the commissioners are elected in the four-year cycle only', () => {
    // Ky. Const. sec. 99: the county officers elected in 1998 and every four years after, so 2026
    // and 2030 hold the fiscal court's contests and the even years between hold none.
    for (const fixture of [ADAIR_MAGISTRATES, BOONE_COMMISSIONER]) {
      const seat = office(fixture, 'cycle');
      for (const year of [2024, 2028]) {
        expect(
          rules.contests({ office: seat, year }),
          `${fixture.templateKey} ${String(year)}`,
        ).toEqual([]);
      }
      expect(refs(rules.contests({ office: seat, year: 2030 }))).toEqual([
        { date: '2030-05-21', kind: 'primary', party: 'democratic' },
        { date: '2030-05-21', kind: 'primary', party: 'republican' },
        { date: '2030-11-05', kind: 'general', party: null },
      ]);
    }
    // The quadrennial id is a schedule only: as a track set the part does not know it.
    expect(() =>
      kyCountiesPart.filingTracks(
        {
          office: { ...office(ADAIR_MAGISTRATES, 'cycle'), trackSet: KY_COUNTY_QUADRENNIAL },
          contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it("Commonwealth's attorneys file with the Secretary of State", () => {
    const party = trackOf(
      COMMONWEALTHS_ATTORNEY_CIRCUIT_8,
      { date: '2024-05-21', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect(party.whereToFile?.value).toBe('The Secretary of State');
    expect(party.closesOn.citation.citation).toBe('KRS 118.165(2)');
    expect(party.fee?.value).toEqual({ kind: 'fixed', cents: 20000 });
    expect(party.fee?.citation.citation).toBe('KRS 118.255(1)');
    expect(party.signatures?.value).toEqual({ kind: 'fixed', count: 2 });
    const independent = trackOf(
      COMMONWEALTHS_ATTORNEY_CIRCUIT_8,
      { date: '2024-11-05', kind: 'general', party: null },
      'independent',
    );
    expect(independent.whereToFile?.value).toBe('The Secretary of State');
    // The circuit court clerk, elected in the same year on the same track set, files with the
    // county clerk.
    const countyClerkFiler = trackOf(
      WARREN_CIRCUIT_COURT_CLERK,
      { date: '2024-11-05', kind: 'general', party: null },
      'independent',
    );
    expect(countyClerkFiler.whereToFile?.value).toBe('The county clerk of the county');
  });

  it('an independent statement due on a closed day moves to the next business day', () => {
    // Worked by hand: April 1, 2034 is a Saturday, so KRS 118.367(1) lets the statement be filed on
    // Monday April 3; the petition is due the first Tuesday after the first Monday in June, June 6.
    const independent = trackOf(
      ADAIR_SHERIFF,
      { date: '2034-11-07', kind: 'general', party: null },
      'independent',
    );
    expect([
      independent.opensOn?.value,
      independent.closesOn.value,
      independent.petitionOpens?.value,
      independent.petitionDue?.value,
      independent.fee?.value,
      independent.signatures?.value,
    ]).toEqual([
      '2033-11-09',
      '2034-04-03',
      '2033-11-09',
      '2034-06-06',
      { kind: 'fixed', cents: 5000 },
      { kind: 'fixed', count: 100 },
    ]);
  });

  it('a petition due on a legal holiday moves to the next day', () => {
    // Worked by hand: June 2, 2036 is a Monday, so the first Tuesday after the first Monday in
    // June is June 3; on a calendar holding June 3 as a legal holiday (as KRS 2.110(1) may), KRS
    // 446.030(1)(a) runs the period to Wednesday June 4, 2036. On the federal list it stays.
    const juneThird = (year: number) => {
      const federalList = rules.holidays(year);
      const [first] = federalList.holidays;
      if (year !== 2036 || first === undefined) {
        return federalList;
      }
      const extra = {
        date: '2036-06-03',
        name: 'a holiday for this case',
        citation: first.citation,
      };
      return { ...federalList, holidays: [...federalList.holidays, extra] };
    };
    const sheriff = office(ADAIR_SHERIFF, 'holiday');
    const contest = { date: '2036-11-04', kind: 'general', party: null } as const;
    const federalOnly = kyCountiesPart.filingTracks({ office: sheriff, contest }, (year) =>
      rules.holidays(year),
    );
    expect(federalOnly[0]?.petitionDue?.value).toBe('2036-06-03');
    expect(federalOnly[0]?.petitionDue?.citation.citation).toBe('KRS 118.365(5)');
    const moved = kyCountiesPart.filingTracks({ office: sheriff, contest }, juneThird);
    expect(moved[0]?.petitionDue?.value).toBe('2036-06-04');
    expect(moved[0]?.petitionDue?.citation.citation).toBe('KRS 446.030(1)(a)');
  });

  it('independent constables in every division template key require twenty petitioners (KRS 118.315(2))', () => {
    for (const templateKey of [
      'constables-3',
      'constables-7',
      'daviess-constables',
      'mclean-constables',
      'simpson-constables',
      'jefferson-constables',
      'fayette-constables',
    ]) {
      const constable = {
        ...office(ADAIR_SHERIFF, templateKey),
        templateKey,
        officeTypeId: 'county-row-other',
        schedule: KY_COUNTY_QUADRENNIAL,
      };
      const [independent] = kyCountiesPart.filingTracks(
        { office: constable, contest: { date: '2026-11-03', kind: 'general', party: null } },
        (year) => rules.holidays(year),
      );
      expect(independent?.signatures?.value, templateKey).toEqual({ kind: 'fixed', count: 20 });
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of KY_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value, fixtureCase.id).toBe('16:00');
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/4 p\.m\./);
            expect(fixtureCase.quote, fixtureCase.id).toMatch(/4:00 PM/);
          }
        }
      }
    }
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-clerk', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county clerk');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(GENERIC_STEPS);
    expect(template.steps.map((s) => s.formKinds)).toEqual(GENERIC_FORMS);
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'KRS 64.012(1)(v)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      '4 p.m. local time',
    );
    expect(template.steps.some((s) => s.id === 'register_committee')).toBe(false);
    assertRunPlanTemplate(template, 'KY');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-clerk', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county clerk');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(GENERIC_STEPS);
    expect(template.steps.map((s) => s.formKinds)).toEqual(GENERIC_FORMS);
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'KRS 118.365(5)',
    );
    expect(template.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'KRS 118.367(1); KRS 118.129',
    );
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note).toBeNull();
    assertRunPlanTemplate(template, 'KY');
  });

  it('certificates of election follow KRS 118.425', () => {
    const general = { date: '2026-11-03', kind: 'general', party: null } as const;
    // The 2026 calendar: the county boards by Monday November 16, the State Board by Monday
    // November 23; Jefferson County's board by December 30 (118.425(3)).
    const county = rules.certificationDate({
      office: office(ADAIR_SHERIFF, 'cert'),
      contest: general,
    });
    expect([county?.value, county?.citation.citation]).toEqual(['2026-11-16', 'KRS 118.425(2)']);
    const jefferson = rules.certificationDate({
      office: office(JEFFERSON_COUNTY_CLERK, 'cert'),
      contest: general,
    });
    expect([jefferson?.value, jefferson?.citation.citation]).toEqual([
      '2026-12-30',
      'KRS 118.425(3)',
    ]);
    const attorney = rules.certificationDate({
      office: office(COMMONWEALTHS_ATTORNEY_CIRCUIT_8, 'cert'),
      contest: { date: '2030-11-05', kind: 'general', party: null },
    });
    // Worked by hand: the first Monday after November 5, 2030 is November 11; the third, November 25.
    expect([attorney?.value, attorney?.citation.citation]).toEqual([
      '2030-11-25',
      'KRS 118.425(5)',
    ]);
    expect(
      rules.certificationDate({
        office: office(ADAIR_SHERIFF, 'cert'),
        contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('county pay from the statutory schedule gives no amount', () => {
    expect(kyCountiesPart.countyPay).toBeDefined();
    expect(rules.countyPay({ office: office(ADAIR_SHERIFF, 'pay'), year: 2026 })).toBeNull();
    expect(() => rules.countyPay({ office: office(ADAIR_SHERIFF, 'pay'), year: 2020 })).toThrow(
      RangeError,
    );
  });

  it('answers only its own ids and served years', () => {
    const other = { ...office(ADAIR_SHERIFF, 'other'), schedule: 'ky_other' };
    expect(() =>
      kyCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(ADAIR_SHERIFF, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
  });
});
