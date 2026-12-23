// Minnesota's special-district part alone (D-951): its fixtures through the shared checker with the
// federal holiday list, and its own cases worked by hand from Minn. Stat. 204D.03, 204B.09,
// 204B.11, 204B.12, 103C.305 and 383B.68.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MN_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/mn/special-districts/index.ts';
import {
  SWCD_SUPERVISOR,
  THREE_RIVERS_DISTRICT_1,
  THREE_RIVERS_DISTRICT_2,
} from '../../__fixtures__/mn/special-districts/offices.ts';
import { THURSDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MN_DISTRICT_COUNTY_FILING,
  MN_DISTRICT_SWCD,
  MN_DISTRICT_THREE_RIVERS,
  mnSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('MN', mnSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'mn.mn_district_county_filing.nonpartisan',
    trackSet: MN_DISTRICT_COUNTY_FILING,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The period opens 84 and closes 70 days (12 and 10 weeks) before the second Tuesday in August, so both days are Tuesdays from 16 to 22 May and from 30 May to 5 June, which no holiday of Minn. Stat. 645.44 or of the federal list reaches',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'MN',
  rules,
  fixtures: MN_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['goodhuecountymn.gov', 'silvercreekmnlakeco.gov', 'revisor.mn.gov'],
  // Supervisors and park commissioners are elected without a party ballot line.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function tracksFor(
  office: typeof SWCD_SUPERVISOR,
  contest: ContestRef,
  id = 'hand',
): readonly TrackOut[] {
  return rules.filingTracks({ office: fixtureOffice('MN', office, id), contest });
}

function dates(tracks: readonly TrackOut[]) {
  return tracks.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.closesTime?.value ?? null,
  ]);
}

function contestDates(office: typeof SWCD_SUPERVISOR, year: number) {
  return rules
    .contests({ office: fixtureOffice('MN', office, 'hand'), year })
    .map((c) => [c.date, c.kind, c.party]);
}

