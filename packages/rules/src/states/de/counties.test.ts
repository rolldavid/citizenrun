import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  DE_COUNTIES_FIXTURES,
  DE_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/de/counties/index.ts';
import {
  COUNTY_OFFICE_TYPES,
  KENT_AT_LARGE,
  KENT_DISTRICT_1,
  KENT_REGISTER_OF_WILLS,
  NCC_CLERK_OF_THE_PEACE,
  NCC_COUNCIL_1,
  NCC_COUNCIL_7,
  NCC_COUNCIL_PRESIDENT,
  NCC_EXECUTIVE,
  NCC_RECORDER,
  NCC_SHERIFF,
  SUSSEX_DISTRICT_1,
  SUSSEX_DISTRICT_4,
} from '../../__fixtures__/de/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/de/counties/offices.ts';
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
  DE_COUNTY_MIDTERM_YEAR,
  DE_COUNTY_PARTISAN,
  DE_COUNTY_PRESIDENTIAL_YEAR,
  DE_COUNTY_RUN_PLAN_TYPES,
  deCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-950); the state's own holidays are the statewide
// family's.
const rules = partRulesForTest('DE', deCountiesPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'de.de_county_partisan.party_primary',
    trackSet: DE_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Notice of candidacy closes at noon on the second Tuesday in July (July 8 to 14); no federal legal public holiday and no Delaware legal holiday (1 Del. C. § 501) falls on a Tuesday from July 8 to 14.',
    },
  },
  {
    id: 'de.de_county_partisan.independent',
    trackSet: DE_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'de-2024-general-new-castle-county-executive',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'de.de_county_partisan.write_in',
    trackSet: DE_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'de-2026-general-new-castle-county-council-district-1',
      field: 'closesOn',
      unrolled: '2026-09-20',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'DE',
  rules,
  fixtures: DE_COUNTIES_FIXTURES,
  declaredRules,
  officialHosts: ['elections.delaware.gov', 'delcode.delaware.gov'],
  partisanOfficeTypes: COUNTY_OFFICE_TYPES,
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('DE', fixture, id);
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

function electedYears(fixture: FixtureOffice, from = 2022, to = 2032): number[] {
  const years: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (rules.contests({ office: office(fixture, 'years'), year }).length > 0) {
      years.push(year);
    }
  }
  return years;
}

