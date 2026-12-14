import { federalFinanceRules, financeRulesFor } from '@citizenrun/rules';
import type { Citation, FinanceReportRule, HolidayCalendar } from '@citizenrun/rules';
import { BFinanceReportDeadlineSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fakeFetcher } from '../campaign/__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from '../campaign/__fixtures__/zz-fake-fetcher.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { filingsRunContext, memoryBucket, writeStageOutput } from '../testing/filings.ts';
import {
  FINANCE_REPORTS_STAGE,
  FinancePageRowSchema,
  S05_FINANCE_FILES,
  familyAnchors,
  financeReportRows,
  loadFinanceFixtures,
  oneLine,
  pageVerdict,
  printedDates,
  s05FinanceReports,
  windowYears,
} from './s05-finance-reports.ts';
import type {
  FinanceFixtureFile,
  FinancePageRow,
  FinanceRowsInput,
  PageAnchors,
} from './s05-finance-reports.ts';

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

// --- the states the stage runs over ---

const AL_HOUSE = 'al-fixture-us-house-1';
const AL_SENATE = 'al-fixture-us-senate';

/** Stage 2 of a state with no finance rules module: its House and Senate seats, one with a general. */
async function seedKnown(bucket: DataBucket): Promise<void> {
  await writeStageOutput(bucket, 's02-known', 'AL', {
    office_refs: [
      { slug: AL_HOUSE, office_type_id: 'us-house' },
      { slug: AL_SENATE, office_type_id: 'us-senate' },
    ],
    elections: [{ office_key: AL_HOUSE, election_date: GENERAL, kind: 'general' }],
  });
}

async function readOut<T>(
  bucket: DataBucket,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, FINANCE_REPORTS_STAGE, state, name, schema)) {
    out.push(row);
  }
  return out;
}

const CoverageSchema = z.object({ name: z.string(), value: z.number() });

describe('the s05-finance-reports stage', () => {
  it('runs over the states of stage 2 and of stage 4, never US', async () => {
    const bucket = memoryBucket();
    await seedKnown(bucket);
    await writeStageOutput(bucket, 's04-expand', 'NC', { elections: [], office_refs: [] });
    await writeStageOutput(bucket, 's02-known', 'NC', { elections: [], office_refs: [] });
    await writeStageOutput(bucket, 's02-known', 'US', { elections: [], office_refs: [] });
    const ctx = filingsRunContext({ bucket, now: '2026-06-01T12:00:00.000Z' });
    expect(await s05FinanceReports.states(ctx)).toEqual(['AL', 'NC']);
  });

  it("gives a state with no rules module and no stage 4 output the FEC's reports for its stage 2 seats", async () => {
    expect(financeRulesFor('AL')).toBeNull();
    const bucket = memoryBucket();
    await seedKnown(bucket);
    const ctx = filingsRunContext({ bucket, now: '2026-06-01T12:00:00.000Z' });
    const run = await runStage(s05FinanceReports, ctx, ['AL'], { dryRun: false });
    expect(run.exitCode).toBe(0);
    const rows = await readOut(
      bucket,
      'AL',
      S05_FINANCE_FILES.reports,
      BFinanceReportDeadlineSchema,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.level === 'federal' && row.filed_with === 'fec')).toBe(true);
    expect(rows.every((row) => row.state === 'AL')).toBe(true);
    // The pre-general report from stage 2's general, the quarterly reports from the calendar.
    expect(rows.find((row) => row.rule_id === 'fec_pre_general')?.due_on).toBe('2026-10-22');
    expect(rows.find((row) => row.rule_id === 'fec_april_quarterly_election_year')?.due_on).toBe(
      '2026-04-15',
    );
    const coverage = Object.fromEntries(
      (await readOut(bucket, 'AL', S05_FINANCE_FILES.coverage, CoverageSchema)).map((row) => [
        row.name,
        row.value,
      ]),
    );
    expect(coverage).toMatchObject({
      expand_output_missing: 1,
      state_module_not_known: 1,
      offices_federal: 2,
      offices_with_reports_federal: 2,
    });
  });

  it('fails a state with neither a stage 2 nor a stage 4 output and writes nothing', async () => {
    const bucket = memoryBucket();
    const ctx = filingsRunContext({ bucket, now: '2026-06-01T12:00:00.000Z' });
    const run = await runStage(s05FinanceReports, ctx, ['AL'], { dryRun: false });
    expect(run.exitCode).toBe(1);
    expect(await readStageMeta(bucket, FINANCE_REPORTS_STAGE, 'AL')).toBeNull();
  });
});

