import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  IN_COUNTIES_FIXTURES,
  IN_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/in/counties/index.ts';
import {
  ASSESSOR,
  AUDITOR,
  COUNTY_BOARD_OFFICES,
  PROSECUTING_ATTORNEY,
  SHERIFF,
} from '../../__fixtures__/in/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/in/counties/offices.ts';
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
  IN_COUNTY_CYCLE,
  IN_COUNTY_GENERAL,
  IN_COUNTY_PARTISAN,
  IN_COUNTY_RUN_PLAN_TYPES,
  inCountiesPart,
} from './counties.ts';

// The family test runs on the federal list (D-950); the state's own holidays
// are the statewide family's.
const rules = partRulesForTest('IN', inCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(IN_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = IN_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The declaration window opens 118 days and closes 88 days before the primary, the first Tuesday
// after the first Monday in May (May 2 to 8): it opens on a Wednesday from January 4 to 11 and
// closes on a Friday from February 3 to 10. No Indiana or federal holiday falls on those days.
const NEVER_ROLLS =
  'The window opens on a Wednesday from January 4 to 11 and closes on a Friday from February 3 to 10 (118 and 88 days before a primary on May 2 to 8); no legal holiday falls on those days, so IC 3-5-4-1.5 never moves them.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'in.in_county_partisan.party_primary',
    trackSet: IN_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS },
  },
  {
    // The 2024 calendar: noon June 30, a Sunday, transferred to Monday, July 1.
    id: 'in.in_county_partisan.independent',
    trackSet: IN_COUNTY_PARTISAN,
    track: 'independent',
    rolled: {
      caseId: 'in-2024-county-independent-sheriff',
      field: 'petitionDue',
      unrolled: '2024-06-30',
      direction: 'next_business_day',
    },
  },
  {
    // The 2022 calendar: noon July 3, a Sunday before the July 4 holiday, transferred to July 5.
    id: 'in.in_county_partisan.write_in',
    trackSet: IN_COUNTY_PARTISAN,
    track: 'write_in',
    rolled: {
      caseId: 'in-2022-county-write-in-sheriff',
      field: 'closesOn',
      unrolled: '2022-07-03',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'IN',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['www.in.gov', 'www.scstatehouse.gov'],
  partisanOfficeTypes: [
    ...new Set(
      [...COUNTY_BOARD_OFFICES, PROSECUTING_ATTORNEY].map((office) => office.officeTypeId),
    ),
  ],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('IN', fixture, id);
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

const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2026: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'democratic' };

describe('Indiana counties family rules', () => {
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
    expect(inCountiesPart.family).toBe('counties');
    const ids = [...inCountiesPart.schedules, ...inCountiesPart.trackSets];
    expect(ids).toEqual([IN_COUNTY_GENERAL, IN_COUNTY_CYCLE, IN_COUNTY_PARTISAN]);
    // Each is named by an entry of data/templates/in/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/in.counties.test.ts) checks it, since this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('in_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of IN_COUNTIES_FIXTURES) {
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
    for (const officeTypeId of IN_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'IN');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-commission', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county council member');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'IC 3-8-2-6',
    );
    assertRunPlanTemplate(template, 'IN');
  });

  it('run plan for an independent filer', () => {
    const template = rules.runPlan('county-commission', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a county council member');
    }
    expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    const signatures = template.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.quote).toContain('noon, June 30');
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'IC 3-8-6-12; IC 3-8-6-14(a)',
    );
    assertRunPlanTemplate(template, 'IN');
  });

  it('the 2026 declaration window closes at the stated hour', () => {
    // Worked by hand: 118 days before Tuesday 5 May 2026 is Wednesday 7 January; 88 days before is
    // Friday 6 February. A county officer files with the county election board by noon local time.
    const track = trackOf(SHERIFF, PRIMARY_2026, 'party_primary');
    expect(track.opensOn?.value).toBe('2026-01-07');
    expect(track.closesOn.value).toBe('2026-02-06');
    expect(track.closesTime?.value).toBe('12:00');
    expect(track.closesTime?.citation.citation).toBe('IC 3-8-2-4; IC 3-8-2-5; IC 3-8-2-6');
    expect(track.whereToFile?.value).toBe('County election board');
    expect(track.signatures?.value).toEqual({ kind: 'none' });
    expect(track.withdrawalDeadline?.value).toBe('2026-02-13');
    expect(track.withdrawalDeadline?.citation.citation).toBe('IC 3-8-2-20');
    expect(track.fee?.value).toEqual({ kind: 'none' });
  });

  it('a Central county keeps local dates', () => {
    // Lake County (18089) is on Central time: the dates are local dates.
    const lake = { ...SHERIFF, countyGeoid: '18089' };
    const track = trackOf(lake, PRIMARY_2026, 'party_primary');
    expect([track.opensOn?.value, track.closesOn.value, track.closesTime?.value]).toEqual([
      '2026-01-07',
      '2026-02-06',
      '12:00',
    ]);
  });

  it('the prosecuting attorney files with the Election Division at an hour stated in Indianapolis time', () => {
    const primary = trackOf(PROSECUTING_ATTORNEY, PRIMARY_2026, 'party_primary');
    expect(primary.closesOn.value).toBe('2026-02-06');
    expect(primary.closesTime).toBeNull();
    expect(primary.whereToFile?.value).toBe('Indiana Election Division');
    expect(primary.signatures?.value).toEqual({ kind: 'none' });
    expect(primary.withdrawalDeadline?.value).toBe('2026-02-13');
    const writeIn = trackOf(PROSECUTING_ATTORNEY, GENERAL_2026, 'write_in');
    expect([writeIn.closesOn.value, writeIn.closesTime, writeIn.whereToFile?.value]).toEqual([
      '2026-07-06',
      null,
      'Indiana Election Division',
    ]);
  });

  it('filing deadlines on a closed day roll to the next business day', () => {
    // Worked by hand: noon July 15, 2028 is a Saturday, so the petition and the withdrawal move to
    // Monday, July 17; noon June 30, 2028 is a Friday and stays.
    const independent = trackOf(
      ASSESSOR,
      { date: '2028-11-07', kind: 'general', party: null },
      'independent',
    );
    expect(independent.petitionDue?.value).toBe('2028-06-30');
    expect(independent.closesOn.value).toBe('2028-07-17');
    expect(independent.closesOn.citation.citation).toBe('IC 3-5-4-1.5');
    expect(independent.withdrawalDeadline?.value).toBe('2028-07-17');
    // A state holiday the federal list lacks moves a deadline too (the statewide list is used in
    // the state test); a calendar with 3 July 2030 as a holiday proves the code path.
    const holidays = (year: number): HolidayCalendar => ({
      state: 'IN',
      year,
      holidays: [
        ...federalHolidays(year),
        ...(year === 2030
          ? [
              {
                date: '2030-07-03',
                name: 'Test holiday',
                citation: {
                  citation: 'test',
                  sourceUrl: 'https://example.test/',
                  quote: 'test',
                  validFrom: '2030-01-01',
                  validTo: null,
                },
              },
            ]
          : []),
      ],
    });
    const moved = inCountiesPart.filingTracks(
      {
        office: office(SHERIFF, 'moved'),
        contest: { date: '2030-11-05', kind: 'general', party: null },
      },
      holidays,
    );
    // 3 July 2030 is a Wednesday holiday here, and 4 July the federal holiday: Friday 5 July.
    expect(moved.find((t) => t.track === 'write_in')?.closesOn.value).toBe('2030-07-05');
  });

  it('the general schedule elects every even year and the cycle schedule only on a derived cycle', () => {
    const sheriff = office(SHERIFF, 'years');
    expect(refs(rules.contests({ office: sheriff, year: 2026 }))).toEqual([
      { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      { date: '2026-05-05', kind: 'primary', party: 'republican' },
      { date: '2026-11-03', kind: 'general', party: null },
    ]);
    expect(rules.contests({ office: sheriff, year: 2027 })).toEqual([]);
    // Worked by hand: the first Monday in May 2028 is May 1, so the primary is Tuesday May 2.
    expect(rules.contests({ office: sheriff, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-05-02',
      '2028-05-02',
      '2028-11-07',
    ]);
    const auditor = office(AUDITOR, 'cycle');
    expect(auditor.schedule).toBe(IN_COUNTY_CYCLE);
    expect(rules.contests({ office: auditor, year: 2026 })).toEqual([]);
    const derived = {
      ...auditor,
      derivedCycle: {
        first: 2024,
        every: 4,
        citation: {
          citation: 'certified result',
          sourceUrl: 'https://www.in.gov/sos/elections/',
          quote: 'result',
          validFrom: '2024-11-05',
          validTo: null,
        },
      },
    };
    expect(rules.contests({ office: derived, year: 2026 })).toEqual([]);
    expect(refs(rules.contests({ office: derived, year: 2028 })).map((c) => c.date)).toEqual([
      '2028-05-02',
      '2028-05-02',
      '2028-11-07',
    ]);
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    expect(inCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(SHERIFF, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(SHERIFF, 'other'), schedule: 'in_other' };
    expect(() =>
      inCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: office(SHERIFF, 'early'), year: 2021 })).toThrow(
      RangeError,
    );
    expect(
      rules.certificationDate({ office: office(SHERIFF, 'cert'), contest: GENERAL_2026 }),
    ).not.toBeNull();
  });

  it('returns exact 2027-2030 countywide 2% independent signature counts per county GEOID', () => {
    const general2028: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
    const general2030: ContestRef = { date: '2030-11-05', kind: 'general', party: null };

    // Harrison County (18061): 2% of 2026 SOS vote = 264.
    const harrison = rules
      .filingTracks({ office: office(SHERIFF, 'harrison-2030'), contest: general2030 })
      .find((t) => t.track === 'independent');
    expect(harrison?.signatures?.value).toEqual({ kind: 'fixed', count: 264 });
    expect(harrison?.signatures?.citation.citation).toContain('IC 3-8-6-3');

    // Marion (18097)=5195, LaGrange (18087)=127, Lake (18089)=2872, LaPorte (18091)=624, St. Joseph (18141)=1537, Scott (18143)=118.
    for (const [geoid, expected] of [
      ['18097', 5195],
      ['18087', 127],
      ['18089', 2872],
      ['18091', 624],
      ['18141', 1537],
      ['18143', 118],
    ] as const) {
      const ind = rules
        .filingTracks({
          office: { ...office(AUDITOR, `ind-${geoid}`), countyGeoid: geoid },
          contest: general2028,
        })
        .find((t) => t.track === 'independent');
      expect(ind?.signatures?.value, geoid).toEqual({ kind: 'fixed', count: expected });
    }

    // 2026 contests and prosecuting attorney (circuit-level / Election Division) stay null.
    const harrison2026 = rules
      .filingTracks({ office: office(SHERIFF, 'harrison-2026'), contest: GENERAL_2026 })
      .find((t) => t.track === 'independent');
    expect(harrison2026?.signatures).toBeNull();

    const prosecutor2030 = rules
      .filingTracks({ office: office(PROSECUTING_ATTORNEY, 'pa-2030'), contest: general2030 })
      .find((t) => t.track === 'independent');
    expect(prosecutor2030?.signatures).toBeNull();

    // Single-member county districts stay null so countywide totals are never misapplied to subdistricts.
    const districted = rules
      .filingTracks({
        office: { ...office(AUDITOR, 'dist-2028'), districtKey: 'county:18061:d1' },
        contest: general2028,
      })
      .find((t) => t.track === 'independent');
    expect(districted?.signatures).toBeNull();
  });
});
