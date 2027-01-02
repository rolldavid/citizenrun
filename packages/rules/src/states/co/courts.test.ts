import { describe, expect, it } from 'vitest';
import type { StateHolidays } from '../../compose.ts';
import {
  CO_COURTS_DECLARED_RULES,
  CO_COURTS_FIXTURES,
  CO_COURTS_STATUTE_CASES,
  COUNTY_COURT_JUDGE,
  DISTRICT_COURT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from '../../__fixtures__/co/courts/index.ts';
import {
  checkThreeYearsAndRoll,
  fixtureOffice,
  isStatuteCase,
  runStateRulesSuite,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  CO_COURT_OFFICE_TYPES,
  CO_COURT_RETENTION,
  CO_COURT_RETENTION_PLAN,
  coCourtsPart,
  declarationCloses,
  declarationOpens,
  DENVER_COUNTY_COURT_KEY,
  FIRST_SERVED_DATE,
} from './courts.ts';

/**
 * The part alone with the federal holidays: the declaration's days fall in early May and early
 * August, when no Colorado holiday falls, so no case waits for the state's own list.
 */
const rules = partRulesForTest('CO', coCourtsPart);
const holidays = federalHolidayCalendar('CO');

/** The published calendar with the statute cases that make up three years (D-967, D-969). */
const fixtures: readonly RulesFixture[] = [...CO_COURTS_FIXTURES, ...CO_COURTS_STATUTE_CASES];

const suite: StateSuiteInput = {
  state: 'CO',
  rules,
  fixtures,
  declaredRules: CO_COURTS_DECLARED_RULES,
  officialHosts: ['www.coloradosos.gov', 'olls.info'],
  // Every justice and judge stands for retention with no party: no partisan court office.
  partisanOfficeTypes: [],
  partyPrimaryExempt: true,
};

describe('the courts part alone', () => {
  runStateRulesSuite(suite);
});

const supreme: OfficeRef = fixtureOffice('CO', SUPREME_COURT_JUSTICE, 'supreme court');
const district: OfficeRef = fixtureOffice('CO', DISTRICT_COURT_JUDGE, 'district court');
const county: OfficeRef = fixtureOffice('CO', COUNTY_COURT_JUDGE, 'county court');
const RETENTION_2026: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };

