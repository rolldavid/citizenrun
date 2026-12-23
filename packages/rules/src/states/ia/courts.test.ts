import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  COURT_OF_APPEALS_JUDGE,
  IA_COURTS_DECLARED_RULES,
  IA_COURTS_FIXTURES,
  IA_COURTS_STATUTE_CASES,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/ia/courts/index.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkThreeYearsAndRoll,
  checkValidFrom,
  fixtureOffice,
  isStatuteCase,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DECLARATION_DAYS_BEFORE,
  declarationDue,
  FIRST_SERVED_DATE,
  IA_COURT_OFFICE_TYPES,
  IA_COURT_RETENTION,
  IA_COURT_RETENTION_PLAN,
  iaCourtsPart,
} from './courts.ts';

/**
 * The part alone with the federal holidays: the declaration's last day falls from July 21 to 27,
 * when no Iowa holiday falls, so no case waits for the state's own list.
 */
const rules = partRulesForTest('IA', iaCourtsPart);
const holidays = federalHolidayCalendar('IA');

/** The published calendar with the statute cases that make up three years (D-967, D-969). */
const fixtures: readonly RulesFixture[] = [...IA_COURTS_FIXTURES, ...IA_COURTS_STATUTE_CASES];

const suite: StateSuiteInput = {
  state: 'IA',
  rules,
  fixtures,
  declaredRules: IA_COURTS_DECLARED_RULES,
  officialHosts: ['johnsoncountyiowa.gov', 'www.legis.iowa.gov'],
  // Every justice and judge stands for retention on the judicial ballot: no partisan court office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: true,
};

describe('the courts part alone', () => {
  runStateRulesSuite(suite);
});

const supreme: OfficeRef = fixtureOffice('IA', SUPREME_COURT_JUSTICE, 'supreme court');
const appeals: OfficeRef = fixtureOffice('IA', COURT_OF_APPEALS_JUDGE, 'court of appeals');
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };
const ALL_TRACKS: (TrackKind | null)[] = [
  'incumbent',
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  null,
];

