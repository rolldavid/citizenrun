import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  SC_COUNTIES_FIXTURES,
  SC_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/sc/counties/index.ts';
import {
  AUDITOR,
  COUNCIL,
  FRAGMENT_OFFICES,
  SHERIFF,
  SOLICITOR_13,
} from '../../__fixtures__/sc/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/sc/counties/offices.ts';
import { federalHolidays } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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
  SC_COUNTY_LOCAL,
  SC_COUNTY_PARTISAN,
  SC_COUNTY_RUN_PLAN_TYPES,
  scCountiesPart,
} from './counties.ts';

// The family test runs on the federal holiday list (D-951); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('SC', scCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(SC_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = SC_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

const declaredRules: readonly RuleDeclaration[] = [
  {
    // 7-11-15(A): noon on March 30, extended to the next regular business day when March 30 is a
    // Saturday or Sunday; the 2024 calendar closed the period on Monday, April 1.
    id: 'sc.sc_county_partisan.party_primary',
    trackSet: SC_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: {
      caseId: 'sc-2024-county-sheriff-party-primary',
      field: 'closesOn',
      unrolled: '2024-03-30',
      direction: 'next_business_day',
    },
  },
  {
    // 7-13-351: noon on July 15, or noon on the following Monday when July 15 is a Saturday or
    // Sunday. No calendar searched (2022, 2024, 2026) shows it moved; July 15 is a Saturday
    // in 2028, which the checker does not take as a roll case, and next in 2034: Saturday, July 15,
    // 2034 moves to Monday, July 17, 2034.
    id: 'sc.sc_county_partisan.independent',
    trackSet: SC_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: {
        year: 2034,
        field: 'closesOn',
        unrolled: '2034-07-15',
        expected: '2034-07-17',
      },
      reason:
        'July 15 fell on a Friday (2022), a Monday (2024) and a Wednesday (2026); the next general election year after 2028 in which it falls on a weekend is 2034, a Saturday, which 7-13-351 moves to Monday, July 17.',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'SC',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['scvotes.gov', 'scstatehouse.gov'],
  partisanOfficeTypes: [...new Set(FRAGMENT_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('SC', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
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

function holidayCalendar(extra: Record<number, string>) {
  return (year: number): HolidayCalendar => ({
    state: 'SC',
    year,
    holidays: [
      ...federalHolidays(year),
      ...(extra[year] === undefined
        ? []
        : [
            {
              date: extra[year],
              name: 'Test holiday',
              citation: {
                citation: 'test',
                sourceUrl: 'https://example.test/',
                quote: 'test',
                validFrom: `${String(year)}-01-01`,
                validTo: null,
              },
            },
          ]),
    ],
  });
}

describe('South Carolina counties family rules', () => {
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

  it('ids carry the family prefix', () => {
    expect(scCountiesPart.family).toBe('counties');
    const ids = [...scCountiesPart.schedules, ...scCountiesPart.trackSets];
    expect(ids).toEqual([SC_COUNTY_PARTISAN, SC_COUNTY_LOCAL, SC_COUNTY_PARTISAN]);
    // Each is named by an entry of data/templates/sc/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/sc.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('sc_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of SC_COUNTIES_FIXTURES) {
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
    for (const officeTypeId of SC_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'SC');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('sheriff', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a sheriff');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'closes_on', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'S.C. Code § 7-11-10(A)',
    );
    assertRunPlanTemplate(template, 'SC');
  });

  it('run plan for a petition filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no petition run plan for a sheriff');
    }
    expect(template.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(template.steps.find((s) => s.id === 'choose_ballot_line')?.note).toBeNull();
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.anchor).toBe('closes_on');
    expect(signatures?.note?.ruleCitation).toBe('S.C. Code § 7-13-351');
    expect(template.steps.some((s) => s.id === 'register_committee')).toBe(false);
    assertRunPlanTemplate(template, 'SC');
  });

  it('the 2026 filing period for a party candidate', () => {
    // The 2026 calendar: filing opens at noon on March 16 and closes at noon on March 30.
    const track = trackOf(
      COUNCIL,
      { date: '2026-06-09', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
      '2026-03-16',
      '2026-03-30',
      '12:00',
    ]);
    expect(track.closesOn.citation.citation).toBe('S.C. Code § 7-11-15(A)');
    expect(track.whereToFile?.value).toBe('county board of voter registration and elections');
    expect(track.whereToFile?.citation.citation).toBe('S.C. Code § 7-11-15(A)(3)');
    // One percent of the term's salary (4% of annual pay for a 4-year term), $100 floor (§ 7-13-40).
    expect(track.fee?.value).toEqual({
      kind: 'percent_of_annual_pay',
      percent: 4,
      minimumCents: 10_000,
    });
    expect(track.fee?.citation.citation).toBe('S.C. Code § 7-13-40');
    expect(track.signatures?.value).toEqual({ kind: 'none' });
    expect(track.withdrawalDeadline).toBeNull();
    // A solicitor files with the State Election Commission.
    const solicitor = trackOf(
      SOLICITOR_13,
      { date: '2026-06-09', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect(solicitor.whereToFile?.value).toBe('State Election Commission');
    expect(solicitor.whereToFile?.citation.citation).toBe('S.C. Code § 7-11-15(A)(1)');
  });

  it('a petition candidate files for the general', () => {
    const track = trackOf(
      COUNCIL,
      { date: '2026-11-03', kind: 'general', party: null },
      'independent',
    );
    expect([
      track.closesOn.value,
      track.petitionDue?.value,
      track.closesTime?.value,
      track.opensOn?.value ?? null,
      track.withdrawalDeadline?.value,
    ]).toEqual(['2026-07-15', '2026-07-15', '12:00', null, '2026-10-04']);
    expect(track.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track.closesOn.citation.citation).toBe('S.C. Code § 7-13-351');
    expect(track.fee?.value).toEqual({ kind: 'none' });
    expect(track.fee?.citation.sourceUrl).toBe('https://scvotes.gov/candidates/');
    expect(track.whereToFile?.citation.citation).toBe('S.C. Code § 7-11-70');
    expect(track.withdrawalDeadline?.citation.citation).toBe('S.C. Code § 7-13-390');
    // Worked by hand from 7-13-351: Saturday, July 15, 2028 moves to Monday, July 17, and
    // Saturday, July 15, 2034 to Monday, July 17, 2034.
    for (const [general, due] of [
      ['2028-11-07', '2028-07-17'],
      ['2034-11-07', '2034-07-17'],
      ['2030-11-05', '2030-07-15'],
    ] as const) {
      expect(
        trackOf(SHERIFF, { date: general, kind: 'general', party: null }, 'independent').closesOn
          .value,
      ).toBe(due);
    }
  });

  it('the filing period after 2026 Act No. 137', () => {
    // From 2027, noon on March 16 to noon on March 25, each moved to the next business day when it
    // falls on a Saturday or Sunday. Worked by hand: in 2028 March 16 is a Thursday and March 25 a
    // Saturday, so the close moves to Monday, March 27; in 2030 March 16 is a Saturday, so the
    // opening moves to Monday, March 18, and March 25 is a Monday.
    const in2028 = trackOf(
      SHERIFF,
      { date: '2028-06-13', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([in2028.opensOn?.value, in2028.closesOn.value]).toEqual(['2028-03-16', '2028-03-27']);
    expect(in2028.closesOn.citation.citation).toBe(
      'S.C. Code § 7-11-15(A), as amended by 2026 Act No. 137',
    );
    expect(in2028.closesOn.citation.validFrom).toBe('2027-01-01');
    expect(in2028.closesOn.citation.sourceUrl).toBe('https://www.scstatehouse.gov/code/t07c011');
    expect(in2028.fee?.value).toEqual({
      kind: 'percent_of_annual_pay',
      percent: 4,
      minimumCents: 10_000,
    });
    expect(in2028.fee?.citation.citation).toBe('S.C. Code § 7-11-15(B)');
    const in2030 = trackOf(
      COUNCIL,
      { date: '2030-06-11', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([in2030.opensOn?.value, in2030.closesOn.value]).toEqual(['2030-03-18', '2030-03-25']);
    expect(in2030.opensOn?.citation.quote).toContain(
      'If March sixteenth is on a Saturday or Sunday',
    );
  });

  it('the close moves past a holiday only after a weekend', () => {
    // 7-11-15(A) as in force until 2027 moves March 30 only when it is a Saturday or Sunday; the
    // next regular business day excludes a legal holiday. Worked by hand: Saturday, March 30, 2024
    // with Monday, April 1 a holiday closes on Tuesday, April 2; Monday, March 30, 2026 as a
    // holiday does not move.
    const withHolidays = holidayCalendar({ 2024: '2024-04-01', 2026: '2026-03-30' });
    const closes = (date: string) =>
      scCountiesPart
        .filingTracks(
          {
            office: office(SHERIFF, 'holiday'),
            contest: { date, kind: 'primary', party: 'republican' },
          },
          withHolidays,
        )
        .map((t) => t.closesOn.value);
    expect(closes('2024-06-11')).toEqual(['2024-04-02']);
    expect(closes('2026-06-09')).toEqual(['2026-03-30']);
  });

  it('a runoff follows its contest', () => {
    // 7-13-15(B) and 7-13-50, worked by hand and as the 2024 and 2026 calendars publish them.
    const sheriff = office(SHERIFF, 'years');
    expect(refs(rules.contests({ office: sheriff, year: 2024 }))).toEqual([
      { date: '2024-06-11', kind: 'primary', party: 'democratic' },
      { date: '2024-06-11', kind: 'primary', party: 'republican' },
      { date: '2024-06-25', kind: 'primary_runoff', party: 'democratic' },
      { date: '2024-06-25', kind: 'primary_runoff', party: 'republican' },
      { date: '2024-11-05', kind: 'general', party: null },
    ]);
    const council2026 = rules.contests({ office: office(COUNCIL, 'runoff'), year: 2026 });
    expect(
      council2026
        .filter((c) => c.kind === 'primary_runoff')
        .map((c) => [c.date, c.party, c.dateCitation.citation]),
    ).toEqual([
      ['2026-06-23', 'democratic', 'S.C. Code § 7-13-50'],
      ['2026-06-23', 'republican', 'S.C. Code § 7-13-50'],
    ]);
    // No runoff follows the general: the Code dates none.
    expect(council2026.filter((c) => c.kind === 'general_runoff')).toEqual([]);
    expect(rules.contests({ office: sheriff, year: 2025 })).toEqual([]);
  });

  it('a runoff takes no filing', () => {
    for (const contest of rules.contests({ office: office(SHERIFF, 'r'), year: 2024 })) {
      if (contest.kind === 'primary_runoff') {
        expect(
          rules.filingTracks({
            office: office(SHERIFF, 'r'),
            contest: { date: contest.date, kind: contest.kind, party: contest.party },
          }),
        ).toEqual([]);
      }
    }
  });

  it('no write-in track without a filing rule', () => {
    // Write-in candidates file no form and pay no fee (the State Election Commission's candidate
    // page; 7-13-360 only reserves the space on the ballot).
    for (const year of [2024, 2026]) {
      for (const contest of rules.contests({ office: office(SHERIFF, 'w'), year })) {
        const kinds = rules
          .filingTracks({
            office: office(SHERIFF, 'w'),
            contest: { date: contest.date, kind: contest.kind, party: contest.party },
          })
          .map((t) => t.track);
        expect(kinds).not.toContain('write_in');
      }
    }
  });

  it('a county office whose election year no text gives has no contest', () => {
    for (const year of [2024, 2025, 2026, 2028]) {
      expect(rules.contests({ office: office(AUDITOR, 'local'), year })).toEqual([]);
    }
  });

  it('no closing hour without a source', () => {
    for (const fixture of SC_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        })) {
          expect(track.closesTime?.value).toBe('12:00');
          expect(track.closesTime?.citation.quote.toLowerCase()).toContain('noon');
        }
      }
    }
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    expect(scCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(SHERIFF, 'other'), schedule: 'sc_other' };
    expect(() =>
      scCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({
        office: office(SHERIFF, 'cert'),
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });
});
