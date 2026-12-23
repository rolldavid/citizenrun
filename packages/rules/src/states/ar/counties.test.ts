import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AR_COUNTIES_FIXTURES,
  AR_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ar/counties/index.ts';
import {
  CALHOUN_CORONER,
  CALHOUN_COUNTY_CLERK,
  CRAIGHEAD_JUSTICE_OF_THE_PEACE,
  PARTISAN_FIXTURE_OFFICES,
  PROSECUTOR_DISTRICT_6,
  PULASKI_SHERIFF,
} from '../../__fixtures__/ar/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ar/counties/offices.ts';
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
  AR_COUNTY_PARTISAN,
  AR_COUNTY_PARTISAN_TYPES,
  AR_COUNTY_PROSECUTOR,
  AR_COUNTY_QUADRENNIAL,
  AR_COUNTY_RUN_PLAN_TYPES,
  arCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-951); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('AR', arCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(AR_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = AR_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The 2026 party filing period ended by statute at noon on the eighth day after Monday November 3,
// 2025: Tuesday November 11, Veterans Day; the calendar moves it to Wednesday November 12 (7-1-108),
// and the nonpartisan fee period, which ends on the party filing period's last day, with it.
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ar.ar_county_partisan.party_primary',
    trackSet: AR_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'ar-2026-primary-pulaski-sheriff',
      field: 'closesOn',
      unrolled: '2025-11-11',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ar.ar_county_partisan.independent',
    trackSet: AR_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'ar-2026-general-pulaski-sheriff-independent',
      field: 'closesOn',
      unrolled: '2025-11-11',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ar.ar_county_prosecutor.nonpartisan',
    trackSet: AR_COUNTY_PROSECUTOR,
    track: 'nonpartisan',
    rolled: {
      caseId: 'ar-2026-primary-prosecuting-attorney-district-6',
      field: 'closesOn',
      unrolled: '2025-11-11',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AR',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.arkansas.gov', 'sbec.arkansas.gov', 'arkleg.state.ar.us'],
  partisanOfficeTypes: [...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('AR', fixture, id);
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

describe('Arkansas counties family rules', () => {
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
    expect(arCountiesPart.family).toBe('counties');
    const ids = [...arCountiesPart.schedules, ...arCountiesPart.trackSets];
    expect(ids).toEqual([
      AR_COUNTY_PARTISAN,
      AR_COUNTY_PROSECUTOR,
      AR_COUNTY_QUADRENNIAL,
      AR_COUNTY_PARTISAN,
      AR_COUNTY_PROSECUTOR,
    ]);
    // Each id is named by an entry of data/templates/ar/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/ar.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('ar_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of AR_COUNTIES_FIXTURES) {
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
    expect([...AR_COUNTY_RUN_PLAN_TYPES]).toEqual([
      ...AR_COUNTY_PARTISAN_TYPES,
      'district-attorney',
    ]);
    expect(arCountiesPart.runPlanOfficeTypes).toEqual(AR_COUNTY_RUN_PLAN_TYPES);
    const filers = (officeTypeId: string): readonly TrackKind[] =>
      officeTypeId === 'district-attorney' ? ['nonpartisan'] : ['party_primary', 'independent'];
    for (const officeTypeId of AR_COUNTY_RUN_PLAN_TYPES) {
      for (const track of filers(officeTypeId)) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'AR');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('district-attorney', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('district-attorney', 'independent', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a justice of the peace');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(GENERIC_STEPS);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'Ark. Code § 7-7-301',
    );
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'Ark. Code § 7-7-301(a)',
    );
    expect(template.steps.some((s) => s.id === 'register_committee')).toBe(false);
    assertRunPlanTemplate(template, 'AR');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-commission', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a justice of the peace');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(GENERIC_STEPS);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note).toBeNull();
    assertRunPlanTemplate(template, 'AR');
  });

  it('run plan for a nonpartisan filer', () => {
    const template = rules.runPlan('district-attorney', 'nonpartisan', '2026-01-15');
    if (template === null) {
      throw new Error('no nonpartisan run plan for a prosecuting attorney');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(GENERIC_STEPS);
    // The petition is the alternative to the fee: the step quotes the rule that gives the choice.
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Ark. Code § 7-10-103(c)(1)(A)(i)',
    );
    expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      'Ark. Code § 7-10-103(b)(2)(B)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'prosecuting attorney file with the Secretary of State',
    );
    assertRunPlanTemplate(template, 'AR');
  });

  it('prosecuting attorneys are elected on the nonpartisan ballot', () => {
    // From the 2026 fixture: the nonpartisan general election on the preferential primary's day,
    // which a majority wins, and the nonpartisan runoff at the November general election.
    const contests = rules.contests({ office: office(PROSECUTOR_DISTRICT_6, 'np'), year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-03-03', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('Ark. Code § 7-10-102(b)(1)');
    expect(contests[1]?.dateCitation.citation).toBe('Ark. Code § 7-10-102(c)(2)');
    // The fee period, from 3:00 p.m. on the party filing period's first day to 3:00 p.m. on its
    // last, moved with it to November 12, and the petition by noon 46 days before its first day.
    const [primary] = contests;
    if (primary === undefined) {
      throw new Error('no nonpartisan general election');
    }
    const tracks = rules.filingTracks({
      office: office(PROSECUTOR_DISTRICT_6, 'np'),
      contest: primary,
    });
    expect(
      tracks.map((t) => [
        t.track,
        t.opensOn?.value,
        t.closesOn.value,
        t.closesTime?.value,
        t.petitionOpens?.value,
        t.petitionDue?.value,
        t.fee?.value,
        t.whereToFile?.value,
      ]),
    ).toEqual([
      [
        'nonpartisan',
        '2025-11-03',
        '2025-11-12',
        '15:00',
        '2025-07-20',
        '2025-09-18',
        { kind: 'percent_of_annual_pay', percent: 3 },
        'The Secretary of State',
      ],
    ]);
    const runoff = contests[1];
    if (runoff === undefined) {
      throw new Error('no nonpartisan runoff');
    }
    expect(
      rules.filingTracks({ office: office(PROSECUTOR_DISTRICT_6, 'np'), contest: runoff }),
    ).toEqual([]);
    // Worked by hand for 2028: the first Monday in November 2027 is November 1; 46 days before it,
    // Thursday September 16, 2027; 60 days before that, Monday July 18, 2027.
    const [primary2028] = rules.contests({
      office: office(PROSECUTOR_DISTRICT_6, 'np'),
      year: 2028,
    });
    if (primary2028 === undefined) {
      throw new Error('no 2028 nonpartisan general election');
    }
    expect(primary2028.date).toBe('2028-03-07');
    const [track2028] = rules.filingTracks({
      office: office(PROSECUTOR_DISTRICT_6, 'np'),
      contest: primary2028,
    });
    expect([
      track2028?.opensOn?.value,
      track2028?.closesOn.value,
      track2028?.petitionOpens?.value,
      track2028?.petitionDue?.value,
    ]).toEqual(['2027-11-01', '2027-11-09', '2027-07-18', '2027-09-16']);
  });

  it('the party filing period', () => {
    // From the 2026 fixture: noon Monday November 3, 2025 to noon Wednesday November 12, 2025.
    const party = trackOf(
      PULASKI_SHERIFF,
      { date: '2026-03-03', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([party.opensOn?.value, party.closesOn.value, party.closesTime?.value]).toEqual([
      '2025-11-03',
      '2025-11-12',
      '12:00',
    ]);
    expect(party.closesOn.citation.citation).toBe(
      'Ark. Code § 7-7-203(c)(1), as amended by Act 405 of 2025',
    );
    expect(party.whereToFile?.value).toContain('county clerk');
    // The independent candidate's notice in the same period, and the petition due at noon May 1.
    const independent = trackOf(
      PULASKI_SHERIFF,
      { date: '2026-11-03', kind: 'general', party: null },
      'independent',
    );
    expect([
      independent.opensOn?.value,
      independent.closesOn.value,
      independent.petitionOpens?.value,
      independent.petitionDue?.value,
    ]).toEqual(['2025-11-03', '2025-11-12', '2026-01-31', '2026-05-01']);
    expect(independent.petitionDue?.citation.citation).toBe('Ark. Code § 7-7-103(b)(1)(A)');
    expect(independent.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 3,
      base: 'last_governor',
    });
  });

  it('the general primary is a runoff', () => {
    const contests = rules.contests({ office: office(PULASKI_SHERIFF, 'runoff'), year: 2026 });
    expect(refs(contests)).toEqual([
      { date: '2026-03-03', kind: 'primary', party: 'democratic' },
      { date: '2026-03-03', kind: 'primary', party: 'republican' },
      { date: '2026-03-31', kind: 'primary_runoff', party: 'democratic' },
      { date: '2026-03-31', kind: 'primary_runoff', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
      { date: '2026-12-01', kind: 'general_runoff', party: null },
    ]);
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(contests.find((c) => c.kind === 'primary_runoff')?.dateCitation.citation).toBe(
      'Ark. Code § 7-7-203(a), as amended by Act 405 of 2025',
    );
    expect(contests.find((c) => c.kind === 'general_runoff')?.dateCitation.citation).toBe(
      'Ark. Code § 7-5-106(a)(1)',
    );
  });

  it('the party sets its own fee', () => {
    const party = trackOf(
      CRAIGHEAD_JUSTICE_OF_THE_PEACE,
      { date: '2024-03-05', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(party.fee).toBeNull();
    const plan = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    expect(plan?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.quote).toContain(
      'The filing fee is set by the county committee',
    );
  });

  it('justices of the peace elect with the county partisan cycle', () => {
    // Worked by hand from 7-7-203 as amended by Act 405: the first Tuesday after the first Monday
    // in March 2028 is March 7; four weeks later, April 4; the general November 7 and its runoff
    // four weeks later, December 5. The 2026 dates are the fixture's.
    const jp = office(CRAIGHEAD_JUSTICE_OF_THE_PEACE, 'cycle');
    expect(refs(rules.contests({ office: jp, year: 2026 }))).toEqual(
      refs(rules.contests({ office: office(PULASKI_SHERIFF, 'cycle'), year: 2026 })),
    );
    expect(refs(rules.contests({ office: jp, year: 2028 }))).toEqual([
      { date: '2028-03-07', kind: 'primary', party: 'democratic' },
      { date: '2028-03-07', kind: 'primary', party: 'republican' },
      { date: '2028-04-04', kind: 'primary_runoff', party: 'democratic' },
      { date: '2028-04-04', kind: 'primary_runoff', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
      { date: '2028-12-05', kind: 'general_runoff', party: null },
    ]);
    expect(rules.contests({ office: jp, year: 2027 })).toEqual([]);
  });

  it('the 2028 filing period follows Act 405', () => {
    // Worked by hand: the first Monday in November 2027 is November 1; the eighth day after it,
    // Tuesday November 9, 2027, is a business day. The petition is due Monday May 1, 2028, and
    // circulates from 90 days before it, Thursday February 1, 2028.
    const party = trackOf(
      CALHOUN_CORONER,
      { date: '2028-03-07', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([party.opensOn?.value, party.closesOn.value]).toEqual(['2027-11-01', '2027-11-09']);
    const independent = trackOf(
      CALHOUN_CORONER,
      { date: '2028-11-07', kind: 'general', party: null },
      'independent',
    );
    expect([independent.petitionOpens?.value, independent.petitionDue?.value]).toEqual([
      '2028-02-01',
      '2028-05-01',
    ]);
  });

  it('a petition deadline on a weekend moves to the next business day', () => {
    // Worked by hand: May 1, 2032 is a Saturday, so 7-1-108 moves the deadline to Monday May 3.
    const independent = trackOf(
      CALHOUN_CORONER,
      { date: '2032-11-02', kind: 'general', party: null },
      'independent',
    );
    expect(independent.petitionDue?.value).toBe('2032-05-03');
  });

  it('a runoff takes no filing', () => {
    for (const contest of rules
      .contests({ office: office(PULASKI_SHERIFF, 'runoff'), year: 2026 })
      .filter((c) => c.kind.endsWith('_runoff'))) {
      expect(
        rules.filingTracks({ office: office(PULASKI_SHERIFF, 'runoff'), contest }),
        contest.date,
      ).toEqual([]);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of AR_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            const hour = track.closesTime.value === '15:00' ? /3:00 p\.m\./ : /noon/i;
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(hour);
          }
        }
      }
    }
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    expect(arCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(PULASKI_SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('a placeholder county clerk is elected in the four-year cycle only', () => {
    // Amendment 95, sec. 8(c): the county officers elected in 2018 serve four years, so 2022, 2026
    // and 2030 hold the county clerk's contests, and the even years between hold none.
    const clerk = office(CALHOUN_COUNTY_CLERK, 'cycle');
    for (const year of [2024, 2028]) {
      expect(rules.contests({ office: clerk, year }), String(year)).toEqual([]);
    }
    expect(refs(rules.contests({ office: clerk, year: 2030 })).map((c) => c.kind)).toEqual([
      'primary',
      'primary',
      'primary_runoff',
      'primary_runoff',
      'general',
      'general_runoff',
    ]);
    // The quadrennial id is a schedule only: as a track set the part does not know it.
    expect(() =>
      arCountiesPart.filingTracks(
        {
          office: { ...clerk, trackSet: AR_COUNTY_QUADRENNIAL },
          contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
        },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it('answers only its own ids and served years', () => {
    const other = { ...office(PULASKI_SHERIFF, 'other'), schedule: 'ar_other' };
    expect(() =>
      arCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(PULASKI_SHERIFF, 'early'), year: 2020 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: office(PULASKI_SHERIFF, 'cert'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });
});
