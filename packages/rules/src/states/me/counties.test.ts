import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ME_COUNTIES_FIXTURES,
  ME_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/me/counties/index.ts';
import {
  AROOSTOOK_FINANCE,
  CUMBERLAND_DISTRICT_1,
  CUMBERLAND_DISTRICT_3,
  CUMBERLAND_OFFICES,
  CUMBERLAND_SHERIFF,
  FRANKLIN_DISTRICT_1,
  FRANKLIN_DISTRICT_4,
  KNOX_BUDGET_DISTRICT_1,
  KNOX_BUDGET_DISTRICT_2,
  SOMERSET_DISTRICT_1,
  SOMERSET_SHERIFF,
} from '../../__fixtures__/me/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/me/counties/offices.ts';
import { evaluateSignatures } from '../../evaluate.ts';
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
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ME_COUNTY_COMMISSION,
  ME_COUNTY_NONPARTISAN,
  ME_COUNTY_PARTISAN,
  ME_COUNTY_RUN_PLAN_TYPES,
  ME_COUNTY_TERM,
  meCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-950); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('ME', meCountiesPart);

const WRITE_IN_REASON =
  'The declaration is due on the 60th (2022) or 70th (from 2024) day before an election held on a Tuesday: a Friday from April 9 to 15 or September 3 to 9, or a Tuesday from March 30 to April 5 or August 24 to 30; no federal legal public holiday falls on those days.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'me.me_county_partisan.party_primary',
    trackSet: ME_COUNTY_PARTISAN,
    track: 'party_primary',
    // March 15, 2026 was a Sunday (21-A M.R.S. §§335(8), 6).
    rolled: {
      caseId: 'me-2026-primary-sheriff',
      field: 'closesOn',
      unrolled: '2026-03-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'me.me_county_partisan.independent',
    trackSet: ME_COUNTY_PARTISAN,
    track: 'independent',
    // June 1, 2024 was a Saturday (21-A M.R.S. §§354(8-A), 6).
    rolled: {
      caseId: 'me-2024-general-sheriff',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'me.me_county_partisan.write_in',
    trackSet: ME_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_REASON },
  },
  {
    id: 'me.me_county_nonpartisan.nonpartisan',
    trackSet: ME_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      caseId: 'me-2024-general-somerset-commissioner',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'me.me_county_nonpartisan.write_in',
    trackSet: ME_COUNTY_NONPARTISAN,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: WRITE_IN_REASON },
  },
];

