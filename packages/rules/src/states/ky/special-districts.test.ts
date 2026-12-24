// Kentucky's special-district part alone (D-950): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 118.025, 118.365, 262.240 and
// 446.030.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { FILING_2026 } from '../../__fixtures__/ky/special-districts/2026-general.fixtures.ts';
import {
  KY_SPECIAL_DISTRICTS_FIXTURES,
  KY_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/ky/special-districts/index.ts';
import { SWCD_SUPERVISORS } from '../../__fixtures__/ky/special-districts/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import type { NeverRolls, RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  KY_DISTRICT_SWCD,
  KY_DISTRICT_SWCD_TYPE,
  kySpecialDistrictsPart,
  petitionDeadline,
  petitionWindowOpens,
  supervisorsElectionDay,
} from './special-districts.ts';

const rules = partRulesForTest('KY', kySpecialDistrictsPart);

/**
 * On the federal list this part is tested with: the petition deadline is the first Tuesday after
 * the first Monday in June, a Tuesday from 2 to 8 June, and no federal holiday falls in that week.
 * Kentucky's own list holds June 3 (2.110), so the state test declares the rule not yet rolled
 * (the family record's "Cases for the state test").
 */
const NEVER: NeverRolls = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The petition deadline is the first Tuesday after the first Monday in June, a Tuesday from 2 to 8 June; no holiday of the federal list falls from 2 to 8 June',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: `ky.${KY_DISTRICT_SWCD}.nonpartisan`,
    trackSet: KY_DISTRICT_SWCD,
    track: 'nonpartisan',
    rolled: NEVER,
  },
];

