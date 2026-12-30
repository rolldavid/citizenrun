// Kansas's school and education part alone (D-951): its fixtures through the shared checker with the
// federal holidays (the family gives none of the state's), and its own cases worked by hand from
// K.S.A. 25-203, 25-303, 25-305, 25-306a, 25-1903, 25-1906, 25-2010, 25-2020, 25-21a03, 25-3205,
// 25-3206, 71-1413 and 71-1414.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  KS_SCHOOLS_DECLARED_RULES,
  KS_SCHOOLS_FIXTURES,
} from '../../__fixtures__/ks/schools/index.ts';
import {
  BOARD_MEMBER,
  COLLEGE_TRUSTEE,
  STATE_BOARD_DISTRICT_1,
  STATE_BOARD_DISTRICT_2,
} from '../../__fixtures__/ks/schools/offices.ts';
import { MONDAY, TUESDAY, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  KS_SCHOOL_BOARD,
  KS_SCHOOL_COLLEGE,
  KS_SCHOOL_NONPARTISAN,
  KS_SCHOOL_STATE_BOARD,
  KS_SCHOOL_STATE_PARTISAN,
  ksSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('KS', ksSchoolsPart);

const suite: StateSuiteInput = {
  state: 'KS',
  rules,
  fixtures: KS_SCHOOLS_FIXTURES,
  declaredRules: KS_SCHOOLS_DECLARED_RULES,
  officialHosts: ['sos.ks.gov', 'ksrevisor.gov', 'jocoelection.org', 'sedgwickcounty.org'],
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

const board = (id = 'board'): OfficeRef => fixtureOffice('KS', BOARD_MEMBER, id);
const college = (id = 'college'): OfficeRef => fixtureOffice('KS', COLLEGE_TRUSTEE, id);
const stateBoard1 = (id = 'sboe-1'): OfficeRef => fixtureOffice('KS', STATE_BOARD_DISTRICT_1, id);
const stateBoard2 = (id = 'sboe-2'): OfficeRef => fixtureOffice('KS', STATE_BOARD_DISTRICT_2, id);

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

function trackOf(office: OfficeRef, contest: ContestRef, kind: TrackOut['track']): TrackOut {
  const found = tracks(office, contest).find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return found;
}

describe('KS school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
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

  // That each id is named by an entry of data/templates/ks/schools.yaml is asserted in
  // pipeline/stages/pilots/ks.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(ksSchoolsPart.schedules).toEqual([
      KS_SCHOOL_BOARD,
      KS_SCHOOL_COLLEGE,
      KS_SCHOOL_STATE_BOARD,
    ]);
    expect(ksSchoolsPart.trackSets).toEqual([KS_SCHOOL_NONPARTISAN, KS_SCHOOL_STATE_PARTISAN]);
    for (const id of [...ksSchoolsPart.schedules, ...ksSchoolsPart.trackSets]) {
      expect(id.startsWith('ks_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of KS_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('KS', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds.length, fixtureCase.id).toBeGreaterThan(0);
      }
    }
  });

  it('local offices are elected in odd years', () => {
    // 2025: the first Tuesday in August is August 5; November 3 is the first Monday, so the general
    // is Tuesday November 4. 2027: August 3 and November 2.
    for (const office of [board(), college()]) {
      expect(rules.contests({ office, year: 2025 }).map((c) => [c.date, c.kind, c.party])).toEqual([
        ['2025-08-05', 'primary', null],
        ['2025-11-04', 'general', null],
      ]);
      expect(rules.contests({ office, year: 2026 })).toEqual([]);
      expect(rules.contests({ office, year: 2027 }).map((c) => [c.date, c.kind])).toEqual([
        ['2027-08-03', 'primary'],
        ['2027-11-02', 'general'],
      ]);
      // Before the 2015 act's first fall election there are no contests of this schedule.
      expect(rules.contests({ office, year: 2015 })).toEqual([]);
    }
    expect(
      rules.contests({ office: board(), year: 2025 }).map((c) => c.dateCitation.citation),
    ).toEqual(['K.S.A. 25-2010; 25-2021', 'K.S.A. 25-2010']);
    expect(
      rules.contests({ office: college(), year: 2025 }).map((c) => c.dateCitation.citation),
    ).toEqual(['K.S.A. 71-1413(b); 71-1415', 'K.S.A. 71-1413(a)']);
  });

  it('a weekend June 1 moves as the statute says', () => {
    // June 1, 2025 is a Sunday: the local deadline is noon Monday, June 2 (§ 25-21a03(b)).
    const local = trackOf(
      board(),
      { date: '2025-08-05', kind: 'primary', party: null },
      'nonpartisan',
    );
    expect(local.closesOn.value).toBe('2025-06-02');
    expect(weekdayOf('2025-06-02')).toBe(MONDAY);
    expect(local.withdrawalDeadline?.value).toBe('2025-06-02');
    // June 1, 2024 is a Saturday: the State Board deadline is noon Monday, June 3 (§ 25-1903(b)).
    const state = trackOf(
      stateBoard2(),
      { date: '2024-08-06', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(state.closesOn.value).toBe('2024-06-03');
    expect(state.withdrawalDeadline?.value).toBe('2024-06-03');
    // June 1, 2027 is a Tuesday: it stays.
    expect(
      trackOf(board(), { date: '2027-08-03', kind: 'primary', party: null }, 'nonpartisan').closesOn
        .value,
    ).toBe('2027-06-01');
  });

  it('the June 1 noon deadline', () => {
    const track = trackOf(
      stateBoard1(),
      { date: '2026-08-04', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([track.closesOn.value, track.closesTime?.value]).toEqual(['2026-06-01', '12:00']);
    expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 2_500 });
    expect(track.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'fixed', count: 200 },
    ]);
    expect(track.whereToFile?.value).toBe('the Secretary of State');
    // 2022's member districts were drawn after May 10: noon June 10, and 300 party voters (§ 25-205).
    const late = trackOf(
      stateBoard1(),
      { date: '2022-08-02', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(late.closesOn.value).toBe('2022-06-10');
    expect(late.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'fixed', count: 300 },
    ]);
  });

  it('school boards and trustees file with the county election officer', () => {
    const boardTrack = trackOf(
      board(),
      { date: '2025-08-05', kind: 'primary', party: null },
      'nonpartisan',
    );
    expect(boardTrack.fee?.value).toEqual({ kind: 'fixed', cents: 2_000 });
    expect(boardTrack.alternatives.map((a) => a.signatures.value)).toEqual([
      { kind: 'fixed', count: 50 },
    ]);
    expect(boardTrack.whereToFile?.value).toMatch(/home county of the school district/);
    expect(boardTrack.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    const collegeTrack = trackOf(
      college(),
      { date: '2025-08-05', kind: 'primary', party: null },
      'nonpartisan',
    );
    expect(collegeTrack.whereToFile?.value).toMatch(/main campus of the college/);
    expect(collegeTrack.fee?.citation.citation).toBe('K.S.A. 71-1414(b)(2)');
    // The November general takes no second filing.
    expect(tracks(board(), { date: '2025-11-04', kind: 'general', party: null })).toEqual([]);
  });

  it('the State Board of Education rotates by district', () => {
    // Positions 1, 3, 5, 7 and 9 from 1970 every four years; 2, 4, 6, 8 and 10 from 1972 (§ 25-1906(b)).
    const years = (office: OfficeRef) =>
      [2025, 2026, 2027, 2028, 2029, 2030].filter(
        (year) => rules.contests({ office, year }).length > 0,
      );
    expect(years(stateBoard1())).toEqual([2026, 2030]);
    expect(years(stateBoard2())).toEqual([2028]);
    expect(
      rules.contests({ office: stateBoard2(), year: 2028 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2028-08-01', 'primary', 'democratic'],
      ['2028-08-01', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // A key that names no position has no cited years.
    const stray = fixtureOffice(
      'KS',
      { ...STATE_BOARD_DISTRICT_1, templateKey: 'state-board' },
      'x',
    );
    expect(rules.contests({ office: stray, year: 2026 })).toEqual([]);
  });

  it('independents and write-ins file with the Secretary of State', () => {
    // 2026: the first Tuesday of August is August 4, so the Monday preceding it is August 3; the
    // fourth Monday before November 3 is October 12, and before August 4, July 13.
    const general = tracks(stateBoard1(), { date: '2026-11-03', kind: 'general', party: null });
    expect(general.map((t) => [t.track, t.closesOn.value, t.closesTime?.value])).toEqual([
      ['independent', '2026-08-03', '12:00'],
      ['write_in', '2026-10-12', '12:00'],
    ]);
    expect(weekdayOf('2026-10-12')).toBe(MONDAY);
    expect(general[0]?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 4 });
    const primary = tracks(stateBoard1(), {
      date: '2026-08-04',
      kind: 'primary',
      party: 'democratic',
    });
    expect(primary.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['party_primary', '2026-06-01'],
      ['write_in', '2026-07-13'],
    ]);
  });

  it('state results are certified by the state board of canvassers', () => {
    const certify = (contest: ContestRef) =>
      rules.certificationDate({ office: stateBoard1(), contest })?.value ?? null;
    // September 1, 2026 is a Tuesday; December 1, 2026 is a Tuesday.
    expect(certify({ date: '2026-08-04', kind: 'primary', party: 'republican' })).toBe(
      '2026-09-01',
    );
    expect(certify({ date: '2026-11-03', kind: 'general', party: null })).toBe('2026-12-01');
    // September 1, 2030 is a Sunday and September 2 Labor Day: Tuesday, September 3.
    expect(certify({ date: '2030-08-06', kind: 'primary', party: 'republican' })).toBe(
      '2030-09-03',
    );
    expect(weekdayOf('2030-09-03')).toBe(TUESDAY);
    // December 1, 2024 is a Sunday: Monday, December 2.
    expect(
      rules.certificationDate({
        office: stateBoard2(),
        contest: { date: '2024-11-05', kind: 'general', party: null },
      })?.value,
    ).toBe('2024-12-02');
    expect(
      rules.certificationDate({
        office: board(),
        contest: { date: '2025-11-04', kind: 'general', party: null },
      })?.value,
    ).toBe('2025-11-17');
  });

  it('no closing hour without a source', () => {
    for (const fixture of KS_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('KS', fixtureCase.office, fixtureCase.id);
        for (const track of tracks(office, fixtureCase.contest)) {
          expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toMatch(/12:00|12 noon|noon/);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(ksSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'community-college-board',
      'state-education-board',
    ]);
    for (const [type, track] of [
      ['school-board', 'nonpartisan'],
      ['community-college-board', 'nonpartisan'],
      ['state-education-board', 'party_primary'],
      ['state-education-board', 'independent'],
    ] as const) {
      const t = rules.runPlan(type, track, '2026-01-15');
      expect(t, `${type} ${track}`).not.toBeNull();
      if (t !== null) {
        expect(RunPlanTemplateSchema.safeParse(t).success, `${type} ${track}`).toBe(true);
        expect(() => {
          assertRunPlanTemplate(t, 'KS');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('university-regent', 'nonpartisan', '2026-01-15')).toBeNull();
  });

  it('run plan for a nonpartisan local filer', () => {
    const t = rules.runPlan('school-board', 'nonpartisan', '2027-01-15');
    expect(t?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(t?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.quote).toMatch(/\$20/);
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    const primary = rules.runPlan('state-education-board', 'party_primary', '2026-01-15');
    expect(primary?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(primary?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'K.S.A. 25-4144',
    );
    const independent = rules.runPlan('state-education-board', 'independent', '2026-01-15');
    expect(independent?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'K.S.A. 25-1903(b)',
    );
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml holds no Kansas row; no fixture holds a 2027 or 2028 date, which
    // no calendar in reach has published.
    for (const fixture of KS_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/202[78]-\d\d-\d\d/);
    }
  });
});