// --- the page check ---

const STATUTE_QUOTE = 'Each candidate files a report ten days before the general election.';

function anchorsOf(dates: readonly string[], quotes: readonly string[] = []): PageAnchors {
  return { dates: new Set(dates), quotes };
}

const RECORDED = 'c'.repeat(64);

describe('printedDates', () => {
  it('reads month names, numeric and ISO dates, with a year or without one', () => {
    const dates = printedDates(
      'Due April 15, 2026 | Apr. 15th 2026 | 15 July 2026 | 10/15/2026 | 1/31/27 | ' +
        'October 22 | 2026-12-03 | Close of books 3/31',
    );
    expect([...dates].sort()).toEqual([
      '----03-31',
      '----10-22',
      '2026-04-15',
      '2026-07-15',
      '2026-10-15',
      '2026-12-03',
      '2027-01-31',
    ]);
  });

  it('reads no date out of numbers that are not one', () => {
    expect([...printedDates('Section 13/45 of 2026; 99 bottles; May the 4th')]).toEqual([]);
  });
});

describe('pageVerdict', () => {
  const calendar = anchorsOf(['2026-04-15', '2026-10-22']);

  it('a calendar page that still prints its dates is unchanged, whatever else changed', () => {
    const verdict = pageVerdict({
      text: 'Updated 9:41 am. Report due April 15, 2026. Pre-general due 10/22/2026.',
      anchors: calendar,
      recorded: RECORDED,
      previous: undefined,
    });
    expect(verdict.changed).toBe(false);
    expect(verdict.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const noisier = pageVerdict({
      text: 'Updated 10:02 am. Report due April 15, 2026. Pre-general due 10/22/2026.',
      anchors: calendar,
      recorded: RECORDED,
      previous: undefined,
    });
    expect(noisier.fingerprint).toBe(verdict.fingerprint);
  });

  it('a calendar page that moved one of its dates has changed', () => {
    expect(
      pageVerdict({
        text: 'Report due April 15, 2026. Pre-general due 10/23/2026.',
        anchors: calendar,
        recorded: RECORDED,
        previous: undefined,
      }).changed,
    ).toBe(true);
  });

  it('a statute page has changed when a cited quote no longer grounds on it', () => {
    const anchors = anchorsOf([], [STATUTE_QUOTE]);
    const kept = pageVerdict({
      text: `Site banner. ${STATUTE_QUOTE.replace('ten days', 'ten\n  days')} Footer 2026.`,
      anchors,
      recorded: RECORDED,
      previous: undefined,
    });
    expect(kept.changed).toBe(false);
    const amended = pageVerdict({
      text: 'Each candidate files a report seven days before the general election.',
      anchors,
      recorded: RECORDED,
      previous: undefined,
    });
    expect(amended.changed).toBe(true);
  });

  it('a page read for nothing is compared with its first read under the same fixture', () => {
    const none = anchorsOf([]);
    const first = pageVerdict({
      text: 'Holiday rule text.',
      anchors: none,
      recorded: RECORDED,
      previous: undefined,
    });
    expect(first.changed).toBe(false);
    expect(first.baseline).toBe(first.fingerprint);
    expect(first.recordedSha256).toBe(RECORDED);
    const previous: FinancePageRow = {
      url: ZZ_STATUTE,
      etag: null,
      last_modified: null,
      sha256: 'd'.repeat(64),
      changed: false,
      checked_at: '2026-12-01T12:00:00.000Z',
      fingerprint: first.fingerprint,
      baseline: first.baseline,
      recorded_sha256: RECORDED,
    };
    expect(
      pageVerdict({ text: 'Holiday   rule text.', anchors: none, recorded: RECORDED, previous })
        .changed,
    ).toBe(false);
    const edited = pageVerdict({
      text: 'Holiday rule text, amended.',
      anchors: none,
      recorded: RECORDED,
      previous,
    });
    expect(edited.changed).toBe(true);
    expect(edited.baseline).toBe(first.baseline);
    // A re-grounded fixture takes a new baseline.
    expect(
      pageVerdict({
        text: 'Holiday rule text, amended.',
        anchors: none,
        recorded: 'e'.repeat(64),
        previous,
      }).changed,
    ).toBe(false);
  });

  it('a body with no text to read cannot be compared and counts as changed', () => {
    expect(
      pageVerdict({ text: null, anchors: calendar, recorded: RECORDED, previous: undefined })
        .changed,
    ).toBe(true);
  });
});

describe('familyAnchors', () => {
  it("joins the fixtures' dates by page and the rules' quotes by cited page", () => {
    const anchors = familyAnchors([fixture()], ZZ_RULES);
    expect([...(anchors.get(ZZ_CALENDAR)?.dates ?? [])]).toEqual(['2026-10-24']);
    expect(anchors.get(ZZ_STATUTE)?.quotes).toEqual([CITE.quote]);
    expect(anchors.get(ZZ_STATUTE)?.dates.size).toBe(0);
  });
});

/** Each FEC page of the 2026 fixture as a body that prints its dates and quotes among page noise. */
async function fecPages(drop: string | null, noise: string): Promise<Record<string, FakeAnswer>> {
  const fixture2026 = (await loadFinanceFixtures(repoRoot(), 'US')).find(
    (file) => file.cycle === 2026,
  );
  if (fixture2026 === undefined) throw new Error('the FEC 2026 fixture is missing');
  const anchors = familyAnchors([fixture2026], federalFinanceRules);
  const answers: Record<string, FakeAnswer> = {};
  for (const source of fixture2026.sources) {
    const read = anchors.get(source.url);
    const lines = [
      ...[...(read?.dates ?? [])]
        .filter((date) => date !== drop)
        .map((date) => `<li>Due ${date.slice(5, 7)}/${date.slice(8)}/${date.slice(0, 4)}</li>`),
      ...(read?.quotes ?? []).map((quote) => `<p>${quote}</p>`),
    ];
    answers[source.url] = {
      status: 200,
      body: `<html><body><main><p>${noise}</p><ul>${lines.join('')}</ul></main></body></html>`,
    };
  }
  return answers;
}

async function runAlWithPages(
  answers: Readonly<Record<string, FakeAnswer>>,
  previous: readonly FinancePageRow[] = [],
) {
  const bucket = memoryBucket();
  await seedKnown(bucket);
  if (previous.length > 0) {
    await writeStageOutput(bucket, FINANCE_REPORTS_STAGE, 'AL', {
      [S05_FINANCE_FILES.pages]: previous,
    });
  }
  const inner = fakeFetcher(bucket, answers);
  const asked: FetchRequest[] = [];
  const fetcher: Fetcher = {
    ...inner,
    fetch(req) {
      asked.push(req);
      return inner.fetch(req);
    },
  };
  const ctx = { ...filingsRunContext({ bucket, now: '2026-06-01T12:00:00.000Z' }), fetcher };
  expect((await runStage(s05FinanceReports, ctx, ['AL'], { dryRun: false })).exitCode).toBe(0);
  const meta = await readStageMeta(bucket, FINANCE_REPORTS_STAGE, 'AL');
  const pages = await readOut(bucket, 'AL', S05_FINANCE_FILES.pages, FinancePageRowSchema);
  return { meta, pages, asked };
}

describe('the finance page check', () => {
  it("passes when the FEC's pages differ byte for byte but still print every date", async () => {
    const { meta, pages } = await runAlWithPages(await fecPages(null, 'Session fixture 1'));
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.every((page) => page.sha256 !== null && page.changed === false)).toBe(true);
    expect(meta?.checks.find((c) => c.name === 'finance_pages_unchanged:AL')?.passed).toBe(true);
  });

  it('fails when a page no longer prints a date its fixture read on it', async () => {
    const { meta, pages } = await runAlWithPages(await fecPages('2026-10-22', 'Session fixture 2'));
    expect(pages.filter((page) => page.changed === true).length).toBeGreaterThan(0);
    expect(meta?.checks.find((c) => c.name === 'finance_pages_unchanged:AL')?.passed).toBe(false);
  });

  it('asks a page in full again when its last change was found by its bytes alone', async () => {
    const answers = await fecPages(null, 'Session fixture 3');
    const [bytesOnly, judged] = Object.keys(answers).sort();
    if (bytesOnly === undefined || judged === undefined) throw new Error('two FEC pages expected');
    const row = (url: string): FinancePageRow => ({
      url,
      etag: '"fixture"',
      last_modified: null,
      sha256: 'f'.repeat(64),
      changed: true,
      checked_at: '2026-05-31T12:00:00.000Z',
    });
    const { asked, pages } = await runAlWithPages(answers, [
      row(bytesOnly),
      { ...row(judged), fingerprint: null, baseline: null, recorded_sha256: null },
    ]);
    expect(asked.find((req) => req.url === bytesOnly)?.conditional).toBeUndefined();
    expect(asked.find((req) => req.url === judged)?.conditional?.etag).toBe('"fixture"');
    expect(pages.find((page) => page.url === bytesOnly)?.changed).toBe(false);
  });
});
