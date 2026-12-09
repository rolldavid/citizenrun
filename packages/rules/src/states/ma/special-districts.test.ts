// Massachusetts's special-district part alone (D-951), on the federal holiday list: the empty
// fixture set through the shared checker, and the part's own cases worked by hand from M.G.L.
// c. 121B, § 5, c. 39, § 9 and c. 53, §§ 6 and 10.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MA_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/ma/special-districts/index.ts';
import { TOWN_HOUSING_AUTHORITY_MEMBERS } from '../../__fixtures__/ma/special-districts/offices.ts';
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
  FIRST_SERVED_YEAR,
  MA_DISTRICT_TOWN_ELECTION,
  MA_DISTRICT_TOWN_NOMINATION,
  MEMBERS_TYPE,
  RESIDENTS_ONLY,
  TOWN_ELECTS,
  TOWN_FILING_DAY,
  TOWN_SETS_THE_DATE,
  TOWN_SIGNATURES,
  maSpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MA', maSpecialDistrictsPart);

const members: OfficeRef = fixtureOffice('MA', TOWN_HOUSING_AUTHORITY_MEMBERS, 'members');

const SUITE: StateSuiteInput = {
  state: 'MA',
  rules,
  fixtures: MA_SPECIAL_DISTRICTS_FIXTURES,
  // No rule of the part gives a track, so no (track set, track) pair is exercised.
  declaredRules: [],
  officialHosts: ['malegislature.gov', 'sec.state.ma.us'],
  // The members are nominated by nomination papers at a town election; no section read puts a
  // party on their ballot.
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
/** Contests a caller may ask about: the 2026 state primary and election, which are not the town's. */
const ELECTION_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const ASKED: readonly ContestRef[] = [
  { date: '2026-09-01', kind: 'primary', party: null },
  ELECTION_2026,
];
const MA_HOST = 'malegislature.gov';

describe('Massachusetts special-district part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // Each town holds its annual election on a day it sets (M.G.L. c. 39, § 9), so no official
      // calendar publishes a statewide date of the family (D-380): no fixture, no case and no
      // declaration, and every check but the cycle check passes on that empty set.
      expect(MA_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: members, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/ma/special-districts.yaml names each id.
    expect(maSpecialDistrictsPart.family).toBe('special-districts');
    expect(maSpecialDistrictsPart.schedules).toEqual([MA_DISTRICT_TOWN_ELECTION]);
    expect(maSpecialDistrictsPart.trackSets).toEqual([MA_DISTRICT_TOWN_NOMINATION]);
    for (const id of [...maSpecialDistrictsPart.schedules, ...maSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^ma_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(maSpecialDistrictsPart.schedules);
    expect(rules.trackSets).toEqual(maSpecialDistrictsPart.trackSets);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const contest of ASKED) {
        const kinds = rules.filingTracks({ office: members, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        // The filing day is counted back from the town's own election day, never a date the part
        // can compute from the state's calendar.
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: members, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(maSpecialDistrictsPart.runPlanOfficeTypes).toEqual([MEMBERS_TYPE]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan === null) {
          continue;
        }
        answered += 1;
        assertRunPlanTemplate(plan, 'MA');
        expect(officeTypeId).toBe(MEMBERS_TYPE);
        expect(track).toBe('nonpartisan');
      }
    }
    // The members' plan for their nomination papers; nothing else. With no track (a placeholder
    // office of the same type) the generic template applies.
    expect(answered).toBe(1);
    expect(rules.runPlan(MEMBERS_TYPE, null, '2026-01-05')).toBeNull();
    expect(rules.runPlan(MEMBERS_TYPE, 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('the members run plan quotes the sections', () => {
    const plan = rules.runPlan(MEMBERS_TYPE, 'nonpartisan', '2026-01-05');
    if (plan === null) {
      throw new Error('the members have no run plan');
    }
    assertRunPlanTemplate(plan, 'MA');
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
    expect(noteOf('check_eligibility')).toBe(RESIDENTS_ONLY.quote);
    expect(noteOf('collect_signatures')).toBe(TOWN_SIGNATURES.quote);
    expect(noteOf('collect_signatures')).toContain('no more than fifty signatures');
    expect(noteOf('file_paperwork')).toBe(TOWN_FILING_DAY.quote);
    expect(noteOf('file_paperwork')).toContain(
      'thirty-fifth day preceding the date of the election',
    );
    for (const step of plan.steps) {
      expect(step.offsetDays).toBe(0);
    }
  });

  it('town annual elections are left to the town', () => {
    // M.G.L. c. 39, § 9: each town holds its annual meeting in February to June on its own day
    // (D-330), and c. 121B, § 5 has the town elect the members.
    for (const basis of [
      TOWN_ELECTS,
      RESIDENTS_ONLY,
      TOWN_SETS_THE_DATE,
      TOWN_SIGNATURES,
      TOWN_FILING_DAY,
    ]) {
      expect(new URL(basis.sourceUrl).hostname).toBe(MA_HOST);
    }
    expect(TOWN_ELECTS.quote).toContain('3 members shall be elected by the town');
    expect(TOWN_SETS_THE_DATE.quote).toContain('February, March, April, May or June');
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: members, year })).toEqual([]);
    }
  });

  it('an unknown id or an unserved year throws', () => {
    const holidays = (year: number) => ({ state: 'MA', year, holidays: [] });
    expect(() =>
      maSpecialDistrictsPart.contests(
        { office: { ...members, schedule: 'ma_state_election' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('MA special districts: unknown schedule ma_state_election'));
    expect(() =>
      maSpecialDistrictsPart.filingTracks(
        { office: { ...members, trackSet: 'ma_party_nomination' }, contest: ELECTION_2026 },
        holidays,
      ),
    ).toThrow(new RangeError('MA special districts: unknown track set ma_party_nomination'));
    expect(() => rules.contests({ office: members, year: FIRST_SERVED_YEAR - 1 })).toThrow(
      RangeError,
    );
    expect(() => rules.contests({ office: members, year: 2101 })).toThrow(RangeError);
  });
});
