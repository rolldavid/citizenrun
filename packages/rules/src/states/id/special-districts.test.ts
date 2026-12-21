// Idaho's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 34-106, 34-1404, 34-1405A, 34-1407,
// 40-1404 and 40-1404A.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ID_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/id/special-districts/index.ts';
import {
  CEMETERY_COMMISSIONER,
  COUNTYWIDE_HIGHWAY_COMMISSIONER,
  FIRE_COMMISSIONER,
  LIBRARY_TRUSTEE,
  WATER_SEWER_DIRECTOR,
} from '../../__fixtures__/id/special-districts/offices.ts';
import { FRIDAY, MONDAY, TUESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ID_DISTRICT_ADA_HIGHWAY,
  ID_DISTRICT_GENERAL_EVEN,
  ID_DISTRICT_MAY_ODD,
  ID_DISTRICT_NONPARTISAN,
  ID_DISTRICT_NOVEMBER_ODD,
  idSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('ID', idSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'id.id_district_nonpartisan.nonpartisan',
    trackSet: ID_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Elections are on Tuesdays: May 15 to 21 and November 2 to 8. Before chapter 113 of 2025 petitions closed on the ninth Friday (March 16 to 22, September 2 to 8); since, filing opens on the twelfth Monday (February 26 to March 5, August 16 to 22) and closes on the tenth Friday (March 9 to 15, August 26 to September 1). Presidents Day is a Monday from February 15 to 21 and Labor Day a Monday from September 1 to 7, so no holiday of 73-108 or of the federal list falls on those days',
    },
  },
  {
    id: 'id.id_district_nonpartisan.write_in',
    trackSet: ID_DISTRICT_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in declaration closes on a Friday: the eighth before chapter 113 of 2025 (March 23 to 29, September 9 to 15), the ninth since (March 16 to 22, September 2 to 8). No holiday of 73-108 or of the federal list is a Friday in those ranges',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'ID',
  rules,
  fixtures: ID_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['legislature.idaho.gov', 'voteidaho.gov', 'canyoncounty.id.gov'],
  // No section read makes a district board election partisan; none is passed.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const FIRE: OfficeRef = fixtureOffice('ID', FIRE_COMMISSIONER, 'hand');
const WATER: OfficeRef = fixtureOffice('ID', WATER_SEWER_DIRECTOR, 'hand');
const LIBRARY: OfficeRef = fixtureOffice('ID', LIBRARY_TRUSTEE, 'hand');
const CEMETERY: OfficeRef = fixtureOffice('ID', CEMETERY_COMMISSIONER, 'hand');
const COUNTYWIDE: OfficeRef = fixtureOffice('ID', COUNTYWIDE_HIGHWAY_COMMISSIONER, 'hand');
const ADA: OfficeRef = { ...COUNTYWIDE, schedule: ID_DISTRICT_ADA_HIGHWAY };

function election(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function datesOf(office: OfficeRef, years: readonly number[]): readonly string[] {
  return years.flatMap((year) => rules.contests({ office, year }).map((c) => c.date));
}

describe('ID special-district rules', () => {
  // The 2024 cycle is the even-year elections of other families: this part's only even-year
  // offices are the countywide highway commissioners, and no 2024 calendar could be downloaded, so
  // the cycles check is the state test's (as Illinois's municipal family leaves it).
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
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...idSpecialDistrictsPart.schedules, ...idSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      ID_DISTRICT_MAY_ODD,
      ID_DISTRICT_NOVEMBER_ODD,
      ID_DISTRICT_GENERAL_EVEN,
      ID_DISTRICT_ADA_HIGHWAY,
      ID_DISTRICT_NONPARTISAN,
    ]);
    for (const id of ids) {
      expect(id.startsWith('id_district_'), id).toBe(true);
    }
    expect(idSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of ID_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('ID', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('May boards elect on the third Tuesday in May of odd years', () => {
    // 2029: May 1 is a Tuesday, so the third Tuesday is the 15th; 2031: May 1 is a Thursday, so 20th.
    expect(datesOf(WATER, [2028, 2029, 2030, 2031])).toEqual(['2029-05-15', '2031-05-20']);
    expect(datesOf(LIBRARY, [2029])).toEqual(['2029-05-15']);
    expect(rules.contests({ office: WATER, year: 2029 })[0]).toMatchObject({
      kind: 'general',
      party: null,
      electsOutright: false,
    });
    expect(rules.contests({ office: WATER, year: 2029 })[0]?.dateCitation.citation).toBe(
      'Idaho Code § 34-106(1)(a)',
    );
  });

  it('November boards elect on the Tuesday after the first Monday in November of odd years', () => {
    // 2029: November 5 is the first Monday; 2031: November 3.
    expect(datesOf(FIRE, [2028, 2029, 2030, 2031])).toEqual(['2029-11-06', '2031-11-04']);
    expect(datesOf(CEMETERY, [2029])).toEqual(['2029-11-06']);
  });

  it('countywide highway districts elect at the even-year general election', () => {
    expect(datesOf(COUNTYWIDE, [2027, 2028, 2029, 2030])).toEqual(['2028-11-07', '2030-11-05']);
    // Ada's election includes a primary from 2028 (40-1404A(3)), which is not written: no contest.
    expect(datesOf(ADA, [2024, 2026, 2028, 2030])).toEqual(['2024-11-05', '2026-11-03']);
  });

  it('the filing window follows the version of 34-1404 in force', () => {
    // 2029-11-06: the twelfth Monday before is 20 August, the tenth Friday 31 August, the ninth 7 September.
    const [petition, writeIn] = rules.filingTracks({
      office: FIRE,
      contest: election('2029-11-06'),
    });
    expect(petition?.opensOn?.value).toBe('2029-08-20');
    expect(weekdayOf('2029-08-20')).toBe(MONDAY);
    expect(petition?.closesOn.value).toBe('2029-08-31');
    expect(weekdayOf('2029-08-31')).toBe(FRIDAY);
    expect(petition?.closesTime?.value).toBe('17:00');
    expect(petition?.petitionDue?.value).toBe('2029-08-31');
    expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 5 });
    expect(petition?.withdrawalDeadline?.value).toBe('2029-09-07');
    expect(petition?.whereToFile?.value).toBe('the county clerk');
    expect(writeIn?.closesOn.value).toBe('2029-09-07');
    expect(writeIn?.closesTime?.value).toBe('17:00');
    expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
    expect(writeIn?.withdrawalDeadline?.value).toBe('2029-09-07');
    // 2023-11-07, before chapter 113: no opening, the ninth Friday (8 September), the write-in on
    // the eighth (15 September), withdrawal 46 days before (22 September).
    const [old, oldWriteIn] = rules.filingTracks({ office: FIRE, contest: election('2023-11-07') });
    expect(old?.opensOn).toBeNull();
    expect(old?.closesOn.value).toBe('2023-09-08');
    expect(old?.closesOn.citation.validTo).toBe('2025-06-30');
    expect(old?.withdrawalDeadline?.value).toBe('2023-09-22');
    expect(old?.whereToFile?.value).toBe('the clerk of the political subdivision');
    expect(oldWriteIn?.closesOn.value).toBe('2023-09-15');
    // The 2025 November election, after chapter 113 and before chapter 235.
    const [mid] = rules.filingTracks({ office: FIRE, contest: election('2025-11-04') });
    expect(mid?.opensOn?.value).toBe('2025-08-18');
    expect(mid?.closesOn.value).toBe('2025-08-29');
    expect(mid?.whereToFile?.value).toBe('the clerk of the political subdivision');
  });

  it('the old text writes no deadline for an even-year election', () => {
    // Before chapter 113, even-year elections closed on the 34-704 period or 1 September.
    expect(rules.filingTracks({ office: COUNTYWIDE, contest: election('2024-11-05') })).toEqual([]);
    expect(rules.filingTracks({ office: COUNTYWIDE, contest: election('2021-11-02') })).toEqual([]);
    expect(weekdayOf('2024-11-05')).toBe(TUESDAY);
  });

  it('no track for another contest kind', () => {
    expect(
      rules.filingTracks({
        office: WATER,
        contest: { date: '2026-05-19', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('run plans pass the shared check', () => {
    for (const on of ['2024-01-08', '2026-01-05']) {
      for (const officeTypeId of idSpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of [null, 'nonpartisan'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'ID');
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
            const declaration = template.steps.find((s) => s.id === 'prepare_declaration');
            expect(declaration?.note?.quote).toContain(
              on < '2025-07-01' ? 'ninth Friday' : 'twelfth Monday',
            );
          }
        }
        expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      }
    }
    expect(rules.runPlan('transit-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('fire-district-board', null, '2022-01-01')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's computed first 2028 window for Idaho, and any 2028 date.
    expect(JSON.stringify(ID_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2028-02-21|2028-/);
  });
});
