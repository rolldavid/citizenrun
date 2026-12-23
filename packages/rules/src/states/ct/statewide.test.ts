// Connecticut's statewide family part, run alone on Connecticut's legal holidays. Every expected
// date is worked by hand from Conn. Gen. Stat. §§ 1-4, 9-1(s), 9-2, 9-163aa, 9-181, 9-373a, 9-400,
// 9-404a, 9-423, 9-453d and 9-453i, or read from the Secretary of the State's published calendars
// the fixtures reproduce, never from the module's output. The shared fixture suite runs on those
// fixtures.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CT_STATEWIDE_DECLARED_RULES,
  CT_STATEWIDE_FIXTURES,
  CT_STATEWIDE_STATE_TEST_CASES,
} from '../../__fixtures__/ct/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ctHolidays } from './holidays.ts';
import {
  CT_LEGISLATURE,
  CT_PENSION_BOARD,
  CT_PENSION_BOARD_TRACKS,
  CT_RUN_PLAN_OFFICE_TYPES,
  CT_STATE,
  CT_STATEWIDE,
  CT_STATE_PARTISAN,
  ctStatePrimary,
  ctStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('CT', ctStatewidePart, ctHolidays);

/** The family's partisan office types: a party's primary petition or a nominating petition. */
const PARTISAN_TYPES: readonly string[] = [...CT_RUN_PLAN_OFFICE_TYPES, 'us-senate', 'us-house'];

const suite: StateSuiteInput = {
  state: 'CT',
  rules,
  fixtures: CT_STATEWIDE_FIXTURES,
  declaredRules: CT_STATEWIDE_DECLARED_RULES,
  officialHosts: ['portal.ct.gov', 'cga.ct.gov'],
  partisanOfficeTypes: PARTISAN_TYPES,
  partyPrimaryExempt: false,
};

runStateRulesSuite(suite);

const SCHEDULE_OF: Readonly<Record<string, string>> = {
  'state-senate': CT_LEGISLATURE,
  'state-house': CT_LEGISLATURE,
  'us-senate': CT_STATE,
  'us-house': CT_STATE,
};

function office(officeTypeId: string, templateKey = officeTypeId): OfficeRef {
  return {
    state: 'CT',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: SCHEDULE_OF[officeTypeId] ?? CT_STATEWIDE,
    trackSet: CT_STATE_PARTISAN,
    staggerGroup: null,
    termYears: officeTypeId === 'state-house' || officeTypeId === 'state-senate' ? 2 : 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = office('state-house');
const SENATE = office('state-senate');
const GOVERNOR = office('governor');
const COMPTROLLER = office('state-treasurer', 'comptroller');
const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const tracksOf = (o: OfficeRef, contest: ContestRef) => rules.filingTracks({ office: o, contest });

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('CT statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...ctStatewidePart.schedules, ...ctStatewidePart.trackSets]) {
      expect(id).toMatch(/^ct_[a-z0-9_]+$/);
      // The other families' prefixes are not this family's.
      expect(id).not.toMatch(/^ct_(county|muni|school|district|court|party)_/);
    }
    expect(ctStatewidePart.schedules).toEqual([
      'ct_state',
      'ct_statewide',
      'ct_legislature',
      'ct_pension_board',
    ]);
    expect(ctStatewidePart.trackSets).toEqual(['ct_state_partisan', 'ct_pension_board']);
    expect(ctStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = ctHolidays(2026);
      expect(calendar.state).toBe('CT');
      // § 1-4 in 2026: Lincoln Day is a Thursday; Independence Day is a Saturday, kept on Friday
      // 3 July; Veterans' Day a Wednesday; Christmas a Friday.
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        "2026-01-01 New Year's Day",
        '2026-01-19 Martin Luther King, Jr. Day',
        '2026-02-12 Lincoln Day',
        "2026-02-16 Washington's Birthday",
        '2026-05-25 Memorial Day',
        '2026-06-19 Juneteenth Independence Day',
        '2026-07-03 Independence Day (observed)',
        '2026-09-07 Labor Day',
        '2026-10-12 Columbus Day',
        "2026-11-11 Veterans' Day",
        '2026-12-25 Christmas',
      ]);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('Conn. Gen. Stat. § 1-4');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/www\.cga\.ct\.gov\//);
      }
      // 2022: New Year's Day of 2022 was a Saturday, so the Friday before, 31 December 2021, is a
      // legal holiday of 2021; Juneteenth is not a legal holiday until 2023 (P.A. 22-128).
      expect(ctHolidays(2021).holidays.map((h) => h.date)).toContain('2021-12-31');
      expect(ctHolidays(2022).holidays.map((h) => h.date)).not.toContain('2022-01-01');
      expect(ctHolidays(2022).holidays.map((h) => h.name)).not.toContain(
        'Juneteenth Independence Day',
      );
      // 2023: Juneteenth was a Monday; Christmas 2022 a Sunday, kept on Monday 26 December.
      expect(ctHolidays(2023).holidays.map((h) => h.date)).toContain('2023-06-19');
      expect(ctHolidays(2022).holidays.map((h) => h.date)).toContain('2022-12-26');
      expect(() => ctHolidays(2013)).toThrow(RangeError);
      expect(() => ctHolidays(2101)).toThrow(RangeError);
    });
  });

  it('statewide officers every four years', async () => {
    await eachZone(() => {
      // § 9-181: 1966 and quadrennially thereafter; § 9-423(a): the second Tuesday in August;
      // § 9-1(s): the first Tuesday after the first Monday in November.
      expect(contestsOf(GOVERNOR, 2026)).toEqual([
        '2026-08-11 primary democratic',
        '2026-08-11 primary republican',
        '2026-11-03 general',
      ]);
      expect(contestsOf(COMPTROLLER, 2030)).toEqual([
        '2030-08-13 primary democratic',
        '2030-08-13 primary republican',
        '2030-11-05 general',
      ]);
      for (const year of [2023, 2024, 2025, 2027, 2028, 2029]) {
        expect(contestsOf(GOVERNOR, year), String(year)).toEqual([]);
      }
      expect(rules.contests({ office: GOVERNOR, year: 2022 })[2]?.dateCitation.citation).toBe(
        'Conn. Gen. Stat. § 9-181',
      );
      // § 9-173: the greatest number of votes elects.
      expect(rules.contests({ office: GOVERNOR, year: 2026 }).map((c) => c.electsOutright)).toEqual(
        [false, false, true],
      );
      expect(() => rules.contests({ office: GOVERNOR, year: 2021 })).toThrow(RangeError);
    });
  });

  it('the General Assembly and the federal offices every even year', async () => {
    await eachZone(() => {
      expect(contestsOf(HOUSE, 2024)).toEqual([
        '2024-08-13 primary democratic',
        '2024-08-13 primary republican',
        '2024-11-05 general',
      ]);
      expect(contestsOf(SENATE, 2028)).toEqual([
        '2028-08-08 primary democratic',
        '2028-08-08 primary republican',
        '2028-11-07 general',
      ]);
      expect(contestsOf(office('us-house'), 2026)).toEqual([
        '2026-08-11 primary democratic',
        '2026-08-11 primary republican',
        '2026-11-03 general',
      ]);
      expect(contestsOf(HOUSE, 2025)).toEqual([]);
      expect(rules.contests({ office: HOUSE, year: 2024 })[2]?.dateCitation.citation).toBe(
        'Conn. Gen. Stat. § 9-1(s)',
      );
      expect(ctStatePrimary(2032)).toBe('2032-08-10');
      expect(contestsOf({ ...HOUSE, schedule: 'ct_muni_x' }, 2026)).toEqual([]);
    });
  });

  it('the primary petition is the party track', async () => {
    await eachZone(() => {
      // 2026, a House office: forms from the seventy-seventh day before the 11 August primary
      // (26 May, § 9-404a), petitions to the registrars by 4 p.m. on the sixty-third (9 June,
      // § 9-400); the 2026 fixture says the same.
      const house = byKind(tracksOf(HOUSE, primary('2026-08-11')), 'party_primary');
      expect([
        house.petitionOpens?.value,
        house.petitionDue?.value,
        house.closesOn.value,
        house.closesTime?.value,
      ]).toEqual(['2026-05-26', '2026-06-09', '2026-06-09', '16:00']);
      expect(house.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
      expect(house.whereToFile?.value).toBe(
        'The registrars of voters of the towns in which the petition pages were circulated',
      );
      expect(house.fee?.value).toEqual({ kind: 'none' });
      // The Governor: forms from the one-hundred-fifth day (28 April), two per cent.
      const governor = byKind(tracksOf(GOVERNOR, primary('2026-08-11')), 'party_primary');
      expect(governor.petitionOpens?.value).toBe('2026-04-28');
      expect(governor.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 2 });
      expect(
        byKind(tracksOf(office('us-house'), primary('2026-08-11')), 'party_primary').signatures
          ?.value,
      ).toEqual({ kind: 'percent_of_registered', percent: 2 });
      // The general carries the nominating petition: the ninetieth day before 3 November, 5 August.
      const nominating = byKind(tracksOf(HOUSE, general('2026-11-03')), 'independent');
      expect(nominating.fee?.value).toEqual({ kind: 'none' });
      expect([nominating.petitionDue?.value, nominating.closesOn.value]).toEqual([
        '2026-08-05',
        '2026-08-05',
      ]);
      expect(nominating.whereToFile?.value).toBe(
        'The town clerk of the town in which the signers reside, or the Secretary of the State',
      );
    });
  });

  it('the convention route is a note, not a track', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'CT');
    const collect = plan.steps.find((s) => s.id === 'collect_signatures');
    expect(collect?.note?.ruleCitation).toBe('Conn. Gen. Stat. § 9-400(b)');
    expect(collect?.note?.quote).toContain('fifteen per cent of the votes of the convention');
    expect(
      rules
        .runPlan('governor', 'party_primary', '2026-03-01')
        ?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation,
    ).toBe('Conn. Gen. Stat. § 9-400(a)');
    const kinds = tracksOf(HOUSE, primary('2026-08-11', 'republican')).map((t) => t.track);
    expect(kinds).toEqual(['party_primary']);
  });

  it('signatures of a nominating petition', async () => {
    await eachZone(() => {
      // § 9-453d: the lesser of one per cent of the last vote for the office and 7,500.
      const of = (o: OfficeRef) =>
        byKind(tracksOf(o, general('2026-11-03')), 'independent').signatures?.value;
      expect(of(GOVERNOR)).toEqual({ kind: 'fixed', count: 7_500 });
      expect(of(COMPTROLLER)).toEqual({ kind: 'fixed', count: 7_500 });
      expect(of(office('us-senate'))).toEqual({ kind: 'fixed', count: 7_500 });
      expect(of(HOUSE)).toEqual({ kind: 'percent_of_votes', percent: 1, base: 'last_same_office' });
      expect(of(office('us-house'))).toEqual({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_same_office',
      });
    });
  });

  it('the write-in registration counts from early voting', async () => {
    await eachZone(() => {
      const writeIn = (date: string) => byKind(tracksOf(HOUSE, general(date)), 'write_in');
      // 2022: the fourteenth day before 8 November (§ 9-373a as revised to 2023), 25 October.
      expect([writeIn('2022-11-08').opensOn?.value, writeIn('2022-11-08').closesOn.value]).toEqual([
        '2022-08-10',
        '2022-10-25',
      ]);
      // 2026: early voting from the fifteenth day before 3 November (19 October, § 9-163aa), the
      // registration by the fourteenth day before that, Monday 5 October.
      expect(writeIn('2026-11-03').closesOn.value).toBe('2026-10-05');
      expect(writeIn('2026-11-03').whereToFile?.value).toBe('The Secretary of the State');
      // 2034: Monday 9 October is Columbus Day (§ 1-4), so § 9-2 makes the last day Tuesday 10.
      expect(writeIn('2034-11-07').closesOn.value).toBe('2034-10-10');
      expect(writeIn('2030-11-05').closesOn.value).toBe('2030-10-07');
      expect(tracksOf(HOUSE, primary('2026-08-11')).map((t) => t.track)).not.toContain('write_in');
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const contest of [primary('2026-08-11'), general('2026-11-03')]) {
        for (const t of tracksOf(GOVERNOR, contest)) {
          expect(t.closesTime?.value, t.track).toBe('16:00');
          expect(t.closesTime?.citation.quote, t.track).toContain("four o'clock p.m.");
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const types = ['governor', 'attorney-general', 'state-senate', 'state-house', 'us-house'];
      for (const type of types) {
        for (const year of [2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: office(type), year })) {
            const kinds = tracksOf(office(type), contest).map((t) => t.track);
            expect(new Set(kinds).size, `${type} ${contest.date}`).toBe(kinds.length);
          }
        }
      }
      expect(tracksOf({ ...HOUSE, trackSet: 'ct_muni_x' }, general('2026-11-03'))).toEqual([]);
      expect(tracksOf(HOUSE, general('2027-11-02'))).toEqual([]);
      expect(() => tracksOf(HOUSE, general('2020-11-03'))).toThrow(RangeError);
    });
  });

  it('no filing day of a petition moves', () => {
    // NeverRolls proofs, checked year by year to 2060: the primary petition's day is a Tuesday from
    // 6 to 12 June and the nominating petition's a Wednesday from 4 to 10 August, and no legal
    // holiday of § 1-4 falls in either week.
    for (let year = 2022; year <= 2060; year += 2) {
      const holidays = new Set(ctHolidays(year).holidays.map((h) => h.date));
      const p = byKind(tracksOf(HOUSE, primary(ctStatePrimary(year))), 'party_primary');
      expect(new Date(`${p.closesOn.value}T12:00:00Z`).getUTCDay(), p.closesOn.value).toBe(2);
      expect(holidays.has(p.closesOn.value), p.closesOn.value).toBe(false);
      const election = rules.contests({ office: HOUSE, year }).at(-1)?.date ?? '';
      const n = byKind(tracksOf(HOUSE, general(election)), 'independent');
      expect(new Date(`${n.closesOn.value}T12:00:00Z`).getUTCDay(), n.closesOn.value).toBe(3);
      expect(holidays.has(n.closesOn.value), n.closesOn.value).toBe(false);
    }
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      const trustee: OfficeRef = {
        ...office('pension-board', 'teachers-retirement-board-active-members'),
        partisan: null,
        schedule: CT_PENSION_BOARD,
        trackSet: CT_PENSION_BOARD_TRACKS,
      };
      for (const year of [2023, 2024, 2025, 2026, 2027]) {
        expect(rules.contests({ office: trustee, year })).toEqual([]);
      }
      expect(tracksOf(trustee, general('2026-11-03'))).toEqual([]);
      expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
    });
  });

  it('results have no computable certification day', () => {
    expect(rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(ctStatewidePart.runPlanOfficeTypes).toEqual(CT_RUN_PLAN_OFFICE_TYPES);
    for (const type of CT_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'CT');
          }).not.toThrow();
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            'Conn. Gen. Stat. § 9-604(a)',
          );
        }
      }
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for an unaffiliated filer', () => {
    const plan = rules.runPlan('state-house', 'independent', '2026-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'CT');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    // Only the party candidate's plan quotes the convention route.
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note).toBeNull();
    expect(plan.notarizationCents).toBeNull();
  });

  it('three published years per rule', () => {
    for (const decl of CT_STATEWIDE_DECLARED_RULES) {
      const years = new Set(
        CT_STATEWIDE_FIXTURES.flatMap((f) =>
          f.cases
            .filter((c) => c.office.trackSet === decl.trackSet)
            .filter((c) => c.expect.some((t) => t.track === decl.track))
            .map((c) => c.contest.date.slice(0, 4)),
        ),
      );
      expect([...years].sort(), decl.id).toEqual(['2022', '2024', '2026']);
    }
    expect(CT_STATEWIDE_STATE_TEST_CASES).toEqual([]);
  });
});
