// North Dakota's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (N.D.C.C. 1-03-01, 1-03-02 and 1-03-02.1, off which 1-03-05 moves
// an act appointed for a Saturday or a holiday), and North Dakota cases through the composed
// module. Every expected date is written by hand from the cited sections and the Secretary of
// State's calendars the fixtures quote, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ND_FIXTURES,
  ND_PARTY_FIXTURES,
  ND_SCHOOLS_DECLARED_RULES,
  ND_SPECIAL_DISTRICTS_DECLARED_RULES,
  ND_STATE_TEST_CASES,
} from '../__fixtures__/nd/index.ts';
import { COMMISSION, SHERIFF } from '../__fixtures__/nd/counties/offices.ts';
import { PRECINCT_COMMITTEEMAN } from '../__fixtures__/nd/party/offices.ts';
import { SUPERINTENDENT } from '../__fixtures__/nd/schools/offices.ts';
import { OFFICE } from '../__fixtures__/nd/statewide/offices.ts';
import { federalHolidays } from '../dates.ts';
import {
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { ndRules } from './nd.ts';
import { ND_COUNTY_NONPARTISAN, ndCountiesPart } from './nd/counties.ts';
import { ND_COURT_JUDICIAL, ndCourtsPart } from './nd/courts.ts';
import { ND_HOLIDAYS_FIRST_YEAR, ndHolidays } from './nd/holidays.ts';
import { ND_MUNI_NONPARTISAN, ndMunicipalPart } from './nd/municipal.ts';
import { ndPartyPart } from './nd/party.ts';
import { ndSchoolsPart } from './nd/schools.ts';
import { ndSpecialDistrictsPart } from './nd/special-districts.ts';
import { ND_PARTISAN, ndStatewidePart } from './nd/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  ndStatewidePart,
  ndCountiesPart,
  ndMunicipalPart,
  ndSchoolsPart,
  ndSpecialDistrictsPart,
  ndCourtsPart,
  ndPartyPart,
] as const;

const WRITE_IN_TUESDAY =
  'A write-in certificate for a statewide or judicial district office is due by 4 p.m. on the twenty-first day before the election (N.D.C.C. § 16.1-12-02.2(1)), a Tuesday: 18 to 24 May before a June primary, 12 to 18 October before a November general. No holiday of N.D.C.C. § 1-03-01 (nor of the federal list) falls on a Tuesday in those ranges. The 2022, 2024 and 2026 calendars show every date unmoved.';

/** The 2024 calendar: "*The first day to file petitions falls on a state holiday making the next business day the first permissible filing day." */
const firstFilingDay = (caseId: string): RuleDeclaration['rolled'] => ({
  caseId,
  field: 'opensOn',
  unrolled: '2024-01-01',
  direction: 'next_business_day',
});

/** The union of the families' declarations, each as its family test has it, in the family order. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide.
  {
    id: 'nd.nd_partisan.party_primary',
    trackSet: ND_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A party certificate of endorsement or nominating petition is due before 4 p.m. of the sixty-fourth day before the primary (N.D.C.C. § 16.1-11-06(1)). The primary is the second Tuesday in June, 8 to 14 June, so the sixty-fourth day before is a Monday from 5 to 11 April. The only April holiday of N.D.C.C. § 1-03-01 is Good Friday, a Friday, so the deadline never meets a holiday. The 2022, 2024 and 2026 calendars show 11 April, 8 April and 6 April, none moved.',
    },
  },
  {
    id: 'nd.nd_partisan.independent',
    trackSet: ND_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'nd-2024-us-house-independent',
      field: 'closesOn',
      unrolled: '2024-09-02',
      direction: 'next_business_day',
    },
  },
  {
    id: 'nd.nd_partisan.write_in',
    trackSet: ND_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A write-in certificate is due by 4 p.m. on the twenty-first day before the election (N.D.C.C. § 16.1-12-02.2), a Tuesday: 18 to 24 May before a June primary, 12 to 18 October before a November general. Before 2025 ch. 200 a legislative certificate was due on the fourth day before, a Friday: 4 to 10 June or 29 October to 4 November. No holiday of N.D.C.C. § 1-03-01 falls on a Tuesday in those ranges, nor on a Friday in them (Good Friday is in March or April; a Saturday November 11 makes Friday 10 November). The 2022, 2024 and 2026 calendars show every date unmoved.',
    },
  },
  // Counties.
  {
    id: 'nd.nd_county_nonpartisan.nonpartisan',
    trackSet: ND_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    rolled: firstFilingDay('nd-2024-primary-county-commission'),
  },
  // Municipal.
  {
    id: 'nd.nd_muni_nonpartisan.nonpartisan',
    trackSet: ND_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: firstFilingDay('nd-2024-city-governing-body'),
  },
  // Schools.
  ...ND_SCHOOLS_DECLARED_RULES,
  // Special districts.
  ...ND_SPECIAL_DISTRICTS_DECLARED_RULES,
  // Courts.
  {
    id: 'nd.nd_court_judicial.nonpartisan',
    trackSet: ND_COURT_JUDICIAL,
    track: 'nonpartisan',
    rolled: firstFilingDay('nd-2024-primary-district-judge-east-central-8'),
  },
  {
    id: 'nd.nd_court_judicial.write_in',
    trackSet: ND_COURT_JUDICIAL,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_TUESDAY },
  },
  // Party: none (no fixture; the caucus seats have no public election and no filing).
];

const SUITE: StateSuiteInput = {
  state: 'ND',
  rules: ndRules,
  fixtures: ND_FIXTURES,
  declaredRules,
  // The Legislative Assembly's host, and the Secretary of State's hosts of 2022 and since.
  officialHosts: ['ndlegis.gov', 'sos.nd.gov', 'www.sos.nd.gov', 'vip.sos.nd.gov'],
  // The statewide family's partisan office types; every county, city, school, district and
  // judicial office is on a no-party ballot (16.1-11-08, 40-21-06, 15.1-09-11).
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'insurance-commissioner',
    'utility-commission',
    'state-senate',
    'state-house',
    'us-house',
    'us-senate',
  ],
  partyPrimaryExempt: false,
};

runStateRulesSuite(SUITE);

/** A fixture office with the OfficeRef keys its fixtures leave unstated. */
function office(fixture: Parameters<typeof fixtureOffice>[1], id: string): OfficeRef {
  return fixtureOffice('ND', fixture, id);
}