describe('MN special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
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
    const ids = [...mnSpecialDistrictsPart.schedules, ...mnSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([MN_DISTRICT_SWCD, MN_DISTRICT_THREE_RIVERS, MN_DISTRICT_COUNTY_FILING]);
    for (const id of ids) {
      expect(id.startsWith('mn_district_'), id).toBe(true);
    }
  });

  it('supervisors are elected at the even-year general election with no primary', () => {
    // 204D.03, subd. 2: the first Tuesday after the first Monday in November of even years;
    // 103C.305, subd. 1: "A primary may not be held."
    expect(contestDates(SWCD_SUPERVISOR, 2026)).toEqual([['2026-11-03', 'general', null]]);
    expect(contestDates(SWCD_SUPERVISOR, 2028)).toEqual([['2028-11-07', 'general', null]]);
    expect(contestDates(SWCD_SUPERVISOR, 2027)).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of MN_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksFor(fixtureCase.office, fixtureCase.contest, fixtureCase.id).map(
          (t) => t.track,
        );
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    expect(
      tracksFor(SWCD_SUPERVISOR, { date: '2026-11-03', kind: 'general', party: null }).map(
        (t) => t.track,
      ),
    ).toEqual(['nonpartisan', 'write_in']);
  });

  it('the supervisor files in the county-office period with a fee of $20', () => {
    // 2028: the state primary is Tuesday 8 August; 84 days before it is Tuesday 16 May and 70
    // days before it Tuesday 30 May. The general is 7 November; its 19th day before is Thursday
    // 19 October (204B.09, subd. 3, from 2026).
    const tracks = tracksFor(SWCD_SUPERVISOR, { date: '2028-11-07', kind: 'general', party: null });
    expect(dates(tracks)).toEqual([
      ['nonpartisan', '2028-05-16', '2028-05-30', '17:00'],
      ['write_in', '2028-05-16', '2028-10-19', '17:00'],
    ]);
    const [affidavit] = tracks;
    expect(affidavit?.fee?.value).toEqual({ kind: 'fixed', cents: 2000 });
    expect(affidavit?.fee?.citation.citation).toBe('Minn. Stat. 204B.11, subd. 1');
    expect(affidavit?.whereToFile?.value).toBe(
      'the county auditor of the county in which the district office is located',
    );
    expect(weekdayOf('2028-05-16')).toBe(TUESDAY);
    expect(weekdayOf('2028-10-19')).toBe(THURSDAY);
  });

  it('write-in requests are a track whose last day moved in 2026', () => {
    // Before 2026 the request was due the seventh day before the general: 29 October 2024. From
    // 1 January 2026 it is the 19th day before: 15 October 2026.
    const before = tracksFor(SWCD_SUPERVISOR, { date: '2024-11-05', kind: 'general', party: null });
    const after = tracksFor(SWCD_SUPERVISOR, { date: '2026-11-03', kind: 'general', party: null });
    const writeIn2024 = before.find((t) => t.track === 'write_in');
    const writeIn2026 = after.find((t) => t.track === 'write_in');
    expect([writeIn2024?.opensOn?.value, writeIn2024?.closesOn.value]).toEqual([
      '2024-05-21',
      '2024-10-29',
    ]);
    expect([writeIn2026?.opensOn?.value, writeIn2026?.closesOn.value]).toEqual([
      '2026-05-19',
      '2026-10-15',
    ]);
    expect(writeIn2024?.closesOn.citation.validTo).toBe('2025-12-31');
    expect(writeIn2026?.closesOn.citation.validFrom).toBe('2026-01-01');
  });

  it('the park commissioners follow the districts cycle', () => {
    // 383B.68, subd. 3: every district in the year ending in two after redistricting; then four
    // years, two for a term begun in the census year. Odd districts: years ending in 2, 6 and 0;
    // even districts: years ending in 2, 4 and 8.
    const years = (office: typeof SWCD_SUPERVISOR) =>
      [2022, 2024, 2026, 2028, 2030, 2032, 2034].filter((y) => contestDates(office, y).length > 0);
    expect(years(THREE_RIVERS_DISTRICT_1)).toEqual([2022, 2026, 2030, 2032]);
    expect(years(THREE_RIVERS_DISTRICT_2)).toEqual([2022, 2024, 2028, 2032, 2034]);
    expect(contestDates(THREE_RIVERS_DISTRICT_1, 2026)).toEqual([
      ['2026-08-11', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(
      contestDates({ ...THREE_RIVERS_DISTRICT_1, templateKey: 'three-rivers-other' }, 2026),
    ).toEqual([]);
  });

  it('the park commissioners file for the primary and request write-ins for the general', () => {
    // 2026: the primary is 11 August; the period is 19 May to 2 June and withdrawal two days
    // after, Thursday 4 June (204B.12, subd. 1).
    const primary = tracksFor(THREE_RIVERS_DISTRICT_1, {
      date: '2026-08-11',
      kind: 'primary',
      party: null,
    });
    expect(dates(primary)).toEqual([['nonpartisan', '2026-05-19', '2026-06-02', '17:00']]);
    expect(primary[0]?.withdrawalDeadline?.value).toBe('2026-06-04');
    expect(primary[0]?.fee?.value).toEqual({ kind: 'fixed', cents: 5000 });
    const general = tracksFor(THREE_RIVERS_DISTRICT_1, {
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(dates(general)).toEqual([['write_in', '2026-05-19', '2026-10-15', '17:00']]);
  });

  it('run plans pass the shared check', () => {
    expect(mnSpecialDistrictsPart.runPlanOfficeTypes).toEqual([
      'soil-water-conservation-board',
      'special-district-other',
    ]);
    for (const type of mnSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const [kind, on] of [
        ['nonpartisan', '2026-05-19'],
        ['write_in', '2024-06-01'],
        ['write_in', '2026-06-01'],
      ] as const) {
        const t = mnSpecialDistrictsPart.runPlan(type, kind, on);
        expect(t, `${type} ${kind}`).not.toBeNull();
        if (t !== null) {
          expect(() => {
            assertRunPlanTemplate(t, 'MN');
          }).not.toThrow();
          expect(t.steps.map((s) => s.id)).toEqual([
            'check_eligibility',
            'choose_ballot_line',
            'collect_signatures',
            'prepare_declaration',
            'pay_filing_fee',
            'file_paperwork',
            'confirm_on_ballot',
          ]);
        }
      }
      expect(mnSpecialDistrictsPart.runPlan(type, 'party_primary', '2026-05-19')).toBeNull();
    }
    expect(mnSpecialDistrictsPart.runPlan('school-board', 'nonpartisan', '2026-05-19')).toBeNull();
    const writeIn = mnSpecialDistrictsPart.runPlan(
      'soil-water-conservation-board',
      'write_in',
      '2026-06-01',
    );
    expect(writeIn?.validFrom).toBe('2026-01-01');
  });

  it('certification is not given', () => {
    expect(
      rules.certificationDate({
        office: fixtureOffice('MN', SWCD_SUPERVISOR, 'hand'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });
});
