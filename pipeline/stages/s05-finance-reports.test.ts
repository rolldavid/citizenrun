import { federalFinanceRules } from '@citizenrun/rules';
import type { Citation, FinanceReportRule, HolidayCalendar } from '@citizenrun/rules';
import { BFinanceReportDeadlineSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { financeReportRows, oneLine, windowYears } from './s05-finance-reports.ts';
import type { FinanceFixtureFile, FinanceRowsInput } from './s05-finance-reports.ts';

// A fixture state's finance rules, fixtures named as such: they ground nothing real.
const ZZ_STATUTE = 'https://example.test/zz/statutes/finance';
const ZZ_CALENDAR = 'https://example.test/zz/finance/calendar-2026';

const CITE: Citation = {
  citation: 'ZZ Stat. 1-1',
  sourceUrl: ZZ_STATUTE,
  quote: 'Each candidate files a report ten days before the general election.',
  validFrom: '2020-01-01',
  validTo: null,
};

const ZZ_RULES: readonly FinanceReportRule[] = [
  {
    id: 'zz_pre_general_county',
    name: 'Pre-General Report',
    appliesTo: { levels: ['county'], officeTypeIds: null },
    weekend: 'none',
    filedWith: 'local_filing_officer',
    agencyName: 'County clerk',
    citation: CITE,
    anchor: 'election',
    electionKinds: ['general'],
    dueOffsetDays: -10,
    periodEndOffsetDays: -15,
    calendar: null,
  },
  {
    id: 'zz_annual_state',
    name: 'Annual Report',
    appliesTo: { levels: ['state'], officeTypeIds: ['governor'] },
    weekend: 'none',
    filedWith: 'state_agency',
    agencyName: 'ZZ Ethics Board',
    citation: CITE,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    periodEndOffsetDays: -16,
    calendar: { month: 1, day: 15, years: 'every' },
  },
];

const LEVELS: ReadonlyMap<string, string> = new Map([
  ['county-commission', 'county'],
  ['governor', 'state'],
  ['us-house', 'federal'],
  ['water-district-board', 'special'],
]);

const GENERAL = '2026-11-03';
const PRIMARY = '2026-05-19';

function weekends(year: number): HolidayCalendar {
  return { state: 'ZZ', year, holidays: [] };
}

function input(extra: Partial<FinanceRowsInput> = {}): FinanceRowsInput {
  return {
    state: 'ZZ',
    now: new Date('2026-12-01T12:00:00.000Z'),
    years: [2026, 2027],
    offices: [
      { slug: 'zz-county-commission-1', officeTypeId: 'county-commission' },
      { slug: 'zz-us-house-1', officeTypeId: 'us-house' },
    ],
    elections: [
      { office_key: 'zz-county-commission-1', election_date: GENERAL, kind: 'general' },
      { office_key: 'zz-us-house-1', election_date: PRIMARY, kind: 'primary' },
      { office_key: 'zz-us-house-1', election_date: GENERAL, kind: 'general' },
    ],
    levels: LEVELS,
    stateRules: ZZ_RULES,
    federalRules: federalFinanceRules,
    stateHolidays: weekends,
    stateFixtures: [],
    federalFixtures: [],
    ...extra,
  };
}

const PRE_GENERAL_ROW: FinanceFixtureFile['reports'][number] = {
  source: 'calendar',
  label: '2026 Pre-General',
  state: null,
  rule: 'zz_pre_general_county',
  election: { date: GENERAL, kind: 'general' },
  dueOn: '2026-10-24',
  periodEnd: '2026-10-19',
};

function fixture(extra: Partial<FinanceFixtureFile> = {}): FinanceFixtureFile {
  return {
    jurisdiction: 'ZZ',
    cycle: 2026,
    calendar: 'read',
    sources: [
      { id: 'statute', url: ZZ_STATUTE, retrievedOn: '2026-11-20', sha256: 'a'.repeat(64) },
      { id: 'calendar', url: ZZ_CALENDAR, retrievedOn: '2026-11-21', sha256: 'b'.repeat(64) },
    ],
    reports: [PRE_GENERAL_ROW],
    conflicts: [],
    ...extra,
  };
}

describe('financeReportRows', () => {
  it("a county office gets its state's county rules", () => {
    const { rows } = financeReportRows(input());
    const county = rows.filter((row) => row.level === 'county');
    expect(county).toHaveLength(1);
    expect(county[0]).toMatchObject({
      source_key: `ZZ|county|${GENERAL}|general|zz_pre_general_county|2026-10-24`,
      state: 'ZZ',
      office_type_ids: null,
      election_date: GENERAL,
      election_kind: 'general',
      rule_id: 'zz_pre_general_county',
      name: 'Pre-General Report',
      due_on: '2026-10-24',
      period_end: '2026-10-19',
      filed_with: 'local_filing_officer',
      agency_name: 'County clerk',
      citation: 'ZZ Stat. 1-1',
      source_url: ZZ_STATUTE,
    });
    // No FEC report reaches a county office, and the governor's annual report needs a governor.
    expect(county.every((row) => row.rule_id.startsWith('zz_'))).toBe(true);
    expect(rows.some((row) => row.rule_id === 'zz_annual_state')).toBe(false);
  });

  it("a congressional office gets the FEC's reports, filed with the FEC", () => {
    const { rows } = financeReportRows(input());
    const federal = rows.filter((row) => row.level === 'federal');
    const ids = new Set(federalFinanceRules.map((rule) => rule.id));
    expect(federal.length).toBeGreaterThan(0);
    for (const row of federal) {
      expect(ids.has(row.rule_id), row.rule_id).toBe(true);
      expect(row.filed_with).toBe('fec');
      expect(row.state).toBe('ZZ');
      expect(row.office_type_ids).toEqual(['us-house', 'us-senate']);
    }
    // 52 U.S.C. 30104(a)(2)(A)(i): twelve days before the general; (ii) thirty days after it.
    expect(federal.find((row) => row.rule_id === 'fec_pre_general')?.due_on).toBe('2026-10-22');
    expect(federal.find((row) => row.rule_id === 'fec_post_general')?.due_on).toBe('2026-12-03');
    expect(federal.find((row) => row.rule_id === 'fec_pre_election')?.due_on).toBe('2026-05-07');
    // A calendar report of the window's years has no election.
    const quarterly = federal.filter((row) => row.election_date === null);
    expect(quarterly.length).toBeGreaterThan(0);
    expect(quarterly.every((row) => row.election_kind === null)).toBe(true);
    // The 48-hour notice has no date of its own, so it gives no row.
    expect(federal.some((row) => row.rule_id === 'fec_48_hour_notice')).toBe(false);
  });

  it('a null state writes nothing for its state, county and local offices', () => {
    const out = financeReportRows(
      input({
        stateRules: null,
        offices: [
          { slug: 'zz-county-commission-1', officeTypeId: 'county-commission' },
          { slug: 'zz-governor', officeTypeId: 'governor' },
        ],
      }),
    );
    expect(out.rows).toEqual([]);
    expect(out.counts['state_module_not_known']).toBe(1);
    expect(out.counts['offices_county']).toBe(1);
    expect(out.counts['offices_with_reports_county']).toBeUndefined();
  });

  it("a null state still gives its congressional offices the FEC's reports", () => {
    const { rows } = financeReportRows(input({ stateRules: null }));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.level === 'federal')).toBe(true);
  });

  it('a calendar report is written once per level for the years of the window', () => {
    const { rows } = financeReportRows(
      input({
        offices: [
          { slug: 'zz-governor', officeTypeId: 'governor' },
          { slug: 'zz-governor-2', officeTypeId: 'governor' },
        ],
        elections: [],
      }),
    );
    expect(rows.map((row) => row.source_key)).toEqual([
      'ZZ|state|cal|none|zz_annual_state|2026-01-15',
      'ZZ|state|cal|none|zz_annual_state|2027-01-15',
    ]);
    expect(rows[0]?.office_type_ids).toEqual(['governor']);
  });

  it('an office of a level no rule names is counted and gives no row', () => {
    const out = financeReportRows(
      input({
        offices: [{ slug: 'zz-water-1', officeTypeId: 'water-district-board' }],
        elections: [],
      }),
    );
    expect(out.rows).toEqual([]);
    expect(out.counts['offices_other_level']).toBe(1);
  });

  it('a report the calendar prints on the same date agrees and is high', () => {
    const { rows } = financeReportRows(input({ stateFixtures: [fixture()] }));
    const row = rows.find((r) => r.rule_id === 'zz_pre_general_county');
    expect(row).toMatchObject({
      calendar_agrees: true,
      calendar_source_url: ZZ_CALENDAR,
      checked_at: '2026-11-20T00:00:00.000Z',
    });
    expect(row?.field_meta['due_on']).toMatchObject({
      source_url: ZZ_STATUTE,
      quote: CITE.quote,
      confidence: 'high',
      rule_citation: 'ZZ Stat. 1-1',
      second_source_url: ZZ_CALENDAR,
    });
  });

  it('a declared conflict keeps both dates, sets calendar_agrees false and is low', () => {
    const published = fixture({
      reports: [{ ...PRE_GENERAL_ROW, dueOn: '2026-10-23' }],
      conflicts: [
        {
          rule: 'zz_pre_general_county',
          label: '2026 Pre-General',
          computed: '2026-10-24',
          published: '2026-10-23',
        },
      ],
    });
    const { rows } = financeReportRows(input({ stateFixtures: [published] }));
    const row = rows.find((r) => r.rule_id === 'zz_pre_general_county');
    expect(row?.due_on).toBe('2026-10-24');
    expect(row?.calendar_agrees).toBe(false);
    expect(row?.field_meta['due_on']?.confidence).toBe('low');
    expect(row?.field_meta['due_on']?.conflict).toEqual([
      {
        value: '2026-10-23',
        source_url: ZZ_CALENDAR,
        quote: '2026 Pre-General',
        checked_at: '2026-11-21T00:00:00.000Z',
      },
    ]);
  });

  it('a report no calendar of the cycle prints is medium with no calendar', () => {
    const { rows } = financeReportRows(input());
    const row = rows.find((r) => r.rule_id === 'zz_pre_general_county');
    expect(row?.calendar_agrees).toBeNull();
    expect(row?.calendar_source_url).toBeNull();
    expect(row?.field_meta['due_on']?.confidence).toBe('medium');
    // No fixture records when the statute was read: the run's time.
    expect(row?.checked_at).toBe('2026-12-01T12:00:00.000Z');
  });

  it('a refused calendar is not a second source', () => {
    const { rows } = financeReportRows(
      input({ stateFixtures: [fixture({ calendar: 'refused' })] }),
    );
    expect(rows.find((r) => r.rule_id === 'zz_pre_general_county')?.calendar_agrees).toBeNull();
  });

  it('every row parses as B-finance_report_deadlines and keys are unique and sorted', () => {
    const { rows, invalid } = financeReportRows(input({ stateFixtures: [fixture()] }));
    expect(invalid).toBe(0);
    for (const row of rows) expect(BFinanceReportDeadlineSchema.safeParse(row).success).toBe(true);
    const keys = rows.map((row) => row.source_key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))).toEqual(keys);
  });
});

describe('windowYears', () => {
  it('runs from the year of today minus 400 days to the year of today plus 1,095 days', () => {
    expect(windowYears('2026-12-09')).toEqual([2025, 2026, 2027, 2028, 2029]);
    expect(windowYears('2026-01-01')).toEqual([2024, 2025, 2026, 2027, 2028]);
  });
});

describe('oneLine', () => {
  it('makes each run of line breaks one space and keeps every word', () => {
    expect(oneLine('(a) On the 21st day\n\n(b) On the seventh day')).toBe(
      '(a) On the 21st day (b) On the seventh day',
    );
    expect(oneLine('ends with a break \n')).toBe('ends with a break');
    expect(oneLine('no break')).toBe('no break');
  });

  it('a rule quoted over two paragraphs still gives a valid row', () => {
    const rules = ZZ_RULES.map((rule) => ({
      ...rule,
      citation: { ...rule.citation, quote: 'First paragraph.\nSecond paragraph.' },
    }));
    const out = financeReportRows(input({ stateRules: rules }));
    expect(out.invalid).toBe(0);
    expect(out.rows.find((row) => row.level === 'county')?.quote).toBe(
      'First paragraph. Second paragraph.',
    );
  });
});
