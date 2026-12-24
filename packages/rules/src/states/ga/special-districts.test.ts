// Georgia's special-district part alone (D-951), on the federal holiday list: the published 2022,
// 2024 and 2026 dates of the soil and water conservation district supervisors' elections and
// nominating petitions through the shared checker, and the part's own cases worked by hand from the
// Commission's rules and the qualifying arithmetic.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  GA_SPECIAL_DISTRICTS_FIXTURES,
  GA_SPECIAL_DISTRICTS_STATE_FIXTURES,
} from '../../__fixtures__/ga/special-districts/index.ts';
import { FLINT_RIVER_DECATUR } from '../../__fixtures__/ga/special-districts/offices.ts';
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
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  GA_DISTRICT_SWCD,
  GA_DISTRICT_SWCD_PETITION,
  NOON,
  PETITION_DUE,
  SIGNATURES,
  SUPERINTENDENT,
  SWCD_TYPE,
  gaSpecialDistrictsPart,
} from './special-districts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('GA', gaSpecialDistrictsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_district_swcd_petition.nonpartisan',
    trackSet: GA_DISTRICT_SWCD_PETITION,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petition is due at noon on the Friday that closes the general primary qualifying week, 74 days before the primary, which is held on the Tuesday of the twenty-fourth week before the November election (November 2 to 8), so the Friday is a day from March 5 to 11, on which no federal or Georgia state holiday falls; the 2022, 2024 and 2026 publications print it on March 11, 8 and 6.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'GA',
  rules,
  fixtures: GA_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['gaswcc.georgia.gov', 'decaturcountyga.gov'],
  // The supervisors are elected as in any other nonpartisan election (600-9-1-.04(2)(c)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const SUPERVISOR: OfficeRef = fixtureOffice('GA', FLINT_RIVER_DECATUR, 'hand');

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
const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('GA special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(GA_SPECIAL_DISTRICTS_STATE_FIXTURES).toEqual([]);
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
    const ids = [...gaSpecialDistrictsPart.schedules, ...gaSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([GA_DISTRICT_SWCD, GA_DISTRICT_SWCD_PETITION]);
    for (const id of ids) {
      expect(id.startsWith('ga_district_'), id).toBe(true);
    }
    expect(gaSpecialDistrictsPart.family).toBe('special-districts');
  });

  it('one track of each kind', () => {
    for (const fixture of GA_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureContest of fixture.contests) {
        const office = fixtureOffice('GA', fixtureContest.office, fixtureContest.id);
        for (const contest of rules.contests({ office, year: fixtureContest.year })) {
          const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
          expect(kinds, fixtureContest.id).toEqual(['nonpartisan']);
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(gaSpecialDistrictsPart.runPlanOfficeTypes).toEqual([SWCD_TYPE]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        if (plan === null) {
          continue;
        }
        answered += 1;
        assertRunPlanTemplate(plan, 'GA');
        expect(officeTypeId).toBe(SWCD_TYPE);
        expect([null, 'nonpartisan']).toContain(track);
      }
    }
    expect(answered).toBe(2);
    expect(rules.runPlan(SWCD_TYPE, 'nonpartisan', '2021-12-31')).toBeNull();
    const plan = rules.runPlan(SWCD_TYPE, 'nonpartisan', '2026-01-05');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ]);
    const noteOf = (id: string) => plan?.steps.find((s) => s.id === id)?.note?.quote;
    expect(noteOf('collect_signatures')).toBe(SIGNATURES.quote);
    expect(noteOf('file_paperwork')).toBe(SUPERINTENDENT.quote);
  });

  it('supervisors are elected with the November election of each even year', async () => {
    await eachZone(() => {
      // 600-9-1-.04(2)(a)(ii): the Tuesday after the first Monday in November of each even year.
      const want: Record<number, string | null> = {
        2022: '2022-11-08',
        2023: null,
        2024: '2024-11-05',
        2025: null,
        2026: '2026-11-03',
        2027: null,
        2028: '2028-11-07',
        2030: '2030-11-05',
      };
      for (const [year, date] of Object.entries(want)) {
        const got = rules.contests({ office: SUPERVISOR, year: Number(year) });
        expect(
          got.map((c) => [c.date, c.kind, c.party, c.electsOutright]),
          year,
        ).toEqual(date === null ? [] : [[date, 'general', null, false]]);
      }
      // Before the served years the part gives nothing.
      expect(rules.contests({ office: SUPERVISOR, year: 2020 })).toEqual([]);
    });
  });

  it('the petition is due at noon when the general qualifying week closes', () => {
    // Worked by hand: the primary is 24 weeks before the November election and the qualifying
    // week closes on its Friday, 74 days before the primary.
    const cases: readonly [string, string][] = [
      ['2028-11-07', '2028-03-10'], // primary 2028-05-23
      ['2030-11-05', '2030-03-08'], // primary 2030-05-21
      ['2032-11-02', '2032-03-05'], // primary 2032-05-18
    ];
    for (const [election, due] of cases) {
      const [track] = rules.filingTracks({ office: SUPERVISOR, contest: general(election) });
      expect(track?.track).toBe('nonpartisan');
      expect(track?.closesOn.value).toBe(due);
      expect(track?.petitionDue?.value).toBe(due);
      expect(track?.closesOn.citation).toEqual(PETITION_DUE);
      expect(track?.closesTime?.value).toBe('12:00');
      expect(track?.closesTime?.citation).toEqual(NOON);
      expect(track?.opensOn).toBeNull();
      expect(track?.fee?.value).toEqual({ kind: 'none' });
      expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
      expect(track?.whereToFile?.value).toBe('the county election superintendent');
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of GA_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('GA', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office, contest: fixtureCase.contest })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote).toContain('12:00 noon');
          }
        }
      }
    }
  });

  it('a contest that is not the even-year November election takes no filing', () => {
    for (const contest of [
      general('2026-05-19'),
      { date: '2026-12-01', kind: 'general_runoff', party: null } as const,
      { date: '2026-05-19', kind: 'primary', party: 'DEM' } as const,
    ]) {
      expect(rules.filingTracks({ office: SUPERVISOR, contest })).toEqual([]);
    }
    expect(
      rules.certificationDate({ office: SUPERVISOR, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('an id the part does not export is refused', () => {
    const holidays = (year: number) => ({ state: 'GA', year, holidays: [] });
    expect(() =>
      gaSpecialDistrictsPart.contests(
        { office: { ...SUPERVISOR, schedule: 'ga_district_unknown' }, year: 2026 },
        holidays,
      ),
    ).toThrow(new RangeError('ga special districts: unknown schedule ga_district_unknown'));
    expect(() =>
      gaSpecialDistrictsPart.filingTracks(
        {
          office: { ...SUPERVISOR, trackSet: 'ga_district_unknown' },
          contest: general('2026-11-03'),
        },
        holidays,
      ),
    ).toThrow(new RangeError('ga special districts: unknown track set ga_district_unknown'));
  });
});
