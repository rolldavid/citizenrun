// Delaware's special-districts part alone (D-951), on the federal holiday list: the empty fixture
// set through the shared checker, and the part's own cases. The fragment elects one office, a park
// district's commissioners, whose election no authority publishes a dated notice of, so the
// schedule gives no contest; the petition track and the run plan follow 9 Del. C. §§ 718 and 740.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DE_SPECIAL_DISTRICTS_DECLARED_RULES,
  DE_SPECIAL_DISTRICTS_FIXTURES,
  DE_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/de/special-districts/index.ts';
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
  DE_DISTRICT_PARK,
  DE_DISTRICT_PARK_TRACKS,
  deSpecialDistrictsPart,
  parkElectionDay,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('DE', deSpecialDistrictsPart);

const SUITE: StateSuiteInput = {
  state: 'DE',
  rules,
  fixtures: DE_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules: DE_SPECIAL_DISTRICTS_DECLARED_RULES,
  officialHosts: ['elections.delaware.gov', 'delcode.delaware.gov'],
  // The park commissioners are nonpartisan; the fragment elects no partisan office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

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

const PARK: OfficeRef = {
  state: 'DE',
  templateKey: 'park-district-commissioners',
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  countyGeoid: '10003',
  partisan: false,
  schedule: DE_DISTRICT_PARK,
  trackSet: DE_DISTRICT_PARK_TRACKS,
  staggerGroup: null,
  termYears: 6,
  payAnnualCents: 0,
  population: null,
  derivedCycle: null,
};

/** An office as another family's id would reach the part. */
const STRAY: OfficeRef = {
  ...PARK,
  templateKey: 'stray',
  schedule: 'de_muni_charter',
  trackSet: 'de_muni_wilmington',
};

const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

describe('Delaware special-districts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No authority publishes a dated notice of a park district's election (9 Del. C. § 720:
      // the park board conducts it), so no fixture, no case and no declaration (D-380), and every
      // check but the cycle check passes on that empty set.
      expect(DE_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
      expect(DE_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
      expect(DE_SPECIAL_DISTRICTS_DECLARED_RULES).toEqual([]);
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
      // The cycle check asks for a 2024 and a 2026 date that no published notice gives this family.
      expect(checkCyclesPresent(SUITE).map((p) => p.detail)).toEqual([
        'no fixture holds a contest or case dated in 2024',
        'no fixture holds a contest or case dated in 2026',
      ]);
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/de/special-districts.yaml names each.
    expect(deSpecialDistrictsPart.family).toBe('special-districts');
    expect(deSpecialDistrictsPart.schedules).toEqual(['de_district_park']);
    expect(deSpecialDistrictsPart.trackSets).toEqual(['de_district_park']);
    for (const id of [...deSpecialDistrictsPart.schedules, ...deSpecialDistrictsPart.trackSets]) {
      expect(id).toMatch(/^de_district_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual(['de_district_park']);
    expect(rules.trackSets).toEqual(['de_district_park']);
  });

  it('a park district election with no published notice has no contest', async () => {
    await eachZone(() => {
      for (let year = 2020; year <= 2032; year += 1) {
        expect(rules.contests({ office: PARK, year }), String(year)).toEqual([]);
      }
    });
  });

  it('the first Tuesday in November of an even year', () => {
    // Worked by hand: 1 November 2022 and 3 November 2026 are Tuesdays; in 2024 the first Tuesday
    // is 5 November. An odd year has no park election (§ 719(b)).
    expect(parkElectionDay(2022)).toBe('2022-11-01');
    expect(parkElectionDay(2024)).toBe('2024-11-05');
    expect(parkElectionDay(2026)).toBe('2026-11-03');
    expect(parkElectionDay(2025)).toBeNull();
  });

  it('the petition track follows section 718', async () => {
    await eachZone(() => {
      // For the 3 November 2026 election: petitions from 4 September (60 days before) to
      // 4 October (30 days before), withdrawal by the same last day, no hour, no fee in the text.
      const tracks = rules.filingTracks({ office: PARK, contest: general('2026-11-03') });
      expect(tracks).toHaveLength(1);
      const [track] = tracks;
      expect(track?.track).toBe('nonpartisan');
      expect(track?.opensOn?.value).toBe('2026-09-04');
      expect(track?.closesOn.value).toBe('2026-10-04');
      expect(track?.closesTime).toBeNull();
      expect(track?.petitionDue?.value).toBe('2026-10-04');
      expect(track?.withdrawalDeadline?.value).toBe('2026-10-04');
      expect(track?.fee?.value).toEqual({ kind: 'none' });
      expect(track?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_same_office',
      });
      expect(track?.signatures?.citation.quote).toContain('but in no case by less than 25');
      expect(track?.whereToFile?.value).toBe('the secretary of the park district');
      expect(track?.closesOn.citation.citation).toBe('9 Del. C. § 718(a)');
      // Not a park election: an odd year, another day of the month, a primary.
      expect(rules.filingTracks({ office: PARK, contest: general('2025-11-04') })).toEqual([]);
      expect(rules.filingTracks({ office: PARK, contest: general('2022-11-08') })).toEqual([]);
      expect(
        rules.filingTracks({
          office: PARK,
          contest: { date: '2026-09-15', kind: 'primary', party: 'democratic' },
        }),
      ).toEqual([]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of DE_SPECIAL_DISTRICTS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = rules
            .filingTracks({
              office: fixtureOffice('DE', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
      for (const date of ['2022-11-01', '2024-11-05', '2026-11-03']) {
        const kinds = rules
          .filingTracks({ office: PARK, contest: general(date) })
          .map((t) => t.track);
        expect(kinds).toEqual(['nonpartisan']);
      }
      // Composed, an id the part does not own answers nothing.
      expect(rules.filingTracks({ office: STRAY, contest: general('2026-11-03') })).toEqual([]);
      expect(rules.contests({ office: STRAY, year: 2026 })).toEqual([]);
    });
  });

  it('run plans pass the shared check', () => {
    expect(deSpecialDistrictsPart.runPlanOfficeTypes).toEqual(['special-district-other']);
    const answered: string[] = [];
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan !== null) {
          answered.push(`${officeTypeId}:${String(track)}`);
          assertRunPlanTemplate(plan, 'DE');
        }
      }
    }
    expect(answered).toEqual(['special-district-other:nonpartisan', 'special-district-other:null']);
    const plan = rules.runPlan('special-district-other', 'nonpartisan', '2026-01-05');
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(plan?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      '9 Del. C. § 718(a)',
    );
    // Before the section's text applies, no plan.
    expect(rules.runPlan('special-district-other', 'nonpartisan', '1959-05-19')).toBeNull();
  });

  it('no certification date and no closing hour without a source', async () => {
    await eachZone(() => {
      expect(rules.certificationDate({ office: PARK, contest: general('2026-11-03') })).toBeNull();
      for (const date of ['2022-11-01', '2024-11-05', '2026-11-03']) {
        for (const track of rules.filingTracks({ office: PARK, contest: general(date) })) {
          expect(track.closesTime).toBeNull();
        }
      }
    });
  });

  it('composes beside parts that own other ids', () => {
    const other: StateRulesPart = {
      family: 'other',
      schedules: ['de_muni_charter'],
      trackSets: ['de_muni_wilmington'],
      runPlanOfficeTypes: ['mayor'],
      contests: () => [],
      filingTracks: () => [],
      certificationDate: () => null,
      runPlan: () => null,
    };
    const composed = composeStateRules({
      state: 'DE',
      holidays: federalHolidayCalendar('DE'),
      parts: [deSpecialDistrictsPart, other],
    });
    expect(composed.schedules).toEqual(['de_district_park', 'de_muni_charter']);
    expect(composed.trackSets).toEqual(['de_district_park', 'de_muni_wilmington']);
  });

  it('an id that reaches the part and is not its own throws', () => {
    const holidays = federalHolidayCalendar('DE');
    expect(() => deSpecialDistrictsPart.contests({ office: STRAY, year: 2026 }, holidays)).toThrow(
      new RangeError('DE special districts: unknown schedule de_muni_charter'),
    );
    expect(() =>
      deSpecialDistrictsPart.filingTracks(
        { office: STRAY, contest: general('2026-11-03') },
        holidays,
      ),
    ).toThrow(new RangeError('DE special districts: unknown track set de_muni_wilmington'));
    expect(() =>
      deSpecialDistrictsPart.certificationDate(
        { office: STRAY, contest: general('2026-11-03') },
        holidays,
      ),
    ).toThrow(new RangeError('DE special districts: unknown schedule de_muni_charter'));
  });
});
