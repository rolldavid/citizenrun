// New Hampshire's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (RSA 288:1, observed on the Monday after a Sunday by RSA 288:2,
// applied by RSA 652:18, II), and the state's own cases through the composed module. Every expected
// date is written by hand from the cited sections and the Secretary of State's published political
// calendars, never read from the module: the state primary on the second Tuesday in September
// (RSA 653:8), 8 September 2026, and from 2028 the second Tuesday in June (2026, 44), 13 June 2028;
// the general election on the Tuesday after the first Monday in November (RSA 653:7), 3 November
// 2026 and 7 November 2028; the filing period from the first Wednesday in June to the Friday of the
// following week (RSA 655:14), 3 to 12 June 2026, and from 2028 from the first Friday in March,
// 3 to 10 March 2028; the town election on the second Tuesday in March (RSA 669:1, I), 9 March 2027,
// with its declarations from the seventh Wednesday before it to the Friday of the following week
// (RSA 669:19), 20 to 29 January 2027.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NH_DECLARED_RULES, NH_FIXTURES, NH_STATE_TEST_CASES } from '../__fixtures__/nh/index.ts';
import { COOS_SHERIFF, ROCKINGHAM_SHERIFF, SHERIFF } from '../__fixtures__/nh/counties/offices.ts';
import { OFFICES as MUNICIPAL } from '../__fixtures__/nh/municipal/offices.ts';
import { COUNTY_COMMITTEE_MEMBER } from '../__fixtures__/nh/party/offices.ts';
import { SCHOOL_BOARD } from '../__fixtures__/nh/schools/offices.ts';
import { VILLAGE_WATER_COMMISSIONERS } from '../__fixtures__/nh/special-districts/offices.ts';
import { GOVERNOR, STATE_HOUSE } from '../__fixtures__/nh/statewide/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { nhRules } from './nh.ts';
import {
  nhCountiesPart,
  nhCountyCommissionerTermYears,
  nhCountyCommissionerTermYearsForOffice,
} from './nh/counties.ts';
import { nhCourtsPart } from './nh/courts.ts';
import { nhHolidays } from './nh/holidays.ts';
import { nhMunicipalPart } from './nh/municipal.ts';
import { nhPartyPart } from './nh/party.ts';
import { nhSchoolsPart } from './nh/schools.ts';
import { nhSpecialDistrictsPart } from './nh/special-districts.ts';
import { nhStatewidePart } from './nh/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  nhStatewidePart,
  nhCountiesPart,
  nhMunicipalPart,
  nhSchoolsPart,
  nhSpecialDistrictsPart,
  nhCourtsPart,
  nhPartyPart,
] as const;

const STATE_ONLY: ReadonlySet<string> = new Set(NH_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = NH_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

runStateRulesSuite({
  state: 'NH',
  rules: nhRules,
  fixtures,
  declaredRules: NH_DECLARED_RULES,
  // The Secretary of State, the General Court's statutes, and the towns and city whose own notices
  // the municipal and school fixtures reproduce (Salem, Manchester, Alton).
  officialHosts: [
    'www.sos.nh.gov',
    'sos.nh.gov',
    'gc.nh.gov',
    'salemnh.gov',
    'manchesternh.gov',
    'alton.nh.gov',
  ],
  // Every office nominated at the state primary or by nomination papers: the Governor, the
  // councilors, the legislators and the members of Congress (RSA 655:14), and the county officers
  // (RSA 653:1, V and VI). Town, city, school and village district officers are elected without a
  // party nomination, and a party's county committee is chosen at its convention.
  partisanOfficeTypes: [
    ...nhStatewidePart.runPlanOfficeTypes,
    'us-senate',
    'us-house',
    ...nhCountiesPart.runPlanOfficeTypes,
  ],
  partyPrimaryExempt: false,
});

const office = (fixture: RulesFixture['cases'][number]['office'], id: string): OfficeRef =>
  fixtureOffice('NH', fixture, id);

const primary = (date: string, party: string | null = 'republican'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function contestRows(o: OfficeRef, year: number): string[] {
  return nhRules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
}

const dates = (out: readonly TrackOut[]) =>
  out.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.closesTime?.value ?? null,
    t.petitionDue?.value ?? null,
  ]);

const STATE_YEAR_2026 = [
  '2026-09-08 primary democratic',
  '2026-09-08 primary republican',
  '2026-11-03 general',
];
const STATE_YEAR_2028 = [
  '2028-06-13 primary democratic',
  '2028-06-13 primary republican',
  '2028-11-07 general',
];