describe('Iowa courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
      ]).toEqual([]);
    });
    for (const office of [supreme, appeals]) {
      expect(
        rules.contests({ office, year: 2026 }).map(({ date, kind, party }) => [date, kind, party]),
      ).toEqual([['2026-11-03', 'retention', null]]);
      const tracks = rules.filingTracks({ office, contest: GENERAL_2026 });
      expect(tracks.map((t) => [t.track, t.opensOn, t.closesOn.value])).toEqual([
        ['incumbent', null, '2026-07-22'],
      ]);
    }
    expect(IA_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '7d700f785d1c048ca22895aaf1a7463ec6bdf7e8e8d52ddd6edfef50ba6946dd',
    ]);
    // Without the statute cases the rule has one contest year, and the checker says so.
    expect(
      checkThreeYearsAndRoll({ ...suite, fixtures: IA_COURTS_FIXTURES }).map((p) => p.where),
    ).toContain('ia.ia_court_retention.incumbent');
  });

  it('the statute cases are 46.20 worked by hand', () => {
    const cases = IA_COURTS_STATUTE_CASES.flatMap((f) => f.cases);
    expect(cases.every(isStatuteCase)).toBe(true);
    expect(IA_COURTS_FIXTURES.every((f) => f.cases.every((c) => !isStatuteCase(c)))).toBe(true);
    // 8 November 2022 less 104 days is Wednesday 27 July; 5 November 2024 less 104 days is
    // Wednesday 24 July.
    expect(
      [...new Set(cases.map((c) => [c.contest.date, c.expect[0]?.closesOn].join(' ')))].sort(),
    ).toEqual(['2022-11-08 2022-07-27', '2024-11-05 2024-07-24']);
    expect(DECLARATION_DAYS_BEFORE).toBe(104);
  });

  it('ids carry the family prefix', () => {
    expect(iaCourtsPart.family).toBe('courts');
    expect(iaCourtsPart.schedules).toEqual(['ia_court_retention']);
    expect(iaCourtsPart.trackSets).toEqual(['ia_court_retention']);
    // The pipeline's fragment test (stages/pilots/ia.courts.test.ts) checks that the fragment names
    // each id and no other.
    for (const id of [...iaCourtsPart.schedules, ...iaCourtsPart.trackSets]) {
      expect(id.startsWith('ia_court_')).toBe(true);
      expect(
        fixtures.some((f) =>
          f.cases.some((c) => c.office.trackSet === id && c.office.schedule === id),
        ),
      ).toBe(true);
    }
    expect(IA_COURT_RETENTION).toBe('ia_court_retention');
  });

  it('one track of each kind', () => {
    for (const fixture of fixtures) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('IA', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((track) => track.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['incumbent']);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(iaCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    for (const officeTypeId of IA_COURT_OFFICE_TYPES) {
      for (const track of ALL_TRACKS) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (track !== 'incumbent') {
          // Only the sitting justice or judge files, and only the declaration of candidacy.
          expect(plan, `${officeTypeId} ${String(track)}`).toBeNull();
          continue;
        }
        expect(plan).toEqual(IA_COURT_RETENTION_PLAN);
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'IA');
          }).not.toThrow();
          expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual([
            ['check_eligibility', 'always', null],
            ['choose_ballot_line', 'partisan', null],
            ['collect_signatures', 'signatures', 'petition_due'],
            ['prepare_declaration', 'always', 'closes_on'],
            ['pay_filing_fee', 'fee', 'closes_on'],
            ['file_paperwork', 'always', 'closes_on'],
            ['confirm_on_ballot', 'always', null],
          ]);
          expect(plan.steps[3]?.note?.ruleCitation).toBe('Iowa Code § 46.20');
          expect(plan.steps[6]?.note?.quote).toContain('be retained in office?');
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'incumbent', '2026-06-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('retention contests have no candidate filing track', () => {
    // A Supreme Court office: its retention election, with its
    // citation. No candidate files for the seat; the one paper is the sitting justice's own
    // declaration of candidacy (46.20), written as the incumbent's track.
    const [general] = rules.contests({ office: supreme, year: 2026 });
    expect(general?.date).toBe('2026-11-03');
    expect(general?.kind).toBe('retention');
    expect(general?.dateCitation.citation).toBe('Iowa Code § 39.1');
    const tracks = rules.filingTracks({ office: supreme, contest: GENERAL_2026 });
    expect(tracks.map((t) => t.track)).toEqual(['incumbent']);
    for (const kind of ['party_primary', 'independent', 'nonpartisan', 'write_in'] as const) {
      expect(tracks.some((t) => t.track === kind)).toBe(false);
    }
  });

  it('no write-in track without a filing rule', () => {
    // Chapter 46 provides no write-in filing for a retention question.
    for (const contest of [GENERAL_2026, { date: '2030-11-05', kind: 'retention', party: null }]) {
      for (const office of [supreme, appeals]) {
        expect(
          rules
            .filingTracks({ office, contest: contest as ContestRef })
            .some((t) => t.track === 'write_in'),
        ).toBe(false);
      }
    }
  });

  it('no closing hour without a source', () => {
    // 46.20 states no hour.
    for (const fixture of fixtures) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('IA', fixtureCase.office, fixtureCase.id);
        for (const track of rules.filingTracks({ office, contest: fixtureCase.contest })) {
          expect(track.closesTime).toBeNull();
        }
      }
    }
  });

  it('retention is on the general election ballot of each even year alone', () => {
    // 39.1: the first Tuesday after the first Monday in November of each even-numbered year.
    expect(rules.contests({ office: supreme, year: 2027 })).toEqual([]);
    const [general] = rules.contests({ office: appeals, year: 2030 });
    expect(general?.date).toBe('2030-11-05');
    expect(general?.party).toBeNull();
    expect(general?.electsOutright).toBe(false);
    expect(() => rules.contests({ office: supreme, year: 2020 })).toThrow(RangeError);
  });

  it('only the sitting judge files, with the state commissioner, and pays no fee', () => {
    const [track] = rules.filingTracks({ office: appeals, contest: GENERAL_2026 });
    expect(track?.track).toBe('incumbent');
    expect(track?.whereToFile?.value).toBe('the state commissioner of elections');
    expect(track?.whereToFile?.citation.citation).toBe('Iowa Code § 46.20');
    expect(track?.fee).toBeNull();
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.petitionDue).toBeNull();
    expect(track?.withdrawalDeadline).toBeNull();
    const [track2028] = rules.filingTracks({
      office: appeals,
      contest: { date: '2028-11-07', kind: 'retention', party: null },
    });
    expect(track2028?.fee?.value).toEqual({ kind: 'none' });
    expect(track2028?.fee?.citation.sourceUrl).toBe('https://sos.iowa.gov/iowans/candidate-faq');
    // 46.24 and 50.38 give no fixed day for the state canvass.
    expect(rules.certificationDate({ office: appeals, contest: GENERAL_2026 })).toBeNull();
  });

  it('the last day is always a Wednesday in late July', () => {
    for (const [general, closes] of [
      ['2022-11-08', '2022-07-27'],
      ['2024-11-05', '2024-07-24'],
      ['2026-11-03', '2026-07-22'],
      ['2030-11-05', '2030-07-24'],
      ['2032-11-02', '2032-07-21'],
    ] as const) {
      const due = declarationDue(general);
      expect(due.value).toBe(closes);
      expect(new Date(`${closes}T12:00:00Z`).getUTCDay()).toBe(3);
      expect(due.citation.citation).toBe('Iowa Code § 46.20');
      expect(holidays(Number(closes.slice(0, 4))).holidays.some((h) => h.date === closes)).toBe(
        false,
      );
    }
  });

  it('a contest before the texts read, another kind, or another track set gets no track', () => {
    expect(FIRST_SERVED_DATE).toBe('2022-01-01');
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2020-11-03', kind: 'retention', party: null },
      }),
    ).toEqual([]);
    expect(
      rules.filingTracks({
        office: supreme,
        contest: { date: '2026-06-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    const other: OfficeRef = {
      state: 'IA',
      templateKey: 'county-clerk',
      officeTypeId: 'county-clerk',
      jurisdictionKind: 'county',
      countyGeoid: '19153',
      partisan: true,
      schedule: 'ia_county_general',
      trackSet: 'ia_county_partisan',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(() =>
      iaCourtsPart.filingTracks({ office: other, contest: GENERAL_2026 }, holidays),
    ).toThrow(RangeError);
    expect(() => iaCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      iaCourtsPart.certificationDate({ office: other, contest: GENERAL_2026 }, holidays),
    ).toThrow(RangeError);
  });

  it('no computed date in a fixture', () => {
    // The 2028 cycle is not published yet (D-380).
    const text = JSON.stringify(fixtures);
    expect(text).not.toMatch(/2027-|2028-/);
  });
});