describe('Colorado courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    for (const office of [supreme, district, county]) {
      expect(
        rules.contests({ office, year: 2026 }).map(({ date, kind, party }) => [date, kind, party]),
      ).toEqual([['2026-11-03', 'retention', null]]);
      const tracks = rules.filingTracks({ office, contest: RETENTION_2026 });
      expect(tracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
        ['incumbent', '2026-05-04', '2026-08-03'],
      ]);
    }
    expect(CO_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '6cb2bd245f1376ebd919218c953d9f4f54a472f9e12ab6bd95924ba8a16042bc',
    ]);
    // Without the statute cases the rule has one contest year, and the checker says so.
    expect(
      checkThreeYearsAndRoll({ ...suite, fixtures: CO_COURTS_FIXTURES }).map((p) => p.where),
    ).toContain('co.co_court_retention.incumbent');
    expect(checkThreeYearsAndRoll(suite)).toEqual([]);
  });

  it('the statute cases are the constitution worked by hand', () => {
    const cases = CO_COURTS_STATUTE_CASES.flatMap((f) => f.cases);
    expect(cases.every(isStatuteCase)).toBe(true);
    expect(CO_COURTS_FIXTURES.every((f) => f.cases.every((c) => !isStatuteCase(c)))).toBe(true);
    expect(
      [...new Set(cases.map((c) => [c.contest.date, c.expect[0]?.closesOn].join(' ')))].sort(),
    ).toEqual(['2022-11-08 2022-08-08', '2024-11-05 2024-08-05']);
  });

  it('ids carry the family prefix', () => {
    expect(coCourtsPart.family).toBe('courts');
    expect(coCourtsPart.schedules).toEqual(['co_court_retention']);
    expect(coCourtsPart.trackSets).toEqual(['co_court_retention']);
    // The pipeline's fragment test (stages/pilots/co.courts.test.ts) checks that the fragment names
    // each id and no other.
    for (const id of [...coCourtsPart.schedules, ...coCourtsPart.trackSets]) {
      expect(id.startsWith('co_court_')).toBe(true);
      expect(
        fixtures.some((f) =>
          f.cases.some((c) => c.office.trackSet === id && c.office.schedule === id),
        ),
      ).toBe(true);
    }
    expect(CO_COURT_RETENTION).toBe('co_court_retention');
  });

  it('one track of each kind', () => {
    for (const fixture of fixtures) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('CO', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((track) => track.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual(['incumbent']);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(coCourtsPart.runPlanOfficeTypes).toEqual(['state-appellate-judge', 'trial-judge']);
    const tracks: (TrackKind | null)[] = [
      'incumbent',
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      null,
    ];
    for (const officeTypeId of CO_COURT_OFFICE_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-06-01');
        if (track !== 'incumbent') {
          // Only the sitting justice or judge files, and only the declaration of intent.
          expect(plan, `${officeTypeId} ${String(track)}`).toBeNull();
          continue;
        }
        expect(plan).toEqual(CO_COURT_RETENTION_PLAN);
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'CO');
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
          expect(plan.steps[3]?.note?.ruleCitation).toBe('Colo. Const. art. VI, sec. 25');
          expect(plan.steps[6]?.note?.quote).toContain('be retained in office?');
        }
      }
    }
    expect(rules.runPlan('county-clerk', 'incumbent', '2026-06-01')).toBeNull();
    expect(rules.runPlan('trial-judge', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('retention is on the general election ballot of each even year alone', () => {
    // 1-4-201: the Tuesday succeeding the first Monday of November in every even-numbered year.
    expect(rules.contests({ office: supreme, year: 2027 })).toEqual([]);
    const [general] = rules.contests({ office: district, year: 2030 });
    expect(general?.date).toBe('2030-11-05');
    expect(general?.party).toBeNull();
    expect(general?.electsOutright).toBe(false);
    expect(general?.dateCitation.citation).toBe('C.R.S. 1-4-201');
    expect(() => rules.contests({ office: supreme, year: 2020 })).toThrow(RangeError);
  });

  it('only the sitting judge files, with the secretary of state, and pays no fee', () => {
    const [track] = rules.filingTracks({ office: county, contest: RETENTION_2026 });
    expect(track?.track).toBe('incumbent');
    expect(track?.whereToFile?.value).toBe('the secretary of state');
    expect(track?.whereToFile?.citation.citation).toBe('Colo. Const. art. VI, sec. 25');
    expect(track?.fee?.value).toEqual({ kind: 'none' });
    expect(track?.signatures?.value).toEqual({ kind: 'none' });
    expect(track?.petitionDue).toBeNull();
    // Art. VI, sec. 25 states no hour.
    expect(track?.closesTime).toBeNull();
    expect(rules.certificationDate({ office: county, contest: RETENTION_2026 })?.value).toBe(
      '2026-11-27',
    );
    expect(
      rules.certificationDate({
        office: county,
        contest: { date: '2028-11-07', kind: 'retention', party: null },
      }),
    ).toBeNull();
  });

  it('the first day is moved off its Sunday, the last day stays on its Monday', () => {
    // Six months before a November election Tuesday is always a Sunday (1-1-106(3)); 1-1-106(4)
    // extends the period to the Monday.
    for (const [general, opens, closes] of [
      ['2022-11-08', '2022-05-09', '2022-08-08'],
      ['2024-11-05', '2024-05-06', '2024-08-05'],
      ['2026-11-03', '2026-05-04', '2026-08-03'],
      ['2030-11-05', '2030-05-06', '2030-08-05'],
    ] as const) {
      const first = declarationOpens(general, holidays);
      expect(first.value).toBe(opens);
      expect(first.citation.citation).toBe('C.R.S. 1-1-106(4)');
      const last = declarationCloses(general, holidays);
      expect(last.value).toBe(closes);
      expect(last.citation.citation).toBe('Colo. Const. art. VI, sec. 25');
    }
  });

  it('a last day on a holiday is shortened to the prior business day', () => {
    // No Colorado or federal holiday falls on August 2 to 8; a calendar that had one shows the
    // direction 1-1-106(5) gives.
    const withHoliday: StateHolidays = (year) => {
      const calendar = holidays(year);
      const [first] = calendar.holidays;
      if (first === undefined) {
        throw new Error('no federal holiday');
      }
      return {
        ...calendar,
        holidays: [...calendar.holidays, { ...first, date: '2026-08-03', name: 'test holiday' }],
      };
    };
    const last = declarationCloses('2026-11-03', withHoliday);
    expect(last.value).toBe('2026-07-31');
    expect(last.citation.citation).toBe('C.R.S. 1-1-106(5)');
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
        contest: { date: '2026-06-30', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    const other: OfficeRef = {
      state: 'CO',
      templateKey: 'county-clerk',
      officeTypeId: 'county-clerk',
      jurisdictionKind: 'county',
      countyGeoid: '08041',
      partisan: true,
      schedule: 'co_county_general',
      trackSet: 'co_county_partisan',
      staggerGroup: null,
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(() =>
      coCourtsPart.filingTracks({ office: other, contest: RETENTION_2026 }, holidays),
    ).toThrow(RangeError);
    expect(() => coCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
  });

  it('no computed date in a fixture', () => {
    // The 2028 cycle is not published yet (D-380).
    const text = JSON.stringify([...CO_COURTS_FIXTURES, ...CO_COURTS_STATUTE_CASES]);
    expect(text).not.toMatch(/2027-|2028-/);
  });
});

describe('Colorado courts statute pass', () => {
  /** The published or statute case of one office's last day in one year. */
  function closesCase(templateKey: string, year: number) {
    const found = fixtures
      .flatMap((f) => f.cases)
      .find(
        (c) =>
          c.office.templateKey === templateKey &&
          c.contest.date.startsWith(String(year)) &&
          c.expect[0]?.closesOn !== undefined,
      );
    if (found === undefined) {
      throw new Error(`no closing case for ${templateKey} in ${String(year)}`);
    }
    return found;
  }

  const denver: OfficeRef = {
    state: 'CO',
    templateKey: DENVER_COUNTY_COURT_KEY,
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: false,
    schedule: CO_COURT_RETENTION,
    trackSet: CO_COURT_RETENTION,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };

  it('retention contests are retention', () => {
    // Art. VI, sec. 25: a yes-or-no question on the general election ballot, held in each even year
    // (1-4-201); a majority of yes votes keeps the judge, so the contest elects nobody outright.
    for (const office of [supreme, district, county]) {
      for (const year of [2022, 2024, 2026]) {
        const contests = rules.contests({ office, year });
        expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
          ['retention', null, false],
        ]);
        const fixture = closesCase(office.templateKey, year);
        for (const contest of contests) {
          expect({ date: contest.date, kind: contest.kind, party: contest.party }).toEqual(
            fixture.contest,
          );
          const tracks = rules.filingTracks({
            office,
            contest: { date: contest.date, kind: contest.kind, party: contest.party },
          });
          expect(tracks.map((t) => ({ track: t.track, closesOn: t.closesOn.value }))).toEqual(
            fixture.expect,
          );
        }
      }
    }
  });

  it('no retention without an anchored year', () => {
    // No general election is held in an odd year (1-4-201), so no retention question.
    for (const office of [supreme, district, county, denver]) {
      for (const year of [2023, 2025, 2027, 2029]) {
        expect(rules.contests({ office, year }), String(year)).toEqual([]);
      }
    }
  });

  it('a candidates’ general on the same date is not the retention question', () => {
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    expect(rules.filingTracks({ office: supreme, contest: general })).toEqual([]);
    expect(rules.filingTracks({ office: denver, contest: general })).toEqual([]);
  });

  it('a Denver county judge files the same declaration with Denver’s Election Commission', () => {
    // Denver Charter 4.1.5: the retention question is on the biennial November state election's
    // ballot; the declaration is filed with the Election Commission not less than three months
    // before. Art. VI, sec. 26 takes Denver's county judges out of sec. 25.
    expect(
      rules.contests({ office: denver, year: 2026 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2026-11-03', 'retention', null]]);
    for (const [general, closes] of [
      ['2024-11-05', '2024-08-05'],
      ['2026-11-03', '2026-08-03'],
    ] as const) {
      const [track, ...rest] = rules.filingTracks({
        office: denver,
        contest: { date: general, kind: 'retention', party: null },
      });
      expect(rest).toEqual([]);
      expect(track?.track).toBe('incumbent');
      expect(track?.closesOn.value).toBe(closes);
      expect(track?.closesOn.citation.citation).toBe('Denver Charter 4.1.5');
      // No text read moves the first day off its Sunday: not known.
      expect(track?.opensOn).toBeNull();
      expect(track?.whereToFile?.value).toBe(
        'the Election Commission of the City and County of Denver',
      );
      expect(track?.fee?.value).toEqual({ kind: 'none' });
    }
  });
});
