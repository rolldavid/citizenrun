// Maine's special-district part alone (D-951), on the federal holiday list: the empty fixture set
// through the shared checker, and the part's own cases worked by hand from 12 M.R.S. 101.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ME_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/me/special-districts/index.ts';
import { SWCD_SUPERVISORS } from '../../__fixtures__/me/special-districts/offices.ts';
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
  DISTRICT_CONDUCTS,
  DISTRICT_GIVES_NOTICE,
  FIRST_SERVED_YEAR,
  ME_DISTRICT_SWCD,
  ME_DISTRICT_SWCD_PETITION,
  PETITION_SIGNERS,
  SWCD_TYPE,
  meSpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('ME', meSpecialDistrictsPart);

const supervisors: OfficeRef = fixtureOffice('ME', SWCD_SUPERVISORS, 'supervisors');

const SUITE: StateSuiteInput = {
  state: 'ME',
  rules,
  fixtures: ME_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['legislature.maine.gov', 'maine.gov'],
  // The supervisors are nominated by petition and no section read puts a party on their ballot.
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
/** Contests a caller may ask about: the 2026 primary and general dates, which are not the district's. */
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const ASKED: readonly ContestRef[] = [
  { date: '2026-06-09', kind: 'primary', party: null },
  GENERAL_2026,
];

describe('Maine special-district part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // Each district sets its own nomination time and election (12 M.R.S. 101(1)), so no
      // official calendar publishes a date of the family (D-380): no fixture, no case and no
      // declaration, and every check but the cycle check passes on that empty set.
      expect(ME_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: supervisors, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/me/special-districts.yaml names each id.
    expect(meSpecialDistrictsPart.family).toBe('special-districts');
    expect(meSpecialDistrictsPart.schedules).toEqual([ME_DISTRICT_SWCD]);
    expect(meSpecialDistrictsPart.trackSets).toEqual([ME_DISTRICT_SWCD_PETITION]);
    for (const id of [...meSpecialDistrictsPart.schedules, ...meSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^me_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(meSpecialDistrictsPart.schedules);
    expect(rules.trackSets).toEqual(meSpecialDistrictsPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of ASKED) {
        const kinds = rules.filingTracks({ office: supervisors, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // The petition's last day is the district's notice, never a date the part can compute.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: supervisors, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(meSpecialDistrictsPart.runPlanOfficeTypes).toEqual([SWCD_TYPE]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan === null) {
          continue;
        }
        answered += 1;
        assertRunPlanTemplate(plan, 'ME');
        expect(officeTypeId).toBe(SWCD_TYPE);
        expect([null, 'nonpartisan']).toContain(track);
      }
    }
    // The supervisors' plan for the nominating petition and for no track; nothing else.
    expect(answered).toBe(2);
    expect(rules.runPlan(SWCD_TYPE, 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('the supervisors run plan quotes the section', () => {
    const plan = rules.runPlan(SWCD_TYPE, 'nonpartisan', '2026-01-05');
    if (plan === null) {
      throw new Error('the supervisors have no run plan');
    }
    assertRunPlanTemplate(plan, 'ME');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const noteOf = (id: string) => plan.steps.find((s) => s.id === id)?.note?.quote;
    expect(noteOf('collect_signatures')).toBe(PETITION_SIGNERS.quote);
    expect(noteOf('collect_signatures')).toContain('25 or more registered voters');
    expect(noteOf('file_paperwork')).toBe(DISTRICT_CONDUCTS.quote);
    expect(noteOf('confirm_on_ballot')).toBe(DISTRICT_GIVES_NOTICE.quote);
    for (const step of plan.steps) {
      expect(step.offsetDays).toBe(0);
    }
  });

  it('the supervisors have no statewide election date', () => {
    // 12 M.R.S. 101(1): the district conducts the election and gives notice of its time (D-330).
    for (const basis of [DISTRICT_CONDUCTS, DISTRICT_GIVES_NOTICE, PETITION_SIGNERS]) {
      expect(new URL(basis.sourceUrl).hostname).toBe('legislature.maine.gov');
      expect(basis.citation).toBe('12 M.R.S. 101(1)');
    }
    expect(DISTRICT_CONDUCTS.quote).toContain('the election must be conducted by, each district');
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: supervisors, year })).toEqual([]);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'ME', year, holidays: [] });
    expect(() =>
      meSpecialDistrictsPart.contests(
        { office: { ...supervisors, schedule: 'me_primary_general' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('ME special districts: unknown schedule me_primary_general'));
    expect(() =>
      meSpecialDistrictsPart.filingTracks(
        { office: { ...supervisors, trackSet: 'me_party' }, contest: GENERAL_2026 },
        holidays,
      ),
    ).toThrow(new RangeError('ME special districts: unknown track set me_party'));
    expect(() => rules.contests({ office: supervisors, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: supervisors, year: 2101 })).toThrow(RangeError);
  });
});
