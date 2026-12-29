// Alabama's special-district part alone (D-950), on the federal holiday list. The one elected board
// is a Shelby County fire district's five trustees (45-58-140.09). No election authority's calendar
// of the district's elections was found, so the family holds no fixture; the contest and the
// notice-of-candidacy deadline are checked here against dates worked by hand from the section.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AL_SPECIAL_DISTRICTS_FIXTURES,
  AL_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/al/special-districts/index.ts';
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
  AL_DISTRICT_FIRE_TYPE,
  AL_DISTRICT_SHELBY_FIRE,
  alSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('AL', alSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'AL',
  rules,
  fixtures: AL_SPECIAL_DISTRICTS_FIXTURES,
  // No fixture exercises a (track set, track) pair, so none is declared.
  declaredRules: [],
  officialHosts: ['sos.alabama.gov', 'alison.legislature.state.al.us'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

/** The office types of the special-district family (README "Family packages"). */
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

const SECTION = 'https://alison.legislature.state.al.us/code-of-alabama?section=45-58-140.09';

function trustees(
  schedule = AL_DISTRICT_SHELBY_FIRE,
  trackSet = AL_DISTRICT_SHELBY_FIRE,
): OfficeRef {
  return fixtureOffice(
    'AL',
    {
      templateKey: 'shelby-county-fire-district-trustees',
      officeTypeId: AL_DISTRICT_FIRE_TYPE,
      jurisdictionKind: 'special_district',
      schedule,
      trackSet,
      termYears: 4,
      staggerGroup: null,
      countyGeoid: '01117',
      partisan: null,
      payAnnualCents: 0,
      population: null,
    },
    'hand',
  );
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('AL special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(AL_SPECIAL_DISTRICTS_FIXTURES).toEqual([]);
    expect(AL_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
    // The 2024 and 2026 calendars are the state test's to hold: no calendar of this family's
    // elections was found, so the presence check reports both years here.
    expect(checkCyclesPresent(suite).map((p) => p.detail)).toEqual([
      'no fixture holds a contest or case dated in 2024',
      'no fixture holds a contest or case dated in 2026',
    ]);
  });

  it('ids carry the family prefix', () => {
    const ids = [...alSpecialDistrictsPart.schedules, ...alSpecialDistrictsPart.trackSets];
    expect(ids).toEqual(['al_district_shelby_fire', 'al_district_shelby_fire']);
    for (const id of ids) {
      expect(id.startsWith('al_district_'), id).toBe(true);
    }
    expect(alSpecialDistrictsPart.family).toBe('special-districts');
    expect(alSpecialDistrictsPart.runPlanOfficeTypes).toEqual(['fire-district-board']);
  });

  it('the trustees are elected on the second Tuesday of September of every even year', () => {
    // Worked by hand: 1 September 2024 is a Sunday, so the Tuesdays are the 3rd and the 10th;
    // 1 September 2026 is a Tuesday (the 1st and the 8th); 1 September 2028 is a Friday (the 5th
    // and the 12th). Odd years have no election.
    const office = trustees();
    const expected: Record<number, string | null> = {
      2024: '2024-09-10',
      2025: null,
      2026: '2026-09-08',
      2027: null,
      2028: '2028-09-12',
    };
    for (const [year, date] of Object.entries(expected)) {
      const out = rules.contests({ office, year: Number(year) });
      expect(
        out.map((c) => [c.date, c.kind, c.party, c.electsOutright]),
        year,
      ).toEqual(date === null ? [] : [[date, 'general', null, false]]);
    }
    const [contest] = rules.contests({ office, year: 2026 });
    expect(contest?.dateCitation.citation).toBe('Ala. Code § 45-58-140.09(a)');
    expect(contest?.dateCitation.sourceUrl).toBe(SECTION);
    expect(contest?.dateCitation.quote).toContain(
      'on the second Tuesday of September of every even year',
    );
  });

  it('no election before the section took its present form', () => {
    expect(rules.contests({ office: trustees(), year: 1998 })).toEqual([]);
    expect(rules.contests({ office: trustees(), year: 2000 }).map((c) => c.date)).toEqual([
      '2000-09-12',
    ]);
  });

  it('a candidate files a notice of candidacy with the judge of probate by July 15', () => {
    const office = trustees();
    const tracks = rules.filingTracks({ office, contest: general('2026-09-08') });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    const [track] = tracks;
    expect(track?.closesOn.value).toBe('2026-07-15');
    expect(track?.closesOn.citation.citation).toBe('Ala. Code § 45-58-140.09(b)');
    expect(track?.closesOn.citation.quote).toContain('on or before July 15 preceding the election');
    expect(track?.whereToFile?.value).toBe('the judge of probate');
    // July 15, 2028 is a Saturday: no section read moves it.
    expect(rules.filingTracks({ office, contest: general('2028-09-12') })[0]?.closesOn.value).toBe(
      '2028-07-15',
    );
  });

  it('no fee or petition is required, and no closing hour without a source', () => {
    const [track] = rules.filingTracks({ office: trustees(), contest: general('2024-09-10') });
    expect(track?.closesTime).toBeNull();
    expect(track?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.petitionDue).toBeNull();
    expect(track?.withdrawalDeadline).toBeNull();
  });

  it('a date that is not the district election has no track', () => {
    const office = trustees();
    expect(rules.filingTracks({ office, contest: general('2026-11-03') })).toEqual([]);
    expect(
      rules.filingTracks({ office, contest: { date: '2026-09-08', kind: 'primary', party: null } }),
    ).toEqual([]);
    const cert = rules.certificationDate({ office, contest: general('2026-09-08') });
    expect(cert?.value).toBe('2026-10-01');
    expect(cert?.citation.citation).toBe('Ala. Code § 45-58-140.09(a)');
    expect(rules.certificationDate({ office, contest: general('2026-11-03') })?.value).toBe(
      '2027-10-01',
    );
  });

  it('one track of each kind', () => {
    const office = trustees();
    for (const year of [2024, 2026, 2028, 2030]) {
      for (const contest of rules.contests({ office, year })) {
        const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
        expect(new Set(kinds).size, String(year)).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    const tracks: readonly (TrackKind | null)[] = [null, 'nonpartisan'];
    for (const officeTypeId of alSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-05');
        expect(template, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (template !== null) {
          assertRunPlanTemplate(template, 'AL');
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
    }
    // No other track and no other type of the family has a run plan of this part.
    for (const track of ['party_primary', 'independent', 'write_in'] as const) {
      expect(rules.runPlan(AL_DISTRICT_FIRE_TYPE, track, '2026-01-05')).toBeNull();
    }
    for (const officeTypeId of FAMILY_TYPES.filter((t) => t !== AL_DISTRICT_FIRE_TYPE)) {
      expect(alSpecialDistrictsPart.runPlan(officeTypeId, 'nonpartisan', '2026-01-05')).toBeNull();
    }
  });

  it('an id the part does not export is refused', () => {
    const calendar = () => ({ state: 'AL', year: 2026, holidays: [] });
    const office = trustees('al_district_unknown', 'al_district_unknown');
    expect(() => alSpecialDistrictsPart.contests({ office, year: 2026 }, calendar)).toThrow(
      RangeError,
    );
    expect(() =>
      alSpecialDistrictsPart.filingTracks({ office, contest: general('2026-09-08') }, calendar),
    ).toThrow(RangeError);
  });
});