const suite: StateSuiteInput = {
  state: 'KY',
  rules,
  fixtures: KY_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['elect.ky.gov', 'apps.legislature.ky.gov'],
  // The supervisors are nominated by petition alone and no section read makes the ballot partisan.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

/** The office types of the special-district family (README "Family packages"). */
const FAMILY_TYPES = [
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
] as const;

const SWCD: OfficeRef = fixtureOffice('KY', SWCD_SUPERVISORS, 'hand');

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

/** Kentucky's June 3 holiday (2.110) on top of an empty list, for the roll case worked by hand. */
const JUNE_THIRD: StateHolidays = (year) => ({
  state: 'KY',
  year,
  holidays: [
    {
      date: `${String(year)}-06-03`,
      name: 'Confederate Memorial Day, and Jefferson Davis Day',
      citation: {
        citation: 'KRS 2.110(1)',
        sourceUrl: 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=46',
        quote: 'the third day of June (Confederate Memorial Day, and Jefferson Davis Day)',
        validFrom: '1992-07-14',
        validTo: null,
      },
    },
  ],
});

describe('KY special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(KY_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...kySpecialDistrictsPart.schedules, ...kySpecialDistrictsPart.trackSets];
    expect(ids).toEqual(['ky_district_swcd', 'ky_district_swcd']);
    for (const id of ids) {
      expect(id.startsWith('ky_district_'), id).toBe(true);
    }
    expect(kySpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of KY_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('KY', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('supervisors are elected at the regular election of even years', () => {
    // 118.025(4): 2028's first Monday in November is the 6th, so Tuesday 7 November; 2030's is the
    // 4th, so Tuesday 5 November. Odd years elect no supervisors.
    expect(rules.contests({ office: SWCD, year: 2028 })).toMatchObject([
      { date: '2028-11-07', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: SWCD, year: 2030 }).map((c) => c.date)).toEqual(['2030-11-05']);
    expect(rules.contests({ office: SWCD, year: 2027 })).toEqual([]);
    expect(supervisorsElectionDay(2029)).toBeNull();
    // No contest before the filing section read took effect.
    expect(rules.contests({ office: SWCD, year: 2020 })).toEqual([]);
    const [contest] = rules.contests({ office: SWCD, year: 2026 });
    expect(contest?.dateCitation.citation).toBe('KRS 118.025(4)');
    expect(contest?.dateCitation.quote).toContain(
      'first Tuesday after the first Monday in November',
    );
  });

  it('petitions are filed with the county clerk from November to June', () => {
    // 2028: the first Monday of November 2027 is the 1st, so the window opens Wednesday 3 November
    // 2027; the first Monday of June 2028 is the 5th, so it closes Tuesday 6 June 2028 at 4 p.m.
    const [track] = rules.filingTracks({ office: SWCD, contest: general('2028-11-07') });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.opensOn?.value).toBe('2027-11-03');
    expect(weekdayOf('2027-11-03')).toBe(WEDNESDAY);
    expect(track?.closesOn.value).toBe('2028-06-06');
    expect(weekdayOf('2028-06-06')).toBe(TUESDAY);
    expect(track?.closesOn.citation.citation).toBe('KRS 118.365(2)');
    expect(track?.closesTime?.value).toBe('16:00');
    expect(track?.closesTime?.citation.quote).toContain('no later than 4 p.m. local time');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(track?.signatures?.citation.citation).toBe('KRS 262.240(1)');
    expect(track?.whereToFile?.value).toBe('the county clerk');
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 2000 });
    expect(track?.fee?.citation.citation).toBe('KRS 64.012(1)(u)');
    expect(track?.petitionOpens).toBeNull();
    expect(track?.petitionDue).toBeNull();
    expect(track?.withdrawalDeadline).toBeNull();
    // The 2026 window, against the calendar's row: the 2026 deadline was Tuesday 2 June.
    expect(petitionWindowOpens(2026)).toBe('2025-11-05');
    expect(petitionDeadline(2026)).toBe('2026-06-02');
    expect(FILING_2026).toContain('Tuesday 6/2 4:00 PM');
  });

  it('no signature count before the section read took effect', () => {
    // 262.240 as read took effect on 4 April 2024: the 2022 contest's count is not known yet.
    const [track] = rules.filingTracks({ office: SWCD, contest: general('2022-11-08') });
    expect(track?.signatures).toBeNull();
    expect(track?.fee).toBeNull();
    expect(track?.closesOn.value).toBe('2022-06-07');
  });

  it('a deadline on Kentucky’s June 3 holiday moves to the next business day', () => {
    // 2036: June 1 is a Sunday, the first Monday is the 2nd, so the deadline would be Tuesday 3
    // June, a holiday of 2.110; 446.030(1)(a) carries it to Wednesday 4 June.
    expect(petitionDeadline(2036)).toBe('2036-06-03');
    const [track] = kySpecialDistrictsPart.filingTracks(
      { office: SWCD, contest: general('2036-11-04') },
      JUNE_THIRD,
    );
    expect(track?.closesOn.value).toBe('2036-06-04');
    expect(track?.closesOn.citation.citation).toBe('KRS 446.030(1)(a)');
    // On the federal list the date stands.
    const [federal] = rules.filingTracks({ office: SWCD, contest: general('2036-11-04') });
    expect(federal?.closesOn.value).toBe('2036-06-03');
  });

  it('no track for a contest that is not the supervisors’ election', () => {
    expect(
      rules.filingTracks({
        office: SWCD,
        contest: { date: '2026-05-19', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(rules.filingTracks({ office: SWCD, contest: general('2027-11-02') })).toEqual([]);
    expect(
      rules.certificationDate({ office: SWCD, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('no closing hour without a source', () => {
    for (const fixture of KY_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        expect(fixtureCase.quote, fixtureCase.id).toContain('4:00 PM');
        const [track] = rules.filingTracks({
          office: fixtureOffice('KY', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        });
        expect(track?.closesTime?.value, fixtureCase.id).toBe('16:00');
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(kySpecialDistrictsPart.runPlanOfficeTypes).toEqual([KY_DISTRICT_SWCD_TYPE]);
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan'];
    for (const on of ['2026-01-05', '2026-12-01']) {
      for (const track of tracks) {
        const template = rules.runPlan(KY_DISTRICT_SWCD_TYPE, track, on);
        expect(template, `${String(track)} ${on}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'KY');
          }).not.toThrow();
          expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'closes_on'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
          expect(
            template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation,
          ).toBe('KRS 118.365(2)');
        }
      }
    }
    for (const track of ['party_primary', 'independent', 'write_in'] as const) {
      expect(rules.runPlan(KY_DISTRICT_SWCD_TYPE, track, '2026-01-05')).toBeNull();
    }
    for (const officeTypeId of FAMILY_TYPES.filter((t) => t !== KY_DISTRICT_SWCD_TYPE)) {
      expect(kySpecialDistrictsPart.runPlan(officeTypeId, 'nonpartisan', '2026-01-05')).toBeNull();
    }
  });

  it('an id the part does not export is refused', () => {
    const calendar: StateHolidays = (year) => ({ state: 'KY', year, holidays: [] });
    const office = { ...SWCD, schedule: 'ky_district_unknown', trackSet: 'ky_district_unknown' };
    expect(() => kySpecialDistrictsPart.contests({ office, year: 2026 }, calendar)).toThrow(
      RangeError,
    );
    expect(() =>
      kySpecialDistrictsPart.filingTracks({ office, contest: general('2026-11-03') }, calendar),
    ).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(KY_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2028-/);
  });
});
