import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  MA_COUNTIES_DECLARED_RULES,
  MA_COUNTIES_FIXTURES,
  MA_COUNTIES_STATE_TEST_CASES,
  MA_COUNTIES_STATUTE_CASES,
} from '../../__fixtures__/ma/counties/index.ts';
import {
  BARNSTABLE_COMMISSIONER,
  BOURNE_DELEGATE,
  DUKES_COMMISSIONER,
  NORFOLK_COMMISSIONER,
  NORFOLK_OFFICES,
  NORFOLK_REGISTER,
} from '../../__fixtures__/ma/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ma/counties/offices.ts';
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
  isStatuteCase,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  MA_COUNTY_ASSEMBLY,
  MA_COUNTY_PARTY,
  MA_COUNTY_RUN_PLAN_TYPES,
  MA_COUNTY_STATE,
  maCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-950); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('MA', maCountiesPart);

const suite: StateSuiteInput = {
  state: 'MA',
  rules,
  fixtures: [...MA_COUNTIES_FIXTURES, ...MA_COUNTIES_STATUTE_CASES],
  declaredRules: MA_COUNTIES_DECLARED_RULES,
  officialHosts: ['sec.state.ma.us', 'malegislature.gov'],
  partisanOfficeTypes: [...new Set(NORFOLK_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('MA', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(fixture, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

const PRIMARY_2026: ContestRef = { date: '2026-09-01', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Massachusetts counties family rules', () => {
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

  it('the 2024 deadlines are statute cases until the 2024 calendar is in reach', () => {
    // D-969: 2022 and 2026 are published; 2024 is worked by hand and marked.
    expect(MA_COUNTIES_DECLARED_RULES.map((rule) => Object.keys(rule.rolled)[0])).toEqual([
      'sparse',
      'sparse',
    ]);
    expect(MA_COUNTIES_STATUTE_CASES.every((f) => f.cases.every(isStatuteCase))).toBe(true);
    expect(MA_COUNTIES_FIXTURES.some((f) => f.cases.some(isStatuteCase))).toBe(false);
    const years = new Set(
      MA_COUNTIES_STATUTE_CASES.flatMap((f) => f.cases.map((c) => c.contest.date.slice(0, 4))),
    );
    expect([...years]).toEqual(['2024']);
    // Without the statute cases the rules have two contest years, and the checker says so.
    const publishedOnly = checkThreeYearsAndRoll({ ...suite, fixtures: MA_COUNTIES_FIXTURES }).map(
      (p) => p.where,
    );
    expect(publishedOnly).toContain('ma.ma_county_party.party_primary');
    expect(publishedOnly).toContain('ma.ma_county_party.independent');
  });

  it('no case needs the state test', () => {
    expect(MA_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's ma.counties test checks that the fragment names each id.
    expect(maCountiesPart.family).toBe('counties');
    expect(maCountiesPart.schedules).toEqual([MA_COUNTY_STATE]);
    expect(maCountiesPart.trackSets).toEqual([MA_COUNTY_PARTY, MA_COUNTY_ASSEMBLY]);
    for (const id of [...maCountiesPart.schedules, ...maCountiesPart.trackSets]) {
      expect(id.startsWith('ma_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of [...MA_COUNTIES_FIXTURES, ...MA_COUNTIES_STATUTE_CASES]) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(maCountiesPart.runPlanOfficeTypes).toEqual(MA_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of MA_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'MA');
        }).not.toThrow();
      }
      expect(rules.runPlan(officeTypeId, null, '2026-01-15')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'write_in', '2026-01-15')).toBeNull();
    }
    const delegate = rules.runPlan('county-commission', 'nonpartisan', '2026-01-15');
    if (delegate === null) {
      throw new Error('no nonpartisan run plan for an assembly delegate');
    }
    expect(() => {
      assertRunPlanTemplate(delegate, 'MA');
    }).not.toThrow();
    expect(rules.runPlan('county-treasurer', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('county-commission', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party nominee and for an unenrolled candidate', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('county-commission', 'party_primary', '2026-02-01');
    const unenrolled = rules.runPlan('county-commission', 'independent', '2026-02-01');
    for (const template of [party, unenrolled]) {
      if (template === null) {
        throw new Error('no run plan');
      }
      assertRunPlanTemplate(template, 'MA');
      expect(template.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    }
    // The signature step anchors on the local registrars' deadline, the earlier of the two.
    expect(party?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'M.G.L. c. 53, § 46',
    );
    expect(party?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'M.G.L. c. 53, § 48',
    );
    expect(unenrolled?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'M.G.L. c. 53, § 7',
    );
    expect(unenrolled?.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
      'M.G.L. c. 53, § 6',
    );
  });

  it('two deadlines for nomination papers', () => {
    const primary = trackOf(NORFOLK_COMMISSIONER, PRIMARY_2026, 'party_primary');
    expect([primary.petitionDue?.value, primary.closesOn.value, primary.closesTime?.value]).toEqual(
      ['2026-04-28', '2026-05-26', '17:00'],
    );
    expect(primary.petitionDue?.citation.citation).toBe('M.G.L. c. 53, § 46');
    expect(primary.closesOn.citation.citation).toBe('M.G.L. c. 53, § 48');
    expect(primary.whereToFile?.value).toBe('the Secretary of the Commonwealth');
    expect(primary.fee?.value).toEqual({ kind: 'none' });
  });

  it('unenrolled county candidates file on the same two days', () => {
    // c. 53, s. 10 gives county offices the last Tuesday in May for every candidate.
    const independent = trackOf(NORFOLK_REGISTER, GENERAL_2026, 'independent');
    expect([independent.petitionDue?.value, independent.closesOn.value]).toEqual([
      '2026-04-28',
      '2026-05-26',
    ]);
    expect(independent.closesOn.citation.citation).toBe('M.G.L. c. 53, § 10');
    expect(independent.petitionDue?.citation.citation).toBe('M.G.L. c. 53, § 7');
    expect(
      rules.filingTracks({
        office: office(NORFOLK_REGISTER, 'w'),
        contest: { date: '2026-09-01', kind: 'special', party: null },
      }),
    ).toEqual([]);
  });

  it('signatures follow the county', () => {
    const count = (fixture: FixtureOffice, kind: TrackKind, contest: ContestRef) =>
      trackOf(fixture, contest, kind).signatures?.value;
    expect(count(NORFOLK_COMMISSIONER, 'party_primary', PRIMARY_2026)).toEqual({
      kind: 'fixed',
      count: 1000,
    });
    expect(count(BARNSTABLE_COMMISSIONER, 'party_primary', PRIMARY_2026)).toEqual({
      kind: 'fixed',
      count: 500,
    });
    expect(count(DUKES_COMMISSIONER, 'independent', GENERAL_2026)).toEqual({
      kind: 'fixed',
      count: 25,
    });
    expect(
      trackOf(DUKES_COMMISSIONER, PRIMARY_2026, 'party_primary').signatures?.citation.citation,
    ).toBe('M.G.L. c. 53, § 44');
  });

  it('assembly delegates file with the regional clerk, without a party', () => {
    expect(refs(rules.contests({ office: office(BOURNE_DELEGATE, 'c'), year: 2026 }))).toEqual([
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(
      rules.filingTracks({ office: office(BOURNE_DELEGATE, 'p'), contest: PRIMARY_2026 }),
    ).toEqual([]);
    // The eleventh Tuesday before 3 November 2026 is 18 August; the twenty-eighth day before it,
    // 21 July (the charter, s. 8-3).
    const delegate = trackOf(BOURNE_DELEGATE, GENERAL_2026, 'nonpartisan');
    expect([delegate.petitionDue?.value, delegate.closesOn.value, delegate.closesTime]).toEqual([
      '2026-07-21',
      '2026-08-18',
      null,
    ]);
    expect(delegate.signatures?.value).toEqual({ kind: 'fixed', count: 20 });
    expect(delegate.whereToFile?.value).toBe('the regional clerk');
  });

  it('state primaries fall on the day each year sets', () => {
    const primaryDate = (year: number) =>
      rules.contests({ office: office(NORFOLK_COMMISSIONER, 'y'), year })[0];
    expect(primaryDate(2024)?.date).toBe('2024-09-03');
    expect(primaryDate(2026)?.dateCitation.citation).toBe('St. 2025, c. 34, § 1');
    // From 2028 the seventh Tuesday before the state election (c. 53, s. 28): 19 September 2028.
    expect(primaryDate(2028)?.date).toBe('2028-09-19');
    expect(primaryDate(2028)?.dateCitation.citation).toBe('M.G.L. c. 53, § 28');
    expect(rules.contests({ office: office(NORFOLK_COMMISSIONER, 'odd'), year: 2027 })).toEqual([]);
    expect(() => rules.contests({ office: office(NORFOLK_COMMISSIONER, 'e'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(NORFOLK_COMMISSIONER, 'o'), schedule: 'ma_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('the sheriffs take the salaries of c. 37, s. 17, and no other county office a salary', () => {
    const sheriff = (countyGeoid: string) => ({
      ...office(NORFOLK_COMMISSIONER, 'pay'),
      officeTypeId: 'sheriff',
      templateKey: 'sheriff',
      countyGeoid,
    });
    expect(rules.countyPay({ office: sheriff('25007'), year: 2026 })?.value).toEqual({
      amountCents: 15_052_700,
      period: 'year',
    });
    expect(rules.countyPay({ office: sheriff('25019'), year: 2026 })?.value.amountCents).toBe(
      12_084_600,
    );
    expect(rules.countyPay({ office: sheriff('25017'), year: 2026 })?.value.amountCents).toBe(
      19_100_000,
    );
    expect(rules.countyPay({ office: sheriff('25017'), year: 2024 })).toBeNull();
    expect(rules.countyPay({ office: office(NORFOLK_COMMISSIONER, 'c'), year: 2026 })).toBeNull();
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({
        office: office(NORFOLK_COMMISSIONER, 'cert'),
        contest: GENERAL_2026,
      }),
    ).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of [...MA_COUNTIES_FIXTURES, ...MA_COUNTIES_STATUTE_CASES]) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
