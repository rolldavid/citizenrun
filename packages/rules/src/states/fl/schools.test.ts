// Florida's school and education family part, run alone on the federal holiday list (D-951), and
// its state-test declarations proved on Florida's own holidays. Every expected date is worked by
// hand from the documents the fixtures quote and the sections the part cites, never read from the
// module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  FL_SCHOOLS_DECLARED_RULES,
  FL_SCHOOLS_FIXTURES,
  FL_SCHOOLS_STATE_TEST_CASES,
  flSchoolsStateDeclaredRules,
} from '../../__fixtures__/fl/schools/index.ts';
import {
  LIBERTY_SUPERINTENDENT,
  MIAMI_DADE_DISTRICT_1,
  MIAMI_DADE_DISTRICT_2,
  ORANGE_BOARD,
  PARTISAN_FIXTURE_OFFICES,
} from '../../__fixtures__/fl/schools/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/fl/schools/offices.ts';
import { evaluateFee, evaluateSignatures } from '../../evaluate.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { flHolidays } from './holidays.ts';
import {
  FL_SCHOOL_BOARD,
  FL_SCHOOL_BOARD_PERIOD,
  FL_SCHOOL_RUN_PLAN_TYPES,
  FL_SCHOOL_SUPERINTENDENT,
  FL_SUPERINTENDENT_PERIOD,
  FL_SUPERINTENDENT_WRITE_IN,
  flSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('FL', flSchoolsPart);

const STATE_ONLY: ReadonlySet<string> = new Set(FL_SCHOOLS_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = FL_SCHOOLS_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const OFFICIAL_HOSTS = ['dos.fl.gov', 'www.leg.state.fl.us', 'www.flsenate.gov', 'miamidade.gov'];

const suite: StateSuiteInput = {
  state: 'FL',
  rules,
  fixtures,
  declaredRules: FL_SCHOOLS_DECLARED_RULES,
  officialHosts: OFFICIAL_HOSTS,
  partisanOfficeTypes: [...new Set(PARTISAN_FIXTURE_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('FL', fixture, id);
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${fixture.templateKey} on ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026 = { date: '2026-08-18', kind: 'primary', party: null } as const;
const GENERAL_2026 = { date: '2026-11-03', kind: 'general', party: null } as const;
const PRIMARY_2024_PARTY = { date: '2024-08-20', kind: 'primary', party: 'democratic' } as const;
const GENERAL_2024 = { date: '2024-11-05', kind: 'general', party: null } as const;

const STEPS = [
  ['check_eligibility', 'always', null],
  ['choose_ballot_line', 'partisan', null],
  ['collect_signatures', 'signatures', 'petition_due'],
  ['prepare_declaration', 'always', 'closes_on'],
  ['register_committee', 'always', 'closes_on'],
  ['pay_filing_fee', 'fee', 'closes_on'],
  ['file_paperwork', 'always', 'closes_on'],
  ['confirm_on_ballot', 'always', null],
];

describe('Florida school and education family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it("the state test's declarations hold on Florida's holidays", () => {
    // Flag Day (s. 683.01(1)(n)) is a Friday in 2024: the closing day falls on it, unmoved, so on
    // the state's list the close falls where it falls and never-rolls cannot hold.
    const stateRules = partRulesForTest('FL', flSchoolsPart, flHolidays);
    const onState: StateSuiteInput = {
      ...suite,
      rules: stateRules,
      // The state test runs every case, the 2020 ones included.
      fixtures: FL_SCHOOLS_FIXTURES,
      declaredRules: flSchoolsStateDeclaredRules({
        boardPeriod: FL_SCHOOL_BOARD_PERIOD,
        superintendentPeriod: FL_SUPERINTENDENT_PERIOD,
        superintendentWriteIn: FL_SUPERINTENDENT_WRITE_IN,
      }),
    };
    expect(checkThreeYearsAndRoll(onState)).toEqual([]);
    expect(checkMatchesCalendar(onState)).toEqual([]);
    const neverOnState = checkThreeYearsAndRoll({
      ...onState,
      declaredRules: FL_SCHOOLS_DECLARED_RULES,
    });
    expect(neverOnState.some((p) => p.detail.includes('closesOn 2024-06-14'))).toBe(true);
    // Only the 2020 cases wait for the state test: the federal list cannot prove a 2020 roll.
    expect(FL_SCHOOLS_STATE_TEST_CASES.every((id) => id.startsWith('fl-2020-'))).toBe(true);
    expect(checkMatchesCalendar({ ...onState, declaredRules: [] })).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(flSchoolsPart.family).toBe('schools');
    const ids = [...flSchoolsPart.schedules, ...flSchoolsPart.trackSets];
    expect(new Set(ids)).toEqual(new Set([FL_SCHOOL_BOARD, FL_SCHOOL_SUPERINTENDENT]));
    // Each id is named by an entry of data/templates/fl/schools.yaml: the fragment's own test
    // (pipeline/stages/pilots/fl.schools.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('fl_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of FL_SCHOOLS_FIXTURES) {
      for (const contest of fixture.contests) {
        for (const ref of contest.expect) {
          const kinds = rules
            .filingTracks({ office: office(contest.office, contest.id), contest: ref })
            .map((track) => track.track);
          expect(new Set(kinds).size, `${contest.id} ${ref.date}`).toBe(kinds.length);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(flSchoolsPart.runPlanOfficeTypes).toEqual(FL_SCHOOL_RUN_PLAN_TYPES);
    let checked = 0;
    for (const officeTypeId of FL_SCHOOL_RUN_PLAN_TYPES) {
      for (const track of [
        'party_primary',
        'independent',
        'nonpartisan',
        'write_in',
        'incumbent',
      ] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template !== null) {
          checked += 1;
          expect(template.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(STEPS);
          expect(() => {
            assertRunPlanTemplate(template, 'FL');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(4);
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-superintendent', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2019-12-31')).toBeNull();
  });

  it('run plan for a school board filer', () => {
    const template = rules.runPlan('school-board', 'nonpartisan', '2026-01-15');
    if (template === null) {
      throw new Error('no nonpartisan run plan for a school board member');
    }
    const note = (id: string) => template.steps.find((s) => s.id === id)?.note?.ruleCitation;
    expect(note('check_eligibility')).toBe('s. 1001.361, F.S.');
    expect(note('collect_signatures')).toBe('s. 105.035(3), F.S.');
    expect(note('register_committee')).toBe('s. 106.021(1)(a), F.S.');
    expect(note('pay_filing_fee')).toBe('s. 105.031(3), F.S.');
    expect(note('file_paperwork')).toBe('s. 105.031(1), F.S.');
    expect(template.steps.find((s) => s.id === 'register_committee')?.formKinds).toEqual([
      'finance_registration',
    ]);
    const writeIn = rules.runPlan('school-board', 'write_in', '2026-01-15');
    expect(writeIn?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      's. 105.041(4), F.S.',
    );
  });

  it('run plans for a superintendent filer', () => {
    const party = rules.runPlan('school-superintendent', 'party_primary', '2026-01-15');
    const independent = rules.runPlan('school-superintendent', 'independent', '2026-01-15');
    expect(party?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      's. 99.092(1), F.S.',
    );
    expect(independent?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      's. 99.0955(1), F.S.',
    );
    expect(party?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      's. 99.061(2), F.S.',
    );
  });

  it('a majority can decide a nonpartisan office at the primary', () => {
    // s. 105.051(1)(b): a majority at the primary elects; otherwise the two leading candidates
    // are on the general election ballot, Tuesday 3 November 2026 (s. 100.031).
    const contests = rules.contests({ office: office(MIAMI_DADE_DISTRICT_2, 'c'), year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-08-18', 'primary', null, true],
      ['2026-11-03', 'general', null, false],
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('s. 105.051(1)(b), F.S.');
    // The runoff takes no qualifying of its own: only the write-in candidate's paper.
    expect(
      rules
        .filingTracks({ office: office(MIAMI_DADE_DISTRICT_2, 't'), contest: GENERAL_2026 })
        .map((t) => t.track),
    ).toEqual(['write_in']);
  });

  it("Miami-Dade's residence areas are elected in their own years", () => {
    const years = (fixture: FixtureOffice) =>
      [2020, 2022, 2024, 2026, 2028, 2030].filter(
        (year) => rules.contests({ office: office(fixture, 'y'), year }).length > 0,
      );
    expect(years(MIAMI_DADE_DISTRICT_1)).toEqual([2020, 2024, 2028]);
    expect(years(MIAMI_DADE_DISTRICT_2)).toEqual([2022, 2026, 2030]);
    // A board elected in parts has contests at every even year's elections.
    expect(years(ORANGE_BOARD)).toEqual([2020, 2022, 2024, 2026, 2028, 2030]);
    expect(rules.contests({ office: office(ORANGE_BOARD, 'odd'), year: 2025 })).toEqual([]);
  });

  it('routes a superintendent write-in to the county under chapter 99', () => {
    const t = trackOf(
      LIBERTY_SUPERINTENDENT,
      { date: '2028-11-07', kind: 'general', party: null },
      'write_in',
    );
    expect(t.whereToFile?.value).toBe('The supervisor of elections of the county');
    expect(t.whereToFile?.citation.citation).toContain('99.061(2)');
    expect(t.closesOn.citation.citation).toBe('s. 99.061(4)(a), F.S.');
  });

  it('a superintendent is elected in years that are multiples of four', () => {
    const contests = rules.contests({ office: office(LIBERTY_SUPERINTENDENT, 'c'), year: 2024 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2024-08-20', 'primary', 'democratic'],
      ['2024-08-20', 'primary', 'republican'],
      ['2024-11-05', 'general', null],
    ]);
    expect(rules.contests({ office: office(LIBERTY_SUPERINTENDENT, 'c'), year: 2026 })).toEqual([]);
    expect(rules.contests({ office: office(LIBERTY_SUPERINTENDENT, 'c'), year: 2022 })).toEqual([]);
  });

  it('qualifying closes at noon', () => {
    for (const fixture of FL_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          expect(track.closesTime?.value, fixtureCase.id).toBe('12:00');
          expect(track.closesTime?.citation.quote, fixtureCase.id).toMatch(/noon/);
        }
      }
    }
  });

  it('the fee is the cited share of pay', () => {
    // s. 105.031(3): a filing fee of 3 percent and an election assessment of 1 percent; 4 percent
    // of $100,000 is $4,000. A write-in school board candidate pays none. A superintendent's party
    // candidate pays 6 percent (s. 99.092(1)), $6,000.
    const paid = { ...office(MIAMI_DADE_DISTRICT_2, 'fee'), payAnnualCents: 10_000_000 };
    const board = rules
      .filingTracks({ office: paid, contest: PRIMARY_2026 })
      .find((t) => t.track === 'nonpartisan');
    const writeIn = rules
      .filingTracks({ office: paid, contest: GENERAL_2026 })
      .find((t) => t.track === 'write_in');
    if (board?.fee == null || writeIn?.fee == null) {
      throw new Error('a fee is missing');
    }
    expect(evaluateFee(board.fee.value, paid)).toBe(400_000);
    expect(evaluateFee(writeIn.fee.value, paid)).toBe(0);
    expect(board.fee.citation.quote).toContain(
      'The amount of the election assessment is 1 percent',
    );
    const superintendent = { ...office(LIBERTY_SUPERINTENDENT, 'fee'), payAnnualCents: 10_000_000 };
    const party = rules
      .filingTracks({ office: superintendent, contest: PRIMARY_2024_PARTY })
      .find((t) => t.track === 'party_primary');
    const independent = rules
      .filingTracks({ office: superintendent, contest: GENERAL_2024 })
      .find((t) => t.track === 'independent');
    if (party?.fee == null || independent?.fee == null) {
      throw new Error('a superintendent fee is missing');
    }
    expect(evaluateFee(party.fee.value, superintendent)).toBe(600_000);
    expect(evaluateFee(independent.fee.value, superintendent)).toBe(400_000);
  });

  it('the petition is an alternative', () => {
    const board = trackOf(MIAMI_DADE_DISTRICT_2, PRIMARY_2026, 'nonpartisan');
    expect(board.alternatives).toHaveLength(1);
    const [alternative] = board.alternatives;
    expect(alternative?.kind).toBe('petition_in_lieu_of_fee');
    expect(alternative?.signatures.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
    expect(alternative?.signatures.citation.citation).toBe('s. 105.035(3), F.S.');
    if (alternative !== undefined) {
      expect(
        evaluateSignatures(alternative.signatures.value, {
          office: office(MIAMI_DADE_DISTRICT_2, 's'),
        }),
      ).toBeNull();
    }
    // Noon of the 28th day before qualifying opens on Monday 8 June 2026: Monday 11 May.
    expect(board.petitionDue?.value).toBe('2026-05-11');
    expect(board.petitionDue?.citation.citation).toBe('s. 105.035(4)(b), F.S.');
    expect(board.signatures?.value).toEqual({ kind: 'none' });
  });

  it('write-in candidates qualify in the same period', () => {
    const board = trackOf(MIAMI_DADE_DISTRICT_2, GENERAL_2026, 'write_in');
    expect([board.opensOn?.value, board.closesOn.value, board.petitionDue]).toEqual([
      '2026-06-08',
      '2026-06-12',
      null,
    ]);
    expect(board.closesOn.citation.citation).toBe('s. 105.031(1), F.S.');
    expect(board.alternatives).toEqual([]);
    const superintendent = trackOf(LIBERTY_SUPERINTENDENT, GENERAL_2024, 'write_in');
    expect([superintendent.opensOn?.value, superintendent.closesOn.value]).toEqual([
      '2024-06-10',
      '2024-06-14',
    ]);
    expect(superintendent.closesOn.citation.citation).toBe('s. 99.061(4)(a), F.S.');
  });

  it('no computed date in a fixture', () => {
    // D-380: Florida's computed first_2028_window_opens of data/wave-dates.yaml, and no 2028 date.
    for (const fixture of FL_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-04-24');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });

  it('answers only its own ids and served years', () => {
    const other = { ...office(MIAMI_DADE_DISTRICT_1, 'other'), schedule: 'fl_other' };
    expect(() =>
      flSchoolsPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() =>
      rules.contests({ office: office(MIAMI_DADE_DISTRICT_1, 'early'), year: 2018 }),
    ).toThrow(RangeError);
    expect(
      rules.certificationDate({
        office: office(MIAMI_DADE_DISTRICT_2, 'cert'),
        contest: GENERAL_2026,
      }),
    ).not.toBeNull();
  });
});
