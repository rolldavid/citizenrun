// Rhode Island's statewide family part, run alone on Rhode Island's legal holidays: the Department
// of State's published 2024 and 2026 election calendar guides and its 2022 press releases through
// the shared fixture checker, and cases whose expected dates are worked by hand from R.I. Const.
// art. IV, § 1, R.I. Gen. Laws §§ 17-1-7, 17-4-4, 17-12-4, 17-14-1, 17-14-4, 17-14-7, 17-14-11,
// 17-14-12, 17-14-13, 17-14-15 and 17-15-1 (with P.L. 2026, ch. 13) and the holidays of § 25-1-1,
// never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { RI_STATEWIDE_FIXTURES } from '../../__fixtures__/ri/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { riHolidays } from './holidays.ts';
import {
  RI_LEGISLATURE,
  RI_PARTISAN,
  RI_PENSION_BOARD,
  RI_PRIMARY_GENERAL,
  RI_RUN_PLAN_OFFICE_TYPES,
  RI_STATEWIDE,
  riPrimaryDate,
  riStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('RI', riStatewidePart, riHolidays);

const NEVER_ROLLS_DECLARATION =
  '§ 17-14-1: the declaration period closes on the last Wednesday in June that follows a Monday in June (24 to 30 June); § 17-14-11(a): nomination papers are due on the 60th day before the eighth Tuesday before the general election (that Tuesday is 7 to 13 September, so a Friday from 9 to 15 July). No legal holiday of § 25-1-1 falls on a weekday in either range (Juneteenth and its observed Monday fall by 21 June; Independence Day and its observed Monday by 6 July; Victory Day is a Monday in August), so § 17-1-7 never moves either day';

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ri.ri_partisan.party_primary',
    trackSet: RI_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  },
  {
    id: 'ri.ri_partisan.independent',
    trackSet: RI_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  },
];