const suite: StateSuiteInput = {
  state: 'ME',
  rules,
  fixtures: ME_COUNTIES_FIXTURES,
  declaredRules,
  officialHosts: ['lldc.mainelegislature.org', 'legislature.maine.gov', 'maine.gov'],
  partisanOfficeTypes: [...new Set(CUMBERLAND_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('ME', fixture, id);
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

function electedYears(fixture: FixtureOffice): number[] {
  return [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032].filter(
    (year) => rules.contests({ office: office(fixture, 'years'), year }).length > 0,
  );
}

const PRIMARY_2026: ContestRef = { date: '2026-06-09', kind: 'primary', party: 'democratic' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Maine counties family rules', () => {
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

  it('no case needs the state test', () => {
    expect(ME_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's me.counties test checks that the fragment names each id.
    expect(meCountiesPart.family).toBe('counties');
    expect(meCountiesPart.schedules).toEqual([ME_COUNTY_COMMISSION, ME_COUNTY_TERM]);
    expect(meCountiesPart.trackSets).toEqual([ME_COUNTY_PARTISAN, ME_COUNTY_NONPARTISAN]);
    for (const id of [...meCountiesPart.schedules, ...meCountiesPart.trackSets]) {
      expect(id.startsWith('me_county_'), id).toBe(true);
    }
    expect(meCountiesPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixture of ME_COUNTIES_FIXTURES) {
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
    expect(meCountiesPart.runPlanOfficeTypes).toEqual(ME_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of ME_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent', 'nonpartisan', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'ME');
        }).not.toThrow();
      }
      expect(rules.runPlan(officeTypeId, null, '2026-01-15')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'incumbent', '2026-01-15')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party filer and for a non-party filer', () => {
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
    const nonParty = rules.runPlan('county-commission', 'independent', '2026-02-01');
    for (const template of [party, nonParty]) {
      expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    }
    expect(party?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      '21-A M.R.S. §335(2)',
    );
    expect(party?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      '21-A M.R.S. §336',
    );
    expect(nonParty?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      '21-A M.R.S. §354(8-A)',
    );
  });

  it('the 2026 party petition deadline', () => {
    // March 15, 2026 was a Sunday: the 2026 guide's 5 p.m. on March 16, 2026.
    const primary = trackOf(CUMBERLAND_SHERIFF, PRIMARY_2026, 'party_primary');
    expect([primary.closesOn.value, primary.closesTime?.value]).toEqual(['2026-03-16', '17:00']);
    expect(primary.closesOn.citation.citation).toBe('21-A M.R.S. §335(8); §6');
    expect(primary.signatures?.value).toEqual({ kind: 'range', min: 150, max: 200 });
    expect(primary.withdrawalDeadline?.value).toBe('2026-03-31');
    expect(primary.withdrawalDeadline?.citation.citation).toBe('21-A M.R.S. §371(4)');
    const commissioner = trackOf(CUMBERLAND_DISTRICT_1, PRIMARY_2026, 'party_primary');
    expect(commissioner.signatures?.value).toEqual({ kind: 'range', min: 50, max: 75 });
    // 2024's March 15 was a Friday and did not move.
    const primary2024: ContestRef = { date: '2024-06-11', kind: 'primary', party: 'republican' };
    expect(trackOf(CUMBERLAND_SHERIFF, primary2024, 'party_primary').closesOn.value).toBe(
      '2024-03-15',
    );
  });

  it('the 2026 non-party petition deadline', () => {
    const independent = trackOf(CUMBERLAND_SHERIFF, GENERAL_2026, 'independent');
    expect([independent.closesOn.value, independent.petitionDue?.value]).toEqual([
      '2026-06-01',
      '2026-06-01',
    ]);
    expect(independent.signatures?.value).toEqual({ kind: 'range', min: 300, max: 400 });
    expect(independent.withdrawalDeadline?.value).toBe('2026-08-25');
    expect(independent.withdrawalDeadline?.citation.citation).toBe('21-A M.R.S. §374-A(3)(A)');
    expect(trackOf(CUMBERLAND_DISTRICT_1, GENERAL_2026, 'independent').signatures?.value).toEqual({
      kind: 'range',
      min: 100,
      max: 150,
    });
  });

  it('write-in declarations are a track', () => {
    const general = trackOf(CUMBERLAND_SHERIFF, GENERAL_2026, 'write_in');
    expect([general.closesOn.value, general.closesTime?.value]).toEqual(['2026-08-25', '17:00']);
    expect(general.closesOn.citation.citation).toBe('21-A M.R.S. §722-A(1)');
    expect(general.signatures?.value).toEqual({ kind: 'none' });
    const primary = trackOf(CUMBERLAND_SHERIFF, PRIMARY_2026, 'write_in');
    expect(primary.closesOn.value).toBe('2026-03-31');
    // 60 days before in 2022 (PL 2015, c. 447, §26), filed with the Secretary of State by 5 p.m.
    const general2022: ContestRef = { date: '2022-11-08', kind: 'general', party: null };
    const old = trackOf(CUMBERLAND_SHERIFF, general2022, 'write_in');
    expect([old.closesOn.value, old.closesTime?.value, old.whereToFile?.value]).toEqual([
      '2022-09-09',
      '17:00',
      'the Secretary of State',
    ]);
  });

  it('the signature range is a range', () => {
    const signatures = trackOf(CUMBERLAND_SHERIFF, PRIMARY_2026, 'party_primary').signatures;
    if (signatures === null) {
      throw new Error('no signature rule');
    }
    expect(signatures.value.kind).toBe('range');
    expect(
      evaluateSignatures(signatures.value, { office: office(CUMBERLAND_SHERIFF, 'sig') }),
    ).toBe(150);
    expect(signatures.citation.citation).toBe('21-A M.R.S. §335(5)(D)');
  });

  it("Somerset County's officers and the committees file non-party petitions", () => {
    expect(
      rules.filingTracks({ office: office(SOMERSET_SHERIFF, 's'), contest: PRIMARY_2026 }),
    ).toEqual([]);
    const somerset = trackOf(SOMERSET_SHERIFF, GENERAL_2026, 'nonpartisan');
    expect([somerset.closesOn.value, somerset.signatures]).toEqual(['2026-06-01', null]);
    expect(trackOf(KNOX_BUDGET_DISTRICT_1, GENERAL_2026, 'nonpartisan').signatures?.value).toEqual({
      kind: 'range',
      min: 25,
      max: 40,
    });
    expect(
      trackOf(AROOSTOOK_FINANCE, GENERAL_2026, 'nonpartisan').signatures?.citation.citation,
    ).toBe('30-A M.R.S. §739(1)(A)');
  });

  it('commissioner districts are elected in the years 30-A M.R.S. §67 gives', () => {
    // Cumberland District 1 expires in 2024, District 3 in 2022, each every fourth year after.
    expect(electedYears(CUMBERLAND_DISTRICT_1)).toEqual([2024, 2028, 2032]);
    expect(electedYears(CUMBERLAND_DISTRICT_3)).toEqual([2022, 2026, 2030]);
    // Franklin County's five districts were all elected in 2024; Districts 4 and 5 again in 2026.
    expect(electedYears(FRANKLIN_DISTRICT_1)).toEqual([2024, 2028, 2032]);
    expect(electedYears(FRANKLIN_DISTRICT_4)).toEqual([2024, 2026, 2030]);
    const contests = rules.contests({ office: office(CUMBERLAND_DISTRICT_3, 'c'), year: 2026 });
    expect(refs(contests)).toEqual([
      { date: '2026-06-09', kind: 'primary', party: 'democratic' },
      { date: '2026-06-09', kind: 'primary', party: 'green_independent' },
      { date: '2026-06-09', kind: 'primary', party: 'libertarian' },
      { date: '2026-06-09', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('21-A M.R.S. §339');
    expect(contests.at(-1)?.dateCitation.citation).toBe('30-A M.R.S. §62; §67');
    // Somerset County's non-partisan commissioners have the general election only.
    expect(refs(rules.contests({ office: office(SOMERSET_DISTRICT_1, 's'), year: 2024 }))).toEqual([
      { date: '2024-11-05', kind: 'general', party: null },
    ]);
  });

  it('the 2024 primary had three parties', () => {
    const contests = rules.contests({ office: office(CUMBERLAND_DISTRICT_1, 'p'), year: 2024 });
    expect(refs(contests).map((c) => c.party)).toEqual([
      'democratic',
      'green_independent',
      'republican',
      null,
    ]);
  });

  it("Knox County's budget committee districts alternate as 30-A M.R.S. §757 sets them", () => {
    expect(electedYears(KNOX_BUDGET_DISTRICT_1)).toEqual([2024, 2028, 2032]);
    expect(electedYears(KNOX_BUDGET_DISTRICT_2)).toEqual([2022, 2026, 2030]);
    const [general] = rules.contests({ office: office(KNOX_BUDGET_DISTRICT_2, 'k'), year: 2026 });
    expect(general?.dateCitation.citation).toBe('30-A M.R.S. §751(1)(A)');
  });

  it('offices with no read cycle have no computed election', () => {
    // The sheriff's, treasurer's, registers', district attorneys' and finance committee's years
    // are not given by any section read: not known yet (D-923).
    expect(electedYears(CUMBERLAND_SHERIFF)).toEqual([]);
    expect(electedYears(AROOSTOOK_FINANCE)).toEqual([]);
    expect(() =>
      rules.contests({ office: office(CUMBERLAND_SHERIFF, 'early'), year: 2021 }),
    ).toThrow(RangeError);
    const other = { ...office(CUMBERLAND_SHERIFF, 'other'), schedule: 'me_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('no certification day is computed', () => {
    expect(
      rules.certificationDate({
        office: office(CUMBERLAND_SHERIFF, 'cert'),
        contest: GENERAL_2026,
      }),
    ).not.toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of ME_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