describe('Iowa courts statute pass', () => {
  /** The published or statute case of one office's last day in one year. */
  function closesCase(templateKey: string, year: number) {
    const found = fixtures
      .flatMap((f) => f.cases)
      .find((c) => c.office.templateKey === templateKey && c.contest.date.startsWith(String(year)));
    if (found === undefined) {
      throw new Error(`no closing case for ${templateKey} in ${String(year)}`);
    }
    return found;
  }

  it('retention contests are retention', () => {
    // 46.21: a yes-or-no question on the judicial ballot, held with the general election of each
    // even year (46.17, 39.1); more yes than no votes keep the judge (46.24(1)), so the contest elects
    // nobody outright.
    for (const office of [supreme, appeals]) {
      for (const year of [2022, 2024, 2026]) {
        const contests = rules.contests({ office, year });
        expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
          ['retention', null, false],
        ]);
        const fixture = closesCase(office.templateKey, year);
        for (const contest of contests) {
          const ref = { date: contest.date, kind: contest.kind, party: contest.party };
          expect(ref).toEqual(fixture.contest);
          expect(
            rules
              .filingTracks({ office, contest: ref })
              .map((t) => ({ track: t.track, closesOn: t.closesOn.value })),
          ).toEqual(fixture.expect);
        }
      }
    }
  });

  it('no retention without an anchored year', () => {
    // No general election is held in an odd year (39.1), so no judicial election (46.17).
    for (const office of [supreme, appeals]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(rules.contests({ office, year }), String(year)).toEqual([]);
      }
    }
  });

  it('a candidates’ general on the same date is not the retention question', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    for (const office of [supreme, appeals]) {
      expect(rules.filingTracks({ office, contest: general })).toEqual([]);
    }
  });
});
