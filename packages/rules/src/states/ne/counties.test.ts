import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NE_COUNTIES_FIXTURES,
  NE_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/ne/counties/index.ts';
import {
  BUTLER_COUNTY_CLERK,
  BUTLER_OFFICES,
  DOUGLAS_DISTRICT_1,
  DOUGLAS_DISTRICT_2,
} from '../../__fixtures__/ne/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/ne/counties/offices.ts';
import { evaluateFee } from '../../evaluate.ts';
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
import type { ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NE_COUNTY_NONPARTISAN,
  NE_COUNTY_PARTISAN,
  NE_COUNTY_RUN_PLAN_TYPES,
  neCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (README "Rules parts" item 4); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('NE', neCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(NE_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = NE_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const ROLLED_2026_PRIMARY = 'ne-2026-primary-county-clerk';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ne.ne_county_partisan.incumbent',
    trackSet: NE_COUNTY_PARTISAN,
    track: 'incumbent',
    // February 15, 2026 was a Sunday and the 16th Presidents Day (32-606(1), 32-206(3)).
    rolled: {
      caseId: ROLLED_2026_PRIMARY,
      field: 'closesOn',
      unrolled: '2026-02-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_county_partisan.party_primary',
    trackSet: NE_COUNTY_PARTISAN,
    track: 'party_primary',
    // March 1, 2026 was a Sunday (32-606(1), 32-206(3)).
    rolled: {
      caseId: ROLLED_2026_PRIMARY,
      field: 'closesOn',
      unrolled: '2026-03-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_county_partisan.independent',
    trackSet: NE_COUNTY_PARTISAN,
    track: 'independent',
    // September 1, 2024 was a Sunday and the 2nd Labor Day (32-617(1), 32-206(3)).
    rolled: {
      caseId: 'ne-2024-general-county-clerk',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_county_partisan.write_in',
    trackSet: NE_COUNTY_PARTISAN,
    track: 'write_in',
    // On the federal list only: the state test declares the 2022 primary's Arbor Day roll.
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The second Friday before a primary on the first Tuesday after the second Monday in May falls from April 27 to May 3, and before a general on the first Tuesday after the first Monday in November from October 22 to 28; no federal legal public holiday falls on a Friday in either range.',
    },
  },
  {
    id: 'ne.ne_county_nonpartisan.incumbent',
    trackSet: NE_COUNTY_NONPARTISAN,
    track: 'incumbent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason:
        'Incumbents file by July 15 (32-606(2)), which was a weekday in 2022, 2024 and 2026 and first falls on a weekend in an election year after 2028 on Saturday 15 July 2034, moving to Monday 17 July.',
    },
  },
  {
    id: 'ne.ne_county_nonpartisan.nonpartisan',
    trackSet: NE_COUNTY_NONPARTISAN,
    track: 'nonpartisan',
    // August 1, 2026 was a Saturday (32-606(2), 32-206(3)).
    rolled: {
      caseId: 'ne-2026-general-county-weed-board',
      field: 'closesOn',
      unrolled: '2026-08-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ne.ne_county_nonpartisan.write_in',
    trackSet: NE_COUNTY_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The second Friday before the general election falls from October 22 to 28; no federal legal public holiday falls on a Friday in that range.',
    },
  },
];

const PARTISAN_TYPES = [...new Set(BUTLER_OFFICES.map((office) => office.officeTypeId))];

const suite: StateSuiteInput = {
  state: 'NE',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['sos.nebraska.gov', 'nebraskalegislature.gov'],
  partisanOfficeTypes: PARTISAN_TYPES,
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('NE', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function tracksOf(fixture: FixtureOffice, contest: ContestRef) {
  return rules.filingTracks({ office: office(fixture, 'tracks'), contest });
}

function trackOf(fixture: FixtureOffice, contest: ContestRef, kind: TrackKind) {
  const found = tracksOf(fixture, contest).find((track) => track.track === kind);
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

const PRIMARY_2026: ContestRef = { date: '2026-05-12', kind: 'primary', party: 'republican' };
const PRIMARY_2024: ContestRef = { date: '2024-05-14', kind: 'primary', party: 'democratic' };

describe('Nebraska counties family rules', () => {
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

  it('the state test runs the cases the federal list cannot', () => {
    // 32-615(1): the second Friday before 10 May 2022 was Arbor Day, 29 April (Neb. Rev. Stat.
    // 62-301), so the calendar published Monday 2 May; on the federal list the part gives the 29th.
    const held = NE_COUNTIES_FIXTURES.flatMap((fixture) => fixture.cases).filter((fixtureCase) =>
      STATE_ONLY.has(fixtureCase.id),
    );
    expect(held.map((fixtureCase) => fixtureCase.id)).toEqual(['ne-2022-primary-write-in']);
    const primary: ContestRef = { date: '2022-05-10', kind: 'primary', party: 'republican' };
    expect(trackOf(BUTLER_COUNTY_CLERK, primary, 'write_in').closesOn.value).toBe('2022-04-29');
  });

  it('ids carry the family prefix', () => {
    // The pipeline's ne.counties test checks that the fragment names each id.
    expect(neCountiesPart.family).toBe('counties');
    expect(neCountiesPart.schedules).toEqual([NE_COUNTY_PARTISAN, NE_COUNTY_NONPARTISAN]);
    expect(neCountiesPart.trackSets).toEqual([NE_COUNTY_PARTISAN, NE_COUNTY_NONPARTISAN]);
    for (const id of [...neCountiesPart.schedules, ...neCountiesPart.trackSets]) {
      expect(id.startsWith('ne_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NE_COUNTIES_FIXTURES) {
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
    expect(neCountiesPart.runPlanOfficeTypes).toEqual(NE_COUNTY_RUN_PLAN_TYPES);
    for (const officeTypeId of NE_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'incumbent', 'independent', 'write_in'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'NE');
        }).not.toThrow();
      }
      expect(rules.runPlan(officeTypeId, null, '2026-01-15')).toBeNull();
      expect(rules.runPlan(officeTypeId, 'nonpartisan', '2026-01-15')).toBeNull();
    }
    expect(rules.runPlan('mayor', 'party_primary', '2026-01-15')).toBeNull();
  });

  it('run plan for an incumbent filer and for a non-incumbent filer', () => {
    const generic = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    for (const track of ['incumbent', 'party_primary'] as const) {
      const template = rules.runPlan('county-clerk', track, '2026-02-01');
      expect(template?.steps.map((s) => [s.id, s.anchor])).toEqual(generic);
      expect(template?.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
        'Neb. Rev. Stat. 32-606(1)',
      );
      expect(template?.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
        'Neb. Rev. Stat. 49-1445(1)',
      );
    }
    // The petition filer's declaration is the petition itself (32-617(1)).
    const independent = rules.runPlan('sheriff', 'independent', '2026-02-01');
    expect(independent?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Neb. Rev. Stat. 32-617(1)',
    );
    expect(rules.runPlan('county-clerk', 'incumbent', '2021-12-31')).toBeNull();
  });

  it('incumbents and others have separate deadlines', () => {
    const tracks = tracksOf(BUTLER_COUNTY_CLERK, PRIMARY_2026);
    expect(tracks.map((t) => t.track)).toEqual(['incumbent', 'party_primary', 'write_in']);
    const incumbent = trackOf(BUTLER_COUNTY_CLERK, PRIMARY_2026, 'incumbent');
    const others = trackOf(BUTLER_COUNTY_CLERK, PRIMARY_2026, 'party_primary');
    expect([incumbent.opensOn?.value, incumbent.closesOn.value]).toEqual([
      '2026-01-05',
      '2026-02-17',
    ]);
    expect([others.opensOn?.value, others.closesOn.value]).toEqual(['2026-01-05', '2026-03-02']);
    expect(incumbent.closesOn.citation.citation).toBe('Neb. Rev. Stat. 32-606(1)');
    expect(incumbent.closesOn.citation.quote).toContain('January 5 and February 15');
    expect(others.closesOn.citation.quote).toContain('January 5 and March 1');
    expect(incumbent.closesTime?.value).toBe('17:00');
    expect(incumbent.closesTime?.citation.citation).toBe('Neb. Rev. Stat. 32-206(3)');
    expect(incumbent.withdrawalDeadline?.value).toBe('2026-03-02');
    expect(incumbent.withdrawalDeadline?.citation.citation).toBe('Neb. Rev. Stat. 32-622(1)');
    expect(others.withdrawalDeadline?.value).toBe('2026-03-02');
  });

  it('the 2026 deadlines rolled and 2024 did not', () => {
    // February 15, 2026 a Sunday, the 16th Presidents Day; March 1 a Sunday.
    const holidays = rules.holidays(2026).holidays.map((h) => h.date);
    expect(holidays).toContain('2026-02-16');
    expect(trackOf(BUTLER_COUNTY_CLERK, PRIMARY_2024, 'incumbent').closesOn.value).toBe(
      '2024-02-15',
    );
    expect(trackOf(BUTLER_COUNTY_CLERK, PRIMARY_2024, 'party_primary').closesOn.value).toBe(
      '2024-03-01',
    );
    // A primary in a later year moves the same way: February 15, 2032 is a Sunday.
    const primary2032: ContestRef = { date: '2032-05-11', kind: 'primary', party: 'republican' };
    expect(trackOf(BUTLER_COUNTY_CLERK, primary2032, 'incumbent').closesOn.value).toBe(
      '2032-02-17',
    );
  });

  it('the petition deadline is September 1 until LB521 and August 1 after', () => {
    const general2024: ContestRef = { date: '2024-11-05', kind: 'general', party: null };
    const general2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const old = trackOf(BUTLER_COUNTY_CLERK, general2024, 'independent');
    const now = trackOf(BUTLER_COUNTY_CLERK, general2026, 'independent');
    expect([old.closesOn.value, old.petitionDue?.value]).toEqual(['2024-09-03', '2024-09-03']);
    expect([now.closesOn.value, now.petitionDue?.value]).toEqual(['2026-08-03', '2026-08-03']);
    expect(now.closesOn.citation.validFrom).toBe('2025-09-03');
    expect(old.closesOn.citation.validTo).toBe('2025-09-02');
  });

  it('the filing fee is a share of salary', () => {
    const fee = trackOf(BUTLER_COUNTY_CLERK, PRIMARY_2026, 'party_primary').fee;
    expect(fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 1 });
    expect(fee?.citation.citation).toBe('Neb. Rev. Stat. 32-608(2)(a)');
    // One percent of a $58,500.00 salary is $585.00.
    const paid = { ...office(BUTLER_COUNTY_CLERK, 'fee'), payAnnualCents: 58_500_00 };
    expect(fee === null ? null : evaluateFee(fee.value, paid)).toBe(585_00);
    const writeIn = trackOf(BUTLER_COUNTY_CLERK, PRIMARY_2026, 'write_in').fee;
    expect(writeIn?.citation.citation).toBe('Neb. Rev. Stat. 32-608(3)');
  });

  it("Douglas County's districts alternate as 32-528(1) sets them", () => {
    expect(electedYears(DOUGLAS_DISTRICT_1)).toEqual([2022, 2026, 2030]);
    expect(electedYears(DOUGLAS_DISTRICT_2)).toEqual([2024, 2028, 2032]);
    // Seven-member commissioner boards under 400,000 (e.g., Adams, Hall, Kearney) follow the same
    // Neb. Rev. Stat. 32-528(1) odd/even district cycle.
    const years = [2022, 2024, 2026, 2028, 2030, 2032];
    const sevenMemberDistrictYears = (n: number) =>
      years.filter(
        (year) =>
          rules.contests({
            office: {
              ...office(DOUGLAS_DISTRICT_1, `seven-${String(n)}`),
              templateKey: 'county-commissioners-7',
              districtKey: `parent_fallback:census:108352:district-${String(n)}`,
            },
            year,
          }).length > 0,
      );
    expect(sevenMemberDistrictYears(1)).toEqual([2022, 2026, 2030]);
    expect(sevenMemberDistrictYears(2)).toEqual([2024, 2028, 2032]);
    expect(sevenMemberDistrictYears(7)).toEqual([2022, 2026, 2030]);
    const contests = rules.contests({ office: office(DOUGLAS_DISTRICT_2, 'g'), year: 2028 });
    expect(refs(contests)).toEqual([
      { date: '2028-05-09', kind: 'primary', party: 'democratic' },
      { date: '2028-05-09', kind: 'primary', party: 'legal_marijuana_now' },
      { date: '2028-05-09', kind: 'primary', party: 'libertarian' },
      { date: '2028-05-09', kind: 'primary', party: 'republican' },
      { date: '2028-11-07', kind: 'general', party: null },
    ]);
    expect(contests.at(-1)?.dateCitation.citation).toBe('Neb. Rev. Stat. 32-528(1)');
    expect(contests[0]?.dateCitation.citation).toBe('Neb. Rev. Stat. 32-401');
  });

  it('an unkeyed office has the statewide days of every even year', () => {
    expect(electedYears(BUTLER_COUNTY_CLERK)).toEqual([2022, 2024, 2026, 2028, 2030, 2032]);
    expect(() =>
      rules.contests({ office: office(BUTLER_COUNTY_CLERK, 'early'), year: 2021 }),
    ).toThrow(RangeError);
    const other = { ...office(BUTLER_COUNTY_CLERK, 'other'), schedule: 'ne_county_other' };
    expect(rules.contests({ office: other, year: 2026 })).toEqual([]);
  });

  it('certificates are due by the sixth Monday after the election', () => {
    const clerk = office(BUTLER_COUNTY_CLERK, 'cert');
    // 32-1033 as Laws 2022, LB843 left it; the calendars: 22 June and 14 December 2026.
    expect(rules.certificationDate({ office: clerk, contest: PRIMARY_2026 })?.value).toBe(
      '2026-06-22',
    );
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    const certified = rules.certificationDate({ office: clerk, contest: general });
    expect(certified?.value).toBe('2026-12-14');
    expect(certified?.citation.citation).toBe('Neb. Rev. Stat. 32-1033');
    // Before LB843 the section gave forty days; the part answers no date for those contests.
    const before: ContestRef = { date: '2022-05-10', kind: 'primary', party: 'republican' };
    expect(rules.certificationDate({ office: clerk, contest: before })).toBeNull();
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of NE_COUNTIES_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-12-|2028-0[1-3]-/);
    }
  });
});
