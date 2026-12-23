import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WV_COUNTIES_FIXTURES,
  WV_COUNTIES_STATE_TEST_CASES,
  WV_COUNTIES_STATUTE_CASES,
} from '../../__fixtures__/wv/counties/index.ts';
import {
  COMMISSION,
  COUNTY_OFFICES,
  SHERIFF,
  SURVEYOR,
} from '../../__fixtures__/wv/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/wv/counties/offices.ts';
import { federalHolidays } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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
  WV_COUNTY_PARTISAN,
  WV_COUNTY_RUN_PLAN_TYPES,
  wvClassSalary,
  wvCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('WV', wvCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(WV_COUNTIES_STATE_TEST_CASES);
// The published calendars with the statute case of a later cycle (D-967).
const fixtures: readonly RulesFixture[] = [
  ...WV_COUNTIES_FIXTURES,
  ...WV_COUNTIES_STATUTE_CASES,
].map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const OPENING_NEVER_ROLLS =
  'The certificate of announcement opens on the second Monday in January (January 8 to 14); no legal holiday of W. Va. Code § 2-2-1 falls on a Monday in that range, so § 2-2-1(e) never moves it. Its closing day is the last Saturday in January, which § 3-5-7(c) names itself and on which it keeps the county clerk open, so the closing day is not rolled.';
const WRITE_IN_NEVER_ROLLS =
  'The write-in certificate is due on the forty-ninth day before the general, a Tuesday from September 14 to 20; no legal holiday of W. Va. Code § 2-2-1 falls on a Tuesday in that range, so it never moves.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wv.wv_county_partisan.party_primary',
    trackSet: WV_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn'], reason: OPENING_NEVER_ROLLS },
  },
  {
    // D-969: published in 2024 and 2026 within the holiday list's reach, with the 2030 statute case
    // making up three years. August 1, 2026 was a Saturday; the 2026 calendar moves the certificate
    // to Monday, August 3.
    id: 'wv.wv_county_partisan.independent',
    trackSet: WV_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2024, 2026],
      awaited:
        "The Secretary of State's 2028 and 2030 Elections Calendars, each listing the deadline for candidates with no party organization.",
      roll: {
        caseId: 'wv-2026-general-county-commission',
        field: 'closesOn',
        unrolled: '2026-08-01',
        direction: 'next_business_day',
      },
      reason:
        'The 2020 and 2022 guides print July 31, 2020 and August 3, 2022, which the 2026 calendar does not follow (D-962), and the 2018 guide lies before the holiday list, which is not extended back (D-967).',
    },
  },
  {
    id: 'wv.wv_county_partisan.write_in',
    trackSet: WV_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_NEVER_ROLLS },
  },
];

