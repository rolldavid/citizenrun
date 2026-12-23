// Vermont's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from 16 V.S.A. §§ 422 and 423,
// 17 V.S.A. §§ 2640, 2680 and 2681, and the Rutland City charter, § 2.10.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  VT_SCHOOLS_DECLARED_RULES,
  VT_SCHOOLS_FIXTURES,
} from '../../__fixtures__/vt/schools/index.ts';
import {
  AUSTRALIAN_DIRECTOR,
  FLOOR_DIRECTOR,
  RUTLAND_COMMISSIONER,
  UNION_BOARD,
} from '../../__fixtures__/vt/schools/offices.ts';
import { MONDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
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
  VT_SCHOOL_ANNUAL,
  VT_SCHOOL_AUSTRALIAN,
  VT_SCHOOL_FLOOR,
  VT_SCHOOL_LOCAL,
  VT_SCHOOL_RUTLAND_CITY,
  vtSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('VT', vtSchoolsPart);

const suite: StateSuiteInput = {
  state: 'VT',
  rules,
  fixtures: VT_SCHOOLS_FIXTURES,
  declaredRules: VT_SCHOOLS_DECLARED_RULES,
  officialHosts: ['outside.vermont.gov', 'legislature.vermont.gov', 'sos.vermont.gov'],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const australian = (): OfficeRef => fixtureOffice('VT', AUSTRALIAN_DIRECTOR, 'a');
const floor = (): OfficeRef => fixtureOffice('VT', FLOOR_DIRECTOR, 'f');
const rutland = (): OfficeRef => fixtureOffice('VT', RUTLAND_COMMISSIONER, 'r');
const union = (): OfficeRef => fixtureOffice('VT', UNION_BOARD, 'u');

const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

function meeting(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('VT school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/vt/schools.yaml is asserted in
  // pipeline/stages/pilots/vt.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(vtSchoolsPart.schedules).toEqual([VT_SCHOOL_ANNUAL, VT_SCHOOL_LOCAL]);
    expect(vtSchoolsPart.trackSets).toEqual([
      VT_SCHOOL_FLOOR,
      VT_SCHOOL_AUSTRALIAN,
      VT_SCHOOL_RUTLAND_CITY,
      VT_SCHOOL_LOCAL,
    ]);
    for (const id of [...vtSchoolsPart.schedules, ...vtSchoolsPart.trackSets]) {
      expect(id.startsWith('vt_school_'), id).toBe(true);
      expect(id).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of VT_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('VT', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    for (const office of [australian(), floor(), rutland(), union()]) {
      const kinds = tracks(office, meeting('2026-03-03')).map((t) => t.track);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });

  it('town meeting is on the statutory day', () => {
    // The first Tuesday of March: 5 March 2024, 4 March 2025, 3 March 2026 (17 V.S.A. § 2640(a);
    // the town school district meets with the town, 16 V.S.A. § 422(a)).
    for (const office of [australian(), floor(), rutland()]) {
      for (const [year, date] of [
        [2024, '2024-03-05'],
        [2025, '2025-03-04'],
        [2026, '2026-03-03'],
        [2027, '2027-03-02'],
        [2028, '2028-03-07'],
      ] as const) {
        const contests = rules.contests({ office, year });
        expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
          [date, 'general', null, false],
        ]);
        expect(weekdayOf(date)).toBe(TUESDAY);
        expect(contests[0]?.dateCitation.citation).toBe('17 V.S.A. § 2640(a)');
      }
    }
  });

  it('a floor-nomination district files nothing', () => {
    // Directors are nominated and elected at the meeting unless the district voted the Australian
    // ballot (17 V.S.A. § 2680(a)): no paper, so no track.
    for (const date of ['2024-03-05', '2025-03-04', '2026-03-03']) {
      expect(tracks(floor(), meeting(date))).toEqual([]);
    }
  });

  it('an Australian-ballot district files a petition', () => {
    // 2026: the sixth Monday before Tuesday 3 March is 26 January, by 5:00 p.m.; a candidate may
    // withdraw until 5:00 p.m. on the Wednesday after, 28 January (17 V.S.A. § 2681(a), (d)).
    const out = tracks(australian(), meeting('2026-03-03'));
    expect(out.map((t) => t.track)).toEqual(['nonpartisan']);
    const [track] = out;
    expect(track?.closesOn.value).toBe('2026-01-26');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.petitionDue?.value).toBe('2026-01-26');
    expect(track?.withdrawalDeadline?.value).toBe('2026-01-28');
    expect(track?.signatures?.value).toEqual({ kind: 'fixed', count: 30 });
    expect(track?.signatures?.citation.quote).toContain('whichever is less');
    expect(track?.whereToFile?.value).toBe('the town clerk');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(weekdayOf('2026-01-26')).toBe(MONDAY);
    expect(weekdayOf('2026-01-28')).toBe(WEDNESDAY);
    // A date that is not the annual meeting has no computed track.
    expect(tracks(australian(), meeting('2026-05-05'))).toEqual([]);
  });

  it('Rutland City files with the City Clerk', () => {
    // 2027: the sixth Monday before Tuesday 2 March is 25 January; 35 voters of the City sign.
    const out = tracks(rutland(), meeting('2027-03-02'));
    expect(out.map((t) => [t.track, t.closesOn.value, t.closesTime?.value])).toEqual([
      ['nonpartisan', '2027-01-25', '17:00'],
    ]);
    expect(out[0]?.signatures?.value).toEqual({ kind: 'fixed', count: 35 });
    expect(out[0]?.signatures?.citation.citation).toContain('§ 2.10');
    expect(
      rules
        .runPlan('school-board', 'nonpartisan', '2027-01-05')
        ?.steps.find((s) => s.id === 'collect_signatures')?.note,
    ).toBeNull();
    expect(out[0]?.whereToFile?.value).toBe('the City Clerk');
    expect(out[0]?.closesOn.citation.citation).toBe('24 App. V.S.A. ch. 9, § 2.10');
  });

  it('no election date is computed for a union district', () => {
    // The articles of agreement or the organizational meeting set the annual meeting
    // (16 V.S.A. § 715(c)(1)(F)): no state default exists (D-330).
    for (let year = 2022; year <= 2030; year += 1) {
      expect(rules.contests({ office: union(), year })).toEqual([]);
    }
    expect(tracks(union(), meeting('2026-03-03'))).toEqual([]);
    expect(rules.certificationDate({ office: union(), contest: meeting('2026-03-03') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(vtSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-01-05');
    expect(template).not.toBeNull();
    if (template !== null) {
      expect(() => {
        assertRunPlanTemplate(template, 'VT');
      }).not.toThrow();
      expect(template.steps.map((step) => step.id)).toEqual([
        'check_eligibility',
        'choose_ballot_line',
        'collect_signatures',
        'prepare_declaration',
        'pay_filing_fee',
        'file_paperwork',
        'confirm_on_ballot',
      ]);
      expect(template.steps.find((step) => step.id === 'collect_signatures')).toMatchObject({
        when: 'signatures',
        anchor: 'petition_due',
        note: null,
      });
    }
    for (const track of [...TRACKS.filter((t) => t !== 'nonpartisan'), null]) {
      expect(rules.runPlan('school-board', track, '2026-01-05')).toBeNull();
    }
    expect(rules.runPlan('school-board', 'nonpartisan', '2021-06-01')).toBeNull();
    expect(rules.runPlan('state-education-board', 'nonpartisan', '2026-01-05')).toBeNull();
  });

  it('an id of another family is refused', () => {
    const office = { ...australian(), schedule: 'vt_muni_town_meeting' };
    expect(() =>
      vtSchoolsPart.contests({ office, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    const other = { ...australian(), trackSet: 'vt_muni_australian' };
    expect(() =>
      vtSchoolsPart.filingTracks({ office: other, contest: meeting('2026-03-03') }, (year) =>
        rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });
});
