// North Dakota's special-districts part alone (D-950): its fixtures through the shared checker on
// the federal holiday list, and its own cases worked by hand from 16.1-11-01, 16.1-13-01, 40-21-02,
// 40-21-07, 61-24.5-06, 4.1-20-16 and 1-03-05.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ND_SPECIAL_DISTRICTS_DECLARED_RULES,
  ND_SPECIAL_DISTRICTS_FIXTURES,
  ND_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/nd/special-districts/index.ts';
import {
  FARGO_PARK_COMMISSIONER,
  SOIL_SUPERVISOR,
  SWA_BOWMAN_DIRECTOR,
  SWA_DICKINSON_DIRECTOR,
} from '../../__fixtures__/nd/special-districts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nd/special-districts/offices.ts';
import { MONDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, RulesFixture } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ND_DISTRICT_CITY,
  ND_DISTRICT_CITY_PETITION,
  ND_DISTRICT_COUNTY_PETITION,
  ND_DISTRICT_GENERAL,
  ND_DISTRICT_PRIMARY,
  ND_DISTRICT_SOIL_PETITION,
  ndSpecialDistrictsPart,
} from './special-districts.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('ND', ndSpecialDistrictsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(ND_SPECIAL_DISTRICTS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = ND_SPECIAL_DISTRICTS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const suite: StateSuiteInput = {
  state: 'ND',
  rules,
  fixtures,
  declaredRules: ND_SPECIAL_DISTRICTS_DECLARED_RULES,
  officialHosts: ['sos.nd.gov', 'ndlegis.gov'],
  // Every board of the fragment is elected on a no-party ballot (61-24.5-06, 4.1-20-18(2),
  // 40-21-06); a park commissioner's ballot is not stated (partisan null), and no party nominates.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('ND', fixture, id);
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

const GENERIC_STEPS = [
  'check_eligibility',
  'choose_ballot_line',
  'collect_signatures',
  'prepare_declaration',
  'pay_filing_fee',
  'file_paperwork',
  'confirm_on_ballot',
];

