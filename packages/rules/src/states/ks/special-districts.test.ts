// Kansas's special-district part alone (D-951): its fixtures through the shared checker with the
// federal holidays (the family gives none of the state's), and its own cases worked by hand from
// K.S.A. 2-1907, 17-1333, 19-3505, 19-3507 and 25-21a03 and the Johnson County Election Office's
// publications.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  KS_SPECIAL_DISTRICTS_DECLARED_RULES,
  KS_SPECIAL_DISTRICTS_FIXTURES,
  KS_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/ks/special-districts/index.ts';
import {
  CEMETERY_DIRECTORS,
  CONSERVATION_SUPERVISORS,
  WATER_ONE_BOARD,
} from '../../__fixtures__/ks/special-districts/offices.ts';
import { MONDAY, SUNDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  KS_DISTRICT_CEMETERY_MEETING,
  KS_DISTRICT_CLEARWATER_CEMETERY,
  KS_DISTRICT_CONSERVATION_MEETING,
  KS_DISTRICT_MEETING,
  KS_DISTRICT_WATER_ONE,
  ksSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('KS', ksSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'KS',
  rules,
  fixtures: KS_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules: KS_SPECIAL_DISTRICTS_DECLARED_RULES,
  officialHosts: ['ksrevisor.gov', 'jocoelection.org', 'sos.ks.gov'],
  // The water district board is elected on a nonpartisan ballot; the meetings name no party.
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

const TRACK_KINDS: readonly (TrackKind | null)[] = [
  null,
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

const waterOne = (): OfficeRef => fixtureOffice('KS', WATER_ONE_BOARD, 'water-one');
const conservation = (): OfficeRef => fixtureOffice('KS', CONSERVATION_SUPERVISORS, 'conservation');
const cemetery = (): OfficeRef => fixtureOffice('KS', CEMETERY_DIRECTORS, 'cemetery');

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('KS special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(KS_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...checkCyclesPresent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
    // One declaration per (track set, track) pair the fixtures exercise.
    expect(KS_SPECIAL_DISTRICTS_DECLARED_RULES.map((r) => r.id)).toEqual([
      'ks.ks_district_water_one.nonpartisan',
    ]);
  });

  // That each id is named by an entry of data/templates/ks/special-districts.yaml is asserted in
  // pipeline/stages/pilots/ks.special-districts.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(ksSpecialDistrictsPart.family).toBe('special-districts');
    expect(ksSpecialDistrictsPart.schedules).toEqual([
      KS_DISTRICT_WATER_ONE,
      KS_DISTRICT_CONSERVATION_MEETING,
      KS_DISTRICT_CEMETERY_MEETING,
      KS_DISTRICT_CLEARWATER_CEMETERY,
    ]);
    expect(ksSpecialDistrictsPart.trackSets).toEqual([KS_DISTRICT_WATER_ONE, KS_DISTRICT_MEETING]);
    for (const id of [...ksSpecialDistrictsPart.schedules, ...ksSpecialDistrictsPart.trackSets]) {
      expect(id.startsWith('ks_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of KS_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('KS', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
    for (const year of [2025, 2026, 2027, 2028, 2029]) {
      for (const office of [waterOne(), conservation(), cemetery()]) {
        for (const contest of rules.contests({ office, year })) {
          const kinds = tracks(office, contest).map((t) => t.track);
          expect(new Set(kinds).size, `${office.schedule} ${String(year)}`).toBe(kinds.length);
        }
      }
    }
  });

  it('the water district board is elected in November of odd-numbered years', () => {
    // The Tuesday following the first Monday in November: 2025 November 4, 2027 November 2,
    // 2029 November 6; none in even years and none before the first fall election, 2017.
    const dates = (year: number) =>
      rules
        .contests({ office: waterOne(), year })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
    expect(dates(2015)).toEqual([]);
    expect(dates(2017)).toEqual([['2017-11-07', 'general', null, false]]);
    expect(dates(2025)).toEqual([['2025-11-04', 'general', null, false]]);
    expect(dates(2026)).toEqual([]);
    expect(dates(2027)).toEqual([['2027-11-02', 'general', null, false]]);
    expect(dates(2028)).toEqual([]);
    expect(dates(2029)).toEqual([['2029-11-06', 'general', null, false]]);
    for (const date of ['2025-11-04', '2027-11-02', '2029-11-06']) {
      expect(weekdayOf(date)).toBe(TUESDAY);
    }
    expect(rules.contests({ office: waterOne(), year: 2027 })[0]?.dateCitation.citation).toBe(
      'K.S.A. 19-3505(c)',
    );
  });

  it('the June 1 noon deadline and its weekend roll', () => {
    // 2027: June 1 is a Tuesday. 2031: June 1 is a Sunday, so the declaration is due Monday June 2.
    const [track2027] = tracks(waterOne(), general('2027-11-02'));
    expect(track2027?.track).toBe('nonpartisan');
    expect(track2027?.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track2027?.closesOn.value).toBe('2027-06-01');
    expect(track2027?.closesTime?.value).toBe('12:00');
    expect(track2027?.closesTime?.citation.quote).toMatch(/not later than 12 noon, June 1/);
    expect(track2027?.withdrawalDeadline?.value).toBe('2027-06-01');
    expect(track2027?.withdrawalDeadline?.citation.quote).toMatch(
      /No candidate shall be permitted to withdraw/,
    );
    expect(track2027?.whereToFile?.value).toBe('the county election officer');
    expect(track2027?.fee?.value).toEqual({ kind: 'fixed', cents: 2000 });
    expect(track2027?.signatures?.value).toEqual({ kind: 'none' });
    expect(track2027?.alternatives).toEqual([]);
    expect(weekdayOf('2031-06-01')).toBe(SUNDAY);
    const [track2031] = tracks(waterOne(), general('2031-11-04'));
    expect(track2031?.closesOn.value).toBe('2031-06-02');
    expect(weekdayOf('2031-06-02')).toBe(MONDAY);
    // No primary (K.S.A. 19-3507(b)), and no paper for a day the schedule does not elect.
    expect(tracks(waterOne(), { date: '2027-08-03', kind: 'primary', party: null })).toEqual([]);
    expect(tracks(waterOne(), general('2028-11-07'))).toEqual([]);
    expect(tracks(waterOne(), general('2027-11-09'))).toEqual([]);
  });

  it('conservation supervisors and cemetery directors are chosen at the annual meeting', () => {
    // The supervisors set the January or February day (K.S.A. 2-1907) and the electors set the
    // cemetery district's (K.S.A. 17-1333): no statute fixes it, so no contest and no paper.
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: conservation(), year })).toEqual([]);
      expect(rules.contests({ office: cemetery(), year })).toEqual([]);
    }
    expect(tracks(conservation(), general('2027-02-02'))).toEqual([]);
    expect(tracks(cemetery(), general('2027-11-02'))).toEqual([]);

    // Clearwater Cemetery District elects its at-large trustee at the 2026 general election and
    // every four years thereafter (L. 2026, ch. 23, § 1(b)).
    const clearwater = { ...cemetery(), schedule: KS_DISTRICT_CLEARWATER_CEMETERY };
    expect(rules.contests({ office: clearwater, year: 2025 })).toEqual([]);
    expect(
      rules.contests({ office: clearwater, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2026-11-03', 'general', null]]);
    expect(rules.contests({ office: clearwater, year: 2028 })).toEqual([]);
    expect(
      rules.contests({ office: clearwater, year: 2030 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2030-11-05', 'general', null]]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of KS_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('KS', fixtureCase.office, fixtureCase.id);
        for (const track of tracks(office, fixtureCase.contest)) {
          expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toMatch(/12 noon/);
          expect(fixtureCase.quote, fixtureCase.id).toMatch(/noon/i);
        }
      }
    }
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({ office: waterOne(), contest: general('2027-11-02') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(ksSpecialDistrictsPart.runPlanOfficeTypes).toEqual([
      'water-district-board',
      'soil-water-conservation-board',
    ]);
    const expected = (type: string, track: TrackKind | null): boolean =>
      (type === 'water-district-board' && track === 'nonpartisan') ||
      (type === 'soil-water-conservation-board' && track === null);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACK_KINDS) {
        const t = rules.runPlan(officeTypeId, track, '2027-01-04');
        expect(t !== null, `${officeTypeId} ${String(track)}`).toBe(expected(officeTypeId, track));
        if (t !== null) {
          expect(() => {
            assertRunPlanTemplate(t, 'KS');
          }).not.toThrow();
        }
      }
    }
  });

  it('run plan for a water district filer and a conservation supervisor', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const water = rules.runPlan('water-district-board', 'nonpartisan', '2027-01-04');
    expect(water?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(water?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'K.S.A. 19-3507(b); K.S.A. 25-21a03(b)',
    );
    // The supervisor is elected at the meeting: the plan says so on its first step.
    const supervisor = rules.runPlan('soil-water-conservation-board', null, '2027-01-04');
    expect(supervisor?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    expect(supervisor?.steps[0]?.note?.quote).toMatch(/annual meeting of all qualified electors/);
    expect(rules.runPlan('water-district-board', 'nonpartisan', '2019-01-04')).toBeNull();
  });

  it('an id the part does not export is refused', () => {
    const calendar = (year: number) => ({ state: 'KS', year, holidays: [] });
    const office = {
      ...waterOne(),
      schedule: 'ks_district_unknown',
      trackSet: 'ks_district_unknown',
    };
    expect(() => ksSpecialDistrictsPart.contests({ office, year: 2027 }, calendar)).toThrow(
      RangeError,
    );
    expect(() =>
      ksSpecialDistrictsPart.filingTracks({ office, contest: general('2027-11-02') }, calendar),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml has no KS row on this branch; no fixture holds a 2027 or 2028
    // date, the years a computed first-2028 window could fall in.
    for (const fixture of KS_SPECIAL_DISTRICTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/202[78]-\d\d-\d\d/);
    }
  });
});