const governor = office(OFFICE.GOVERNOR[1], 'governor');
const superintendent = office(SUPERINTENDENT, 'superintendent');
const commission = office(COMMISSION, 'commission');
const sheriff = office(SHERIFF, 'sheriff');
const committeeman = office(PRECINCT_COMMITTEEMAN, 'committeeman');

function contestRows(target: OfficeRef, year: number) {
  return ndRules
    .contests({ office: target, year })
    .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
}

function trackRows(target: OfficeRef, contest: ContestRef) {
  return ndRules
    .filingTracks({ office: target, contest })
    .map((t) => [t.track, t.opensOn?.value ?? null, t.closesOn.value, t.closesTime?.value ?? null]);
}

/** Every track the composed module gives for every fixture case and fixture contest. */
function everyTrack(): { readonly id: string; readonly tracks: readonly TrackOut[] }[] {
  const out: { id: string; tracks: readonly TrackOut[] }[] = [];
  for (const fixture of SUITE.fixtures) {
    for (const fixtureCase of fixture.cases) {
      out.push({
        id: fixtureCase.id,
        tracks: ndRules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        }),
      });
    }
    for (const contest of fixture.contests) {
      const target = office(contest.office, contest.id);
      for (const found of ndRules.contests({ office: target, year: contest.year })) {
        out.push({
          id: `${contest.id} ${found.date} ${String(found.party)}`,
          tracks: ndRules.filingTracks({
            office: target,
            contest: { date: found.date, kind: found.kind, party: found.party },
          }),
        });
      }
    }
  }
  return out;
}

