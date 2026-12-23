// Rhode Island's school and education family part, run alone on the federal holiday list (D-951):
// the Department of State's 2022 press releases, its 2024 and 2026 calendar guides and the City of
// Providence's school board election page through the shared fixture checker, and cases whose
// expected dates are worked by hand from R.I. Gen. Laws §§ 16-2-5, 17-1-7, 17-12-4, 17-14-1,
// 17-14-4, 17-14-11, 17-14-13, 17-14-15 and 17-15-1 (with P.L. 2026, ch. 13), never read from the
// part's output. No date of these rules can reach a Rhode Island holiday the federal list lacks.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  RI_SCHOOLS_DECLARED_RULES,
  RI_SCHOOLS_FIXTURES,
  RI_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/ri/schools/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  RI_SCHOOL_COMMITTEE,
  RI_SCHOOL_NONPARTISAN,
  RI_SCHOOL_NONPARTISAN_TRACKS,
  RI_SCHOOL_PARTISAN,
  RI_SCHOOL_PROVIDENCE,
  RI_SCHOOL_RUN_PLAN_OFFICE_TYPES,
  riSchoolPrimaryDate,
  riSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('RI', riSchoolsPart);

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'RI',
    rules,
    fixtures: RI_SCHOOLS_FIXTURES,
    declaredRules: RI_SCHOOLS_DECLARED_RULES,
    // The state portal (the Department of State's press releases and the State Board's results),
    // the City of Providence (its copies of the Department's guides and its school board page), the
    // Department's and the Board's own hosts, and the General Assembly's statutes.
    officialHosts: [
      'www.ri.gov',
      'providenceri.gov',
      'vote.sos.ri.gov',
      'elections.ri.gov',
      'webserver.rilegislature.gov',
      'rilegislature.gov',
    ],
    // No school committee entry carries a cited party ballot: the placeholder entries leave
    // `partisan` null, and Newport's and Providence's are nonpartisan.
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

