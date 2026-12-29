// Arizona's special-district part alone (D-951): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from 16-204, 16-311, 16-312, 1-303,
// 48-802, 48-1908 and 48-5503.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AZ_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/az/special-districts/index.ts';
import {
  FIRE_BOARD_MEMBER,
  HEALTH_CARE_DIRECTOR,
  HOSPITAL_DIRECTOR,
} from '../../__fixtures__/az/special-districts/offices.ts';
import { MONDAY, SATURDAY, weekdayOf } from '../../dates.ts';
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
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  AZ_DISTRICT_FIRE,
  AZ_DISTRICT_GENERAL,
  AZ_DISTRICT_HOSPITAL,
  AZ_DISTRICT_NONPARTISAN,
  azSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('AZ', azSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'az.az_district_nonpartisan.nonpartisan',
    trackSet: AZ_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: MONDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      // 2032: the general election is Tuesday, November 2 (November 1 is the first Monday); 120
      // days before it is Monday, July 5, the day Independence Day (Sunday, July 4) is observed
      // (1-301(B); 5 U.S.C. 6103(b)), so the last day moves to Tuesday, July 6 (1-303).
      rollCase: { year: 2032, field: 'closesOn', unrolled: '2032-07-05', expected: '2032-07-06' },
      reason:
        'The window closes on the 120th day before a Tuesday election, a Monday from July 5 to 11. Independence Day falls on a Sunday in 2032 and is observed on Monday, July 5, the first even year after 2026 in which the last day is a holiday; the 2022, 2024 and 2026 calendars print it unmoved',
    },
  },
  {
    id: 'az.az_district_nonpartisan.write_in',
    trackSet: AZ_DISTRICT_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in paper closes on the 106th day before a Tuesday election from November 2 to 8: a Monday from July 20 to 26. No holiday of 1-301 or of the federal list falls on a Monday in that range',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AZ',
  rules,
  fixtures: AZ_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['azleg.gov', 'greenlee.az.gov', 'schoolsup.org'],
  // 48-802(D)(6) puts fire district candidates on the ballot without partisan designation; no
  // section read makes another board of this family partisan.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const FIRE: OfficeRef = fixtureOffice('AZ', FIRE_BOARD_MEMBER, 'hand');
const HOSPITAL: OfficeRef = fixtureOffice('AZ', HOSPITAL_DIRECTOR, 'hand');
const HEALTH_CARE: OfficeRef = fixtureOffice('AZ', HEALTH_CARE_DIRECTOR, 'hand');

function election(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function datesOf(office: OfficeRef, years: readonly number[]): readonly string[] {
  return years.flatMap((year) => rules.contests({ office, year }).map((c) => c.date));
}

describe('AZ special-district rules', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the 2024 and 2026 cycles are present', checkCyclesPresent],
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
    const ids = [...azSpecialDistrictsPart.schedules, ...azSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      AZ_DISTRICT_FIRE,
      AZ_DISTRICT_HOSPITAL,
      AZ_DISTRICT_GENERAL,
      AZ_DISTRICT_NONPARTISAN,
    ]);
    for (const id of ids) {
      expect(id.startsWith('az_district_'), id).toBe(true);
    }
    expect(azSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of AZ_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('AZ', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('every board elects at the general election of even years', () => {
    // 2028: November 6 is the first Monday, so the 7th; 2030: November 4, so the 5th.
    for (const office of [FIRE, HOSPITAL, HEALTH_CARE]) {
      expect(datesOf(office, [2027, 2028, 2029, 2030])).toEqual(['2028-11-07', '2030-11-05']);
    }
    expect(rules.contests({ office: FIRE, year: 2028 })[0]?.dateCitation.citation).toBe(
      'A.R.S. § 48-802(D)(3)',
    );
    expect(rules.contests({ office: HOSPITAL, year: 2028 })[0]?.dateCitation.citation).toBe(
      'A.R.S. § 48-1908(B)',
    );
    expect(rules.contests({ office: HEALTH_CARE, year: 2028 })[0]).toMatchObject({
      kind: 'general',
      party: null,
      electsOutright: false,
    });
    // No contest before the text in force from 29 September 2021.
    expect(datesOf(FIRE, [2020])).toEqual([]);
  });

  it('the nomination window runs from the 150th to the 120th day', () => {
    // 2028-11-07: 150 days before is Saturday, June 10 (the first day does not move); 120 days
    // before is Monday, July 10. The write-in paper closes on the 106th day, Monday, July 24.
    const [paper, writeIn] = rules.filingTracks({ office: FIRE, contest: election('2028-11-07') });
    expect(paper?.opensOn?.value).toBe('2028-06-10');
    expect(weekdayOf('2028-06-10')).toBe(SATURDAY);
    expect(paper?.closesOn.value).toBe('2028-07-10');
    expect(paper?.closesTime?.value).toBe('17:00');
    expect(paper?.petitionDue?.value).toBe('2028-07-10');
    expect(paper?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 0.5 });
    expect(paper?.whereToFile?.value).toBe('the county elections officer');
    expect(paper?.fee?.value).toEqual({ kind: 'none' });
    expect(paper?.fee?.citation.citation).toBe('Ariz. Const. art. VII, § 14');
    expect(writeIn?.opensOn?.value).toBe('2028-06-10');
    expect(writeIn?.closesOn.value).toBe('2028-07-24');
    expect(weekdayOf('2028-07-24')).toBe(MONDAY);
    expect(writeIn?.closesOn.citation.citation).toBe('A.R.S. § 16-312(B)(2)');
  });

  it('a last day on a holiday moves to the next business day', () => {
    // 2032-11-02: 120 days before is Monday, July 5, the observed Independence Day.
    const [paper] = rules.filingTracks({ office: FIRE, contest: election('2032-11-02') });
    expect(paper?.closesOn.value).toBe('2032-07-06');
    expect(paper?.closesOn.citation.citation).toBe('A.R.S. § 1-303');
  });

  it('no track for another contest kind or before the text in force', () => {
    expect(
      rules.filingTracks({
        office: FIRE,
        contest: { date: '2026-07-21', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    expect(rules.filingTracks({ office: FIRE, contest: election('2020-11-03') })).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const track of rules.filingTracks({ office: FIRE, contest: election('2026-11-03') })) {
      expect(track.closesTime?.citation.quote, track.track).toContain('5:00 p.m.');
    }
  });

  it('special district boards canvass within twenty days under A.R.S. § 16-642(A)', () => {
    const cert = rules.certificationDate({ office: FIRE, contest: election('2026-11-03') });
    expect(cert?.value).toBe('2026-11-23');
    expect(cert?.citation.citation).toBe('A.R.S. § 16-642(A)(3)');
    expect(
      rules.certificationDate({ office: HOSPITAL, contest: election('2022-11-08') })?.value,
    ).toBe('2022-11-28');
  });

  it('run plans pass the shared check', () => {
    for (const on of ['2024-01-08', '2026-01-05']) {
      for (const officeTypeId of azSpecialDistrictsPart.runPlanOfficeTypes) {
        for (const track of [null, 'nonpartisan'] as const) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            expect(() => {
              assertRunPlanTemplate(template, 'AZ');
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
    expect(rules.runPlan('transit-board', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('fire-district-board', null, '2020-01-01')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(AZ_SPECIAL_DISTRICTS_FIXTURES)).not.toMatch(/2028-/);
  });
});
