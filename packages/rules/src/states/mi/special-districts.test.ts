// Michigan's special-district part alone (D-951), on the federal holiday list: the empty fixture set
// through the shared checker, and the part's own cases worked by hand from MCL 324.9307. The
// conservation district directors are elected at an annual meeting whose date each board sets, so
// the part gives no contest and no track, and its run plan carries the section's own steps.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CONSERVATION_DIRECTORS,
  MI_SPECIAL_DISTRICTS_DECLARED_RULES,
  MI_SPECIAL_DISTRICTS_FIXTURES,
  MI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/mi/special-districts/index.ts';
import { composeStateRules } from '../../compose.ts';
import type { StateRulesPart } from '../../compose.ts';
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
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ELECTED_AT_MEETING,
  MEETING_DATE,
  MI_DISTRICT_CONSERVATION,
  NOTICE,
  PETITION,
  RESIDENT,
  SOIL_WATER_CONSERVATION_BOARD,
  miSpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MI', miSpecialDistrictsPart);

const SUITE: StateSuiteInput = {
  state: 'MI',
  rules,
  fixtures: MI_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: MI_SPECIAL_DISTRICTS_DECLARED_RULES,
  officialHosts: ['legislature.mi.gov'],
  // The directors are elected on a nonpartisan basis (MCL 324.9307(2)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

/** The office types of the special-district family (D-950). */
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
const TRACKS: readonly (TrackKind | null)[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
  null,
];

const DIRECTORS: OfficeRef = fixtureOffice('MI', CONSERVATION_DIRECTORS, 'hand');

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('MI special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(MI_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      // The family's one schedule gives no contest, so no official calendar publishes a date of
      // it (D-380): no fixture, no case and no declaration, and every check but the cycle check
      // passes on that empty set.
      expect(MI_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
      expect(MI_SPECIAL_DISTRICTS_DECLARED_RULES).toEqual([]);
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
      // The cycle check asks for a 2024 and a 2026 date that no calendar can give this family.
      expect(checkCyclesPresent(SUITE).map((p) => p.detail)).toEqual([
        'no fixture holds a contest or case dated in 2024',
        'no fixture holds a contest or case dated in 2026',
      ]);
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  // That data/templates/mi/special-districts.yaml names each id is asserted in
  // pipeline/stages/pilots/mi.special-districts.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(miSpecialDistrictsPart.family).toBe('special-districts');
    expect(miSpecialDistrictsPart.schedules).toEqual([MI_DISTRICT_CONSERVATION]);
    expect(miSpecialDistrictsPart.trackSets).toEqual([MI_DISTRICT_CONSERVATION]);
    for (const id of [...miSpecialDistrictsPart.schedules, ...miSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^mi_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([MI_DISTRICT_CONSERVATION]);
    expect(rules.trackSets).toEqual([MI_DISTRICT_CONSERVATION]);
  });

  it('a board-set annual meeting gives no contest', async () => {
    // "The annual meeting shall be held at a date determined by the board." (MCL 324.9307(2)):
    // no statute fixes a day, so no year has a contest (D-330).
    await eachZone(() => {
      for (let year = 2020; year <= 2032; year += 1) {
        expect(rules.contests({ office: DIRECTORS, year }), String(year)).toEqual([]);
      }
    });
    expect(MEETING_DATE.citation).toBe('MCL 324.9307(2)');
    expect(ELECTED_AT_MEETING.quote).toMatch(/elected at an annual meeting by residents/);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      // No contest, so no paper is filed: whatever date is asked about gives no track.
      for (const contest of [
        general('2026-11-03'),
        general('2027-03-16'),
        { date: '2026-08-04', kind: 'primary', party: null } as const,
      ]) {
        const kinds = rules.filingTracks({ office: DIRECTORS, contest }).map((t) => t.track);
        expect(kinds, contest.date).toEqual([]);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
      expect(rules.certificationDate({ office: DIRECTORS, contest: general('2026-11-03') })).toBe(
        null,
      );
    });
  });

  it('run plans pass the shared check', () => {
    expect(miSpecialDistrictsPart.runPlanOfficeTypes).toEqual([SOIL_WATER_CONSERVATION_BOARD]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan === null) {
          continue;
        }
        answered += 1;
        assertRunPlanTemplate(plan, 'MI');
        expect([officeTypeId, track]).toEqual([SOIL_WATER_CONSERVATION_BOARD, 'nonpartisan']);
      }
    }
    expect(answered).toBe(1);
    // Before the text read was in force, the part gives no plan.
    expect(rules.runPlan(SOIL_WATER_CONSERVATION_BOARD, 'nonpartisan', '2013-06-05')).toBeNull();
  });

  it('run plan for a conservation district director', () => {
    const plan = rules.runPlan(SOIL_WATER_CONSERVATION_BOARD, 'nonpartisan', '2026-01-05');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const noteOf = (id: string) => plan?.steps.find((s) => s.id === id)?.note ?? null;
    expect(noteOf('check_eligibility')?.quote).toBe(RESIDENT.quote);
    expect(noteOf('collect_signatures')).toEqual({
      quote: PETITION.quote,
      sourceUrl: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-324-9307',
      ruleCitation: 'MCL 324.9307(2)',
    });
    expect(noteOf('collect_signatures')?.quote).toMatch(/signed by 5 residents of the district/);
    expect(noteOf('file_paperwork')?.quote).toMatch(/at least 60 days prior to the annual meeting/);
    expect(noteOf('confirm_on_ballot')?.quote).toBe(NOTICE.quote);
    expect(noteOf('choose_ballot_line')).toBeNull();
    expect([plan?.notarizationCents, plan?.requiredAdsCents, plan?.campaignFundsChildcare]).toEqual(
      [null, null, null],
    );
  });

  it('composes beside parts that own other ids', () => {
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['mi_school'],
      trackSets: ['mi_nonpartisan_local'],
      runPlanOfficeTypes: ['school-board'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'MI',
      holidays: federalHolidayCalendar('MI'),
      parts: [miSpecialDistrictsPart, other],
    });
    expect(composed.schedules).toEqual([MI_DISTRICT_CONSERVATION, 'mi_school']);
    expect(composed.trackSets).toEqual([MI_DISTRICT_CONSERVATION, 'mi_nonpartisan_local']);
  });

  it('an id the part does not export is refused', () => {
    const holidays = federalHolidayCalendar('MI');
    const stray = {
      ...DIRECTORS,
      schedule: 'mi_district_unknown',
      trackSet: 'mi_district_unknown',
    };
    expect(() => miSpecialDistrictsPart.contests({ office: stray, year: 2026 }, holidays)).toThrow(
      new RangeError('mi special districts: unknown schedule mi_district_unknown'),
    );
    expect(() =>
      miSpecialDistrictsPart.filingTracks(
        { office: stray, contest: general('2026-11-03') },
        holidays,
      ),
    ).toThrow(new RangeError('mi special districts: unknown track set mi_district_unknown'));
    expect(() =>
      miSpecialDistrictsPart.certificationDate(
        { office: stray, contest: general('2026-11-03') },
        holidays,
      ),
    ).toThrow(new RangeError('mi special districts: unknown schedule mi_district_unknown'));
  });

  it('no computed date in a fixture', () => {
    // D-380: Michigan has no row in data/wave-dates.yaml whose date a fixture could copy, and
    // the computed 2027-04-20 is in no fixture (there is none).
    const text = JSON.stringify(MI_SPECIAL_DISTRICTS_FIXTURES);
    expect(text).not.toContain('2027-04-20');
    expect(text).not.toMatch(/2028-\d\d-\d\d/);
  });
});