describe('North Dakota special-districts family rules', () => {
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

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...ndSpecialDistrictsPart.schedules, ...ndSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      ND_DISTRICT_PRIMARY,
      ND_DISTRICT_CITY,
      ND_DISTRICT_GENERAL,
      ND_DISTRICT_COUNTY_PETITION,
      ND_DISTRICT_CITY_PETITION,
      ND_DISTRICT_SOIL_PETITION,
    ]);
    for (const id of ids) {
      expect(id.startsWith('nd_district_'), id).toBe(true);
    }
    expect(ndSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of ND_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds.length, fixtureCase.id).toBeGreaterThan(0);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('a county director is elected at the primary itself', () => {
    // 16.1-11-01: 2028's second Tuesday in June is 13 June; 61-24.5-06 elects the highest vote.
    const [contest] = rules.contests({ office: office(SWA_BOWMAN_DIRECTOR, 'c'), year: 2028 });
    expect(contest).toMatchObject({
      date: '2028-06-13',
      kind: 'primary',
      party: null,
      electsOutright: true,
    });
    expect(rules.contests({ office: office(SWA_BOWMAN_DIRECTOR, 'c'), year: 2027 })).toEqual([]);
    // No track at the general election: the director is not on its ballot.
    expect(
      tracksOf(SWA_BOWMAN_DIRECTOR, { date: '2026-11-03', kind: 'general', party: null }),
    ).toEqual([]);
    // N.D.C.C. § 61-24.5-06 sets a 2% requirement with no signature cap, so signatures stay null.
    const [primaryTrack] = tracksOf(SWA_BOWMAN_DIRECTOR, {
      date: '2028-06-13',
      kind: 'primary',
      party: null,
    });
    expect(primaryTrack?.signatures).toBeNull();
  });

  it('city offices are on the June ballot', () => {
    // 40-21-02: one contest on the second Tuesday in June of an even year, and a nonpartisan track
    // with the city auditor equal to the 2026 guide's dates.
    for (const fixture of [FARGO_PARK_COMMISSIONER, SWA_DICKINSON_DIRECTOR]) {
      const contests = rules.contests({ office: office(fixture, 'c'), year: 2026 });
      expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2026-06-09', 'general', null],
      ]);
      const [track] = tracksOf(fixture, { date: '2026-06-09', kind: 'general', party: null });
      expect(track?.track).toBe('nonpartisan');
      expect(track?.closesOn.value).toBe('2026-04-06');
      expect(track?.closesTime?.value).toBe('16:00');
      expect(track?.petitionOpens?.value).toBe('2026-01-01');
      expect(track?.withdrawalDeadline?.value).toBe('2026-04-06');
      expect(track?.whereToFile?.value).toBe('the city auditor');
      expect(track?.fee?.value).toEqual({ kind: 'none' });
      expect(track?.closesOn.citation.citation).toBe('N.D.C.C. § 40-21-07');
    }
  });

  it('the April deadline is a Monday that never rolls', () => {
    // Sixty-four days before a Tuesday is a Monday; the second Tuesday in June is June 8 to 14.
    for (let year = 2028; year <= 2060; year += 2) {
      const [june] = rules.contests({ office: office(SWA_BOWMAN_DIRECTOR, 'c'), year });
      expect(weekdayOf(june?.date ?? ''), String(year)).toBe(TUESDAY);
      const [track] = tracksOf(SWA_BOWMAN_DIRECTOR, {
        date: june?.date ?? '',
        kind: 'primary',
        party: null,
      });
      expect(weekdayOf(track?.closesOn.value ?? ''), String(year)).toBe(MONDAY);
      expect(track?.closesOn.value.slice(5, 7)).toBe('04');
    }
  });

  it('the supervisors file sixty-four days before the general election', () => {
    // 2026: 3 November less 64 days is Monday 31 August, as the 2026 guide prints it.
    const [track2026] = tracksOf(SOIL_SUPERVISOR, {
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(track2026?.closesOn.value).toBe('2026-08-31');
    expect(track2026?.closesOn.citation.citation).toBe('N.D.C.C. § 4.1-20-16');
    expect(track2026?.fee?.value).toEqual({ kind: 'none' });
    expect(track2026?.signatures?.value).toEqual({ kind: 'range', min: 25, max: 300 });
    expect(track2026?.signatures?.citation.citation).toBe('N.D.C.C. § 4.1-20-16(1)');
    // 2030: Monday 2 September is Labor Day; 1-03-05 moves the day to Tuesday 3 September.
    const [track2030] = tracksOf(SOIL_SUPERVISOR, {
      date: '2030-11-05',
      kind: 'general',
      party: null,
    });
    expect(track2030?.closesOn.value).toBe('2030-09-03');
    expect(track2030?.closesOn.citation.citation).toBe('N.D.C.C. § 1-03-05');
    // No track at the primary: the supervisors are on the general election ballot only.
    expect(tracksOf(SOIL_SUPERVISOR, { date: '2026-06-09', kind: 'primary', party: null })).toEqual(
      [],
    );
    const contests = rules.contests({ office: office(SOIL_SUPERVISOR, 'c'), year: 2030 });
    expect(contests.map((c) => [c.date, c.kind])).toEqual([['2030-11-05', 'general']]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of [SWA_BOWMAN_DIRECTOR, FARGO_PARK_COMMISSIONER, SOIL_SUPERVISOR]) {
      const contest = rules.contests({ office: office(fixture, 'c'), year: 2026 })[0];
      expect(contest).toBeDefined();
      if (contest === undefined) {
        continue;
      }
      for (const track of tracksOf(fixture, contest)) {
        expect(track.closesTime?.citation.quote).toMatch(/four p\.m\./);
      }
    }
  });

  it('certification follows the county canvass', () => {
    // 16.1-15-17: the thirteenth day after the election; 2026-11-03 + 13 is Monday 16 November.
    const soil = rules.certificationDate({
      office: office(SOIL_SUPERVISOR, 'cert'),
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(soil?.value).toBe('2026-11-16');
    const director = rules.certificationDate({
      office: office(SWA_BOWMAN_DIRECTOR, 'cert'),
      contest: { date: '2026-06-09', kind: 'primary', party: null },
    });
    expect(director?.value).toBe('2026-06-22');
    const park = rules.certificationDate({
      office: office(FARGO_PARK_COMMISSIONER, 'cert'),
      contest: { date: '2026-06-09', kind: 'general', party: null },
    });
    expect(park?.value).toBe('2026-06-22');
    expect(park?.citation.citation).toBe('N.D.C.C. § 40-21-13');
    // If day 13 lands on a holiday (e.g. June 19 Juneteenth after a June 6 election), it rolls.
    const parkRolled = rules.certificationDate({
      office: office(FARGO_PARK_COMMISSIONER, 'cert'),
      contest: { date: '2028-06-06', kind: 'general', party: null },
    });
    expect(parkRolled?.value).toBe('2028-06-20');
  });

  it('run plans pass the shared check', () => {
    const on = '2026-03-01';
    for (const officeTypeId of ndSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(template, 'ND');
        }).not.toThrow();
        expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
        expect(template.steps.map((s) => s.id)).toEqual(GENERIC_STEPS);
        expect(template.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe(
          'petition_due',
        );
        expect(template.steps.find((s) => s.id === 'check_eligibility')?.note).not.toBeNull();
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    expect(rules.runPlan('fire-district-board', 'nonpartisan', on)).toBeNull();
  });

  it('run plan for a nonpartisan filer', () => {
    const template = rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2026-03-01');
    expect(template?.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
      'N.D.C.C. § 4.1-20-18(2)',
    );
    expect(template?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'N.D.C.C. § 4.1-20-16',
    );
  });

  it('no computed date in a fixture', () => {
    // No 2028 date: the 2028 calendars are not published (D-380). The statute cases are 2030 and
    // 2032, each marked statute_case.
    const text = JSON.stringify([
      ND_SPECIAL_DISTRICTS_FIXTURES,
      ND_SPECIAL_DISTRICTS_DECLARED_RULES,
    ]);
    expect(text).not.toMatch(/2027-|2028-/);
    const statuteYears = ND_SPECIAL_DISTRICTS_FIXTURES.flatMap((f) => f.cases)
      .filter((c) => 'statute_case' in c)
      .map((c) => c.contest.date.slice(0, 4));
    expect(statuteYears).toEqual(['2030', '2032']);
  });
});
