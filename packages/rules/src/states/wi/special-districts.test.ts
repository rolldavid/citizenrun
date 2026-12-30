// Wisconsin's special-district part alone (D-951), on the federal holiday list: the empty fixture
// set through the shared checker, and the part's own cases worked by hand from Wis. Stat. 33.28
// and 33.30.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  WI_SPECIAL_DISTRICTS_FIXTURES,
  WI_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/wi/special-districts/index.ts';
import { LAKE_COMMISSIONERS } from '../../__fixtures__/wi/special-districts/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ELECTED_AT_MEETING,
  ELECTED_BY_MEETING,
  FIRST_SERVED_YEAR,
  LAKE_COMMISSIONERS_TYPE,
  MEETING_WINDOW,
  WI_DISTRICT_ANNUAL_MEETING,
  WI_DISTRICT_NO_PAPERS,
  WI_DISTRICT_SANITARY_PAPERS,
  WI_DISTRICT_SANITARY_SPRING,
  wiSpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('WI', wiSpecialDistrictsPart);

const commissioners: OfficeRef = fixtureOffice('WI', LAKE_COMMISSIONERS, 'commissioners');

const SUITE: StateSuiteInput = {
  state: 'WI',
  rules,
  fixtures: WI_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['docs.legis.wisconsin.gov', 'elections.wi.gov'],
  // The commissioners are elected by secret ballot at a meeting with no party on the ballot read.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];
const FAMILY_TYPES = [
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
];
const SERVED_YEARS = Array.from(
  { length: 2032 - FIRST_SERVED_YEAR + 1 },
  (_, i) => FIRST_SERVED_YEAR + i,
);
/** Contests a caller may ask about: Wisconsin's 2026 spring and November dates, not the meeting's. */
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const ASKED: readonly ContestRef[] = [
  { date: '2026-04-07', kind: 'general', party: null },
  { date: '2026-08-11', kind: 'primary', party: null },
  GENERAL_2026,
];

describe('Wisconsin special-district part', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(WI_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      // Each district schedules its own annual meeting (33.30(1)), so no official calendar
      // publishes a date of the family (D-380): no fixture, no case and no declaration, and every
      // check but the cycle check passes on that empty set.
      expect(WI_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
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
      // What the empty set stands for: the part gives no contest in any year it serves.
      for (const year of SERVED_YEARS) {
        expect(rules.contests({ office: commissioners, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/wi/special-districts.yaml names each id.
    expect(wiSpecialDistrictsPart.family).toBe('special-districts');
    expect(wiSpecialDistrictsPart.schedules).toEqual([
      WI_DISTRICT_ANNUAL_MEETING,
      WI_DISTRICT_SANITARY_SPRING,
    ]);
    expect(wiSpecialDistrictsPart.trackSets).toEqual([
      WI_DISTRICT_NO_PAPERS,
      WI_DISTRICT_SANITARY_PAPERS,
    ]);
    for (const id of [...wiSpecialDistrictsPart.schedules, ...wiSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^wi_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(wiSpecialDistrictsPart.schedules);
    expect(rules.trackSets).toEqual(wiSpecialDistrictsPart.trackSets);
  });

  it('elected town sanitary districts elect at the April spring election with Jan 5 papers deadline', () => {
    const sanitary: OfficeRef = {
      ...commissioners,
      schedule: WI_DISTRICT_SANITARY_SPRING,
      trackSet: WI_DISTRICT_SANITARY_PAPERS,
    };
    const [spring2027] = rules.contests({ office: sanitary, year: 2027 });
    expect(spring2027?.date).toBe('2027-04-06');
    expect(spring2027?.kind).toBe('general');
    const [track] = rules.filingTracks({
      office: sanitary,
      contest: { date: '2027-04-06', kind: 'general', party: null },
    });
    expect(track?.track).toBe('nonpartisan');
    expect(track?.closesOn.value).toBe('2027-01-05');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.petitionOpens?.value).toBe('2026-12-01');
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of ASKED) {
        const kinds = rules.filingTracks({ office: commissioners, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // Ballots go to those at the meeting; no paper is filed, so no track exists.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: commissioners, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(wiSpecialDistrictsPart.runPlanOfficeTypes).toEqual([LAKE_COMMISSIONERS_TYPE]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan === null) {
          continue;
        }
        answered += 1;
        assertRunPlanTemplate(plan, 'WI');
        expect(officeTypeId).toBe(LAKE_COMMISSIONERS_TYPE);
        expect([null, 'nonpartisan']).toContain(track);
      }
    }
    // Lake districts take no track; elected town sanitary districts take the nonpartisan track.
    expect(answered).toBe(2);
    expect(rules.runPlan(LAKE_COMMISSIONERS_TYPE, null, '2021-12-31')).toBeNull();
  });

  it('the commissioners run plan keeps the generic steps', () => {
    const plan = rules.runPlan(LAKE_COMMISSIONERS_TYPE, null, '2026-06-01');
    if (plan === null) {
      throw new Error('the commissioners have no run plan');
    }
    assertRunPlanTemplate(plan, 'WI');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    for (const step of plan.steps) {
      expect(step.offsetDays).toBe(0);
      // The office type is also the unclassified districts' placeholder: no chapter 33 note.
      expect(step.note).toBeNull();
    }
  });

  it('the commissioners have no statewide election date', () => {
    // 33.30(1): each district schedules its annual meeting, within a window its own previous
    // meeting may set aside, and 33.30(3)(a) elects the commissioners there (D-330).
    for (const basis of [ELECTED_BY_MEETING, MEETING_WINDOW, ELECTED_AT_MEETING]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('docs.legis.wisconsin.gov');
      expect(basis.citation).toMatch(/^Wis\. Stat\. 33\.(28|30)\(/);
    }
    expect(MEETING_WINDOW.quote).toContain('between May 22 and September 8');
    expect(MEETING_WINDOW.quote).toContain('by majority vote of the previous annual meeting');
    expect(ELECTED_BY_MEETING.quote).toContain('qualified electors and property owners');
    expect(ELECTED_AT_MEETING.quote).toContain('Elect by secret ballot');
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: commissioners, year })).toEqual([]);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'WI', year, holidays: [] });
    expect(() =>
      wiSpecialDistrictsPart.contests(
        { office: { ...commissioners, schedule: 'wi_spring' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('WI special districts: unknown schedule wi_spring'));
    expect(() =>
      wiSpecialDistrictsPart.filingTracks(
        { office: { ...commissioners, trackSet: 'wi_partisan' }, contest: GENERAL_2026 },
        holidays,
      ),
    ).toThrow(new RangeError('WI special districts: unknown track set wi_partisan'));
    expect(() => rules.contests({ office: commissioners, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: commissioners, year: 2101 })).toThrow(RangeError);
  });
});