const PRIMARY_2026: ContestRef = { date: '2026-09-15', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Delaware counties family rules', () => {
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
    expect(DE_COUNTIES_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's de.counties test checks that the fragment names each id.
    expect(deCountiesPart.family).toBe('counties');
    expect(deCountiesPart.schedules).toEqual([DE_COUNTY_MIDTERM_YEAR, DE_COUNTY_PRESIDENTIAL_YEAR]);
    expect(deCountiesPart.trackSets).toEqual([DE_COUNTY_PARTISAN]);
    for (const id of [...deCountiesPart.schedules, ...deCountiesPart.trackSets]) {
      expect(id.startsWith('de_county_'), id).toBe(true);
    }
    // county_pay is local: the part gives no countyPay.
    expect(deCountiesPart.countyPay).toBeUndefined();
  });

  it('one track of each kind', () => {
    for (const fixture of DE_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(kinds.length, fixtureCase.id).toBeGreaterThan(0);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(deCountiesPart.runPlanOfficeTypes).toEqual(DE_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of DE_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-05-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'DE');
        }).not.toThrow();
      }
      for (const track of [null, 'nonpartisan', 'write_in', 'incumbent'] as const) {
        expect(rules.runPlan(officeTypeId, track, '2026-05-01')).toBeNull();
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2026-05-01')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    const party = rules.runPlan('county-executive', 'party_primary', '2026-05-01');
    const independent = rules.runPlan('sheriff', 'independent', '2026-05-01');
    for (const template of [party, independent]) {
      expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
    }
    expect(party?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      '15 Del. C. § 3106(a)(2)a.',
    );
    expect(party?.steps.find((s) => s.id === 'pay_filing_fee')?.note?.ruleCitation).toBe(
      '15 Del. C. § 3106(a)(2)b.',
    );
    expect(independent?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      '15 Del. C. § 3002(d)',
    );
    expect(independent?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      '15 Del. C. § 3002(b)',
    );
  });

  it('the July filing deadline', () => {
    // The 2026 calendar: notice of candidacy by noon on Tuesday, July 14; withdrawal by Friday,
    // July 17.
    const notice = trackOf(NCC_SHERIFF, PRIMARY_2026, 'party_primary');
    expect([
      notice.opensOn,
      notice.closesOn.value,
      notice.closesTime?.value,
      notice.withdrawalDeadline?.value,
    ]).toEqual([null, '2026-07-14', '12:00', '2026-07-17']);
    expect(notice.closesOn.citation.citation).toBe('15 Del. C. § 3101(1)');
    expect(notice.fee).toBeNull();
    expect(notice.signatures?.value).toEqual({ kind: 'none' });
    expect(notice.alternatives).toEqual([
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: expect.objectContaining({
          value: { kind: 'percent_of_registered', percent: 1 },
        }),
      },
    ]);
    expect(notice.whereToFile?.citation.citation).toContain('3106(a)(2)a. and b.');
    expect(notice.whereToFile?.citation.quote).toContain('county chair');
    expect(notice.whereToFile?.citation.quote).toContain('giving a check');
    expect(notice.whereToFile?.value).toBe(
      'Notify the county party chair or designee in writing. Deliver any filing fee by check to the Department of Elections office in your county of residence, payable to your party’s county committee.',
    );
    // The unaffiliated candidate's declaration and petitions of the same cycle: September 1.
    const unaffiliated = trackOf(NCC_SHERIFF, GENERAL_2026, 'independent');
    expect([
      unaffiliated.petitionOpens?.value,
      unaffiliated.closesOn.value,
      unaffiliated.petitionDue?.value,
      unaffiliated.closesTime,
    ]).toEqual(['2026-01-01', '2026-09-01', '2026-09-01', null]);
    expect(unaffiliated.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
    const writeIn = trackOf(NCC_SHERIFF, GENERAL_2026, 'write_in');
    expect([writeIn.closesOn.value, writeIn.closesTime?.value]).toEqual(['2026-09-21', '16:30']);
    // 15 days before the general election (15 Del. C. § 3402(i)).
    expect(writeIn.withdrawalDeadline?.value).toBe('2026-10-19');
  });

  it('September dates move off a weekend or holiday', () => {
    // Worked by hand from 15 Del. C. §§ 3002(b) and 3402(c) and 1 Del. C. § 501; never a fixture.
    // 2028: September 1 is a Friday and stays.
    const general2028: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
    expect(trackOf(NCC_EXECUTIVE, general2028, 'independent').closesOn.value).toBe('2028-09-01');
    const general2030: ContestRef = { date: '2030-11-05', kind: 'general', party: null };
    // 2030: September 1 is a Sunday and September 2 Labor Day; September 20 is a Friday.
    expect(trackOf(NCC_SHERIFF, general2030, 'independent').closesOn.value).toBe('2030-09-03');
    expect(trackOf(NCC_SHERIFF, general2030, 'write_in').closesOn.value).toBe('2030-09-20');
  });

  it('no closing hour without a source', () => {
    for (const fixture of DE_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          if (track.closesTime !== null) {
            const hour = track.closesTime.value === '12:00' ? '12:00 noon' : '4:30 p.m.';
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain(hour);
          }
        }
      }
    }
  });

  it('each county on its own cycle', () => {
    // 9 Del. C. § 1166(a), (b): the County Executive and the Council President in presidential
    // years; the schedule of elections: council districts 1 to 6 in the midterm years.
    expect(electedYears(NCC_EXECUTIVE, 2024, 2028)).toEqual([2024, 2028]);
    expect(electedYears(NCC_COUNCIL_PRESIDENT)).toEqual([2024, 2028, 2032]);
    expect(electedYears(NCC_COUNCIL_1)).toEqual([2022, 2026, 2030]);
    expect(electedYears(NCC_COUNCIL_7)).toEqual([2024, 2028, 2032]);
    // 9 Del. C. § 4103(a): Levy Court districts 2, 4 and 6 and the at-large seat from 1982, and
    // districts 1, 3 and 5 from 1984, every fourth year.
    expect(electedYears(KENT_AT_LARGE)).toEqual([2022, 2026, 2030]);
    expect(electedYears(KENT_DISTRICT_1)).toEqual([2024, 2028, 2032]);
    // 9 Del. C. § 7002(w): districts 1, 2 and 3 from 1972, districts 4 and 5 from 1974.
    expect(electedYears(SUSSEX_DISTRICT_1, 2024, 2028)).toEqual([2024, 2028]);
    expect(electedYears(SUSSEX_DISTRICT_4, 2024, 2028)).toEqual([2026]);
    // Del. Const. art. III, § 22: four-year terms; the schedule of elections places each.
    expect(electedYears(NCC_SHERIFF)).toEqual([2022, 2026, 2030]);
    expect(electedYears(NCC_RECORDER)).toEqual([2022, 2026, 2030]);
    expect(electedYears(NCC_CLERK_OF_THE_PEACE)).toEqual([2024, 2028, 2032]);
    expect(electedYears(KENT_REGISTER_OF_WILLS)).toEqual([2024, 2028, 2032]);
    const contests = rules.contests({ office: office(NCC_EXECUTIVE, 'c'), year: 2028 });
    expect(refs(contests)).toEqual([
      { date: '2028-09-12', kind: 'primary', party: 'democratic' },
      { date: '2028-09-12', kind: 'primary', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
    ]);
    expect(contests[0]?.dateCitation.citation).toBe('15 Del. C. § 3101(3)');
    expect(contests.at(-1)?.dateCitation.citation).toBe('Del. Const. art. V, § 1');
    expect(contests.every((c) => !c.electsOutright)).toBe(true);
    expect(() => rules.contests({ office: office(NCC_SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    const other = { ...office(NCC_SHERIFF, 'other'), schedule: 'de_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('returns the verified 2026 general official results date and null for other elections', () => {
    const cert2026 = rules.certificationDate({
      office: office(NCC_SHERIFF, 'cert'),
      contest: GENERAL_2026,
    });
    expect(cert2026?.value).toBe('2026-11-10');
    expect(
      rules.certificationDate({
        office: office(NCC_SHERIFF, 'cert'),
        contest: { date: '2028-11-07', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // No 2027 or 2028 date in any fixture, the DE row of data/wave-dates.yaml (2028-01-01,
    // computed_from_statute) included: the published calendars stop at 2026 (D-380).
    for (const fixture of DE_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-|2028-/);
    }
  });
});
