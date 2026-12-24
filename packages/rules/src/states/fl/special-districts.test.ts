// Florida's special-districts part alone (D-950): its fixtures through the shared checker on the
// federal holiday list, and its own cases worked by hand from ss. 100.031, 100.061, 99.061(3) and
// (4), 99.095 and 418.302 and the calendars the fixtures quote.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  FL_SPECIAL_DISTRICTS_DECLARED_RULES,
  FL_SPECIAL_DISTRICTS_FIXTURES,
  FL_SPECIAL_DISTRICTS_STATE_DECLARED_RULES,
  FL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/fl/special-districts/index.ts';
import {
  FIRE_COMMISSIONER,
  MOSQUITO_COMMISSIONER,
  SOIL_SUPERVISOR,
} from '../../__fixtures__/fl/special-districts/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/fl/special-districts/offices.ts';
import { FRIDAY, MONDAY, weekdayOf } from '../../dates.ts';
import { evaluateFee, evaluateSignatures } from '../../evaluate.ts';
import {
  checkThreeYearsAndRoll,
  fixtureOffice,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { flHolidays } from './holidays.ts';
import {
  FL_DISTRICT_GENERAL,
  FL_DISTRICT_ORDINANCE_DATE,
  FL_DISTRICT_ORDINANCE_PETITION,
  FL_DISTRICT_QUALIFYING,
  flSpecialDistrictsPart,
} from './special-districts.ts';

// The family test runs on the federal list (D-950); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('FL', flSpecialDistrictsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(FL_SPECIAL_DISTRICTS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = FL_SPECIAL_DISTRICTS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'FL',
    rules,
    fixtures,
    declaredRules: FL_SPECIAL_DISTRICTS_DECLARED_RULES,
    officialHosts: ['www.leg.state.fl.us', 'dos.fl.gov', 'www.flsenate.gov'],
    // Every board of the fragment is elected on a nonpartisan ballot (ss. 191.005(1)(a),
    // 582.18(1), 388.101(1)); no party nominates.
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

describe('the state test declarations', () => {
  it('hold on the state holidays, where Flag Day can fall on the close', () => {
    // 2024 closed at noon on Friday 14 June, Flag Day (s. 683.01(1)(n)), unmoved.
    expect(
      checkThreeYearsAndRoll({
        state: 'FL',
        rules: partRulesForTest('FL', flSpecialDistrictsPart, flHolidays),
        fixtures: FL_SPECIAL_DISTRICTS_FIXTURES,
        declaredRules: FL_SPECIAL_DISTRICTS_STATE_DECLARED_RULES,
        officialHosts: ['www.leg.state.fl.us', 'dos.fl.gov', 'www.flsenate.gov'],
        partisanOfficeTypes: [],
        partyPrimaryExempt: false,
      }),
    ).toEqual([]);
  });
});

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('FL', fixture, id);
}