function office(templateKey: string, schedule: string, trackSet: string): OfficeRef {
  return {
    state: 'RI',
    templateKey,
    officeTypeId: 'school-board',
    jurisdictionKind: 'school_district',
    countyGeoid: null,
    partisan: null,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const TOWN = office('town-school-committee', RI_SCHOOL_COMMITTEE, RI_SCHOOL_PARTISAN);
const NONPARTISAN = office(
  'nonpartisan-school-committee',
  RI_SCHOOL_NONPARTISAN,
  RI_SCHOOL_NONPARTISAN_TRACKS,
);
const PROVIDENCE = office(
  'providence-school-board',
  RI_SCHOOL_PROVIDENCE,
  RI_SCHOOL_NONPARTISAN_TRACKS,
);

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

const tracksOf = (o: OfficeRef, contest: ContestRef) => rules.filingTracks({ office: o, contest });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

const dates = (t: TrackOut) => [
  t.opensOn?.value ?? null,
  t.closesOn.value,
  t.closesTime?.value ?? null,
  t.petitionOpens?.value ?? null,
  t.petitionDue?.value ?? null,
  t.withdrawalDeadline?.value ?? null,
];

describe('RI school and education part', () => {
  it('ids carry the family prefix', () => {
    // That each id is named by an entry of data/templates/ri/schools.yaml is asserted in
    // pipeline/stages/pilots/ri.schools.test.ts, which reads the fragment.
    expect(riSchoolsPart.family).toBe('schools');
    expect(riSchoolsPart.schedules).toEqual([
      'ri_school_committee',
      'ri_school_nonpartisan',
      'ri_school_providence',
    ]);
    expect(riSchoolsPart.trackSets).toEqual(['ri_school_partisan', 'ri_school_nonpartisan']);
    for (const id of [...riSchoolsPart.schedules, ...riSchoolsPart.trackSets]) {
      expect(id.startsWith('ri_school_'), id).toBe(true);
      expect(id).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('committees are elected at the general election of even years', async () => {
    await eachZone(() => {
      // § 17-15-1: the eighth Tuesday before 3 November 2026 is 8 September, the day after Labor
      // Day (7 September), so the primaries are on Wednesday 9 September (P.L. 2026, ch. 13).
      expect(contestsOf(TOWN, 2026)).toEqual([
        '2026-09-09 primary democratic',
        '2026-09-09 primary republican',
        '2026-11-03 general',
      ]);
      expect(contestsOf(TOWN, 2027)).toEqual([]);
      // 2028: 7 November; the eighth Tuesday is 12 September (Labor Day is 4 September).
      expect(contestsOf(TOWN, 2028)).toEqual([
        '2028-09-12 primary democratic',
        '2028-09-12 primary republican',
        '2028-11-07 general',
      ]);
      expect(contestsOf(NONPARTISAN, 2026)).toEqual(['2026-11-03 general']);
      expect(contestsOf(NONPARTISAN, 2027)).toEqual([]);
      expect(contestsOf(NONPARTISAN, 2028)).toEqual(['2028-11-07 general']);
      const [election] = rules.contests({ office: NONPARTISAN, year: 2026 });
      expect(election?.dateCitation.citation).toBe('R.I. Gen. Laws § 16-2-5');
    });
  });

  it("Providence's elected members every four years from 2024", async () => {
    await eachZone(() => {
      const years = [2022, 2024, 2026, 2028, 2030, 2032].filter(
        (year) => contestsOf(PROVIDENCE, year).length > 0,
      );
      expect(years).toEqual([2024, 2028, 2032]);
      expect(contestsOf(PROVIDENCE, 2028)).toEqual(['2028-11-07 general']);
    });
  });

  it('the primary moves to the Wednesday after Labor Day from 2026', () => {
    // 2032: the general election is 2 November, its eighth Tuesday 7 September, the day after
    // Labor Day (6 September): Wednesday 8 September.
    expect(riSchoolPrimaryDate(2032).value).toBe('2032-09-08');
    // 2022: 8 November less 56 days is 13 September (Labor Day 5 September): not moved.
    expect(riSchoolPrimaryDate(2022).value).toBe('2022-09-13');
  });

  it('the June declaration period', async () => {
    await eachZone(() => {
      // 2026: the last Monday to Wednesday in June are 22 to 24 June, 4 p.m.; the state committee's
      // endorsements close on 26 June (§ 17-12-4), the papers are prepared within two business days
      // (30 June, § 17-14-4(a)) and due on the 60th day before 8 September (10 July, counted from
      // the Tuesday by § 17-15-1); objections and withdrawals close on the next business day
      // (Monday 13 July, §§ 17-14-13, 17-14-15).
      const expected = [
        '2026-06-22',
        '2026-06-24',
        '16:00',
        '2026-06-30',
        '2026-07-10',
        '2026-07-13',
      ];
      const party = byKind(tracksOf(TOWN, primary('2026-09-09')), 'party_primary');
      expect(dates(party)).toEqual(expected);
      expect(party.whereToFile?.value).toBe(
        'The local board of canvassers of the city or town where the candidate is registered to vote',
      );
      const independent = byKind(tracksOf(TOWN, general('2026-11-03')), 'independent');
      expect(dates(independent)).toEqual(expected);
      const nonpartisan = byKind(tracksOf(NONPARTISAN, general('2026-11-03')), 'nonpartisan');
      expect(dates(nonpartisan)).toEqual(expected);
      // 2030: 24 to 26 June; endorsements Friday 28 June, papers from Tuesday 2 July; the eighth
      // Tuesday before 5 November is 10 September, its 60th day before Friday 12 July; withdrawals
      // Monday 15 July.
      expect(dates(byKind(tracksOf(TOWN, primary('2030-09-10')), 'party_primary'))).toEqual([
        '2030-06-24',
        '2030-06-26',
        '16:00',
        '2030-07-02',
        '2030-07-12',
        '2030-07-15',
      ]);
      // 2032: the deadlines count from Tuesday 7 September though the primary is on the 8th: the
      // papers are due on Friday 9 July.
      expect(
        byKind(tracksOf(TOWN, primary('2032-09-08')), 'party_primary').petitionDue?.value,
      ).toBe('2032-07-09');
    });
  });

  it('papers have no fixed first day before 2025', () => {
    // § 17-14-4(a) as read takes effect on 1 January 2025.
    const party = byKind(tracksOf(TOWN, primary('2024-09-10')), 'party_primary');
    expect(party.petitionOpens).toBeNull();
    expect(party.signatures).toBeNull();
    expect(party.fee?.value).toEqual({ kind: 'none' });
  });

  it('the Newport committee alone takes the statutory 100-signature requirement', () => {
    const newport = { ...NONPARTISAN, templateKey: 'newport-school-committee' };
    for (const date of ['2026-11-03', '2028-11-07']) {
      const track = byKind(tracksOf(newport, general(date)), 'nonpartisan');
      expect(track.signatures?.value).toEqual({ kind: 'fixed', count: 100 });
      expect(track.signatures?.citation.citation).toContain('17-14-7(f)');
      expect(track.petitionDue).not.toBeNull();
      expect(
        rules
          .runPlan('school-board', track.track, date)
          ?.steps.find((s) => s.id === 'collect_signatures'),
      ).toMatchObject({ when: 'signatures', anchor: 'petition_due' });
      expect(byKind(tracksOf(NONPARTISAN, general(date)), 'nonpartisan').signatures).toBeNull();
    }
  });

  it('nonpartisan committees file nothing for a primary', () => {
    expect(tracksOf(NONPARTISAN, primary('2026-09-09'))).toEqual([]);
    expect(tracksOf(PROVIDENCE, general('2028-11-07')).map((t) => t.track)).toEqual([
      'nonpartisan',
    ]);
    expect(tracksOf(TOWN, general('2026-11-03')).map((t) => t.track)).toEqual(['independent']);
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const [o, contest] of [
        [TOWN, primary('2026-09-09')],
        [TOWN, general('2026-11-03')],
        [NONPARTISAN, general('2026-11-03')],
      ] as const) {
        for (const t of tracksOf(o, contest)) {
          expect(t.closesTime?.value, t.track).toBe('16:00');
          expect(t.closesTime?.citation.quote, t.track).toContain('four o’clock (4:00) p.m.');
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of RI_SCHOOLS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const o: OfficeRef = { ...TOWN, ...fixtureCase.office };
          const kinds = tracksOf(o, fixtureCase.contest).map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
      for (const year of [2022, 2024, 2026, 2028, 2030]) {
        for (const o of [TOWN, NONPARTISAN, PROVIDENCE]) {
          for (const contest of rules.contests({ office: o, year })) {
            const kinds = tracksOf(o, contest).map((t) => t.track);
            expect(kinds.length, contest.date).toBe(1);
          }
        }
      }
      expect(tracksOf({ ...TOWN, trackSet: 'ri_muni_x' }, general('2026-11-03'))).toEqual([]);
      expect(() => tracksOf(TOWN, general('2020-11-03'))).toThrow(RangeError);
    });
  });

  it('results have no computable certification day', () => {
    expect(rules.certificationDate({ office: TOWN, contest: general('2026-11-03') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(riSchoolsPart.runPlanOfficeTypes).toEqual(RI_SCHOOL_RUN_PLAN_OFFICE_TYPES);
    for (const type of RI_SCHOOL_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'nonpartisan'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'RI');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'nonpartisan', '2024-12-31')).toBeNull();
    }
    expect(rules.runPlan('township-board', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for a school committee filer', () => {
    const plan = rules.runPlan('school-board', 'nonpartisan', '2026-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'RI');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'petition_due', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    const file = plan.steps.find((s) => s.id === 'file_paperwork');
    expect(file?.note?.ruleCitation).toBe('R.I. Gen. Laws § 17-14-11(a)');
    expect(rules.runPlan('school-board', 'party_primary', '2026-03-01')?.steps).toEqual(plan.steps);
  });

  it('three published years per rule', () => {
    for (const decl of RI_SCHOOLS_DECLARED_RULES) {
      const years = new Set(
        RI_SCHOOLS_FIXTURES.flatMap((f) =>
          f.cases
            .filter((c) => c.office.trackSet === decl.trackSet)
            .filter((c) => c.expect.some((t) => t.track === decl.track))
            .map((c) => c.contest.date.slice(0, 4)),
        ),
      );
      expect([...years].sort(), decl.id).toEqual(['2022', '2024', '2026']);
    }
    expect(RI_SCHOOLS_STATE_TEST_CASES).toEqual([]);
  });
});