describe('North Dakota composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(ndRules.state).toBe('ND');
    expect(ndRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(ndRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(ndRules.holidays(2026)).toEqual(ndHolidays(2026));
    // County pay is set by each county board (11-10-10.1): no part gives countyPay.
    expect(PARTS.some((part) => part.countyPay !== undefined)).toBe(false);
  });

  it("every family's fixtures reproduce the published calendars", async () => {
    await eachZone(() => {
      // Statewide 6, counties 6, municipal 3, schools 5 + 2 statute fixtures, special districts
      // 3 + 2 statute fixtures, courts 6, party 0.
      expect(ND_FIXTURES).toHaveLength(33);
      expect(ND_PARTY_FIXTURES).toEqual([]);
      expect(checkMatchesCalendar(SUITE)).toEqual([]);
    });
  });

  it("the state's holidays move the cases the families left", async () => {
    await eachZone(() => {
      // No family left a fixture case whose published date moved over a holiday of N.D.C.C.
      // 1-03-01 that the federal list lacks.
      expect(ND_STATE_TEST_CASES).toEqual([]);
      expect(checkThreeYearsAndRoll(SUITE)).toEqual([]);
      // 1-03-01(5): Good Friday, April 3, 2026 (Easter is April 5), which the federal list lacks.
      expect(ndRules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-04-03');
      expect(federalHolidays(2026).map((h) => h.date)).not.toContain('2026-04-03');
      // 1-03-02.1: January 1, 2022 is a Saturday, so Friday, December 31, 2021 is the holiday.
      expect(ndRules.holidays(2021).holidays.map((h) => h.date)).toContain('2021-12-31');
      // The calendar is served from 2021, the year before the earliest fixture year (2022).
      expect(ND_HOLIDAYS_FIRST_YEAR).toBe(2021);
      expect(() => ndRules.holidays(2020)).toThrow(RangeError);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const all = everyTrack();
      for (const { id, tracks } of all) {
        const kinds = tracks.map((t) => t.track);
        expect(new Set(kinds).size, id).toBe(kinds.length);
      }
      expect(all.length).toBeGreaterThan(50);
    });
  });

  it('the 2028 partisan cycle', async () => {
    await eachZone(() => {
      // 16.1-11-01: the primary on the second Tuesday in June (June 13, 2028; June 6 is the first);
      // 16.1-13-01: the general on the first Tuesday after the first Monday in November (November
      // 7, 2028). The Governor is elected in 2024 and every fourth year (Const. art. V, § 5).
      expect(contestRows(governor, 2028)).toEqual([
        ['2028-06-13', 'primary', 'democratic_nonpartisan_league', false],
        ['2028-06-13', 'primary', 'republican', false],
        ['2028-11-07', 'general', null, false],
      ]);
      expect(contestRows(governor, 2026)).toEqual([]);
      // January 1, 2028 is a Saturday (1-03-02.1 makes Friday, December 31, 2027 the holiday):
      // filing opens Monday, January 3. The sixty-fourth day before June 13 is Monday, April 10
      // (16.1-11-06(1)); the twenty-first day before is Tuesday, May 23 (16.1-12-02.2).
      expect(
        trackRows(governor, { date: '2028-06-13', kind: 'primary', party: 'republican' }),
      ).toEqual([
        ['party_primary', '2028-01-03', '2028-04-10', '16:00'],
        ['write_in', null, '2028-05-23', '16:00'],
      ]);
    });
  });

  it("an independent's day on Labor Day moves to the next business day", async () => {
    await eachZone(() => {
      // The sixty-fourth day before November 7, 2028 is Monday, September 4, Labor Day (1-03-01(8)),
      // so 1-03-05 moves it to Tuesday, September 5; the write-in certificate is due Tuesday,
      // October 17, the twenty-first day before.
      const general: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
      const rows = trackRows(governor, general);
      expect(rows.map((r) => r[0])).toEqual(['independent', 'write_in']);
      expect(rows.map((r) => r[2])).toEqual(['2028-09-05', '2028-10-17']);
    });
  });

  it('no-party offices of three families share the June calendar', async () => {
    await eachZone(() => {
      // The Superintendent (Const. art. V, § 5: 2024 and every fourth year) on the no-party
      // primary of June 13, 2028 and the general of November 7.
      expect(contestRows(superintendent, 2028)).toEqual([
        ['2028-06-13', 'primary', null, false],
        ['2028-11-07', 'general', null, false],
      ]);
      const primary: ContestRef = { date: '2028-06-13', kind: 'primary', party: null };
      expect(trackRows(superintendent, primary).map((r) => r.slice(0, 3))).toEqual([
        ['nonpartisan', '2028-01-03', '2028-04-10'],
        ['write_in', null, '2028-05-23'],
      ]);
      // A county office's contests are the primary and general of an even year (11-07-04(2),
      // 16.1-11-01); which even years a seat is up is the template's stagger (11-10-02: the
      // officers in 1966 and every fourth year), not the schedule's. No contest in an odd year. A
      // county filer petitions by the same sixty-fourth day (16.1-11-06), opening on the first
      // business day of the year.
      expect(contestRows(commission, 2028)).toEqual([
        ['2028-06-13', 'primary', null, false],
        ['2028-11-07', 'general', null, false],
      ]);
      expect(contestRows(sheriff, 2026)).toEqual([
        ['2026-06-09', 'primary', null, false],
        ['2026-11-03', 'general', null, false],
      ]);
      expect(contestRows(sheriff, 2027)).toEqual([]);
      expect(
        trackRows(sheriff, { date: '2026-06-09', kind: 'primary', party: null }).map((r) =>
          r.slice(0, 3),
        ),
      ).toEqual([['nonpartisan', '2026-01-02', '2026-04-06']]);
    });
  });

  it('a precinct committeeman has no contest and no track', () => {
    // 16.1-03-01 and 16.1-03-03: elected at the district party's own caucus.
    for (const year of [2026, 2027, 2028]) {
      expect(ndRules.contests({ office: committeeman, year }), String(year)).toEqual([]);
    }
    expect(
      ndRules.filingTracks({
        office: committeeman,
        contest: { date: '2028-06-13', kind: 'primary', party: 'republican' },
      }),
    ).toEqual([]);
  });

  it('run plans pass the state-template rules', async () => {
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
        const alone = partRulesForTest('ND', part, ndHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const on of ['2022-01-10', '2024-05-01', '2025-12-15', '2026-05-01', '2027-12-15']) {
            for (const kind of tracks) {
              const template = ndRules.runPlan(officeTypeId, kind, on);
              expect(template, `${officeTypeId} ${String(kind)} ${on}`).toEqual(
                alone.runPlan(officeTypeId, kind, on),
              );
              if (template !== null) {
                assertRunPlanTemplate(template, 'ND');
                templates += 1;
              }
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('no computed date in a fixture', () => {
    // D-380: no 2028 calendar of North Dakota's is published, so no fixture holds a 2028 date.
    for (const fixture of SUITE.fixtures) {
      expect(JSON.stringify(fixture), fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
