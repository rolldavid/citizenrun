// Iowa's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 39.1, 50.24, 161A.5, 176A.8 and
// 347.25.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { FILING_2024 } from '../../__fixtures__/ia/special-districts/2024-general.fixtures.ts';
import { IA_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/ia/special-districts/index.ts';
import {
  EXTENSION_COUNCIL,
  HOSPITAL_TRUSTEES,
  SWCD_COMMISSIONERS,
} from '../../__fixtures__/ia/special-districts/offices.ts';
import { WEDNESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  IA_DISTRICT_BY_NOTICE,
  IA_DISTRICT_EXTENSION,
  IA_DISTRICT_GENERAL,
  IA_DISTRICT_HOSPITAL,
  IA_DISTRICT_LOCAL,
  IA_DISTRICT_SWCD,
  generalElectionDay,
  iaSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('IA', iaSpecialDistrictsPart);

/**
 * The general election is a Tuesday from 2 to 8 November (39.1); the sixty-ninth day before it is
 * a Wednesday from 25 to 31 August. No holiday of 4.1(34)'s list or the federal list falls in
 * that week, so the closing day never moves.
 */
const NEVER: NeverRolls = {
  never: true,
  fields: ['closesOn'],
  reason:
    'The petition deadline is the sixty-ninth day before the general election, a Tuesday from 2 to 8 November, so it is always a Wednesday from 25 to 31 August; no state or federal holiday falls in that week',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: `ia.${IA_DISTRICT_SWCD}.nonpartisan`,
    trackSet: IA_DISTRICT_SWCD,
    track: 'nonpartisan',
    rolled: NEVER,
  },
  {
    id: `ia.${IA_DISTRICT_EXTENSION}.nonpartisan`,
    trackSet: IA_DISTRICT_EXTENSION,
    track: 'nonpartisan',
    rolled: NEVER,
  },
  {
    id: `ia.${IA_DISTRICT_HOSPITAL}.nonpartisan`,
    trackSet: IA_DISTRICT_HOSPITAL,
    track: 'nonpartisan',
    rolled: NEVER,
  },
];

const suite: StateSuiteInput = {
  state: 'IA',
  rules,
  fixtures: IA_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['waynecountyelections.iowa.gov', 'legis.iowa.gov'],
  // Every board of the family is elected on a nonpartisan ballot (39.21, 347.25).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const SWCD: OfficeRef = fixtureOffice('IA', SWCD_COMMISSIONERS, 'hand');
const EXTENSION: OfficeRef = fixtureOffice('IA', EXTENSION_COUNCIL, 'hand');
const HOSPITAL: OfficeRef = fixtureOffice('IA', HOSPITAL_TRUSTEES, 'hand');
const RIZ: OfficeRef = {
  ...SWCD,
  templateKey: 'rural-improvement-zone-trustees',
  officeTypeId: 'special-district-other',
  schedule: IA_DISTRICT_LOCAL,
  trackSet: IA_DISTRICT_BY_NOTICE,
  termYears: 3,
};

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('IA special-district rules', () => {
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
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...iaSpecialDistrictsPart.schedules, ...iaSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      IA_DISTRICT_GENERAL,
      IA_DISTRICT_LOCAL,
      IA_DISTRICT_SWCD,
      IA_DISTRICT_EXTENSION,
      IA_DISTRICT_HOSPITAL,
      IA_DISTRICT_BY_NOTICE,
    ]);
    for (const id of ids) {
      expect(id.startsWith('ia_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of IA_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('IA', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('boards are elected at the general election of even years', () => {
    // 39.1: 2028's first Monday in November is the 6th, so the election is Tuesday 7 November;
    // 2030's is the 4th, so Tuesday 5 November.
    expect(rules.contests({ office: SWCD, year: 2028 })).toMatchObject([
      { date: '2028-11-07', kind: 'general', party: null, electsOutright: false },
    ]);
    expect(rules.contests({ office: EXTENSION, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-11-05',
    ]);
    expect(rules.contests({ office: SWCD, year: 2027 })).toEqual([]);
    expect(generalElectionDay(2029)).toBeNull();
    expect(rules.contests({ office: SWCD, year: 2026 })[0]?.dateCitation.citation).toBe(
      'Iowa Code § 39.1',
    );
  });

  it('a locally dated board has no contest and no track', () => {
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: RIZ, year })).toEqual([]);
    }
    expect(rules.filingTracks({ office: RIZ, contest: general('2026-11-03') })).toEqual([]);
  });

  it('petitions close on the sixty-ninth day before the general election', () => {
    // 2028: 7 November less 69 days is Wednesday 30 August; 2030: 5 November less 69 days is
    // Wednesday 28 August.
    const [swcd2028] = rules.filingTracks({ office: SWCD, contest: general('2028-11-07') });
    expect(swcd2028?.closesOn.value).toBe('2028-08-30');
    expect(weekdayOf('2028-08-30')).toBe(WEDNESDAY);
    expect(swcd2028?.closesTime?.value).toBe('17:00');
    expect(swcd2028?.opensOn).toBeNull();
    expect(swcd2028?.fee?.value).toEqual({ kind: 'none' });
    expect(swcd2028?.fee?.citation.sourceUrl).toBe('https://sos.iowa.gov/iowans/candidate-faq');
    expect(swcd2028?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(swcd2028?.whereToFile?.value).toBe('the county commissioner of elections');
    expect(swcd2028?.closesOn.citation.citation).toBe('Iowa Code § 161A.5(3)(c)');
    const [ext2030] = rules.filingTracks({ office: EXTENSION, contest: general('2030-11-05') });
    expect(ext2030?.closesOn.value).toBe('2030-08-28');
    // 176A.8 states no hour.
    expect(ext2030?.closesTime).toBeNull();
    expect(ext2030?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(ext2030?.closesOn.citation.citation).toBe('Iowa Code § 176A.8(3)(a)');
    // 347.25: fifty signatures of the county's electors, no hour stated.
    const [hosp2028] = rules.filingTracks({ office: HOSPITAL, contest: general('2028-11-07') });
    expect(hosp2028?.closesOn.value).toBe('2028-08-30');
    expect(hosp2028?.closesTime).toBeNull();
    expect(hosp2028?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(hosp2028?.whereToFile?.value).toBe('the county commissioner of elections');
    expect(hosp2028?.closesOn.citation.citation).toBe('Iowa Code § 347.25(1)');
    for (const track of [swcd2028, ext2030, hosp2028]) {
      expect(track?.petitionDue).toEqual(track?.closesOn);
      expect(track?.petitionOpens).toBeNull();
    }
  });

  it('no track for a contest that is not the general election', () => {
    expect(
      rules.filingTracks({
        office: SWCD,
        contest: { date: '2026-06-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(rules.filingTracks({ office: SWCD, contest: general('2025-11-04') })).toEqual([]);
  });

  it('the canvass is the first Tuesday after the election, past a holiday', () => {
    // 50.24: 2026's election on 3 November is canvassed Tuesday 10 November. 2036's election is
    // 4 November, and Tuesday 11 November is Veterans Day, so 4.1(34) moves it to Wednesday 12.
    const canvass2026 = rules.certificationDate({ office: SWCD, contest: general('2026-11-03') });
    expect(canvass2026?.value).toBe('2026-11-10');
    expect(canvass2026?.citation.citation).toBe('Iowa Code § 50.24(1)');
    expect(
      rules.certificationDate({ office: EXTENSION, contest: general('2036-11-04') })?.value,
    ).toBe('2036-11-12');
    expect(rules.certificationDate({ office: RIZ, contest: general('2026-11-03') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(iaSpecialDistrictsPart.runPlanOfficeTypes).toEqual([
      'soil-water-conservation-board',
      'hospital-district-board',
    ]);
    const petitionCitation: Record<string, string> = {
      'soil-water-conservation-board': 'Iowa Code § 161A.5(3)(a)',
      'hospital-district-board': 'Iowa Code § 347.25(1)',
    };
    for (const on of ['2026-01-05', '2026-12-01']) {
      for (const officeTypeId of iaSpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of [null, 'nonpartisan'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'IA');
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
            ).toBe(petitionCitation[officeTypeId]);
          }
        }
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      }
    }
    expect(rules.runPlan('special-district-other', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('the 2024 calendar row names the family’s offices', () => {
    expect(FILING_2024).toContain(
      'Hospital Trustees, Soil and Water Commission and Ag Extension Council',
    );
    expect(FILING_2024).toContain('Wednesday, August 28');
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(IA_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2028-/);
  });
});