describe('New Hampshire composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(nhRules.state).toBe('NH');
    expect(nhRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(nhRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(nhRules.holidays(2026)).toEqual(nhHolidays(2026));
    expect(nhRules.holidays(2022)).toEqual(nhHolidays(2022));
  });

  it("every family's fixtures reproduce the published calendars", () => {
    // The shared suite above runs every fixture; here, each family contributes its own.
    const families = PARTS.map(
      (part) =>
        NH_FIXTURES.filter((fixture) =>
          [...fixture.contests, ...fixture.cases].some((c) =>
            part.trackSets.includes(c.office.trackSet),
          ),
        ).length,
    );
    // Statewide 6, counties 3, municipal 4, schools 5, special districts 0, courts 0, party 0: a
    // village district sets its own meeting day, the voters elect no judge, and a party's county
    // committee has no public election.
    expect(families).toEqual([6, 3, 4, 5, 0, 0, 0]);
    expect(NH_FIXTURES).toHaveLength(18);
  });

  it("the state's holidays move the cases the families left", async () => {
    // No family listed a case for the state test: no published date of a fixture moved over a New
    // Hampshire holiday the federal list lacks. Each case gives the same tracks through the composed
    // module as through its own part alone on the state's holidays.
    expect(NH_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      let checked = 0;
      for (const fixture of NH_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const o = office(fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const alone = partRulesForTest('NH', part, nhHolidays);
          expect(
            dates(nhRules.filingTracks({ office: o, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(dates(alone.filingTracks({ office: o, contest: fixtureCase.contest })));
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of NH_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = nhRules
            .filingTracks({
              office: office(fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const o = office(contest.office, contest.id);
          for (const out of nhRules.contests({ office: o, year: contest.year })) {
            const kinds = nhRules
              .filingTracks({
                office: o,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((t) => t.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('the Governor and the House every two years, the primary in June from 2028', async () => {
    await eachZone(() => {
      // RSA 653:1: two-year terms; RSA 653:8 and 2026, 44: the September primary to 2026, June from
      // 2028.
      for (const [fixture, id] of [
        [GOVERNOR, 'governor'],
        [STATE_HOUSE, 'state-house'],
      ] as const) {
        const o = office(fixture, id);
        expect(contestRows(o, 2026), id).toEqual(STATE_YEAR_2026);
        expect(contestRows(o, 2027), id).toEqual([]);
        expect(contestRows(o, 2028), id).toEqual(STATE_YEAR_2028);
      }
    });
  });

  it('the 2026 state election: declarations of candidacy and of intent, nomination papers', async () => {
    await eachZone(() => {
      const governor = office(GOVERNOR, 'governor');
      // RSA 655:14: Wednesday 3 June to 5 p.m. on Friday 12 June 2026 (RSA 652:20).
      expect(
        dates(nhRules.filingTracks({ office: governor, contest: primary('2026-09-08') })),
      ).toEqual([['party_primary', '2026-06-03', '2026-06-12', '17:00', null]]);
      // RSA 655:14-a and 655:41, I: the declaration of intent in the same period, the nomination
      // papers to the supervisors by Wednesday 5 August 2026, five weeks before the primary.
      expect(
        dates(nhRules.filingTracks({ office: governor, contest: general('2026-11-03') })),
      ).toEqual([['independent', '2026-06-03', '2026-06-12', '17:00', '2026-08-05']]);
    });
  });

  it('county officers at the state elections, for two or four years', async () => {
    await eachZone(() => {
      // RSA 653:1, V: Hillsborough's sheriff every two years; Rockingham's for four years from
      // 2022 (2026, 2030); Coos's for four years from 2024 (2028).
      const sheriff = office(SHERIFF, 'hillsborough sheriff');
      expect(contestRows(sheriff, 2026)).toEqual(STATE_YEAR_2026);
      expect(contestRows(sheriff, 2028)).toEqual(STATE_YEAR_2028);
      const rockingham = office(ROCKINGHAM_SHERIFF, 'rockingham sheriff');
      expect(contestRows(rockingham, 2026)).toEqual(STATE_YEAR_2026);
      expect(contestRows(rockingham, 2028)).toEqual([]);
      const coos = office(COOS_SHERIFF, 'coos sheriff');
      expect(contestRows(coos, 2026)).toEqual([]);
      expect(contestRows(coos, 2028)).toEqual(STATE_YEAR_2028);
      // RSA 655:14 from 1 January 2028: the first Friday in March (3 March 2028) to the Friday of
      // the following week (10 March).
      expect(
        dates(nhRules.filingTracks({ office: sheriff, contest: primary('2028-06-13') })).map(
          (t) => [t[0], t[1], t[2]],
        ),
      ).toEqual([['party_primary', '2028-03-03', '2028-03-10']]);
    });
  });

  it('town and school offices at the March town election', async () => {
    await eachZone(() => {
      // RSA 669:1, I: the second Tuesday in March, 9 March 2027; RSA 669:19: declarations from
      // Wednesday 20 January to 5 p.m. on Friday 29 January 2027.
      const salem = office(MUNICIPAL.salemCouncil, 'salem council');
      expect(contestRows(salem, 2027)).toEqual(['2027-03-09 general']);
      expect(
        dates(nhRules.filingTracks({ office: salem, contest: general('2027-03-09') })),
      ).toEqual([['nonpartisan', '2027-01-20', '2027-01-29', '17:00', null]]);
      // Unverified towns show the RSA 669:19 filing dates with ask-the-town-clerk guidance so
      // official-ballot towns are not falsely marked as floor-nomination-only.
      const defaultTown = office(MUNICIPAL.floorSelectmen, 'default town selectmen');
      expect(contestRows(defaultTown, 2027)).toEqual(['2027-03-09 general']);
      const defaultTracks = nhRules.filingTracks({
        office: defaultTown,
        contest: general('2027-03-09'),
      });
      expect(dates(defaultTracks)).toEqual([
        ['nonpartisan', '2027-01-20', '2027-01-29', '17:00', null],
      ]);
      expect(defaultTracks[0]?.whereToFile?.value).toContain('ask the town clerk');
      // RSA 671:19 and 40:13, VII: a school board on the same day, in the same period.
      const board = office(SCHOOL_BOARD, 'school board');
      expect(contestRows(board, 2027)).toEqual(['2027-03-09 general']);
      expect(
        dates(nhRules.filingTracks({ office: board, contest: general('2027-03-09') })).map((t) => [
          t[0],
          t[1],
          t[2],
          t[3],
        ]),
      ).toEqual([['nonpartisan', '2027-01-20', '2027-01-29', '17:00']]);
    });
  });

  it('no date for the offices without a public calendar', async () => {
    await eachZone(() => {
      // A party's county committee is chosen at its convention (RSA 667:22); a village district
      // meets on a day it sets between 1 January and 1 May (RSA 670:1); no judge is elected.
      expect(contestRows(office(COUNTY_COMMITTEE_MEMBER, 'county committee'), 2026)).toEqual([]);
      expect(contestRows(office(VILLAGE_WATER_COMMISSIONERS, 'village water'), 2026)).toEqual([]);
      expect(nhRules.runPlan('trial-judge', null, '2026-04-01')).toBeNull();
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      // RSA 288:1 in 2026: 1 January, the third Mondays of January (19th) and February (16th),
      // Memorial Day (25 May), 4 July (a Saturday: RSA 288:2 moves only a Sunday holiday), Labor
      // Day (7 September), Columbus Day (12 October), the biennial election day (3 November),
      // 11 November, Thanksgiving (26 November) and Christmas.
      const holidays = nhRules.holidays(2026).holidays;
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-07-04',
        '2026-09-07',
        '2026-10-12',
        '2026-11-03',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation, holiday.name).toBe('RSA 288:1');
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
      // 25 December 2022 was a Sunday: RSA 288:2 observes Monday 26 December.
      const observed = nhRules
        .holidays(2022)
        .holidays.filter((h) => h.citation.citation === 'RSA 288:2');
      expect(observed.map((h) => h.date)).toEqual(['2022-12-26']);
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const kinds: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('NH', part, nhHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of kinds) {
            const template = nhRules.runPlan(officeTypeId, kind, '2026-04-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-04-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'NH');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(10);
    });
  });

  it('computes 2-year and 4-year rotating county commissioner terms for all 8 rotating counties', () => {
    // RSA 653:1, VI(b) and (d)-(j): in each even year, two of three districts are elected
    // (one for 4 years, one for 2 years), while the third continues its prior 4-year term.
    const expected2026: Readonly<
      Record<string, readonly [number | null, number | null, number | null]>
    > = {
      belknap: [4, 2, null],
      carroll: [null, 4, 2],
      cheshire: [4, 2, null],
      coos: [2, null, 4],
      grafton: [2, null, 4],
      merrimack: [4, 2, null],
      rockingham: [2, null, 4],
      sullivan: [4, 2, null],
    };
    for (const [county, [d1, d2, d3]] of Object.entries(expected2026)) {
      expect(
        nhCountyCommissionerTermYears(`${county}-commissioner-district-1`, 2026),
        `${county} d1`,
      ).toBe(d1);
      expect(
        nhCountyCommissionerTermYears(`${county}-commissioner-district-2`, 2026),
        `${county} d2`,
      ).toBe(d2);
      expect(
        nhCountyCommissionerTermYears(`${county}-commissioner-district-3`, 2026),
        `${county} d3`,
      ).toBe(d3);
      // The seat skipped in 2026 must have won a 4-year term in 2024.
      const skipped = [d1, d2, d3].indexOf(null) + 1;
      expect(
        nhCountyCommissionerTermYears(
          `nh-${county}-county-commissioner-district-${String(skipped)}`,
          2024,
        ),
        `${county} 2024 4yr`,
      ).toBe(4);
    }
    expect(
      nhCountyCommissionerTermYearsForOffice(
        {
          state: 'NH',
          officeTypeId: 'county-commission',
          slug: 'nh-rockingham-county-commissioner-district-3',
          title: 'Rockingham County Commissioner, District 3',
        },
        2026,
        null,
      ),
    ).toBe(4);
    // Hillsborough and Strafford keep their 2-year fallback.
    expect(
      nhCountyCommissionerTermYearsForOffice(
        {
          state: 'NH',
          officeTypeId: 'county-commission',
          slug: 'nh-hillsborough-county-commissioners',
          title: 'Hillsborough County Commissioners',
        },
        2026,
        2,
      ),
    ).toBe(2);
  });
});
