// Oklahoma's special-district part alone (D-951): its fixtures through the shared checker with the
// federal holidays (the family gives none of the state's), and its own cases worked by hand from
// 19 O.S. §§ 901.5 and 901.6, 26 O.S. §§ 1-101 and 3-101(C), 27A O.S. §§ 3-3-201 to 3-3-303 and the
// Conservation Commission's notices.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OK_SPECIAL_DISTRICTS_DECLARED_RULES,
  OK_SPECIAL_DISTRICTS_FIXTURES,
  OK_SPECIAL_DISTRICTS_STATE_TEST_CASES,
} from '../../__fixtures__/ok/special-districts/index.ts';
import {
  FIRE_DIRECTOR,
  conservationDirector,
} from '../../__fixtures__/ok/special-districts/offices.ts';
import { FRIDAY, MONDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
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
  OK_DISTRICT_CONSERVATION,
  OK_DISTRICT_FIRE,
  okSpecialDistrictsPart,
} from './special-districts.ts';

const rules = partRulesForTest('OK', okSpecialDistrictsPart);

const suite: StateSuiteInput = {
  state: 'OK',
  rules,
  fixtures: OK_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules: OK_SPECIAL_DISTRICTS_DECLARED_RULES,
  officialHosts: ['oklahoma.gov', 'oklegislature.gov', 'conservation.ok.gov'],
  // Both offices are nonpartisan.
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

const fire = (id = 'fire'): OfficeRef => fixtureOffice('OK', FIRE_DIRECTOR, id);
const conservation = (position: 1 | 2 | 3 = 1): OfficeRef =>
  fixtureOffice('OK', conservationDirector(position), `conservation-${String(position)}`);

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('OK special-district rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    expect(OK_SPECIAL_DISTRICTS_STATE_TEST_CASES).toEqual([]);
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
    expect(OK_SPECIAL_DISTRICTS_DECLARED_RULES.map((r) => r.id)).toEqual([
      'ok.ok_district_conservation.nonpartisan',
      'ok.ok_district_fire.nonpartisan',
    ]);
  });

  // That each id is named by an entry of data/templates/ok/special-districts.yaml is asserted in
  // pipeline/stages/pilots/ok.special-districts.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(okSpecialDistrictsPart.family).toBe('special-districts');
    expect(okSpecialDistrictsPart.schedules).toEqual([OK_DISTRICT_FIRE, OK_DISTRICT_CONSERVATION]);
    expect(okSpecialDistrictsPart.trackSets).toEqual([OK_DISTRICT_FIRE, OK_DISTRICT_CONSERVATION]);
    for (const id of [...okSpecialDistrictsPart.schedules, ...okSpecialDistrictsPart.trackSets]) {
      expect(id.startsWith('ok_district_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of OK_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('OK', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
    for (const year of [2025, 2026, 2027, 2028]) {
      for (const office of [fire(), conservation(1), conservation(2), conservation(3)]) {
        for (const contest of rules.contests({ office, year })) {
          const kinds = tracks(office, contest).map((t) => t.track);
          expect(new Set(kinds).size, `${office.schedule} ${String(year)}`).toBe(kinds.length);
        }
      }
    }
  });

  it('fire districts elect at the General Election, and in November of other years', () => {
    // Even years: the first Tuesday after the first Monday of November (2026: November 3; 2028:
    // November 7). Odd years: the second Tuesday in November, which in 2025 is Veterans Day
    // (November 11), so the election is the next Tuesday, November 18 (26 O.S. § 3-101(C)).
    const dates = (year: number) =>
      rules
        .contests({ office: fire(), year })
        .map((c) => [c.date, c.kind, c.party, c.electsOutright]);
    expect(dates(2022)).toEqual([]);
    expect(dates(2025)).toEqual([['2025-11-18', 'general', null, false]]);
    expect(dates(2026)).toEqual([['2026-11-03', 'general', null, false]]);
    expect(dates(2027)).toEqual([['2027-11-09', 'general', null, false]]);
    expect(dates(2028)).toEqual([['2028-11-07', 'general', null, false]]);
    expect(rules.contests({ office: fire(), year: 2025 })[0]?.dateCitation.citation).toBe(
      '26 O.S. § 3-101(C)',
    );
  });

  it('fire district candidates file in July with no fee', () => {
    // 2028: July 4 is a Tuesday, so the period runs from Monday July 10 to Wednesday July 12, and a
    // candidate may withdraw until Friday July 14.
    const [track] = tracks(fire(), general('2028-11-07'));
    expect(track?.track).toBe('nonpartisan');
    expect(track?.opensOn?.value).toBe('2028-07-10');
    expect(weekdayOf('2028-07-10')).toBe(MONDAY);
    expect(track?.closesOn.value).toBe('2028-07-12');
    expect(weekdayOf('2028-07-12')).toBe(WEDNESDAY);
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.withdrawalDeadline?.value).toBe('2028-07-14');
    expect(weekdayOf('2028-07-14')).toBe(FRIDAY);
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.fee?.citation.quote).toMatch(/The payment of a filing fee shall not be required/);
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.alternatives).toEqual([]);
    expect(track?.whereToFile?.value).toMatch(/County Election Board/);
    // No paper is filed for a day the schedule does not elect.
    expect(tracks(fire(), general('2028-11-14'))).toEqual([]);
    expect(tracks(fire(), { date: '2028-06-20', kind: 'primary', party: null })).toEqual([]);
  });

  it('a holiday on the first Monday moves the opening day', () => {
    // July 4, 2032 is a Sunday: the first Monday after it, July 5, is the observed holiday, so the
    // period opens Tuesday July 6 and still closes Wednesday July 7.
    const [track] = tracks(fire(), general('2032-11-02'));
    expect(track?.opensOn?.value).toBe('2032-07-06');
    expect(track?.closesOn.value).toBe('2032-07-07');
    expect(track?.opensOn?.citation.citation).toBe('26 O.S. § 3-101(C)');
  });

  it('conservation districts elect one position every June', () => {
    // The first Tuesday in June: 2026 June 2, 2027 June 1, 2028 June 6, 2029 June 5. The notices put
    // position 1 on the 2026 ballot, position 2 on 2024's and position 3 on 2022's and 2025's; each
    // comes back every third year.
    const elected = (position: 1 | 2 | 3) =>
      [2026, 2027, 2028, 2029].flatMap((year) =>
        rules.contests({ office: conservation(position), year }).map((c) => [c.date, c.kind]),
      );
    expect(elected(1)).toEqual([
      ['2026-06-02', 'general'],
      ['2029-06-05', 'general'],
    ]);
    expect(elected(2)).toEqual([['2027-06-01', 'general']]);
    expect(elected(3)).toEqual([['2028-06-06', 'general']]);
    for (const date of ['2026-06-02', '2027-06-01', '2028-06-06', '2029-06-05']) {
      expect(weekdayOf(date)).toBe(TUESDAY);
    }
    expect(rules.contests({ office: conservation(1), year: 2029 })[0]?.dateCitation.quote).toMatch(
      /position #1/,
    );
    // A key the position table does not hold takes Conservation District Day of every year.
    const anyDirector = { ...conservation(1), templateKey: 'conservation-district-director' };
    for (const [year, date] of [
      [2026, '2026-06-02'],
      [2027, '2027-06-01'],
      [2028, '2028-06-06'],
    ] as const) {
      const contests = rules.contests({ office: anyDirector, year });
      expect(contests.map((c) => c.date)).toEqual([date]);
      expect(contests[0]?.dateCitation.citation).toBe('27A O.S. § 3-3-301(A)');
    }
    expect(rules.contests({ office: conservation(3), year: 2019 })).toEqual([]);
    // No filing for a position in a year it is not elected.
    expect(tracks(conservation(1), general('2027-06-01'))).toEqual([]);
  });

  it('conservation filing stays inside the first two weeks of May', () => {
    // 2027: May 1 is a Saturday, so the period opens Monday May 3; May 14 is a Friday. 2033: May 1 is
    // a Sunday and May 14 a Saturday, so the period runs from Monday May 2 to Friday May 13.
    const [track2027] = tracks(conservation(2), general('2027-06-01'));
    expect([track2027?.opensOn?.value, track2027?.closesOn.value]).toEqual([
      '2027-05-03',
      '2027-05-14',
    ]);
    const [track2033] = tracks(conservation(2), general('2033-06-07'));
    expect([track2033?.opensOn?.value, track2033?.closesOn.value]).toEqual([
      '2033-05-02',
      '2033-05-13',
    ]);
    expect(track2027?.closesTime).toBeNull();
    expect(track2027?.fee?.value).toEqual({ kind: 'none' });
    expect(track2027?.whereToFile?.value).toMatch(/local conservation district/);
    // A tie's runoff is held within thirty days on no fixed date: no contest, so no track.
    expect(tracks(conservation(2), general('2027-06-08'))).toEqual([]);
  });

  it('no closing hour without a source', () => {
    for (const fixture of OK_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('OK', fixtureCase.office, fixtureCase.id);
        for (const track of tracks(office, fixtureCase.contest)) {
          if (track.closesTime === null) {
            expect(fixtureCase.quote, fixtureCase.id).not.toMatch(/\d(:\d\d)? ?[ap]\.?m\./i);
          } else {
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/5 p\.m\./);
          }
        }
      }
    }
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({ office: fire(), contest: general('2026-11-03') }),
    ).not.toBeNull();
    expect(
      rules.certificationDate({ office: conservation(1), contest: general('2026-06-02') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(okSpecialDistrictsPart.runPlanOfficeTypes).toEqual([
      'fire-district-board',
      'soil-water-conservation-board',
    ]);
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of TRACK_KINDS) {
        const t = rules.runPlan(officeTypeId, track, '2027-01-04');
        const expected =
          track === 'nonpartisan' &&
          okSpecialDistrictsPart.runPlanOfficeTypes.includes(officeTypeId);
        expect(t !== null, `${officeTypeId} ${String(track)}`).toBe(expected);
        if (t !== null) {
          expect(() => {
            assertRunPlanTemplate(t, 'OK');
          }).not.toThrow();
        }
      }
    }
  });

  it('run plan for a fire district or conservation district filer', () => {
    for (const [type, filing] of [
      ['fire-district-board', '19 O.S. § 901.5(E)(4); 26 O.S. § 3-101(C)'],
      ['soil-water-conservation-board', '27A O.S. § 3-3-303'],
    ] as const) {
      const t = rules.runPlan(type, 'nonpartisan', '2027-01-04');
      expect(
        t?.steps.map((s) => [s.id, s.anchor]),
        type,
      ).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      expect(t?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(filing);
    }
  });

  it('an id the part does not export is refused', () => {
    const calendar = (year: number) => ({ state: 'OK', year, holidays: [] });
    const office = { ...fire(), schedule: 'ok_district_unknown', trackSet: 'ok_district_unknown' };
    expect(() => okSpecialDistrictsPart.contests({ office, year: 2026 }, calendar)).toThrow(
      RangeError,
    );
    expect(() =>
      okSpecialDistrictsPart.filingTracks({ office, contest: general('2026-11-03') }, calendar),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // D-380: Oklahoma's first_2028_window_opens of data/wave-dates.yaml is 2027-12-06, computed from
    // § 13A-105 (basis computed_from_statute); no fixture holds it or any 2028 date.
    for (const fixture of OK_SPECIAL_DISTRICTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2027-12-06');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
