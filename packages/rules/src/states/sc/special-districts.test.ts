// South Carolina's special-district part alone (D-950): its fixtures through the shared checker on
// the federal holiday list, and its own cases worked by hand from 7-13-10 and 48-9-1220.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SC_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/sc/special-districts/index.ts';
import { GREENVILLE_COMMISSIONERS } from '../../__fixtures__/sc/special-districts/offices.ts';
import { MONDAY, SATURDAY, SUNDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  SC_DISTRICT_NONPARTISAN,
  SC_DISTRICT_SWCD,
  scSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('SC', scSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'sc.sc_district_nonpartisan.nonpartisan',
    trackSet: SC_DISTRICT_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2020, 2022, 2024, 2026],
      rollCase: { year: 2040, field: 'closesOn', unrolled: '2040-07-15', expected: '2040-07-16' },
      reason:
        '48-9-1220 fixes the nominating petition on July fifteenth and moves it to the following Monday only when July fifteenth is a Sunday; a Saturday stays (2028 and 2034). The calendars of 2020 to 2026, the years the July date has existed (2019 Act No. 74), print it unmoved on a Wednesday, a Friday, a Monday and a Wednesday. The first even year after 2028 whose July fifteenth is a Sunday is 2040, moved to Monday July 16.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'SC',
  rules,
  fixtures: SC_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['scvotes.gov', 'www.scstatehouse.gov'],
  // The commissioners are elected on the nonpartisan ballot (48-9-1220).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const COMMISSIONERS: OfficeRef = fixtureOffice('SC', GREENVILLE_COMMISSIONERS, 'hand');

function tracksOf(office: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office, contest });
}

describe('SC special-district rules', () => {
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
    const ids = [...scSpecialDistrictsPart.schedules, ...scSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([SC_DISTRICT_SWCD, SC_DISTRICT_NONPARTISAN]);
    for (const id of ids) {
      expect(id.startsWith('sc_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of SC_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = tracksOf(
          fixtureOffice('SC', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        ).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('commissioners are elected at the general election of each even year', () => {
    // 7-13-10: the first Tuesday following the first Monday in November of each even year.
    expect(rules.contests({ office: COMMISSIONERS, year: 2026 })).toMatchObject([
      { date: '2026-11-03', kind: 'general', party: null, electsOutright: false },
    ]);
    // 2028: November 6 is the first Monday, so the election is Tuesday November 7; 2030: Nov 5.
    expect(rules.contests({ office: COMMISSIONERS, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    expect(rules.contests({ office: COMMISSIONERS, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-11-05',
    ]);
    expect(weekdayOf('2030-11-05')).toBe(TUESDAY);
    expect(rules.contests({ office: COMMISSIONERS, year: 2027 })).toEqual([]);
    // Before the 2019 act's July date there is no contest under the cited text.
    expect(rules.contests({ office: COMMISSIONERS, year: 2018 })).toEqual([]);
    expect(rules.contests({ office: COMMISSIONERS, year: 2026 })[0]?.dateCitation.citation).toBe(
      'S.C. Code § 7-13-10',
    );
  });

  it('conservation commissioners file a nonpartisan petition', () => {
    const contest: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const [track] = tracksOf(COMMISSIONERS, contest);
    expect(track).toMatchObject({
      track: 'nonpartisan',
      opensOn: { kind: 'not_set_by_law', value: null },
      closesOn: { value: '2026-07-15' },
      closesTime: { value: '12:00' },
      petitionDue: { value: '2026-07-15' },
      fee: { value: { kind: 'none' } },
      signatures: { value: { kind: 'fixed', count: 100 } },
      whereToFile: { value: 'the county election commission' },
      withdrawalDeadline: { value: '2026-10-04' },
    });
    expect(track?.withdrawalDeadline?.citation.citation).toBe('S.C. Code § 7-13-390');
    expect(track?.closesOn.citation.citation).toBe('S.C. Code § 48-9-1220');
    expect(track?.closesOn.citation.sourceUrl).toBe('https://www.scstatehouse.gov/code/t48c009');
    expect(track?.closesOn.citation.quote).toContain('twelve noon on July fifteenth');
    expect(track?.whereToFile?.citation.quote).toContain(
      'one hundred qualified registered electors',
    );
    // No track for a contest that is not the general election.
    expect(tracksOf(COMMISSIONERS, { date: '2026-06-09', kind: 'primary', party: null })).toEqual(
      [],
    );
    expect(tracksOf(COMMISSIONERS, { date: '2026-11-10', kind: 'general', party: null })).toEqual(
      [],
    );
  });

  it('the petition day moves off a Sunday only', () => {
    // 2028 and 2034: July 15 is a Saturday and stays; 2040: a Sunday, moved to Monday July 16.
    const day = (year: number, date: string) =>
      tracksOf(COMMISSIONERS, { date, kind: 'general', party: null })[0]?.closesOn.value;
    expect(weekdayOf('2028-07-15')).toBe(SATURDAY);
    expect(day(2028, '2028-11-07')).toBe('2028-07-15');
    expect(weekdayOf('2034-07-15')).toBe(SATURDAY);
    expect(day(2034, '2034-11-07')).toBe('2034-07-15');
    expect(weekdayOf('2040-07-15')).toBe(SUNDAY);
    expect(weekdayOf('2040-07-16')).toBe(MONDAY);
    expect(day(2040, '2040-11-06')).toBe('2040-07-16');
  });

  it('no write-in track without a filing rule', () => {
    // Title 7 asks no filing of a write-in candidate; the part gives no write_in track.
    for (const year of [2020, 2022, 2024, 2026, 2028]) {
      for (const contest of rules.contests({ office: COMMISSIONERS, year })) {
        const kinds = tracksOf(COMMISSIONERS, contest).map((t) => t.track);
        expect(kinds).not.toContain('write_in');
      }
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of SC_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracksOf(
          fixtureOffice('SC', fixtureCase.office, fixtureCase.id),
          fixtureCase.contest,
        )) {
          // 48-9-1220 states the hour: "twelve noon".
          expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toContain('twelve noon');
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    const on = '2026-06-01';
    for (const officeTypeId of scSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          expect(() => {
            assertRunPlanTemplate(template, 'SC');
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
          const signatures = template.steps.find((s) => s.id === 'collect_signatures');
          expect(signatures?.note?.quote).toContain('nominating petition');
        }
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      expect(rules.runPlan(officeTypeId, 'independent', on)).toBeNull();
      expect(rules.runPlan(officeTypeId, 'write_in', on)).toBeNull();
    }
    expect(scSpecialDistrictsPart.runPlanOfficeTypes).toEqual(['soil-water-conservation-board']);
    expect(rules.runPlan('fire-district-board', 'nonpartisan', '2026-06-01')).toBeNull();
    expect(rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2019-05-15')).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    const text = JSON.stringify(SC_SPECIAL_DISTRICTS_FIXTURES);
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
