// Wyoming's special-district part alone (D-951), on the federal holiday list: the general elections
// of the senior citizen service districts through the shared checker, and the part's own cases
// worked by hand from W.S. 22-29-112, 22-2-110, 22-5-208(c), 18-15-105 and 18-15-106.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WY_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/wy/special-districts/index.ts';
import {
  CEMETERY_TRUSTEE,
  CONSERVATION_SUPERVISOR,
  HOSPITAL_TRUSTEE,
  SENIOR_TRUSTEE,
  WATER_SEWER_DIRECTOR,
} from '../../__fixtures__/wy/special-districts/offices.ts';
import { FRIDAY, MONDAY, THURSDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DIRECTOR_DAYS,
  WY_DISTRICT_DIRECTOR,
  WY_DISTRICT_SENIOR,
  directorElectionDays,
  wySpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('WY', wySpecialDistrictsPart);

const SUITE: StateSuiteInput = {
  state: 'WY',
  rules,
  fixtures: WY_SPECIAL_DISTRICTS_FIXTURES,
  // The fixtures hold contests only, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['sos.wyo.gov', 'wyoleg.gov'],
  // The family's offices are on no party's ballot (22-29-113(j), 18-15-106(e)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const SENIOR: OfficeRef = fixtureOffice('WY', SENIOR_TRUSTEE, 'senior');
const WATER: OfficeRef = fixtureOffice('WY', WATER_SEWER_DIRECTOR, 'water');
const HOSPITAL: OfficeRef = fixtureOffice('WY', HOSPITAL_TRUSTEE, 'hospital');
const CONSERVATION: OfficeRef = fixtureOffice('WY', CONSERVATION_SUPERVISOR, 'conservation');
const CEMETERY: OfficeRef = fixtureOffice('WY', CEMETERY_TRUSTEE, 'cemetery');
const DIRECTORS = [WATER, HOSPITAL, CONSERVATION, CEMETERY];

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

/** [opensOn, closesOn] of the one nonpartisan track the office gets for a general on `date`. */
function window(office: OfficeRef, date: string): [string | null, string] {
  const tracks = rules.filingTracks({ office, contest: general(date) });
  expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
  const [track] = tracks;
  if (track === undefined) {
    throw new Error(`no track for ${date}`);
  }
  return [track.opensOn?.value ?? null, track.closesOn.value];
}

describe('WY special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(SUITE),
        ...checkCitesStatute(SUITE),
        ...checkValidFrom(SUITE),
        ...checkThreeYearsAndRoll(SUITE),
        ...checkCyclesPresent(SUITE),
        ...checkOfficialSource(SUITE),
        ...checkPartyAndIndependent(SUITE),
        ...(await checkZoneProof(SUITE)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...wySpecialDistrictsPart.schedules, ...wySpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      WY_DISTRICT_DIRECTOR,
      WY_DISTRICT_SENIOR,
      WY_DISTRICT_DIRECTOR,
      WY_DISTRICT_SENIOR,
    ]);
    for (const id of ids) {
      expect(id.startsWith('wy_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const office of [SENIOR, ...DIRECTORS]) {
      for (const date of ['2024-11-05', '2026-03-17', '2026-05-05', '2026-11-03']) {
        const kinds = rules
          .filingTracks({ office, contest: general(date) })
          .map((track) => track.track);
        expect(kinds, `${office.templateKey} ${date}`).toEqual(['nonpartisan']);
      }
    }
  });

  it('special districts elect on their date', () => {
    // 22-29-112(a) lets each district choose among three days and gives no default, so a director
    // office has no contest in any year (P6 item 3; D-923): its election reads "not known yet"
    // until a notice or a result gives it.
    for (const office of DIRECTORS) {
      for (const year of [2025, 2026, 2027]) {
        expect(rules.contests({ office, year }), `${office.templateKey} ${String(year)}`).toEqual(
          [],
        );
      }
    }
    // The three days, worked by hand: 2025's third Monday in March is the 17th and its first
    // Mondays of May and November the 5th and the 3rd; 2026's are the 16th, the 4th and the 2nd.
    // The Secretary of State's calendars print the same days.
    expect(directorElectionDays(2025)).toEqual(['2025-03-18', '2025-05-06', '2025-11-04']);
    expect(directorElectionDays(2026)).toEqual(['2026-03-17', '2026-05-05', '2026-11-03']);
    expect(directorElectionDays(2027)).toEqual(['2027-03-16', '2027-05-04', '2027-11-02']);
    for (const day of directorElectionDays(2027)) {
      expect(weekdayOf(day)).toBe(TUESDAY);
    }
    expect(DIRECTOR_DAYS.quote).toContain('as determined by the district');
  });

  it('the director application window is the one the calendars print', () => {
    // Ninety days before, and seventy plus one ("not less than", 22-2-110(b)(ii)): a Wednesday
    // and a Monday before a Tuesday election. The Secretary of State's 2024 and 2026 calendars print
    // these windows for the March, May and November director elections.
    expect(window(WATER, '2026-03-17')).toEqual(['2025-12-17', '2026-01-05']);
    expect(window(HOSPITAL, '2026-05-05')).toEqual(['2026-02-04', '2026-02-23']);
    expect(window(CONSERVATION, '2026-11-03')).toEqual(['2026-08-05', '2026-08-24']);
    expect(window(CEMETERY, '2025-11-04')).toEqual(['2025-08-06', '2025-08-25']);
    expect(window(WATER, '2024-03-19')).toEqual(['2023-12-20', '2024-01-08']);
    expect(window(WATER, '2024-05-07')).toEqual(['2024-02-07', '2024-02-26']);
    expect(weekdayOf('2026-01-05')).toBe(MONDAY);
    expect(weekdayOf('2025-12-17')).toBe(WEDNESDAY);
    const [track] = rules.filingTracks({ office: WATER, contest: general('2026-05-05') });
    expect(track?.closesTime).toBeNull();
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.fee?.citation.citation).toBe('W.S. 22-5-208(c)');
    expect(track?.whereToFile?.value).toBe('the secretary of the district');
    expect(track?.closesOn.citation.quote).toContain('Not more than ninety (90) nor less than');
  });

  it("the last day moves off Presidents' Day", () => {
    // A May election on the 3rd of a common year puts the seventy-first day before on Monday
    // February 21, the third Monday in February (8-4-101(a)(ii)); 22-2-110(a) moves the last day
    // to Tuesday the 22nd. 2033 is the next such year. The 2022 calendar printed Monday February
    // 21 for that year's May election (recorded in the family record, not a fixture).
    expect(window(WATER, '2033-05-03')).toEqual(['2033-02-02', '2033-02-22']);
    expect(window(WATER, '2022-05-03')).toEqual(['2022-02-02', '2022-02-22']);
  });

  it('senior citizen service district trustees are elected at each general election', () => {
    expect(rules.contests({ office: SENIOR, year: 2026 })).toMatchObject([
      { date: '2026-11-03', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: SENIOR, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: SENIOR, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    expect(rules.contests({ office: SENIOR, year: 2026 })[0]?.dateCitation.citation).toBe(
      'W.S. 18-15-106(f)',
    );
    // Ninety-six days before (a Thursday) to seventy-four days before (a Friday), with the
    // county clerk (18-15-106(a), (b)).
    expect(window(SENIOR, '2026-11-03')).toEqual(['2026-07-30', '2026-08-21']);
    expect(window(SENIOR, '2024-11-05')).toEqual(['2024-08-01', '2024-08-23']);
    expect(weekdayOf('2026-07-30')).toBe(THURSDAY);
    expect(weekdayOf('2026-08-21')).toBe(FRIDAY);
    const [track] = rules.filingTracks({ office: SENIOR, contest: general('2026-11-03') });
    expect(track?.whereToFile?.value).toBe('the office of the county clerk');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
  });

  it('no track for another contest kind', () => {
    for (const office of [SENIOR, WATER]) {
      expect(
        rules.filingTracks({
          office,
          contest: { date: '2026-08-18', kind: 'primary', party: null },
        }),
      ).toEqual([]);
    }
  });

  it('no certification date', () => {
    expect(
      rules.certificationDate({ office: WATER, contest: general('2026-05-05') }),
    ).not.toBeNull();
    expect(
      rules.certificationDate({ office: SENIOR, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    for (const on of ['2024-01-08', '2026-08-05']) {
      for (const officeTypeId of wySpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of [null, 'nonpartisan'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'WY');
            }).not.toThrow();
            expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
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
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      }
    }
    expect(rules.runPlan('fire-district-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('water-district-board', null, '2017-12-31')).toBeNull();
  });

  it('no computed 2027 or 2028 date in a fixture', () => {
    expect(JSON.stringify(WY_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2027-|2028-/);
  });
});