const PARTISAN_OFFICE_TYPES = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'us-senate',
  'us-house',
  'state-senate',
  'state-house',
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'RI',
    rules,
    fixtures: RI_STATEWIDE_FIXTURES,
    declaredRules,
    // The state portal (the Department of State's press releases), the City of Providence (its
    // copies of the Department's calendar guides), the Department's and the Board's own hosts,
    // and the General Assembly's statutes and constitution.
    officialHosts: [
      'www.ri.gov',
      'providenceri.gov',
      'vote.sos.ri.gov',
      'elections.ri.gov',
      'webserver.rilegislature.gov',
      'rilegislature.gov',
    ],
    partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(officeTypeId: string, schedule: string, trackSet = RI_PARTISAN): OfficeRef {
  return {
    state: 'RI',
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const GOVERNOR = office('governor', RI_STATEWIDE);
const TREASURER = office('state-treasurer', RI_STATEWIDE);
const SENATE = office('state-senate', RI_LEGISLATURE);
const HOUSE = office('state-house', RI_LEGISLATURE);
const US_HOUSE = office('us-house', RI_PRIMARY_GENERAL);
const US_SENATE = office('us-senate', RI_PRIMARY_GENERAL);
const PENSION = { ...office('pension-board', RI_PENSION_BOARD, RI_PENSION_BOARD), partisan: null };
const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function only(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  expect(tracks.map((t) => t.track)).toEqual([kind]);
  const [track] = tracks;
  if (track === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return track;
}

const dates = (t: TrackOut) => ({
  opensOn: t.opensOn?.value ?? null,
  closesOn: t.closesOn.value,
  closesTime: t.closesTime?.value ?? null,
  petitionOpens: t.petitionOpens?.value ?? null,
  petitionDue: t.petitionDue?.value ?? null,
  withdrawal: t.withdrawalDeadline?.value ?? null,
});

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('RI statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...riStatewidePart.schedules, ...riStatewidePart.trackSets]) {
      expect(id).toMatch(/^ri_[a-z0-9_]+$/);
      // No id takes another family's prefix (D-950).
      expect(id).not.toMatch(/^ri_(county|muni|school|district|court|party)_/);
    }
    expect(riStatewidePart.family).toBe('statewide');
    // The family expansion test checks that the fragment names each of them and no other.
    expect(riStatewidePart.schedules).toEqual([
      'ri_primary_general',
      'ri_statewide',
      'ri_legislature',
      'ri_pension_board',
    ]);
    expect(riStatewidePart.trackSets).toEqual(['ri_partisan', 'ri_pension_board']);
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = riHolidays(2026);
      expect(calendar.state).toBe('RI');
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('R.I. Gen. Laws § 25-1-1');
        expect(holiday.citation.quote).toContain('(as Victory Day)');
        expect(holiday.citation.sourceUrl).toBe(
          'https://webserver.rilegislature.gov/Statutes/TITLE25/25-1/25-1-1.htm',
        );
      }
      // 2026: the third Mondays of January and February (19th, 16th), Rhode Island Independence
      // Day on Monday 4 May, the last Monday in May (25th), Juneteenth on a Friday, Independence
      // Day on a Saturday with Monday 6 July for state employees, the second Monday in August
      // (10th), election day on 3 November, Veterans' Day on a Wednesday, Thanksgiving the fourth
      // Thursday (26th) and Christmas on a Friday.
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        '2026-01-01 New Year’s Day',
        '2026-01-19 Dr. Martin Luther King, Jr.’s Birthday',
        '2026-02-16 Washington’s Birthday',
        '2026-05-04 Rhode Island Independence Day',
        '2026-05-25 Memorial Day',
        '2026-06-19 Juneteenth National Freedom Day',
        '2026-07-04 Independence Day',
        '2026-07-06 Independence Day (observed)',
        '2026-08-10 Victory Day',
        '2026-09-07 Labor Day',
        '2026-10-12 Columbus Day',
        '2026-11-03 Election day',
        '2026-11-11 Veterans’ Day',
        '2026-11-26 Thanksgiving Day',
        '2026-12-25 Christmas Day',
      ]);
      // 2023: no election day and no Juneteenth (before P.L. 2023, ch. 81); New Year's Day on a
      // Sunday, observed Monday 2 January.
      const in2023 = riHolidays(2023).holidays;
      expect(in2023.some((h) => h.name === 'Election day')).toBe(false);
      expect(in2023.some((h) => h.name.startsWith('Juneteenth'))).toBe(false);
      expect(in2023.find((h) => h.name === 'New Year’s Day (observed)')?.date).toBe('2023-01-02');
      expect(in2023[0]?.citation.citation).toBe(
        'R.I. Gen. Laws § 25-1-1 (before P.L. 2023, ch. 81)',
      );
      // 2027: Rhode Island Independence Day on a Tuesday is not moved; 2025: on a Sunday, the
      // Monday after it.
      expect(riHolidays(2025).holidays.find((h) => h.date === '2025-05-05')?.name).toBe(
        'Rhode Island Independence Day (observed)',
      );
      expect(() => riHolidays(2020)).toThrow(RangeError);
    });
  });

  it('statewide officers in gubernatorial years', async () => {
    await eachZone(() => {
      // Const. art. IV, § 1: quadrennially from 1994, so 2022, 2026 and 2030.
      expect(contestsOf(TREASURER, 2024)).toEqual([]);
      expect(contestsOf(TREASURER, 2026)).toEqual([
        '2026-09-09 primary democratic',
        '2026-09-09 primary republican',
        '2026-11-03 general',
      ]);
      expect(contestsOf(TREASURER, 2028)).toEqual([]);
      expect(contestsOf(GOVERNOR, 2022)).toEqual([
        '2022-09-13 primary democratic',
        '2022-09-13 primary republican',
        '2022-11-08 general',
      ]);
      expect(contestsOf(GOVERNOR, 2027)).toEqual([]);
      expect(
        rules.contests({ office: TREASURER, year: 2026 }).map((c) => c.dateCitation.citation),
      ).toEqual([
        'R.I. Gen. Laws § 17-15-1',
        'R.I. Gen. Laws § 17-15-1',
        'R.I. Const. art. IV, § 1',
      ]);
    });
  });

  it('the General Assembly and the federal offices every even year', async () => {
    await eachZone(() => {
      for (const o of [SENATE, HOUSE, US_HOUSE, US_SENATE]) {
        expect(contestsOf(o, 2024), o.officeTypeId).toEqual([
          '2024-09-10 primary democratic',
          '2024-09-10 primary republican',
          '2024-11-05 general',
        ]);
        expect(contestsOf(o, 2025), o.officeTypeId).toEqual([]);
      }
      expect(rules.contests({ office: US_HOUSE, year: 2024 }).at(-1)?.dateCitation.citation).toBe(
        'R.I. Gen. Laws § 17-4-4',
      );
      expect(() => rules.contests({ office: HOUSE, year: 2021 })).toThrow(RangeError);
    });
  });

  it('the primary moves to the Wednesday after a Labor Day Tuesday', async () => {
    await eachZone(() => {
      // The eighth Tuesday before the general: 13 September 2022, 10 September 2024, 8 September
      // 2026 (the day after Labor Day, 7 September: from P.L. 2026, ch. 13 the primary is on
      // Wednesday 9 September), 12 September 2028, 7 September 2032 (the day after Labor Day,
      // 6 September: Wednesday 8 September) and 9 September 2036 (Labor Day is 1 September, so the
      // Tuesday stands).
      expect([2022, 2024, 2026, 2028, 2032, 2036].map(riPrimaryDate)).toEqual([
        '2022-09-13',
        '2024-09-10',
        '2026-09-09',
        '2028-09-12',
        '2032-09-08',
        '2036-09-09',
      ]);
    });
  });

  it('the June declaration period', async () => {
    await eachZone(() => {
      // 2026: the last Monday, Tuesday and Wednesday in June are 22 to 24 June (29 June is a
      // Monday, but 1 July is not in June). Papers prepared within two business days of the state
      // committee's endorsements on Friday 26 June: Tuesday 30 June. Papers due on the 60th day
      // before Tuesday 8 September: Friday 10 July. Objections and withdrawals by the next
      // business day after the 54th day before it (Thursday 16 July): Friday 17 July.
      const party = only(
        rules.filingTracks({ office: HOUSE, contest: primary('2026-09-09') }),
        'party_primary',
      );
      expect(dates(party)).toEqual({
        opensOn: '2026-06-22',
        closesOn: '2026-06-24',
        closesTime: '16:00',
        petitionOpens: '2026-06-30',
        petitionDue: '2026-07-10',
        withdrawal: '2026-07-17',
      });
      const independent = only(
        rules.filingTracks({ office: HOUSE, contest: general('2026-11-03') }),
        'independent',
      );
      expect(dates(independent)).toEqual(dates(party));
      expect(party.closesOn.citation.citation).toBe('R.I. Gen. Laws § 17-14-1');
      expect(party.petitionDue?.citation.citation).toBe('R.I. Gen. Laws § 17-14-11(a)');
      // § 17-14-7(e) and § 17-14-1: 50 signers, filed with the local board.
      expect(party.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
      expect(party.whereToFile?.value).toBe(
        'The local board of canvassers of the city or town where the candidate is registered to vote',
      );
      expect(party.fee?.value).toEqual({ kind: 'none' });
      // 2024 and 2022: 24 to 26 June and 27 to 29 June; the papers due 12 July and 15 July; no
      // § 17-14-4 day before P.L. 2024, ch. 122 took effect.
      expect(
        dates(
          only(
            rules.filingTracks({ office: SENATE, contest: primary('2024-09-10') }),
            'party_primary',
          ),
        ),
      ).toEqual({
        opensOn: '2024-06-24',
        closesOn: '2024-06-26',
        closesTime: '16:00',
        petitionOpens: null,
        petitionDue: '2024-07-12',
        withdrawal: '2024-07-19',
      });
      expect(
        dates(
          only(
            rules.filingTracks({ office: GOVERNOR, contest: general('2022-11-08') }),
            'independent',
          ),
        ),
      ).toEqual({
        opensOn: '2022-06-27',
        closesOn: '2022-06-29',
        closesTime: '16:00',
        petitionOpens: null,
        petitionDue: '2022-07-15',
        withdrawal: '2022-07-22',
      });
    });
  });

  it('signers and the place to file by office', async () => {
    await eachZone(() => {
      const of = (o: OfficeRef) =>
        only(rules.filingTracks({ office: o, contest: primary('2026-09-09') }), 'party_primary');
      // § 17-14-7(a) to (e).
      expect(
        [GOVERNOR, US_SENATE, US_HOUSE, TREASURER, SENATE, HOUSE].map(
          (o) => of(o).signatures?.value,
        ),
      ).toEqual([
        { kind: 'fixed', count: 1_000 },
        { kind: 'fixed', count: 1_000 },
        { kind: 'fixed', count: 500 },
        { kind: 'fixed', count: 500 },
        { kind: 'fixed', count: 100 },
        { kind: 'fixed', count: 50 },
      ]);
      expect(of(TREASURER).signatures?.citation.citation).toBe('R.I. Gen. Laws § 17-14-7(c)');
      expect(of(GOVERNOR).whereToFile?.value).toBe(
        'Rhode Island Department of State, Elections Division',
      );
      expect(of(US_HOUSE).whereToFile?.value).toBe(
        'Rhode Island Department of State, Elections Division',
      );
    });
  });

  it('a holiday moves the papers when one is reached', async () => {
    await eachZone(() => {
      // In 2032 the declaration closes on Wednesday 30 June and the state committee's endorsements
      // on Friday 2 July; Monday 5 July is a holiday (4 July is a Sunday), so the second business
      // day after the endorsements, when the papers are prepared, is Wednesday 7 July.
      const party = only(
        rules.filingTracks({ office: HOUSE, contest: primary('2032-09-08') }),
        'party_primary',
      );
      expect([party.closesOn.value, party.petitionOpens?.value]).toEqual([
        '2032-06-30',
        '2032-07-07',
      ]);
    });
  });

  it('pension board seats have no computed election', () => {
    // § 36-8-4(c)(2): the retirement board gives each election.
    for (const year of [2024, 2025, 2026]) {
      expect(rules.contests({ office: PENSION, year })).toEqual([]);
    }
    expect(rules.filingTracks({ office: PENSION, contest: general('2026-11-03') })).toEqual([]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const o of [GOVERNOR, TREASURER, SENATE, HOUSE, US_HOUSE, US_SENATE]) {
        for (const year of [2022, 2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: o, year })) {
            const kinds = rules.filingTracks({ office: o, contest }).map((t) => t.track);
            expect(kinds, `${o.officeTypeId} ${contest.date}`).toEqual([
              contest.kind === 'primary' ? 'party_primary' : 'independent',
            ]);
          }
        }
      }
      // Another family's track set is not this part's.
      expect(
        rules.filingTracks({
          office: { ...HOUSE, trackSet: 'ri_muni_x' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('no certification day', () => {
    // §§ 17-22-5 and 17-22-6: the state board certifies once the count is done; no computable day.
    expect(rules.certificationDate({ office: HOUSE, contest: general('2026-11-03') })).toBeNull();
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of RI_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const tracks = rules.filingTracks({
            office: { ...office(fixtureCase.office.officeTypeId, ''), ...fixtureCase.office },
            contest: fixtureCase.contest,
          });
          for (const t of tracks) {
            if (t.closesTime !== null) {
              expect(t.closesTime.citation.citation, fixtureCase.id).toBe(
                'R.I. Gen. Laws § 17-14-1',
              );
              expect(t.closesTime.citation.quote, fixtureCase.id).toContain(
                'four o’clock (4:00) p.m.',
              );
            }
          }
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(riStatewidePart.runPlanOfficeTypes).toEqual(RI_RUN_PLAN_OFFICE_TYPES);
    for (const type of RI_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'RI');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'petition_due'],
            ['confirm_on_ballot', null],
          ]);
          expect(plan.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
            'R.I. Gen. Laws § 17-14-11(a)',
          );
        }
      }
      expect(rules.runPlan(type, 'nonpartisan', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2024-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('school-board', 'nonpartisan', '2026-03-01')).toBeNull();
  });
});
