import { describe, expect, it } from 'vitest';
import {
  SC_COURTS_FIXTURES,
  SC_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/sc/courts/index.ts';
import { PROBATE } from '../../__fixtures__/sc/courts/offices.ts';
import { evaluateFee } from '../../evaluate.ts';
import {
  checkMatchesCalendar,
  fixtureOffice,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_CONTEST_YEAR,
  isProbateYear,
  PROBATE_CYCLE,
  primaryDay,
  SC_COURT_PROBATE,
  scCourtsPart,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('SC', scCourtsPart);
const holidays = federalHolidayCalendar('SC');

const declaredRules: readonly RuleDeclaration[] = [
  {
    // 30 March 2024 was a Saturday: the calendar closes filing at noon on Monday 1 April.
    id: 'sc.sc_court_probate.party_primary',
    trackSet: SC_COURT_PROBATE,
    track: 'party_primary',
    rolled: {
      caseId: 'sc-2024-primary-probate',
      field: 'closesOn',
      unrolled: '2024-03-30',
      direction: 'next_business_day',
    },
  },
  {
    // 15 July 2018 was a Sunday, and the 2018 calendar takes petitions until noon on Monday 16 July:
    // that RolledCase is the state test's (SC_COURTS_STATE_TEST_CASES), proved on the state's 2018
    // holidays. Here the calendars the federal list serves are searched.
    id: 'sc.sc_court_probate.independent',
    trackSet: SC_COURT_PROBATE,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: {
        year: 2034,
        field: 'closesOn',
        unrolled: '2034-07-15',
        expected: '2034-07-17',
      },
      reason:
        'S.C. Code § 7-13-351: petitions by noon on 15 July, or the following Monday when 15 July is a Saturday or Sunday. 15 July was a Friday in 2022, a Monday in 2024 and a Wednesday in 2026; after 2028 the judges are next elected in 2030 (a Monday) and 2034, when 15 July is a Saturday and the petition is due on Monday 17 July.',
    },
  },
];

const STATE_ONLY: ReadonlySet<string> = new Set(SC_COURTS_STATE_TEST_CASES);
const familyFixtures: readonly RulesFixture[] = SC_COURTS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

describe('the courts part alone', () => {
  runStateRulesSuite({
    state: 'SC',
    rules,
    fixtures: familyFixtures,
    declaredRules,
    // The State Election Commission's host.
    officialHosts: ['scvotes.gov'],
    // The judges of probate are nominated at the party primaries (S.C. Code §§ 7-11-10, 7-13-40).
    partisanOfficeTypes: ['trial-judge'],
    partyPrimaryExempt: false,
  });
});

/** The fixture office as a whole office of the template: four-year terms, one stagger group. */
const probate: OfficeRef = {
  state: 'SC',
  countyGeoid: '45045',
  staggerGroup: 'A',
  termYears: 4,
  payAnnualCents: null,
  derivedCycle: null,
  ...PROBATE,
  jurisdictionKind: 'county',
  partisan: true,
  population: null,
};

const view = (contest: ContestRef) =>
  rules
    .filingTracks({ office: probate, contest })
    .map((t) => [
      t.track,
      t.opensOn?.value ?? null,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.petitionDue?.value ?? null,
    ]);

const contestView = (year: number) =>
  rules.contests({ office: probate, year }).map(({ date, kind, party }) => [date, kind, party]);

describe('South Carolina courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    // 2026: filing from noon on 16 March to noon on 30 March, petitions by noon on 15 July.
    expect(view({ date: '2026-06-09', kind: 'primary', party: 'democratic' })).toEqual([
      ['party_primary', '2026-03-16', '2026-03-30', '12:00', null],
    ]);
    expect(view({ date: '2026-11-03', kind: 'general', party: null })).toEqual([
      ['independent', null, '2026-07-15', '12:00', '2026-07-15'],
    ]);
    // 2024: 30 March a Saturday, filing closed on Monday 1 April; it opened on Saturday 16 March.
    expect(view({ date: '2024-06-11', kind: 'primary', party: 'republican' })).toEqual([
      ['party_primary', '2024-03-16', '2024-04-01', '12:00', null],
    ]);
    // 2018: 15 July a Sunday, petitions until Monday 16 July.
    expect(view({ date: '2018-11-06', kind: 'general', party: null })).toEqual([
      ['independent', null, '2018-07-16', '12:00', '2018-07-16'],
    ]);
    expect(SC_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '09c81dcfbb954da7cbd675b29eef3ca544fe60716c552045d3ee9695a97949b8',
      '793d54f58ca8667b4bbe7820bbebe442b397774d2a79b9c67736a551551d3ec7',
      'ee0136d0e42fff988acbabaeaf9f8e670ffb04655319cc244384bf5c402895c2',
      '6ae36bc7c1d02f4c0e9ec9dacf8c32d546204930b6a5119117adb6ddca3b4955',
    ]);
  });

  it("the 2018 calendar's petition case matches the part", () => {
    // Its dates need no holiday list, so they are matched here; its roll is the state test's.
    expect(SC_COURTS_STATE_TEST_CASES).toEqual(['sc-2018-general-probate']);
    const [first] = SC_COURTS_FIXTURES;
    expect(first?.source.title).toContain('2018 Election Calendar');
    if (first !== undefined) {
      expect(
        checkMatchesCalendar({
          state: 'SC',
          rules,
          fixtures: [{ ...first, cases: first.cases.filter((c) => STATE_ONLY.has(c.id)) }],
          declaredRules,
          officialHosts: ['scvotes.gov'],
          partisanOfficeTypes: ['trial-judge'],
          partyPrimaryExempt: false,
        }),
      ).toEqual([]);
    }
  });

  it('ids carry the family prefix', () => {
    expect(scCourtsPart.family).toBe('courts');
    expect(scCourtsPart.schedules).toEqual(['sc_court_probate']);
    expect(scCourtsPart.trackSets).toEqual(['sc_court_probate']);
    for (const id of [...scCourtsPart.schedules, ...scCourtsPart.trackSets]) {
      expect(id.startsWith('sc_court_')).toBe(true);
      // The fixtures carry the fragment's ids; that the fragment names each is checked by its
      // expansion test.
      expect(
        SC_COURTS_FIXTURES.some((f) =>
          f.cases.some((c) => c.office.schedule === id || c.office.trackSet === id),
        ),
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of SC_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('SC', fixtureCase.office, fixtureCase.id);
        const year = Number(fixtureCase.contest.date.slice(0, 4));
        if (year < FIRST_CONTEST_YEAR) {
          continue;
        }
        for (const out of rules.contests({ office, year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          const want: TrackKind[] =
            out.kind === 'primary'
              ? ['party_primary']
              : out.kind === 'general'
                ? ['independent']
                : [];
          expect(kinds).toEqual(want);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(scCourtsPart.runPlanOfficeTypes).toEqual(['trial-judge']);
    for (const on of ['2026-01-02', '2027-01-01']) {
      for (const track of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan('trial-judge', track, on);
        expect(plan).not.toBeNull();
        if (plan === null) {
          continue;
        }
        expect(() => {
          assertRunPlanTemplate(plan, 'SC');
        }).not.toThrow();
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
          ['check_eligibility', 'always', null, []],
          ['choose_ballot_line', 'partisan', null, []],
          ['collect_signatures', 'signatures', 'petition_due', ['petition']],
          ['prepare_declaration', 'always', 'closes_on', ['declaration']],
          ['pay_filing_fee', 'fee', 'closes_on', []],
          ['file_paperwork', 'always', 'closes_on', []],
          ['confirm_on_ballot', 'always', null, []],
        ]);
        expect(plan.steps[0]?.note?.ruleCitation).toBe('S.C. Code § 14-23-1040');
      }
    }
    // The party candidate's statement of intention: subsection (C) until 2027, then (E).
    expect(
      rules.runPlan('trial-judge', 'party_primary', '2026-01-02')?.steps[3]?.note?.ruleCitation,
    ).toBe('S.C. Code § 7-11-15(C)');
    const from2027 = rules.runPlan('trial-judge', 'party_primary', '2027-01-01');
    expect(from2027?.validFrom).toBe('2027-01-01');
    expect(from2027?.steps[3]?.note?.ruleCitation).toBe('S.C. Code § 7-11-15(E)');
    // The petition candidate: the signatures and the county board's deadline.
    const petition = rules.runPlan('trial-judge', 'independent', '2026-01-02');
    expect(petition?.steps[2]?.note?.ruleCitation).toBe('S.C. Code § 7-11-70');
    expect(petition?.steps[5]?.note?.ruleCitation).toBe('S.C. Code § 7-13-351');
    // No plan for another type, a track the part does not give, no track, or before 2018's text.
    expect(rules.runPlan('sheriff', 'party_primary', '2026-01-02')).toBeNull();
    expect(rules.runPlan('trial-judge', 'write_in', '2026-01-02')).toBeNull();
    expect(rules.runPlan('trial-judge', null, '2026-01-02')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2018-03-14')).toBeNull();
  });

  it('the judges are elected every fourth year from 1958', () => {
    expect(PROBATE_CYCLE.quote).toContain('reckoning from the year 1958');
    expect([2018, 2020, 2022, 2024, 2026, 2028, 2030].filter(isProbateYear)).toEqual([
      2018, 2022, 2026, 2030,
    ]);
    expect(contestView(2024)).toEqual([]);
    expect(contestView(2027)).toEqual([]);
    expect(contestView(2028)).toEqual([]);
    // 2030: the second Tuesday of June, two weeks later, and the Tuesday after the first Monday of
    // November, worked by hand.
    expect(primaryDay(2030)).toBe('2030-06-11');
    expect(contestView(2030)).toEqual([
      ['2030-06-11', 'primary', 'democratic'],
      ['2030-06-11', 'primary', 'republican'],
      ['2030-06-25', 'primary_runoff', 'democratic'],
      ['2030-06-25', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('a runoff follows its contest', () => {
    // The calendars' Primary Runoffs: 28 June 2022 and 23 June 2026, each two weeks after its primary.
    for (const [year, primary, runoff] of [
      [2022, '2022-06-14', '2022-06-28'],
      [2026, '2026-06-09', '2026-06-23'],
    ] as const) {
      const out = rules.contests({ office: probate, year });
      for (const party of ['democratic', 'republican']) {
        const first = out.find((c) => c.kind === 'primary' && c.party === party);
        const second = out.find((c) => c.kind === 'primary_runoff' && c.party === party);
        expect(first?.date).toBe(primary);
        expect(second?.date).toBe(runoff);
        expect(second?.dateCitation.citation).toBe('S.C. Code § 7-13-50');
      }
      // No runoff follows the general election.
      expect(out.filter((c) => c.kind === 'general_runoff')).toEqual([]);
    }
  });

  it('a runoff takes no filing', () => {
    for (const year of [2022, 2026, 2030]) {
      for (const out of rules.contests({ office: probate, year })) {
        if (out.kind === 'primary_runoff') {
          expect(
            rules.filingTracks({
              office: probate,
              contest: { date: out.date, kind: out.kind, party: out.party },
            }),
          ).toEqual([]);
        }
      }
    }
  });

  it('no write-in track without a filing rule', () => {
    for (const year of [2018, 2022, 2024, 2026, 2028, 2030]) {
      for (const contest of [
        { date: primaryDay(year), kind: 'primary', party: 'democratic' },
        { date: `${String(year)}-11-0${year === 2018 ? '6' : '3'}`, kind: 'general', party: null },
      ] as const) {
        const tracks = rules.filingTracks({ office: probate, contest }).map((t) => t.track);
        expect(tracks).not.toContain('write_in');
      }
    }
  });

  it('no closing hour without a source', () => {
    const [primary] = rules.filingTracks({
      office: probate,
      contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
    });
    expect(primary?.closesTime?.value).toBe('12:00');
    expect(primary?.closesTime?.citation.quote).toContain('noon on March thirtieth');
    const [petition] = rules.filingTracks({
      office: probate,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(petition?.closesTime?.value).toBe('12:00');
    expect(petition?.closesTime?.citation.quote).toContain("twelve o'clock noon on July fifteenth");
  });

  it('the filing fee, the signatures and the place to file are the cited ones', () => {
    const [primary] = rules.filingTracks({
      office: probate,
      contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
    });
    // One percent of a four-year term's salary.
    expect(primary?.fee?.value).toEqual({
      kind: 'percent_of_annual_pay',
      percent: 4,
      minimumCents: 10_000,
    });
    expect(primary?.fee?.citation.citation).toBe('S.C. Code § 7-13-40');
    if (primary?.fee != null) {
      expect(evaluateFee(primary.fee.value, { ...probate, payAnnualCents: 9_000_000 })).toBe(
        360_000,
      );
    }
    expect(primary?.whereToFile?.value).toBe(
      'the county board of voter registration and elections',
    );
    expect(primary?.whereToFile?.citation.citation).toBe('S.C. Code § 7-11-15(A)(3)');
    expect(primary?.signatures?.value).toEqual({ kind: 'none' });
    const [petition] = rules.filingTracks({
      office: probate,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(petition?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
    expect(petition?.signatures?.citation.quote).toContain('more than ten thousand');
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
    expect(petition?.fee?.citation.sourceUrl).toBe('https://scvotes.gov/candidates/');
    expect(petition?.whereToFile?.citation.citation).toBe('S.C. Code § 7-11-70');
  });

  it('the 2027 text moves the opening and the closing off a weekend', () => {
    // 2030: 16 March a Saturday, filing opens at noon on Monday 18 March; 25 March a Monday.
    expect(view({ date: '2030-06-11', kind: 'primary', party: 'democratic' })).toEqual([
      ['party_primary', '2030-03-18', '2030-03-25', '12:00', null],
    ]);
    const [open2030] = rules.filingTracks({
      office: probate,
      contest: { date: '2030-06-11', kind: 'primary', party: 'democratic' },
    });
    expect(open2030?.opensOn?.citation.citation).toBe('S.C. Code § 7-11-15(A) (2026 Act No. 137)');
    expect(open2030?.fee?.citation.citation).toBe('S.C. Code § 7-11-15(B) (2026 Act No. 137)');
    // 2028 (a countywide office's dates): 25 March a Saturday, filing closes on Monday 27 March;
    // 15 July a Saturday, petitions by Monday 17 July.
    expect(view({ date: '2028-06-13', kind: 'primary', party: 'republican' })).toEqual([
      ['party_primary', '2028-03-16', '2028-03-27', '12:00', null],
    ]);
    expect(view({ date: '2028-11-07', kind: 'general', party: null })).toEqual([
      ['independent', null, '2028-07-17', '12:00', '2028-07-17'],
    ]);
  });

  it('certification follows the county canvass', () => {
    // The Thursday after the primary and the runoff, the Saturday after the general (§ 7-17-20).
    const at = (contest: ContestRef) => rules.certificationDate({ office: probate, contest });
    expect(at({ date: '2026-06-09', kind: 'primary', party: 'democratic' })?.value).toBe(
      '2026-06-11',
    );
    expect(at({ date: '2026-06-23', kind: 'primary_runoff', party: 'democratic' })?.value).toBe(
      '2026-06-25',
    );
    const general = at({ date: '2026-11-03', kind: 'general', party: null });
    expect(general?.value).toBe('2026-11-07');
    expect(general?.citation.citation).toBe('S.C. Code § 7-17-20');
    expect(at({ date: '2016-11-08', kind: 'general', party: null })).toBeNull();
  });

  it('another schedule or track set, or a year before those served, is refused', () => {
    const other: OfficeRef = { ...probate, schedule: 'sc_county', trackSet: 'sc_county' };
    expect(() => scCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      scCourtsPart.filingTracks(
        { office: other, contest: { date: '2026-11-03', kind: 'general', party: null } },
        holidays,
      ),
    ).toThrow(RangeError);
    // No contest before the first year a publication read names the parties.
    expect(() => rules.contests({ office: probate, year: 2018 })).toThrow(RangeError);
    expect(
      rules.filingTracks({
        office: probate,
        contest: { date: '2014-11-04', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });
});
