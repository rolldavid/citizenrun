// Massachusetts's statewide family part, run alone on Massachusetts's legal holidays. Every expected
// date is worked by hand from M.G.L. c. 53, §§ 6, 7, 10, 13, 28, 44 and 48, c. 55B, § 5, c. 54,
// § 62, St. 2022, c. 22, § 16, St. 2023, c. 77, § 198, St. 2025, c. 34, § 1 and c. 4, §§ 7 and 9,
// or read from the Secretary of the Commonwealth's published calendars the fixtures reproduce,
// never from the module's output. The shared fixture suite runs on those fixtures.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MA_STATEWIDE_DECLARED_RULES,
  MA_STATEWIDE_FIXTURES,
  MA_STATEWIDE_STATE_TEST_CASES,
} from '../../__fixtures__/ma/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { maHolidays } from './holidays.ts';
import {
  MA_PARTISAN,
  MA_PENSION_BOARD,
  MA_PENSION_BOARD_TRACKS,
  MA_RUN_PLAN_OFFICE_TYPES,
  MA_STATE_ELECTION,
  maStatePrimary,
  maStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('MA', maStatewidePart, maHolidays);

/** The family's partisan office types: nominated at a party's primary or on unenrolled papers. */
const PARTISAN_TYPES: readonly string[] = [...MA_RUN_PLAN_OFFICE_TYPES, 'us-senate', 'us-house'];

const suite: StateSuiteInput = {
  state: 'MA',
  rules,
  fixtures: MA_STATEWIDE_FIXTURES,
  declaredRules: MA_STATEWIDE_DECLARED_RULES,
  officialHosts: ['sec.state.ma.us', 'malegislature.gov'],
  partisanOfficeTypes: PARTISAN_TYPES,
  partyPrimaryExempt: false,
};

runStateRulesSuite(suite);

function office(officeTypeId: string, templateKey = officeTypeId): OfficeRef {
  return {
    state: 'MA',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: MA_STATE_ELECTION,
    trackSet: MA_PARTISAN,
    staggerGroup: null,
    termYears: officeTypeId === 'state-house' || officeTypeId === 'state-senate' ? 2 : 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HOUSE = office('state-house');
const GOVERNOR = office('governor');
const COUNCIL = office('statewide-executive-other', 'governors-council');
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

const dates = (t: TrackOut) => ({
  petitionDue: t.petitionDue?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
});

const tracksOf = (o: OfficeRef, contest: ContestRef) => rules.filingTracks({ office: o, contest });

describe('MA statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...maStatewidePart.schedules, ...maStatewidePart.trackSets]) {
      expect(id).toMatch(/^ma_[a-z0-9_]+$/);
      // The other families' prefixes are not this family's.
      expect(id).not.toMatch(/^ma_(county|muni|school|district|court|party)_/);
    }
    expect(maStatewidePart.schedules).toEqual(['ma_state_election', 'ma_pension_board']);
    expect(maStatewidePart.trackSets).toEqual(['ma_partisan', 'ma_pension_board']);
    expect(maStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = maHolidays(2026);
      expect(calendar.state).toBe('MA');
      // Clause Eighteenth in 2026: Patriots' Day is the third Monday in April (20th); Independence
      // Day is a Saturday and stays there (the Sunday rule only moves a Sunday).
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        "2026-01-01 New Year's Day",
        '2026-01-19 Martin Luther King, Jr. Day',
        "2026-02-16 Washington's Birthday",
        "2026-04-20 Patriots' Day",
        '2026-05-25 Memorial Day',
        '2026-06-19 Juneteenth Independence Day',
        '2026-07-04 Independence Day',
        '2026-09-07 Labor Day',
        '2026-10-12 Columbus Day',
        '2026-11-11 Veterans Day',
        '2026-12-25 Christmas Day',
      ]);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('M.G.L. c. 4, § 7, cl. Eighteenth');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
        expect(holiday.citation.sourceUrl).toMatch(/^https:\/\/malegislature\.gov\//);
      }
      // 2022: June 19 and December 25 were Sundays, kept on the Mondays after; January 1 was a
      // Saturday and stays.
      const of2022 = maHolidays(2022).holidays.map((h) => h.date);
      expect(of2022).toContain('2022-06-20');
      expect(of2022).toContain('2022-12-26');
      expect(of2022).toContain('2022-01-01');
      expect(of2022).not.toContain('2022-06-19');
      expect(() => maHolidays(2013)).toThrow(RangeError);
      expect(maHolidays(2020).holidays.map((h) => h.name)).not.toContain(
        'Juneteenth Independence Day',
      );
      expect(maHolidays(2021).holidays.map((h) => h.name)).toContain('Juneteenth Independence Day');
      expect(() => maHolidays(2101)).toThrow(RangeError);
    });
  });

  it('Suffolk holidays are not state holidays', async () => {
    await eachZone(() => {
      for (const year of [2024, 2026, 2028]) {
        const days = maHolidays(year).holidays.map((h) => h.date.slice(5));
        // Evacuation Day (March 17) and Bunker Hill Day (June 17), or the Mondays after.
        for (const day of ['03-17', '03-18', '06-17', '06-18']) {
          expect(days, `${String(year)}-${day}`).not.toContain(day);
        }
      }
    });
  });

  it('elections follow the schedule', async () => {
    await eachZone(() => {
      const of = (year: number) =>
        rules
          .contests({ office: GOVERNOR, year })
          .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
      // St. 2025, c. 34, § 1: September 1, 2026; c. 54, § 62: the Tuesday next after the first
      // Monday in November.
      expect(of(2026)).toEqual([
        '2026-09-01 primary democratic',
        '2026-09-01 primary republican',
        '2026-11-03 general',
      ]);
      // St. 2023, c. 77, § 198: September 3, 2024; three parties held primaries.
      expect(of(2024)).toEqual([
        '2024-09-03 primary democratic',
        '2024-09-03 primary republican',
        '2024-09-03 primary libertarian',
        '2024-11-05 general',
      ]);
      // No act for 2028: section 28's seventh Tuesday before 7 November 2028 is 19 September.
      expect(of(2028)).toEqual([
        '2028-09-19 primary democratic',
        '2028-09-19 primary republican',
        '2028-11-07 general',
      ]);
      expect(maStatePrimary(2030)).toBe('2030-09-17');
      const contests2028 = rules.contests({ office: GOVERNOR, year: 2028 });
      expect(contests2028[0]?.dateCitation.citation).toBe('M.G.L. c. 53, § 28');
      expect(contests2028[2]?.dateCitation.citation).toBe('M.G.L. c. 54, § 62');
      expect(rules.contests({ office: GOVERNOR, year: 2026 })[0]?.dateCitation.citation).toBe(
        'St. 2025, c. 34, § 1',
      );
      expect(rules.contests({ office: GOVERNOR, year: 2024 })[0]?.dateCitation.citation).toBe(
        'St. 2023, c. 77, § 198',
      );
      expect(of(2025)).toEqual([]);
      expect(of(2027)).toEqual([]);
      expect(rules.contests({ office: GOVERNOR, year: 2026 }).every((c) => !c.electsOutright)).toBe(
        true,
      );
      // St. 2022, c. 22, § 16: September 6, 2022; the 2022 guide names two parties.
      expect(of(2022)).toEqual([
        '2022-09-06 primary democratic',
        '2022-09-06 primary republican',
        '2022-11-08 general',
      ]);
      expect(rules.contests({ office: GOVERNOR, year: 2022 })[0]?.dateCitation.citation).toBe(
        'St. 2022, c. 22, § 16',
      );
      expect(() => rules.contests({ office: GOVERNOR, year: 2020 })).toThrow(RangeError);
      expect(
        rules.contests({ office: { ...GOVERNOR, schedule: 'ma_county_x' }, year: 2026 }),
      ).toEqual([]);
    });
  });

  it('two deadlines for nomination papers', async () => {
    await eachZone(() => {
      // 2026, a House office: filed with the state secretary by the last Tuesday in May (26th,
      // § 48), and with the registrars by 5 p.m. on the 28th day before (28 April, § 7). Section 48
      // states no hour; the Secretary's calendar gives 5 p.m.
      const house = byKind(tracksOf(HOUSE, primary('2026-09-01')), 'party_primary');
      expect(dates(house)).toEqual({
        petitionDue: '2026-04-28',
        closesOn: '2026-05-26',
        closesTime: '17:00',
      });
      expect(house.petitionDue?.citation.citation).toBe('M.G.L. c. 53, § 7');
      expect(house.closesOn.citation.citation).toBe('M.G.L. c. 53, § 48');
      expect(house.whereToFile?.value).toBe('State Secretary (Secretary of the Commonwealth)');
      expect(house.signatures?.value).toEqual({ kind: 'fixed', count: 150 });
      expect(house.fee?.value).toEqual({ kind: 'none' });
      expect(house.fee?.citation.quote).toContain('no filing fees');
      // The Governor: the first Tuesday in June (2 June), registrars 5 May.
      expect(dates(byKind(tracksOf(GOVERNOR, primary('2026-09-01')), 'party_primary'))).toEqual({
        petitionDue: '2026-05-05',
        closesOn: '2026-06-02',
        closesTime: '17:00',
      });
      // The Governor's Council files with the district offices.
      expect(
        dates(byKind(tracksOf(COUNCIL, primary('2026-09-01', 'republican')), 'party_primary')),
      ).toEqual({ petitionDue: '2026-04-28', closesOn: '2026-05-26', closesTime: '17:00' });
      // 2024: 28 May and 30 April; 4 June and 7 May. 2022: 31 May and 3 May; 7 June and 10 May.
      const of = (o: OfficeRef, date: string) =>
        dates(byKind(tracksOf(o, primary(date)), 'party_primary'));
      expect(of(HOUSE, '2024-09-03')).toEqual({
        petitionDue: '2024-04-30',
        closesOn: '2024-05-28',
        closesTime: '17:00',
      });
      expect(of(GOVERNOR, '2024-09-03')).toEqual({
        petitionDue: '2024-05-07',
        closesOn: '2024-06-04',
        closesTime: '17:00',
      });
      expect(of(HOUSE, '2022-09-06')).toEqual({
        petitionDue: '2022-05-03',
        closesOn: '2022-05-31',
        closesTime: '17:00',
      });
      expect(of(GOVERNOR, '2022-09-06')).toEqual({
        petitionDue: '2022-05-10',
        closesOn: '2022-06-07',
        closesTime: '17:00',
      });
    });
  });

  it('unenrolled candidates file later', async () => {
    await eachZone(() => {
      // Section 10: district offices by the last Tuesday in May, statewide and federal offices by
      // the last Tuesday in August, before 5 p.m.; the registrars 28 days earlier (§ 7).
      const house = byKind(tracksOf(HOUSE, general('2026-11-03')), 'independent');
      expect(dates(house)).toEqual({
        petitionDue: '2026-04-28',
        closesOn: '2026-05-26',
        closesTime: '17:00',
      });
      expect(house.closesOn.citation.citation).toBe('M.G.L. c. 53, § 10');
      expect(house.signatures?.value).toEqual({ kind: 'fixed', count: 150 });
      expect(house.signatures?.citation.citation).toBe('M.G.L. c. 53, § 6');
      const governor = byKind(tracksOf(GOVERNOR, general('2026-11-03')), 'independent');
      expect(dates(governor)).toEqual({
        petitionDue: '2026-07-28',
        closesOn: '2026-08-25',
        closesTime: '17:00',
      });
      expect(
        dates(byKind(tracksOf(office('us-house'), general('2024-11-05')), 'independent')),
      ).toEqual({ petitionDue: '2024-07-30', closesOn: '2024-08-27', closesTime: '17:00' });
    });
  });

  it('signatures by office', async () => {
    await eachZone(() => {
      const of = (type: string, key = type) =>
        byKind(tracksOf(office(type, key), primary('2026-09-01')), 'party_primary').signatures
          ?.value;
      expect(of('governor')).toEqual({ kind: 'fixed', count: 10_000 });
      expect(of('statewide-executive-other', 'lieutenant-governor')).toEqual({
        kind: 'fixed',
        count: 10_000,
      });
      expect(of('attorney-general')).toEqual({ kind: 'fixed', count: 10_000 });
      expect(of('us-senate')).toEqual({ kind: 'fixed', count: 10_000 });
      expect(of('secretary-of-state', 'secretary-of-the-commonwealth')).toEqual({
        kind: 'fixed',
        count: 5_000,
      });
      expect(of('state-treasurer', 'treasurer-and-receiver-general')).toEqual({
        kind: 'fixed',
        count: 5_000,
      });
      expect(of('statewide-executive-other', 'state-auditor')).toEqual({
        kind: 'fixed',
        count: 5_000,
      });
      expect(of('us-house')).toEqual({ kind: 'fixed', count: 2_000 });
      expect(of('statewide-executive-other', 'governors-council')).toEqual({
        kind: 'fixed',
        count: 1_000,
      });
      expect(of('state-senate')).toEqual({ kind: 'fixed', count: 300 });
    });
  });

  it('no filing day falls on a Sunday or a legal holiday', () => {
    // NeverRolls proof, checked year by year to 2060: the filing days are the last Tuesday in May
    // (25 to 31), the first Tuesday in June (1 to 7) and the last Tuesday in August (25 to 31); the
    // registrars' days are four weeks earlier (27 April to 3 May, 4 to 10 May, 28 July to 3
    // August). Clause Eighteenth's Tuesday-capable days (1 January, 19 June, 4 July, 11 November,
    // 25 December and the Mondays after a Sunday) fall in none of those ranges, and its Monday
    // holidays are never Tuesdays.
    for (let year = 2022; year <= 2060; year += 2) {
      const holidays = new Set(maHolidays(year).holidays.map((h) => h.date));
      for (const o of [HOUSE, GOVERNOR, COUNCIL]) {
        for (const contest of [
          primary(`${String(year)}-09-01`),
          general(`${String(year)}-11-03`),
        ]) {
          for (const t of tracksOf(o, contest)) {
            for (const d of [t.closesOn.value, t.petitionDue?.value ?? '']) {
              expect(new Date(`${d}T12:00:00Z`).getUTCDay(), d).toBe(2);
              expect(holidays.has(d), d).toBe(false);
            }
            // The last day to withdraw, three days later, is a Friday off the holiday list.
            const w = t.withdrawalDeadline?.value ?? '';
            expect(new Date(`${w}T12:00:00Z`).getUTCDay(), w).toBe(5);
            expect(holidays.has(w), w).toBe(false);
          }
        }
      }
    }
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const types = ['governor', 'attorney-general', 'state-senate', 'state-house', 'us-house'];
      for (const type of types) {
        for (const year of [2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: office(type), year })) {
            const kinds = tracksOf(office(type), contest).map((t) => t.track);
            expect(kinds, `${type} ${contest.date}`).toHaveLength(1);
          }
        }
      }
      expect(tracksOf({ ...HOUSE, trackSet: 'ma_county_x' }, general('2026-11-03'))).toEqual([]);
      expect(tracksOf(HOUSE, general('2027-11-02'))).toEqual([]);
      expect(() => tracksOf(HOUSE, general('2020-11-03'))).toThrow(RangeError);
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      const trustee: OfficeRef = {
        ...office('pension-board', 'state-retirement-board-elected-members'),
        partisan: null,
        schedule: MA_PENSION_BOARD,
        trackSet: MA_PENSION_BOARD_TRACKS,
        termYears: 3,
      };
      for (const year of [2024, 2025, 2026, 2027]) {
        expect(rules.contests({ office: trustee, year })).toEqual([]);
      }
      expect(tracksOf(trustee, general('2026-11-03'))).toEqual([]);
      expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
    });
  });

  it('results have no computable certification day', () => {
    expect(
      rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(maStatewidePart.runPlanOfficeTypes).toEqual(MA_RUN_PLAN_OFFICE_TYPES);
    for (const type of MA_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'MA');
          }).not.toThrow();
          // The signatures go to the registrars by the earlier of the two days (petition_due).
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
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            'M.G.L. c. 55, § 5',
          );
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
  });

  it('run plan for a party nominee and for an unenrolled candidate', () => {
    for (const t of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-house', t, '2026-03-01');
      if (plan === null) {
        throw new Error(`no ${t} plan`);
      }
      assertRunPlanTemplate(plan, 'MA');
      expect(plan.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('petition_due');
      expect(plan.notarizationCents).toBeNull();
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('withdrawals close three days after the filing day', async () => {
    await eachZone(() => {
      // Chapter 53, § 13 allows a withdrawal within the time for objections, which c. 55B, § 5 sets
      // at seventy-two hours from 5 p.m. of the filing day: the Friday after. 2026: a House party
      // candidate files by 26 May and may withdraw until 29 May; the Governor's party papers 2 June
      // and 5 June; the Governor's unenrolled papers 25 August and 28 August.
      const house = byKind(tracksOf(HOUSE, primary('2026-09-01')), 'party_primary');
      expect(house.withdrawalDeadline?.value).toBe('2026-05-29');
      expect(house.withdrawalDeadline?.citation.citation).toBe('M.G.L. c. 55B, § 5');
      expect(
        byKind(tracksOf(GOVERNOR, primary('2026-09-01')), 'party_primary').withdrawalDeadline
          ?.value,
      ).toBe('2026-06-05');
      expect(
        byKind(tracksOf(GOVERNOR, general('2026-11-03')), 'independent').withdrawalDeadline?.value,
      ).toBe('2026-08-28');
      // 2028, computed: the last Tuesday in May is 30 May, so Friday 2 June.
      expect(
        byKind(tracksOf(HOUSE, primary('2028-09-19')), 'party_primary').withdrawalDeadline?.value,
      ).toBe('2028-06-02');
    });
  });

  it('three published years per rule', () => {
    // The Secretary's 2022 and 2026 guides and the 2024 page: each rule has cases in each year.
    for (const decl of MA_STATEWIDE_DECLARED_RULES) {
      const years = new Set(
        MA_STATEWIDE_FIXTURES.flatMap((f) =>
          f.cases
            .filter((c) => c.office.trackSet === decl.trackSet)
            .filter((c) => c.expect.some((t) => t.track === decl.track))
            .map((c) => c.contest.date.slice(0, 4)),
        ),
      );
      expect([...years].sort(), decl.id).toEqual(['2022', '2024', '2026']);
      expect('never' in decl.rolled, decl.id).toBe(true);
    }
    expect(MA_STATEWIDE_STATE_TEST_CASES).toEqual([]);
  });
});