function general(year: number, date: string): ContestRef {
  expect(date.slice(0, 4)).toBe(String(year));
  return { date, kind: 'general', party: null };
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

describe('Florida special-districts family rules', () => {
  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is the expansion test's case.
    const ids = [...flSpecialDistrictsPart.schedules, ...flSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([
      FL_DISTRICT_GENERAL,
      FL_DISTRICT_ORDINANCE_DATE,
      FL_DISTRICT_QUALIFYING,
      FL_DISTRICT_ORDINANCE_PETITION,
    ]);
    expect(flSpecialDistrictsPart.family).toBe('special-districts');
    for (const id of ids) {
      expect(id.startsWith('fl_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of FL_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan', 'write_in']);
      }
    }
  });

  it('the boards are elected at the general election of each even year', () => {
    // s. 100.031: the first Tuesday after the first Monday in November; 2030's is 5 November.
    for (const fixture of [FIRE_COMMISSIONER, SOIL_SUPERVISOR, MOSQUITO_COMMISSIONER]) {
      const contests = rules.contests({ office: office(fixture, 'c'), year: 2030 });
      expect(contests).toEqual([
        expect.objectContaining({
          date: '2030-11-05',
          kind: 'general',
          party: null,
          electsOutright: false,
        }),
      ]);
      expect(contests[0]?.dateCitation.citation).toBe('s. 100.031, F.S.');
      expect(rules.contests({ office: office(fixture, 'c'), year: 2029 })).toEqual([]);
    }
    expect(() => rules.contests({ office: office(FIRE_COMMISSIONER, 'c'), year: 2021 })).toThrow(
      RangeError,
    );
  });

  it('qualifying runs from noon Monday to noon Friday of the state and county period', () => {
    // 2030: the general is 5 November, the primary 77 days before (20 August), qualifying from the
    // 71st day (Monday 10 June) to noon of the 67th (Friday 14 June), petitions due 28 days before
    // it opens (Monday 13 May).
    const [nonpartisan, writeIn] = tracksOf(FIRE_COMMISSIONER, general(2030, '2030-11-05'));
    expect(nonpartisan?.opensOn?.value).toBe('2030-06-10');
    expect(nonpartisan?.closesOn.value).toBe('2030-06-14');
    expect(nonpartisan?.petitionDue?.value).toBe('2030-05-13');
    expect(writeIn?.opensOn?.value).toBe('2030-06-10');
    expect(writeIn?.closesOn.value).toBe('2030-06-14');
    expect(writeIn?.petitionDue).toBeNull();
    for (let year = 2030; year <= 2060; year += 2) {
      const [contest] = rules.contests({ office: office(SOIL_SUPERVISOR, 'c'), year });
      const [track] = tracksOf(SOIL_SUPERVISOR, general(year, contest?.date ?? ''));
      expect(weekdayOf(track?.opensOn?.value ?? ''), String(year)).toBe(MONDAY);
      expect(weekdayOf(track?.closesOn.value ?? ''), String(year)).toBe(FRIDAY);
      expect(weekdayOf(track?.petitionDue?.value ?? ''), String(year)).toBe(MONDAY);
    }
  });

  it('qualifying closes at noon', () => {
    for (const fixture of FL_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of tracksOf(fixtureCase.office, fixtureCase.contest)) {
          expect(fixtureCase.quote, fixtureCase.id).toMatch(/Noon/);
          expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
          expect(track.closesTime?.citation.quote).toMatch(/noon/);
        }
      }
    }
  });

  it('the fee is $25 and the petition is an alternative', () => {
    const [track] = tracksOf(FIRE_COMMISSIONER, general(2026, '2026-11-03'));
    expect(track?.fee?.value).toEqual({ kind: 'fixed', cents: 2500 });
    expect(track?.fee?.citation.sourceUrl).toBe(
      'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0000-0099/0099/Sections/0099.061.html',
    );
    expect(track?.fee?.citation.citation).toBe('s. 99.061(3), F.S.');
    expect(evaluateFee(track?.fee?.value ?? { kind: 'none' }, office(FIRE_COMMISSIONER, 'f'))).toBe(
      2500,
    );
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.alternatives).toHaveLength(1);
    const [alternative] = track?.alternatives ?? [];
    expect(alternative?.kind).toBe('petition_in_lieu_of_fee');
    expect(alternative?.signatures.value).toEqual({ kind: 'fixed', count: 25 });
    expect(alternative?.signatures.citation.citation).toBe('s. 99.095(2)(b), F.S.');
    expect(
      evaluateSignatures(alternative?.signatures.value ?? { kind: 'none' }, {
        office: office(FIRE_COMMISSIONER, 's'),
      }),
    ).toBe(25);
    expect(track?.whereToFile?.citation.citation).toBe('s. 99.061(3), F.S.');
  });

  it('write-in candidates qualify in the same period', () => {
    const [nonpartisan, writeIn] = tracksOf(SOIL_SUPERVISOR, general(2026, '2026-11-03'));
    expect(writeIn?.track).toBe('write_in');
    expect(writeIn?.opensOn?.value).toBe(nonpartisan?.opensOn?.value);
    expect(writeIn?.closesOn.value).toBe(nonpartisan?.closesOn.value);
    expect(writeIn?.closesOn.citation.citation).toBe('s. 99.061(4)(a), F.S.');
    expect(writeIn?.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn?.fee?.citation.citation).toBe('s. 99.061(4)(b), F.S.');
    expect(writeIn?.alternatives).toEqual([]);
  });

  it('retains both possible write-in officers until the county footprint is known', () => {
    const [ordinary, writeIn] = tracksOf(FIRE_COMMISSIONER, general(2030, '2030-11-05'));
    expect(writeIn?.whereToFile?.value).toEqual(ordinary?.whereToFile?.value);
    expect(writeIn?.whereToFile?.citation.quote).toContain('single-county');
    expect(writeIn?.whereToFile?.citation.quote).toContain('multicounty');
    expect(writeIn?.whereToFile?.citation.citation).toContain('99.061(3)');
  });

  it('no track at a primary', () => {
    // The boards are on the general election ballot only.
    expect(
      tracksOf(FIRE_COMMISSIONER, { date: '2026-08-18', kind: 'primary', party: null }),
    ).toEqual([]);
  });

  it('an ordinance date gives no contest', () => {
    // s. 418.302(3): the trustees are elected each year on the day the creating ordinance sets.
    const trustees: OfficeRef = {
      ...office(FIRE_COMMISSIONER, 't'),
      templateKey: 'mobile-home-park-recreation-district-trustees',
      officeTypeId: 'special-district-other',
      schedule: FL_DISTRICT_ORDINANCE_DATE,
      trackSet: FL_DISTRICT_ORDINANCE_PETITION,
    };
    for (const year of [2024, 2025, 2026, 2027]) {
      expect(rules.contests({ office: trustees, year }), String(year)).toEqual([]);
    }
    expect(rules.filingTracks({ office: trustees, contest: general(2026, '2026-11-03') })).toEqual(
      [],
    );
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({
        office: office(FIRE_COMMISSIONER, 'cert'),
        contest: general(2026, '2026-11-03'),
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    const on = '2026-03-01';
    for (const officeTypeId of flSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of [null, 'nonpartisan'] as const) {
        const template = rules.runPlan(officeTypeId, track, on);
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(template, 'FL');
        }).not.toThrow();
        expect(RunPlanTemplateSchema.safeParse(template).success).toBe(true);
        expect(template.steps.map((s) => s.id)).toEqual(GENERIC_STEPS);
        expect(template.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe(
          'petition_due',
        );
        expect(template.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
          's. 99.061(3), F.S.',
        );
        expect(template.steps.find((s) => s.id === 'check_eligibility')?.note).not.toBeNull();
      }
      expect(rules.runPlan(officeTypeId, 'party_primary', on)).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2021-12-31')).toBeNull();
    }
    expect(rules.runPlan('hospital-district-board', 'nonpartisan', on)).toBeNull();
  });

  it('run plan for a nonpartisan filer', () => {
    const template = rules.runPlan('soil-water-conservation-board', 'nonpartisan', '2026-03-01');
    expect(template?.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
      's. 582.19(1)(a), F.S.',
    );
    expect(template?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      's. 99.095(3), F.S.',
    );
    expect(template?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      's. 99.061(3), F.S.',
    );
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's FL row (2028-04-24, computed from statute) and any 2028 date are in no
    // fixture (D-380).
    const text = JSON.stringify(FL_SPECIAL_DISTRICTS_FIXTURES);
    expect(text).not.toContain('2028-04-24');
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