const suite: StateSuiteInput = {
  state: 'WV',
  rules,
  fixtures,
  declaredRules,
  officialHosts: [
    'sos.wv.gov',
    'monongaliacountyclerk.com',
    'putnamcountywv.gov',
    'code.wvlegislature.gov',
    'tax.wv.gov',
  ],
  partisanOfficeTypes: [...new Set(COUNTY_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('WV', fixture, id);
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

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

describe('West Virginia counties family rules', () => {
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

  it('the statute case is the section worked by hand', () => {
    const ids = WV_COUNTIES_STATUTE_CASES.flatMap((f) => f.cases.map((c) => c.id));
    expect(ids).toEqual(['wv-2030-statute-general-county-commission']);
    const published = WV_COUNTIES_FIXTURES.flatMap((f) => f.cases.map((c) => c.id));
    expect(ids.filter((id) => published.includes(id))).toEqual([]);
    expect(
      WV_COUNTIES_STATUTE_CASES.every((f) =>
        f.cases.every((c) => 'statute_case' in c && c.statute_case === true),
      ),
    ).toBe(true);
  });

  it('ids carry the family prefix', () => {
    expect(wvCountiesPart.family).toBe('counties');
    const ids = [...wvCountiesPart.schedules, ...wvCountiesPart.trackSets];
    expect(ids).toEqual([WV_COUNTY_PARTISAN, WV_COUNTY_PARTISAN]);
    // Each is named by an entry of data/templates/wv/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/wv.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('wv_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of WV_COUNTIES_FIXTURES) {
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
    for (const officeTypeId of WV_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'WV');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county commissioner');
    }
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'W. Va. Code § 3-5-4(a)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'W. Va. Code § 3-5-7(b)(2)',
    );
    assertRunPlanTemplate(template, 'WV');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-commission', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county commissioner');
    }
    expect(template.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.anchor).toBe('closes_on');
    expect(signatures?.note?.ruleCitation).toBe('W. Va. Code § 3-5-24(a)');
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'W. Va. Code § 3-5-24(b)(2)',
    );
    assertRunPlanTemplate(template, 'WV');
  });

  it('the 2026 certificate of announcement window', () => {
    const track = trackOf(
      COMMISSION,
      { date: '2026-05-12', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
      '2026-01-12',
      '2026-01-31',
      '23:59',
    ]);
    expect(track.closesOn.citation.citation).toBe('W. Va. Code § 3-5-7(c)');
    expect(track.closesTime?.citation.quote).toContain('before midnight');
    expect(track.whereToFile?.value).toBe('the clerk of the county commission');
    const surveyor = trackOf(
      { ...COMMISSION, templateKey: 'surveyor', officeTypeId: 'county-row-other' },
      { date: '2026-05-12', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect(surveyor.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'fixed', count: 40 }],
    ]);
    const independent = trackOf(
      COMMISSION,
      { date: '2026-11-03', kind: 'general', party: null },
      'independent',
    );
    expect(independent.petitionDue?.value).toBe(independent.closesOn.value);
  });

  it('uses the county clerk for write-in receipt without a primary postmark or clock', () => {
    const general = { date: '2028-11-07', kind: 'general', party: null } as const;
    const t = trackOf(SHERIFF, general, 'write_in');
    expect(t.whereToFile?.value).toBe('the clerk of the county commission');
    expect(t.whereToFile?.citation.citation).toContain('3-5-7(b)(2)');
    expect(t.whereToFile?.citation.citation).toContain('3-6-4a(b)');
    expect(t.closesOn.value).toBe('2028-09-19');
    expect(t.closesOn.citation.citation).toContain('3-6-4a(c)(1)');
    expect(t.opensOn).toBeNull();
    expect(t.closesTime).toBeNull();
    expect(
      trackOf(SHERIFF, { ...general, date: '2024-11-05' }, 'write_in').whereToFile?.value,
    ).toBe('the clerk of the county commission');
    for (const type of WV_COUNTY_RUN_PLAN_TYPES) {
      const current = rules.runPlan(type, 'write_in', '2026-12-20');
      if (!current) throw Error('Missing county write-in');
      assertRunPlanTemplate(current, 'WV');
      const note = (id: string) => current.steps.find((s) => s.id === id)?.note;
      expect(note('check_eligibility')?.quote).toContain('political party nomination');
      expect(note('prepare_declaration')?.quote).toContain('sworn statement');
      expect(note('file_paperwork')?.quote).toContain('received');
      expect(note('file_paperwork')?.ruleCitation).toContain('late vacancy');
      expect(note('confirm_on_ballot')?.quote).toContain('certified');
    }
  });

  it('the filing fee is a share of salary', () => {
    const primary: ContestRef = { date: '2026-05-12', kind: 'primary', party: 'democratic' };
    const commission = trackOf(COMMISSION, primary, 'party_primary');
    expect(commission.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(commission.fee?.citation.citation).toBe('W. Va. Code § 3-5-8(a)(4)');
    expect(commission.fee?.citation.quote).toContain('one percent of the annual salary');
    // The surveyor is "any other county office": $10.
    expect(trackOf(SURVEYOR, primary, 'party_primary').fee?.value).toEqual({
      kind: 'fixed',
      cents: 1000,
    });
    const independent = trackOf(
      SHERIFF,
      { date: '2028-11-07', kind: 'general', party: null },
      'independent',
    );
    expect(independent.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(independent.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 1,
      base: 'last_same_office',
    });
    expect(independent.signatures?.citation.quote).toContain('less than 25');
  });

  it('no closing hour without a source', () => {
    for (const fixture of WV_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const tracks = rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        });
        for (const track of tracks) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('midnight');
          } else {
            expect(track.closesOn.citation.quote, fixtureCase.id).not.toMatch(/midnight|noon/);
          }
        }
      }
    }
  });

  it('county offices are nominated in May and elected in November of even years', () => {
    const sheriff = office(SHERIFF, 'years');
    // Worked by hand from § 3-5-1 and § 3-1-31(a): the second Tuesday in May 2028 is May 9 and the
    // Tuesday after the first Monday in November 2028 is November 7.
    expect(refs(rules.contests({ office: sheriff, year: 2028 }))).toEqual([
      { date: '2028-05-09', kind: 'primary', party: 'democratic' },
      { date: '2028-05-09', kind: 'primary', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
    ]);
    expect(rules.contests({ office: sheriff, year: 2027 })).toEqual([]);
  });

  it('the nomination certificate moves off a weekend', () => {
    // § 3-5-24(a) and § 2-2-1(e), worked by hand: August 1, 2027 is a Sunday, so a 2028 general's
    // certificate (August 1, 2028, a Tuesday) stays, and August 1, 2032, a Sunday, moves to Monday,
    // August 2.
    const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });
    expect(trackOf(SHERIFF, general('2028-11-07'), 'independent').closesOn.value).toBe(
      '2028-08-01',
    );
    const moved = trackOf(SHERIFF, general('2032-11-02'), 'independent').closesOn;
    expect(moved.value).toBe('2032-08-02');
    expect(moved.citation.citation).toBe('W. Va. Code § 2-2-1(e)');
    // A legal holiday on the day moves it too.
    const holidays = (year: number): HolidayCalendar => ({
      state: 'WV',
      year,
      holidays: [
        ...federalHolidays(year),
        ...(year === 2028
          ? [
              {
                date: '2028-08-01',
                name: 'Test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://example.test/',
                  quote: 'test',
                  validFrom: '2028-01-01',
                  validTo: null,
                },
              },
            ]
          : []),
      ],
    });
    const tracks = wvCountiesPart.filingTracks(
      { office: office(SHERIFF, 'holiday'), contest: general('2028-11-07') },
      holidays,
    );
    expect(tracks.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['independent', '2028-08-02'],
      ['write_in', '2028-09-19'],
    ]);
  });

  it('county pay follows the § 7-7-4 class schedule using 2026 WV Tax Division valuations', () => {
    // § 7-7-4(2) and (4): the July 1, 2026 schedule from fiscal 2027, the 2022 schedule before.
    expect(wvClassSalary('county-commission', 1, 2027)?.dollars).toBe(47812);
    expect(wvClassSalary('county-commission', 10, 2025)?.dollars).toBe(24394);
    expect(wvClassSalary('sheriff', 3, 2026)?.dollars).toBe(58352);
    expect(wvClassSalary('circuit-clerk', 6, 2026)?.dollars).toBe(64033);
    expect(wvClassSalary('assessor', 9, 2023)?.dollars).toBe(52533);
    expect(wvClassSalary('prosecuting-attorney', 5, 2026)?.dollars).toBe(113579);
    // § 7-7-4a: a Class VI to X prosecuting attorney's pay depends on full-time status.
    expect(wvClassSalary('prosecuting-attorney', 6, 2026)).toBeNull();
    // The surveyor has no salary in § 7-7-4.
    expect(wvClassSalary('surveyor', 1, 2026)).toBeNull();
    expect(wvClassSalary('county-commission', 1, 2021)).toBeNull();
    expect(wvCountiesPart.countyPay).toBeDefined();
    // 2026 valuations apply from FY 2026-2027 (July 1, 2026) onward, not retroactively.
    expect(
      rules.countyPay({
        office: { ...office(COMMISSION, 'kanawha'), countyGeoid: '54039' },
        year: 2026,
      })?.value,
    ).toEqual({ amountCents: 4781200, period: 'year' });
    expect(
      rules.countyPay({
        office: { ...office(SHERIFF, 'barbour'), countyGeoid: '54001' },
        year: 2026,
      })?.value,
    ).toEqual({ amountCents: 5835200, period: 'year' });
    expect(
      rules.countyPay({
        office: { ...office(COMMISSION, 'clay'), countyGeoid: '54015' },
        year: 2026,
      })?.value,
    ).toEqual({ amountCents: 3244400, period: 'year' });
    // Pre-2026 years do not project 2026 valuations backward; unknown GEOID returns null.
    expect(
      rules.countyPay({
        office: { ...office(COMMISSION, 'kanawha-2025'), countyGeoid: '54039' },
        year: 2025,
      }),
    ).toBeNull();
    expect(
      rules.countyPay({
        office: { ...office(COMMISSION, 'unknown'), countyGeoid: '54999' },
        year: 2026,
      }),
    ).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(SHERIFF, 'other'), schedule: 'wv_other' };
    expect(() =>
      wvCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2017 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: office(SHERIFF, 'cert'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });
});
