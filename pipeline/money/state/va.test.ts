// The Virginia adapter (`va-elect`, PIPE-money-state-va) on the monthly files under __fixtures__/va:
// the report index and its office, district and amendment rules, the Schedule A rows of a window,
// the join, the receipt links, the saved samples and the Schedule D expenditures with the spending
// lines they make. No case fetches: a fake fetcher serves the
// fixture months by URL. A captured file is read when one exists; until then its made-up `zz-`
// stand-in in the same shape.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { BMoneySpendingLineSchema, BMoneySpendingPayeeSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type {
  FetchRequest,
  FetchResult,
  Fetcher,
  StreamMeta,
  StreamResult,
} from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  originalsOf,
  redactReportFile,
  redactScheduleAFile,
  remaining,
  toCsv,
} from '../../sources/states/va-elect-capture.ts';
import {
  VA_CF_BASE,
  VA_DATASET_ID,
  VA_REPORT_COLUMNS,
  VA_SCHEDULE_A_COLUMNS,
  VA_SCHEDULE_D_COLUMNS,
  VA_SCHEDULE_D_OPTIONAL,
  VA_STATEWIDE_SPELLINGS,
  VaFetchFailed,
  VaFieldsChanged,
  VaFolderMissing,
  VaSourceRefused,
  VaWindowRuleUnsupported,
  classifyVaOffice,
  cleanAmount,
  keepLatestAmendments,
  makeVaElectAdapter,
  monthsBetween,
  parseSourceDate,
  parseVaExpenditureRow,
  parseVaReportRow,
  vaDistrict,
  vaElectEntry,
  vaElectProfile,
  vaElectionYear,
  vaFileUrl,
  vaFilers,
  vaReportUrl,
  vaStatewideOfficeOf,
} from '../../sources/states/va-elect.ts';
import type { VaAdapterDeps, VaReport } from '../../sources/states/va-elect.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample, SidecarSchema } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, inStateWindow, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines, normaliseSpendingText } from './spending.ts';
import type { PurposeMapLookup } from './spending.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { windowDates, windowsFor } from './scope.ts';
import type {
  StateContributionRow,
  StateExpenditureRow,
  StateFiler,
  StateScopeEntry,
  StateWindow,
} from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'VA',
  topic_lines_live: false,
  window_rule: 'election_cycle_by_chamber',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'va');
const HOUSE_CYCLE = 2025;
const NO_PAIRS: ReadonlySet<string> = new Set();
const NO_RECORD: VaAdapterDeps = { sources: () => Promise.resolve([]) };
const CONTACT_VALUES = [
  '123 Fixture St',
  'Testville',
  '00000',
  '555-0100',
  'fixture@example.test',
  'Fixture Person',
] as const;

/** `<dir>/<name>`; throws naming it when the file does not exist. */
function fixtureFile(dir: string, name: string): string {
  const path = join(dir, name);
  if (!existsSync(path)) {
    throw new Error(`no Virginia fixture named ${name} in ${dir}`);
  }
  return path;
}

/** The captured file's name, or its made-up `zz-` stand-in while no capture exists. */
function savedName(dir: string, name: string): string {
  return existsSync(join(dir, name)) ? name : `zz-${name}`;
}

function fixtureText(dir: string, name: string): string {
  return readFileSync(fixtureFile(dir, savedName(dir, name)), 'utf8');
}

type Months = { present: string[]; absent: string[] };
const MONTHS = JSON.parse(fixtureText(FIXTURE_DIR, 'months.json')) as Months;

function only<T>(values: readonly T[], what: string): T {
  const value = values[0];
  if (value === undefined) {
    throw new Error(`the fixtures hold no ${what}`);
  }
  return value;
}

const ABSENT = only(MONTHS.absent, 'absent month');
/** A day inside the absent month: that month is the current one, so its 404 is skipped. */
const TODAY = `${ABSENT.slice(0, 4)}-${ABSENT.slice(5, 7)}-14`;
const NOW = new Date(`${TODAY}T12:00:00.000Z`);
/** A day in the month after it: the absent month is then a past month. */
const NEXT_MONTH = (() => {
  const index = Number(ABSENT.slice(0, 4)) * 12 + Number(ABSENT.slice(5, 7));
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}-14`;
})();

type MonthFile = 'Report.csv' | 'ScheduleA.csv' | 'ScheduleD.csv';

function monthText(month: string, file: MonthFile): string {
  return fixtureText(join(FIXTURE_DIR, month), file);
}

type CsvRow = Record<string, string>;

function csvRows(text: string): CsvRow[] {
  return parse<CsvRow>(text, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
}

function csvArrays(text: string): string[][] {
  const rows: string[][] = parse(text, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
  return rows;
}

function csvText(rows: readonly (readonly string[])[]): string {
  const quote = (value: string): string =>
    /[",\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
  return `${rows.map((row) => row.map(quote).join(',')).join('\n')}\n`;
}

/** A header-only file for a month the fixtures do not hold. */
function headerOnly(file: MonthFile): string {
  const first = monthText(only(MONTHS.present, 'present month'), file);
  return `${first.split('\n')[0] ?? ''}\n`;
}

function fixtureReports(): VaReport[] {
  const out: VaReport[] = [];
  for (const month of MONTHS.present) {
    for (const row of csvRows(monthText(month, 'Report.csv'))) {
      const parsed = parseVaReportRow(row, month);
      if (!('drop' in parsed)) out.push(parsed);
    }
  }
  return out;
}

function fixtureSchedule(): CsvRow[] {
  return MONTHS.present.flatMap((month) => csvRows(monthText(month, 'ScheduleA.csv')));
}

function cellOf(row: CsvRow, column: string): string {
  return (row[column] ?? '').trim();
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

function fakeFetcher(
  options: {
    transform?: (month: string, file: MonthFile, text: string) => string;
    answer?: (url: string) => StreamResult | null;
  } = {},
): FakeFetcher {
  const urls: string[] = [];
  let fetchCalls = 0;
  let downloadCalls = 0;
  return {
    urls,
    get fetchCalls() {
      return fetchCalls;
    },
    get downloadCalls() {
      return downloadCalls;
    },
    fetch(): Promise<FetchResult> {
      fetchCalls += 1;
      return Promise.reject(new Error('the adapter called fetch()'));
    },
    download(): Promise<FetchResult> {
      downloadCalls += 1;
      return Promise.reject(new Error('the adapter called download()'));
    },
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      urls.push(req.url);
      const forced = options.answer?.(req.url) ?? null;
      if (forced !== null) {
        return forced;
      }
      const match = /^(\d{4}_\d{2})\/(Report\.csv|ScheduleA\.csv|ScheduleD\.csv)$/u.exec(
        req.url.startsWith(VA_CF_BASE) ? req.url.slice(VA_CF_BASE.length) : '',
      );
      const month = match?.[1];
      const file = match?.[2] as MonthFile | undefined;
      if (month === undefined || file === undefined) {
        throw new Error(`no fixture answers ${req.url}`);
      }
      if (MONTHS.absent.includes(month)) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const served = MONTHS.present.includes(month) ? monthText(month, file) : headerOnly(file);
      const bytes = Buffer.from(options.transform?.(month, file, served) ?? served, 'utf8');
      const verdict = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/csv',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

function context(
  fetcher: Fetcher,
  opts: { now?: Date; bucket?: MemoryBucket; lines?: string[] } = {},
): RunContext {
  const lines = opts.lines;
  return fixtureContext({
    bucket: opts.bucket ?? createMemoryBucket(),
    fetcher,
    now: opts.now ?? NOW,
    ...(lines === undefined
      ? {}
      : {
          log: createLogger({
            service: 'pipeline',
            level: 'info',
            sink: (line) => {
              lines.push(line);
            },
          }),
        }),
  });
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

function houseWindow(filerIds: readonly string[], from?: string, to?: string): StateWindow {
  const dates = windowDates(
    'election_cycle_by_chamber',
    HOUSE_CYCLE,
    'house',
    vaElectProfile.termYears,
  );
  return {
    rule: 'election_cycle_by_chamber',
    cycle: HOUSE_CYCLE,
    from: from ?? dates.from,
    to: to ?? dates.to,
    chamber: 'house',
    filerIds: [...new Set(filerIds)].sort(),
  };
}

function houseFilers(filers: readonly StateFiler[]): StateFiler[] {
  return filers.filter(
    (filer) =>
      vaElectProfile.chamberOf(filer.officeText) === 'house' && filer.electionYear === HOUSE_CYCLE,
  );
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName'>,
): StatePerson {
  return {
    personKey: 'openstates:fixture-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'va-house-fixture',
    chamber: 'house',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

function linksFor(filers: readonly StateFiler[]): UsedLink[] {
  return filers.map((filer, i) => ({
    personKey: `openstates:fixture-${String(i + 1)}`,
    filerId: filer.filerId,
    cycle: HOUSE_CYCLE,
    method: 'state_rule',
    reviewedOn: '2026-12-01',
    committeeName: 'Fixture Campaign',
  }));
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dayBefore(date: string): string {
  const at = new Date(`${date}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() - 1);
  return at.toISOString().slice(0, 10);
}

/** The House filers and the rows of their 2025 window, through one adapter. */
async function houseRows(): Promise<{
  filers: StateFiler[];
  window: StateWindow;
  rows: StateContributionRow[];
}> {
  const adapter = makeVaElectAdapter(NO_RECORD);
  const ctx = context(fakeFetcher());
  const filers = houseFilers(await collect(adapter.filers(ctx)));
  expect(filers.length).toBeGreaterThan(0);
  const window = houseWindow(filers.map((filer) => filer.filerId));
  return { filers, window, rows: await collect(adapter.contributions(ctx, window)) };
}

// ---------------------------------------------------------------------------------------------

describe('the va-elect parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const withMarker = (_month: string, _file: MonthFile, text: string): string =>
      text
        .split('\n')
        .map((line, i) =>
          line === '' ? line : i === 0 ? `${line},ZZ_MARKER` : `${line},FIXTURE-MARKER`,
        )
        .join('\n');
    const served = MONTHS.present
      .flatMap((month) => [monthText(month, 'Report.csv'), monthText(month, 'ScheduleA.csv')])
      .join('\n');
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test']) {
      expect(served).toContain(value);
    }
    const fetcher = fakeFetcher({ transform: withMarker });
    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fetcher);
    const filers = await collect(adapter.filers(ctx));
    const rows = await collect(
      adapter.contributions(ctx, houseWindow(filers.map((filer) => filer.filerId))),
    );
    expect(filers.length).toBeGreaterThan(0);
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf([filers, rows, adapter.report()])) {
      for (const value of [...CONTACT_VALUES, 'FIXTURE-MARKER']) {
        expect(text).not.toContain(value);
      }
      expect(looksPersonal(text), text).toBe(false);
    }
    expect(rows.map((row) => row.organisationName)).not.toContain('Person');

    // The report parser reads the columns of VA_REPORT_COLUMNS and no other.
    const read: ReadonlySet<string> = new Set(VA_REPORT_COLUMNS);
    for (const row of csvRows(
      withMarker('', 'Report.csv', monthText(only(MONTHS.present, 'month'), 'Report.csv')),
    )) {
      const accessed = new Set<string>();
      const watched = new Proxy(row, {
        get(target, key, receiver) {
          if (typeof key === 'string') accessed.add(key);
          return Reflect.get(target, key, receiver) as unknown;
        },
      });
      parseVaReportRow(watched, '2025_07');
      expect([...accessed].filter((key) => !read.has(key))).toEqual([]);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const { window, rows } = await houseRows();
    const { kept } = keepLatestAmendments(fixtureReports());
    const windowReports = new Map(
      kept
        .filter(
          (report) =>
            window.filerIds.includes(report.committeeCode) &&
            report.endDate >= window.from &&
            report.endDate <= window.to,
        )
        .map((report) => [report.reportId, report]),
    );
    const expected = new Map<string, { cents: number; date: string }>();
    for (const row of fixtureSchedule()) {
      const report = windowReports.get(cellOf(row, 'ReportId'));
      if (report === undefined || cellOf(row, 'IsIndividual') !== 'True') continue;
      const date = parseSourceDate(cellOf(row, 'TransactionDate')) ?? report.endDate;
      const known = expected.get(report.committeeCode) ?? { cents: 0, date: '' };
      expected.set(report.committeeCode, {
        cents: known.cents + parseCents(cleanAmount(cellOf(row, 'Amount'))),
        date: date > known.date ? date : known.date,
      });
    }
    expect(expected.size).toBeGreaterThan(0);
    const totals = rows.filter(
      (row) => vaElectProfile.classes[row.contributorClass] === 'individual',
    );
    expect(totals.every((row) => row.organisationName === null)).toBe(true);
    expect(totals).toHaveLength(expected.size);
    expect(
      new Map(totals.map((row) => [row.filerId, { cents: row.amountCents, date: row.date }])),
    ).toEqual(expected);
    expect(
      rows
        .filter((row) => row.organisationName !== null)
        .every((row) => row.contributorClass === 'False'),
    ).toBe(true);
  });

  it("the latest amendment of a period is kept and the original's Schedule A rows are counted superseded", async () => {
    const reports = fixtureReports();
    const { kept, superseded } = keepLatestAmendments(reports);
    expect(superseded.length).toBeGreaterThan(0);
    for (const original of superseded) {
      const winner = kept.find(
        (report) =>
          report.committeeCode === original.committeeCode &&
          report.startDate === original.startDate &&
          report.endDate === original.endDate,
      );
      expect(winner).toBeDefined();
      expect(winner?.amendmentCount).toBeGreaterThanOrEqual(original.amendmentCount);
    }
    // As many amendments: the greater report id, compared as a number.
    const base = only(kept, 'report');
    const tie = keepLatestAmendments([
      { ...base, reportId: '100', amendmentCount: 1 },
      { ...base, reportId: '99', amendmentCount: 1 },
    ]);
    expect(tie.kept.map((report) => report.reportId)).toEqual(['100']);
    expect(tie.superseded.map((report) => report.reportId)).toEqual(['99']);

    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fakeFetcher());
    const filers = await collect(adapter.filers(ctx));
    const rows = await collect(
      adapter.contributions(ctx, houseWindow(filers.map((filer) => filer.filerId))),
    );
    const listed = new Set(filers.map((filer) => filer.filerId));
    const supersededIds = new Set(
      superseded.filter((report) => listed.has(report.committeeCode)).map((r) => r.reportId),
    );
    const originalRows = fixtureSchedule().filter((row) =>
      supersededIds.has(cellOf(row, 'ReportId')),
    ).length;
    expect(originalRows).toBeGreaterThan(0);
    expect(rows.filter((row) => supersededIds.has(row.reportId))).toEqual([]);
    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(originalRows);
    expect(report.rowsDropped).toContainEqual({
      reason: 'superseded_original',
      count: originalRows,
    });
  });

  it("office labels: House, Delegate and HD are house; Senate is senate and U.S. Senate is not; 0.00 and an empty label are blank; a committee's chamber is its majority label", () => {
    for (const label of [
      'House of Delegates',
      'Delegate',
      'HD',
      ' hd ',
      'Member House of Delegates',
    ]) {
      expect(classifyVaOffice(label), label).toBe('house');
    }
    for (const label of ['Senate', 'Senate of Virginia', 'State Senator', 'SD']) {
      expect(classifyVaOffice(label), label).toBe('senate');
    }
    for (const label of ['U.S. Senate', 'US Senate', 'United States Senate']) {
      expect(classifyVaOffice(label), label).not.toBe('senate');
    }
    for (const label of ['0.00', '', '   ', null]) {
      expect(classifyVaOffice(label), String(label)).toBe('blank');
    }
    for (const label of ['City Council', 'School Board', 'Sheriff', "Commonwealth's Attorney"]) {
      expect(classifyVaOffice(label), label).toBe('other');
    }
    // The three statewide offices are a class of their own, never a chamber.
    for (const label of ['Governor', 'Lieutenant Governor', 'Attorney General']) {
      expect(classifyVaOffice(label), label).toBe('statewide');
    }

    const base = only(
      keepLatestAmendments(fixtureReports()).kept.filter(
        (report) => classifyVaOffice(report.officeSought) === 'house',
      ),
      'House report',
    );
    const make = (labels: readonly string[]): VaReport[] =>
      labels.map((officeSought, i) => ({
        ...base,
        reportId: String(900_001 + i),
        startDate: `2025-0${String(i + 1)}-01`,
        endDate: `2025-0${String(i + 1)}-28`,
        officeSought,
      }));
    const house = vaFilers(make(['House of Delegates', 'Senate', 'House of Delegates']), TODAY);
    expect(house.filers).toHaveLength(1);
    expect(house.filers[0]?.officeText).toBe('House of Delegates');
    expect(vaElectProfile.chamberOf(house.filers[0]?.officeText ?? null)).toBe('house');
    const senate = vaFilers(make(['Senate', 'House of Delegates', 'State Senate']), TODAY);
    expect(vaElectProfile.chamberOf(senate.filers[0]?.officeText ?? null)).toBe('senate');
    expect(senate.filers[0]?.officeText).toBe('Senate');
    const tie = vaFilers(make(['Senate', 'Delegate']), TODAY);
    expect(vaElectProfile.chamberOf(tie.filers[0]?.officeText ?? null)).toBe('house');
    const council = vaFilers(make(['City Council', 'City Council', 'House of Delegates']), TODAY);
    expect(council.filers).toEqual([]);
    expect(council.counts).toEqual({ filer_other_office: 1, filer_blank_office: 0 });
    const blank = vaFilers(make(['0.00', '', 'Delegate']), TODAY);
    expect(blank.filers).toEqual([]);
    expect(blank.counts).toEqual({ filer_other_office: 0, filer_blank_office: 1 });
  });

  it('a district label 98th Dist reads 98 and the latest non-blank label wins', async () => {
    expect(vaDistrict('98th Dist')).toBe('98');
    expect(vaDistrict('HD 007')).toBe('7');
    expect(vaDistrict('12th District')).toBe('12');
    expect(vaDistrict('At large')).toBeNull();
    expect(vaDistrict(null)).toBeNull();

    const base = only(keepLatestAmendments(fixtureReports()).kept, 'report');
    const earlier = { ...base, reportId: '900001', endDate: '2025-03-31', district: '98th Dist' };
    const later = { ...base, reportId: '900002', endDate: '2025-06-30', district: null };
    expect(vaFilers([earlier, later], TODAY).filers[0]?.district).toBe('98');
    expect(vaFilers([earlier, { ...later, district: '68' }], TODAY).filers[0]?.district).toBe('68');

    // On the fixtures: each filer's district is the number of its latest non-blank label.
    const filers = await collect(makeVaElectAdapter(NO_RECORD).filers(context(fakeFetcher())));
    const kept = keepLatestAmendments(fixtureReports()).kept;
    let labelled = 0;
    for (const filer of filers) {
      const labels = kept
        .filter((report) => report.committeeCode === filer.filerId && report.district !== null)
        .sort(
          (a, b) =>
            byteOrder(a.endDate, b.endDate) ||
            a.reportId.length - b.reportId.length ||
            byteOrder(a.reportId, b.reportId),
        );
      const latest = labels[labels.length - 1];
      expect(filer.district).toBe(vaDistrict(latest?.district ?? null));
      if (latest !== undefined && !/^\d+$/u.test(latest.district ?? '')) labelled += 1;
    }
    expect(labelled).toBeGreaterThan(0);
  });

  it('election years: a House committee with a report ending 2025-06-30 gives 2025 in 2026; a Senate committee with reports ending 2023-10-26 gives 2023; a committee whose only report ends 2026-06-30 gives null in 2026', () => {
    expect(vaElectionYear('house', ['2025-06-30'], '2026-12-14')).toBe(2025);
    expect(vaElectionYear('senate', ['2021-03-31', '2023-10-26'], '2026-12-14')).toBe(2023);
    expect(vaElectionYear('house', ['2026-06-30'], '2026-12-14')).toBeNull();
    expect(vaElectionYear('senate', ['2026-06-30'], '2026-12-14')).toBeNull();
    // From 2027 the race then running.
    expect(vaElectionYear('house', ['2026-06-30'], '2027-03-01')).toBe(2027);
    // From 2018 (D-1024): a 2019 Senate campaign is found; one of 2015 is before the floor.
    expect(vaElectionYear('senate', ['2019-10-26'], '2026-12-14')).toBe(2019);
    expect(vaElectionYear('senate', ['2015-10-26'], '2026-12-14')).toBeNull();
    expect(vaElectionYear('house', [], '2026-12-14')).toBeNull();
  });

  it("a row belongs to the window by its report's end date, not its own date", async () => {
    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fakeFetcher());
    const filers = await collect(adapter.filers(ctx));
    const listed = new Set(filers.map((filer) => filer.filerId));
    const schedule = fixtureSchedule();
    const picked = keepLatestAmendments(fixtureReports())
      .kept.filter((report) => listed.has(report.committeeCode))
      .map((report) => ({
        report,
        named: schedule.filter(
          (row) =>
            cellOf(row, 'ReportId') === report.reportId && cellOf(row, 'IsIndividual') === 'False',
        ),
      }))
      .find(({ report, named }) =>
        named.some(
          (row) =>
            (parseSourceDate(cellOf(row, 'TransactionDate')) ?? report.endDate) < report.endDate,
        ),
      );
    if (picked === undefined)
      throw new Error('no report holds an organisation row dated before its end');
    const { report, named } = picked;
    const dates = named.map(
      (row) => parseSourceDate(cellOf(row, 'TransactionDate')) ?? report.endDate,
    );
    const earliest = [...dates].sort(byteOrder)[0] ?? report.endDate;

    // A window of the report's end date alone holds every row of the report, whatever its date.
    const byEnd = await collect(
      adapter.contributions(
        ctx,
        houseWindow([report.committeeCode], report.endDate, report.endDate),
      ),
    );
    const ofReport = byEnd.filter(
      (row) => row.reportId === report.reportId && row.organisationName !== null,
    );
    expect(ofReport.length).toBe(
      named.filter((row) => cellOf(row, 'LastOrCompanyName') !== '').length,
    );
    expect(ofReport.some((row) => row.date < report.endDate)).toBe(true);

    // A window that holds the rows' dates but not the report's end date holds none of them.
    const byDate = await collect(
      adapter.contributions(
        ctx,
        houseWindow([report.committeeCode], earliest, dayBefore(report.endDate)),
      ),
    );
    expect(byDate.filter((row) => row.reportId === report.reportId)).toEqual([]);
  });

  it("a TransactionDate in MM/DD/YYYY and in YYYY-MM-DD form both parse, and an empty one takes the report's end date", async () => {
    expect(parseSourceDate('05/20/2025')).toBe('2025-05-20');
    expect(parseSourceDate('5/2/2025 12:00:00 AM')).toBe('2025-05-02');
    expect(parseSourceDate('2025-05-01')).toBe('2025-05-01');
    expect(parseSourceDate('2025-05-01 00:00:00.000')).toBe('2025-05-01');
    expect(parseSourceDate('  ')).toBeNull();
    for (const bad of ['02/30/2025', '2025-13-01', 'May 1 2025', '2025/05/01', '20250501']) {
      expect(() => parseSourceDate(bad), bad).toThrow('row_invalid');
    }
    expect(cleanAmount(' $1,250.00 ')).toBe('1250.00');
    expect(parseCents(cleanAmount('$1,000,000.5'))).toBe(100_000_050);
    expect(() => parseCents(cleanAmount('$$5'))).toThrow();

    // One organisation row of a window report served with no date and a marked amount.
    const { kept } = keepLatestAmendments(fixtureReports());
    const { filers: house, window } = await houseRows();
    const houseIds = new Set(house.map((filer) => filer.filerId));
    const target = kept.find(
      (report) =>
        houseIds.has(report.committeeCode) &&
        report.endDate >= window.from &&
        report.endDate <= window.to &&
        fixtureSchedule().some(
          (row) =>
            cellOf(row, 'ReportId') === report.reportId &&
            cellOf(row, 'IsIndividual') === 'False' &&
            cellOf(row, 'TransactionDate') !== '',
        ),
    );
    if (target === undefined) throw new Error('no window report holds a dated organisation row');
    let changed = false;
    const blankOne = (_month: string, file: MonthFile, text: string): string => {
      if (file !== 'ScheduleA.csv' || changed) return text;
      const rows = csvArrays(text);
      const header = rows[0] ?? [];
      const at = (column: string): number => header.indexOf(column);
      const row = rows.find(
        (r, i) =>
          i > 0 &&
          (r[at('ReportId')] ?? '').trim() === target.reportId &&
          (r[at('IsIndividual')] ?? '').trim() === 'False' &&
          (r[at('TransactionDate')] ?? '').trim() !== '',
      );
      if (row === undefined) return text;
      row[at('TransactionDate')] = '';
      row[at('Amount')] = '12345.67';
      changed = true;
      return csvText(rows);
    };
    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fakeFetcher({ transform: blankOne }));
    await collect(adapter.filers(ctx));
    const rows = await collect(adapter.contributions(ctx, window));
    expect(changed).toBe(true);
    expect(rows.filter((row) => row.amountCents === 1_234_567)).toEqual([
      expect.objectContaining({ reportId: target.reportId, date: target.endDate }),
    ]);
    const undated = fixtureSchedule().filter((row) => {
      const report = kept.find((r) => r.reportId === cellOf(row, 'ReportId'));
      return (
        report !== undefined &&
        window.filerIds.includes(report.committeeCode) &&
        report.endDate >= window.from &&
        report.endDate <= window.to &&
        cellOf(row, 'TransactionDate') === ''
      );
    }).length;
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: 'date_from_report',
      count: undated + 1,
    });
  });
});

describe('the va-elect join and links', () => {
  it('the report link is the report page of its ReportId', async () => {
    const { filers, window, rows } = await houseRows();
    const classified = classify(rows, vaElectProfile);
    expect(classified.unknownClasses).toEqual([]);
    const spellings = [
      ...new Set(
        classified.rows
          .filter((row) => row.organisationName !== null)
          .map((row) => spellingKey(row.organisationName ?? '')),
      ),
    ].sort();
    const donors = donorIndex({
      state: vaElectEntry.state,
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: spellings.map((spelling, i) => ({
        key: `state:${vaElectEntry.state}:fixture-donor-${String(i + 1)}`,
        name: `Fixture Donor ${String(i + 1)}`,
        spellings: [spelling],
        decidedOn: '2026-12-01',
      })),
    });
    const built = buildStateReceipts({
      state: vaElectEntry.state,
      scopeEntry: testScope,
      profile: vaElectProfile,
      links: linksFor(filers),
      windows: [window],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(built.receipts.length).toBeGreaterThan(0);
    let fromTwoReports = 0;
    for (const receipt of built.receipts) {
      expect(receipt.channel).toBe('state_direct');
      const group = classified.rows.filter(
        (row) =>
          row.filerId === receipt.state_filer_id &&
          row.organisationName !== null &&
          donors.get(spellingKey(row.organisationName)) === receipt.entity_key &&
          inStateWindow(window, row.filerId, row.date),
      );
      const latest = [...group].sort(
        (a, b) => byteOrder(a.date, b.date) || byteOrder(a.reportId, b.reportId),
      )[group.length - 1];
      if (latest === undefined) throw new Error('a receipt with no rows');
      expect(receipt.source_url).toBe(vaReportUrl(latest.reportId));
      expect(receipt.source_url).not.toBe(testScope.state_site_url);
      if (new Set(group.map((row) => row.reportId)).size > 1) fromTwoReports += 1;
    }
    expect(fromTwoReports).toBeGreaterThan(0);
    expect(vaReportUrl('1001')).toBe('https://cfreports.elections.virginia.gov/Report/Index/1001');
    expect(vaReportUrl('1234567890123')).toBeNull();
    expect(vaReportUrl('12a')).toBeNull();
    expect(vaElectProfile.reportUrl('1001', 'CC-25-00101')).toBe(vaReportUrl('1001'));
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const filers = await collect(makeVaElectAdapter(NO_RECORD).filers(context(fakeFetcher())));
    const familyOf = (filer: StateFiler): string | null =>
      filerNameVariants(filer.candidateName, vaElectProfile.nameFormat)[0]?.last ?? null;
    const filer = houseFilers(filers).find(
      (f) =>
        f.district !== null &&
        !filers.some(
          (other) =>
            other !== f && other.district === f.district && familyOf(other) === familyOf(f),
        ),
    );
    if (filer === undefined) throw new Error('no House filer with a district');
    const someone = person({
      firstName: 'Fixture',
      lastName: familyOf(filer),
      chamber: 'house',
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: vaElectProfile,
      rule: 'election_cycle_by_chamber',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals).toEqual([
      expect.objectContaining({
        personKey: someone.personKey,
        filerId: filer.filerId,
        cycle: filer.electionYear,
        tier: 'chamber_district_family',
        outcome: 'given_name_disagrees',
      }),
    ]);
    const used = usedLinks({
      state: vaElectEntry.state,
      rule: 'election_cycle_by_chamber',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue).toEqual([
      expect.objectContaining({ kind: 'state_given_name_disagrees', personKey: someone.personKey }),
    ]);
  });

  it("a member whose committee's district label is stale is found by chamber and full name", async () => {
    const filers = await collect(makeVaElectAdapter(NO_RECORD).filers(context(fakeFetcher())));
    const house = houseFilers(filers).filter((filer) => filer.district !== null);
    const filer =
      house.find((f) => !/^\d+$/u.test(f.officeText ?? '') && f.district === '98') ??
      only(house, 'House filer with a district');
    const name = only(filerNameVariants(filer.candidateName, vaElectProfile.nameFormat), 'name');
    const district = Number(filer.district) + 1;
    expect(filers.some((f) => f.district === String(district))).toBe(false);
    const member = person({ firstName: name.first, lastName: name.last, district });
    const { proposals } = proposeLinks({
      persons: [member],
      filers,
      profile: vaElectProfile,
      rule: 'election_cycle_by_chamber',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals).toEqual([
      expect.objectContaining({
        filerId: filer.filerId,
        tier: 'chamber_full_name',
        outcome: 'proposed',
        cycle: HOUSE_CYCLE,
      }),
    ]);
  });

  it('an unreviewed spelling produces no named row', async () => {
    const { filers, window, rows } = await houseRows();
    const classified = classify(rows, vaElectProfile);
    const inWindow = classified.rows.filter(
      (row) => row.category === 'organisation' && inStateWindow(window, row.filerId, row.date),
    );
    const centsBySpelling = new Map<string, number>();
    for (const row of inWindow) {
      if (row.organisationName === null) continue;
      const spelling = spellingKey(row.organisationName);
      centsBySpelling.set(spelling, (centsBySpelling.get(spelling) ?? 0) + row.amountCents);
    }
    const [omitted, omittedCents] = [...centsBySpelling.entries()].sort(
      (a, b) => b[1] - a[1] || byteOrder(a[0], b[0]),
    )[0] ?? ['', 0];
    expect(omittedCents).toBeGreaterThan(0);
    const listed = [...centsBySpelling.keys()].filter((spelling) => spelling !== omitted);
    const donors = donorIndex({
      state: vaElectEntry.state,
      reviewedOn: '2026-12-01',
      sha256: 'b'.repeat(64),
      donors: listed.map((spelling, i) => ({
        key: `state:${vaElectEntry.state}:fixture-donor-${String(i + 1)}`,
        name: `Fixture Donor ${String(i + 1)}`,
        spellings: [spelling],
        decidedOn: '2026-12-01',
      })),
    });
    const built = buildStateReceipts({
      state: vaElectEntry.state,
      scopeEntry: testScope,
      profile: vaElectProfile,
      links: linksFor(filers),
      windows: [window],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    const unnamedCents = inWindow
      .filter((row) => row.organisationName === null)
      .reduce((total, row) => total + row.amountCents, 0);
    expect(built.unnamedOrgCents).toBe(omittedCents + unnamedCents);
    const entities = new Set(donors.values());
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(omitted);
  });
});

describe('the va-elect files and requests', () => {
  it('a missing month before the current one fails with VaFolderMissing; a missing current month is skipped', async () => {
    const skipping = makeVaElectAdapter(NO_RECORD);
    const fetcher = fakeFetcher();
    const filers = await collect(skipping.filers(context(fetcher)));
    expect(filers.length).toBeGreaterThan(0);
    expect(fetcher.urls).toContain(vaFileUrl(ABSENT, 'Report.csv'));
    expect(skipping.report().rowsDropped).toContainEqual({ reason: 'month_absent', count: 1 });

    const late = context(fakeFetcher(), { now: new Date(`${NEXT_MONTH}T12:00:00.000Z`) });
    const failure = collect(makeVaElectAdapter(NO_RECORD).filers(late));
    await expect(failure).rejects.toBeInstanceOf(VaFolderMissing);
    await expect(failure).rejects.toMatchObject({ month: ABSENT });
  });

  it('a missing column fails with VaFieldsChanged naming it', async () => {
    const rename =
      (file: MonthFile, column: string) =>
      (_month: string, served: MonthFile, text: string): string => {
        if (served !== file) return text;
        const [header = '', ...rest] = text.split('\n');
        return [
          header
            .split(',')
            .map((name) => (name === column ? `${column}Renamed` : name))
            .join(','),
          ...rest,
        ].join('\n');
      };
    const reports = collect(
      makeVaElectAdapter(NO_RECORD).filers(
        context(fakeFetcher({ transform: rename('Report.csv', 'District') })),
      ),
    );
    await expect(reports).rejects.toBeInstanceOf(VaFieldsChanged);
    await expect(reports).rejects.toMatchObject({ datasetId: VA_DATASET_ID, column: 'District' });

    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fakeFetcher({ transform: rename('ScheduleA.csv', 'TransactionDate') }));
    const filers = await collect(adapter.filers(ctx));
    await expect(
      collect(adapter.contributions(ctx, houseWindow(filers.map((f) => f.filerId)))),
    ).rejects.toMatchObject({ datasetId: VA_DATASET_ID, column: 'TransactionDate' });

    // The dataset's recorded header must hold every Schedule A column read.
    const entry = (await loadSources()).find((source) => source.id === VA_DATASET_ID);
    if (entry === undefined) throw new Error('data/sources.yaml has no va-elect-cf entry');
    const recorded: SourceEntry = {
      ...entry,
      fields: ['ScheduleAId', ...VA_SCHEDULE_A_COLUMNS.filter((column) => column !== 'Amount')],
    };
    const strict = makeVaElectAdapter({ sources: () => Promise.resolve([recorded]) });
    const strictFetcher = fakeFetcher();
    const strictCtx = context(strictFetcher);
    const strictFilers = await collect(strict.filers(strictCtx));
    await expect(
      collect(strict.contributions(strictCtx, houseWindow(strictFilers.map((f) => f.filerId)))),
    ).rejects.toMatchObject({ datasetId: VA_DATASET_ID, column: 'Amount' });
    expect(strictFetcher.urls.some((url) => url.endsWith('/ScheduleA.csv'))).toBe(false);

    // With the full list recorded nothing is logged; with none, one line names the dataset.
    const complete = makeVaElectAdapter({
      sources: () => Promise.resolve([{ ...entry, fields: [...VA_SCHEDULE_A_COLUMNS] }]),
    });
    const lines: string[] = [];
    const quiet = context(fakeFetcher(), { lines });
    const all = await collect(complete.filers(quiet));
    await collect(complete.contributions(quiet, houseWindow(all.map((f) => f.filerId))));
    expect(lines.filter((line) => line.includes('va_elect.fields_unrecorded'))).toEqual([]);
    const noted: string[] = [];
    const unrecorded = makeVaElectAdapter(NO_RECORD);
    const loud = context(fakeFetcher(), { lines: noted });
    const listed = await collect(unrecorded.filers(loud));
    await collect(unrecorded.contributions(loud, houseWindow(listed.map((f) => f.filerId))));
    await collect(unrecorded.contributions(loud, houseWindow(listed.map((f) => f.filerId))));
    const unrecordedLines = noted.filter((line) => line.includes('va_elect.fields_unrecorded'));
    expect(unrecordedLines).toHaveLength(1);
    expect(unrecordedLines[0]).toContain(VA_DATASET_ID);
  });

  it('a window whose rule is not election_cycle_by_chamber is refused', async () => {
    const fetcher = fakeFetcher();
    const adapter = makeVaElectAdapter(NO_RECORD);
    for (const rule of ['latest_campaign', 'two_year_dated'] as const) {
      const failure = collect(
        adapter.contributions(context(fetcher), { ...houseWindow(['CC-25-00101']), rule }),
      );
      await expect(failure).rejects.toBeInstanceOf(VaWindowRuleUnsupported);
      await expect(failure).rejects.toMatchObject({ reason: 'window_rule_unsupported' });
    }
    expect(fetcher.urls).toEqual([]);
  });

  it('a challenge throws VaSourceRefused and yields no row', async () => {
    const challenged = fakeFetcher({ answer: () => ({ kind: 'challenge', status: 403 }) });
    const filers = collect(makeVaElectAdapter(NO_RECORD).filers(context(challenged)));
    await expect(filers).rejects.toBeInstanceOf(VaSourceRefused);
    await expect(filers).rejects.toMatchObject({ datasetId: VA_DATASET_ID, reason: 'challenge' });
    expect(challenged.urls).toHaveLength(1);

    // Filers read, then every Schedule A request challenged: the window yields nothing.
    const adapter = makeVaElectAdapter(NO_RECORD);
    const listed = await collect(adapter.filers(context(fakeFetcher())));
    const refusing = fakeFetcher({
      answer: (url) => (url.endsWith('/ScheduleA.csv') ? { kind: 'challenge', status: 403 } : null),
    });
    const yielded: StateContributionRow[] = [];
    await expect(
      (async () => {
        for await (const row of adapter.contributions(
          context(refusing),
          houseWindow(listed.map((f) => f.filerId)),
        )) {
          yielded.push(row);
        }
      })(),
    ).rejects.toBeInstanceOf(VaSourceRefused);
    expect(yielded).toEqual([]);

    const blocked = fakeFetcher({ answer: () => ({ kind: 'disallowed', reason: 'blocked_host' }) });
    await expect(
      collect(makeVaElectAdapter(NO_RECORD).filers(context(blocked))),
    ).rejects.toMatchObject({ name: 'VaSourceRefused', reason: 'blocked_host' });
    const unavailable = fakeFetcher({
      answer: () => ({ kind: 'error', status: 503, reason: 'http_status' }),
    });
    await expect(
      collect(makeVaElectAdapter(NO_RECORD).filers(context(unavailable))),
    ).rejects.toBeInstanceOf(VaFetchFailed);
  });

  it('the adapter writes nothing to the bucket and never calls fetch() or download()', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher();
    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fetcher, { bucket });
    const filers = await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, houseWindow(filers.map((f) => f.filerId))));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    const read = fetcher.urls
      .map((url) => url.slice(VA_CF_BASE.length, VA_CF_BASE.length + 7))
      .filter((month) => !MONTHS.absent.includes(month))
      .sort(byteOrder);
    const latest = read[read.length - 1] ?? '';
    const report = adapter.report();
    expect(report.datasets).toEqual({
      [VA_DATASET_ID]: {
        edition: `${latest.replace('_', '-')}-01`,
        downloaded_on: TODAY,
        source_url: VA_CF_BASE,
      },
    });
    expect(report.requests).toBe(fetcher.urls.length);
    expect(report.rowsRead).toBeGreaterThan(0);
    expect(report.rowsDropped.map((entry) => entry.reason)).toEqual(
      [...report.rowsDropped.map((entry) => entry.reason)].sort(byteOrder),
    );
  });

  it('every committed fixture under __fixtures__/va is either named zz- with no sidecar, or has a sidecar holding only url, fetchedAt, sha256, contentType and, together or not at all, originalSha256 and transformations; the sidecar of each Report.csv and ScheduleA.csv holds an originalSha256 of 64 lower-case hex characters different from its sha256 and transformations entries beginning `cut to ` and `redacted: `', async () => {
    const allowed = new Set([
      'url',
      'fetchedAt',
      'sha256',
      'contentType',
      'originalSha256',
      'transformations',
    ]);
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else files.push(path);
      }
    };
    walk(FIXTURE_DIR);
    expect(files.length).toBeGreaterThan(0);
    for (const path of files) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      const dir = path.slice(0, path.lastIndexOf('/'));
      if (name.endsWith('.meta.json')) {
        expect(existsSync(path.slice(0, -'.meta.json'.length)), path).toBe(true);
        continue;
      }
      if (name.startsWith('zz-')) {
        expect(existsSync(`${path}.meta.json`), path).toBe(false);
        // A made-up file never stands beside the capture that replaces it.
        expect(existsSync(join(dir, name.slice(3))), path).toBe(false);
        continue;
      }
      const raw = JSON.parse(readFileSync(fixtureFile(dir, `${name}.meta.json`), 'utf8')) as Record<
        string,
        unknown
      >;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(path);
      expect(meta.originalSha256 === undefined).toBe(meta.transformations === undefined);
      if (name === 'Report.csv' || name === 'ScheduleA.csv') {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.originalSha256).not.toBe(meta.sha256);
        expect((meta.transformations ?? []).some((t) => t.startsWith('cut to '))).toBe(true);
        expect((meta.transformations ?? []).some((t) => t.startsWith('redacted: '))).toBe(true);
      } else {
        expect(meta.transformations ?? []).toEqual(
          (meta.transformations ?? []).filter((t) => !t.startsWith('redacted: ')),
        );
      }
    }
  });
});

describe('the va-elect capture redaction', () => {
  it('the capture keeps the read columns, writes fixture values over every contact and name column, and finds an original left behind', () => {
    const month = only(MONTHS.present, 'month');
    const [reportHeader = [], firstReport = []] = csvArrays(monthText(month, 'Report.csv'));
    const reportAt = (column: string): number => reportHeader.indexOf(column);
    const report = [...firstReport];
    report[reportAt('PhoneNumber')] = '804-555-0199';
    report[reportAt('EmailAddress')] = 'zyxwen@qorvath.test';
    report[reportAt('SubmitterName')] = 'Zyxwen Qorvath';
    report[reportAt('Address1')] = '45 Qorvath Lane';
    const cutReport = { header: reportHeader, rows: [report] };
    const redactedReport = redactReportFile(cutReport);
    const reportText = toCsv(redactedReport.file);
    expect(remaining(reportText, originalsOf(cutReport, 'report'))).toEqual([]);
    for (const value of ['804-555-0199', 'zyxwen@qorvath.test', 'Qorvath', 'Zyxwen']) {
      expect(reportText).not.toContain(value);
    }
    for (const column of VA_REPORT_COLUMNS) {
      expect(redactedReport.file.rows[0]?.[reportAt(column)]).toBe(report[reportAt(column)]);
    }
    expect(redactedReport.file.rows[0]?.[reportAt('IsLocal')]).toBe('');

    const [header = [], ...rows] = csvArrays(monthText(month, 'ScheduleA.csv'));
    const at = (column: string): number => header.indexOf(column);
    const person = [...(rows.find((r) => r[at('IsIndividual')] === 'True') ?? [])];
    person[at('FirstName')] = 'Zyxwen';
    person[at('LastOrCompanyName')] = 'Qorvath';
    person[at('AddressLine1')] = '45 Qorvath Lane';
    person[at('ScheduleAId')] = '987654';
    const company = [...(rows.find((r) => r[at('IsIndividual')] === 'False') ?? [])];
    company[at('LastOrCompanyName')] = 'Plainname Holdings';
    const union = [...company];
    union[at('LastOrCompanyName')] = 'Fixture Pipefitters Union';
    const cut = { header, rows: [person, company, union] };
    const redacted = redactScheduleAFile(cut);
    const text = toCsv(redacted.file);
    expect(remaining(text, originalsOf(cut, 'schedule'))).toEqual([]);
    expect(text).not.toContain('Qorvath');
    expect(text).not.toContain('Plainname');
    expect(text).not.toContain('987654');
    const names = redacted.file.rows.map((row) => row[at('LastOrCompanyName')]);
    expect(names).toEqual(['Person', 'Fixture Organisation', 'Fixture Pipefitters Union']);
    expect(redacted.file.rows[0]?.[at('ScheduleAId')]).toBe('FIXTURE-1');

    // A kept organisation name holding an individual's family name is found, so nothing is written.
    const shared = [...union];
    shared[at('LastOrCompanyName')] = 'Qorvath Builders PAC';
    const clash = { header, rows: [person, shared] };
    expect(
      remaining(toCsv(redactScheduleAFile(clash).file), originalsOf(clash, 'schedule')),
    ).toEqual(['QORVATH']);
  });
});

// ---------------------------------------------------------------------------------------------
// Statewide campaigns

/** The made-up statewide committees' rows, appended to the second fixture month's files. */
const STATEWIDE_MONTH = only(MONTHS.present.slice(-1), 'present month');

function statewideRows(file: MonthFile): string {
  const text = readFileSync(fixtureFile(FIXTURE_DIR, `zz-statewide-${file}`), 'utf8');
  return text.slice(text.indexOf('\n') + 1);
}

function withStatewide(month: string, file: MonthFile, text: string): string {
  if (month !== STATEWIDE_MONTH) return text;
  return `${text.endsWith('\n') ? text : `${text}\n`}${statewideRows(file)}`;
}

const STATEWIDE_CYCLE = 2025;

function statewideWindow(filerIds: readonly string[]): StateWindow {
  return {
    rule: 'election_cycle_by_chamber',
    cycle: STATEWIDE_CYCLE,
    ...windowDates(
      'election_cycle_by_chamber',
      STATEWIDE_CYCLE,
      null,
      vaElectProfile.termYears,
      vaElectProfile.statewideTermYears ?? null,
    ),
    chamber: null,
    seatGroup: 'statewide',
    filerIds: [...filerIds].sort(),
  };
}

async function statewideFilers(): Promise<StateFiler[]> {
  const adapter = makeVaElectAdapter(NO_RECORD);
  return collect(adapter.filers(context(fakeFetcher({ transform: withStatewide }))));
}

function filerOf(filers: readonly StateFiler[], filerId: string): StateFiler {
  return only(
    filers.filter((filer) => filer.filerId === filerId),
    `filer ${filerId}`,
  );
}

describe('the va-elect statewide campaigns', () => {
  it('the statewide spellings resolve to their office types, and no legislative or local label does', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['Governor', 'governor'],
      ['GOVERNOR OF VIRGINIA', 'governor'],
      ['Lieutenant Governor', 'statewide-executive-other'],
      ['Lt. Governor', 'statewide-executive-other'],
      ['Lt Gov', 'statewide-executive-other'],
      ['Attorney General', 'attorney-general'],
      ['Attorney General of Virginia', 'attorney-general'],
    ];
    for (const [label, type] of cases) {
      expect(vaStatewideOfficeOf(label), label).toBe(type);
      expect(vaElectProfile.statewideOfficeOf?.(label), label).toBe(type);
      expect(STATE_SCOPE_STATEWIDE_TYPES, label).toContain(type);
      expect(classifyVaOffice(label), label).toBe('statewide');
      expect(vaElectProfile.chamberOf(label), label).toBeNull();
    }
    for (const label of [
      "Commonwealth's Attorney",
      'House of Delegates',
      'Senate of Virginia',
      'Clerk of Circuit Court',
      'U.S. Senate',
      '',
      null,
    ]) {
      expect(vaStatewideOfficeOf(label), String(label)).toBeNull();
    }
    expect(
      Object.values(VA_STATEWIDE_SPELLINGS).every((type) =>
        STATE_SCOPE_STATEWIDE_TYPES.includes(type),
      ),
    ).toBe(true);
    expect(vaElectProfile.statewideTermYears).toBe(4);
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const filers = await statewideFilers();
    const expected: readonly (readonly [string, string, string])[] = [
      ['CC-25-00201', 'Governor', 'governor'],
      ['CC-25-00202', 'Lt. Governor', 'statewide-executive-other'],
      ['CC-25-00203', 'Attorney General of Virginia', 'attorney-general'],
    ];
    for (const [filerId, officeText, type] of expected) {
      const filer = filerOf(filers, filerId);
      expect(filer).toEqual(
        expect.objectContaining({ officeText, district: null, electionYear: STATEWIDE_CYCLE }),
      );
      expect(vaElectProfile.statewideOfficeOf?.(filer.officeText)).toBe(type);
      expect(vaElectProfile.chamberOf(filer.officeText)).toBeNull();
    }
    // A local office is not listed.
    expect(filers.some((filer) => filer.filerId === 'CC-25-00204')).toBe(false);
    // The legislative filers are those the months list without the statewide rows.
    const legislative = await collect(makeVaElectAdapter(NO_RECORD).filers(context(fakeFetcher())));
    expect(filers.filter((filer) => !filer.filerId.startsWith('CC-25-002'))).toEqual(legislative);
    for (const filer of legislative) {
      expect(vaElectProfile.statewideOfficeOf?.(filer.officeText) ?? null).toBeNull();
    }
    expect(vaElectionYear('statewide', ['2021-09-30'], TODAY)).toBe(2021);
    expect(vaElectionYear('statewide', ['2026-06-30'], TODAY)).toBeNull();
  });

  it('a statewide window spans the four-year term and reads its committees rows', async () => {
    const window = statewideWindow(['CC-25-00201', 'CC-25-00203']);
    expect(window.from).toBe('2022-01-01');
    expect(window.to).toBe('2025-12-31');
    const links: UsedLink[] = window.filerIds.map((filerId, i) => ({
      personKey: `roster:fixture-va-${String(i + 1)}`,
      filerId,
      cycle: STATEWIDE_CYCLE,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    expect(
      windowsFor({
        rule: 'election_cycle_by_chamber',
        links,
        chamberOf: () => null,
        termYears: vaElectProfile.termYears,
        statewideTermYears: vaElectProfile.statewideTermYears ?? null,
      }),
    ).toEqual([window]);
    const adapter = makeVaElectAdapter(NO_RECORD);
    const rows = await collect(
      adapter.contributions(context(fakeFetcher({ transform: withStatewide })), window),
    );
    expect(rows.filter((row) => row.organisationName !== null)).toEqual([
      expect.objectContaining({
        filerId: 'CC-25-00201',
        organisationName: 'Fixture Builders PAC',
        amountCents: 500_000,
      }),
      expect.objectContaining({
        filerId: 'CC-25-00203',
        organisationName: 'Fixture Energy PAC',
        amountCents: 100_000,
      }),
    ]);
    expect(rows.filter((row) => row.contributorClass === 'True')).toEqual([
      expect.objectContaining({
        filerId: 'CC-25-00201',
        organisationName: null,
        amountCents: 25_000,
      }),
    ]);
    expect(rows.some((row) => row.reportId === '1104')).toBe(false);
  });

  it('a statewide person is linked only through office_full_name, and a legislator never through it', async () => {
    const filers = await statewideFilers();
    const governor = person({
      personKey: 'roster:fixture-va-governor',
      firstName: 'Morgan',
      lastName: 'Fixtureseven',
      chamber: null,
      officeTypeId: 'governor',
      officeKey: 'va-governor',
    });
    const propose = (persons: StatePerson[]) =>
      proposeLinks({
        persons,
        filers,
        profile: vaElectProfile,
        rule: 'election_cycle_by_chamber',
        pairs: NO_PAIRS,
        today: TODAY,
      });
    expect(propose([governor]).proposals).toEqual([
      expect.objectContaining({
        personKey: governor.personKey,
        filerId: 'CC-25-00201',
        cycle: STATEWIDE_CYCLE,
        tier: 'office_full_name',
        outcome: 'proposed',
      }),
    ]);
    // Virginia lists no full_name tier: another statewide office of the same name finds no filer.
    const general = propose([{ ...governor, officeTypeId: 'attorney-general' }]);
    expect(general.proposals).toEqual([]);
    expect(general.noFiler).toEqual([governor.personKey]);
    // A legislator of the same name is never tried on office_full_name.
    const member = propose([
      { ...governor, chamber: 'house', district: 12, officeTypeId: 'state-house' },
    ]);
    expect(member.proposals).toEqual([]);
    // The given-name rule holds for statewide people.
    const other = propose([{ ...governor, firstName: 'Fixture' }]);
    expect(other.proposals).toEqual([]);
  });
});

describe('the va-elect registry entry', () => {
  it('the entry and its profile', () => {
    expect(vaElectEntry.id).toBe('va-elect');
    expect(vaElectEntry.profile).toBe(vaElectProfile);
    expect(vaElectEntry.create(unclassifiedStateClassifier())).not.toBe(
      vaElectEntry.create(unclassifiedStateClassifier()),
    );
    expect(vaElectEntry.create(unclassifiedStateClassifier()).state).toBe(vaElectEntry.state);
    expect(vaElectProfile.classes).toEqual({ True: 'individual', False: 'organisation' });
    expect(vaElectProfile.tiers).toEqual([
      'chamber_district_family',
      'chamber_full_name',
      'office_full_name',
    ]);
    expect(vaElectProfile.termYears).toEqual({ house: 2, senate: 4 });
    expect(vaElectProfile.statewideTermYears).toBe(4);
    expect(vaElectProfile.duplicateRule).toBe('superseded_original');
    expect(vaElectProfile.datasets).toEqual([VA_DATASET_ID]);
    expect(vaElectProfile.stateNameTokens).toEqual(['VIRGINIA', 'VA']);
    expect(vaFileUrl('2025_07', 'Report.csv')).toBe(`${VA_CF_BASE}2025_07/Report.csv`);
    expect(() => vaFileUrl('2025-07', 'Report.csv')).toThrow();
    expect(monthsBetween('2025-11-15', '2026-02-01')).toEqual([
      '2025_11',
      '2025_12',
      '2026_01',
      '2026_02',
    ]);
    expect(monthsBetween('2026-02-01', '2025-11-15')).toEqual([]);
  });
});

describe('the va-elect contributor classifier', () => {
  /** Seven made-up individuals after each month's first individual's row, in the same report. */
  function withIndividuals(_month: string, file: MonthFile, text: string): string {
    if (file !== 'ScheduleA.csv') return text;
    const [head, ...rows] = csvArrays(text);
    if (head === undefined) return text;
    const at = (column: string): number => head.indexOf(column);
    const template = rows.find((row) => row[at('IsIndividual')] === 'True');
    if (template === undefined) return text;
    const made = [1, 2, 3, 4, 5, 6, 7].map((n) => {
      const row = [...template];
      row[at('ScheduleAId')] = `FIXTURE-9${String(n)}`;
      row[at('FirstName')] = 'Fixture';
      row[at('LastOrCompanyName')] = `Person ${String(n)}`;
      row[at('ZipCode')] = '00000';
      row[at('NameOfEmployer')] = n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2';
      row[at('OccupationOrTypeOfBusiness')] = 'FIXTURE OCCUPATION MARKER 1';
      row[at('Amount')] = '100.00';
      return row;
    });
    return csvText([head, ...rows, ...made]);
  }

  async function recordedRun(fields: readonly string[] | null) {
    const entry = (await loadSources()).find((source) => source.id === VA_DATASET_ID);
    if (entry === undefined) throw new Error('data/sources.yaml has no va-elect-cf entry');
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const adapter = makeVaElectAdapter({
      sources: () => Promise.resolve([fields === null ? entry : { ...entry, fields: [...fields] }]),
      classifier,
    });
    const ctx = context(fakeFetcher({ transform: withIndividuals }));
    const filers = houseFilers(await collect(adapter.filers(ctx)));
    const rows = await collect(
      adapter.contributions(ctx, houseWindow(filers.map((filer) => filer.filerId))),
    );
    return { classifier, rows, report: adapter.report() };
  }

  const SCHEDULE_A_HEADER =
    csvArrays(monthText(only(MONTHS.present, 'present month'), 'ScheduleA.csv'))[0] ?? [];

  it('employer and occupation reach the classifier and not the row', async () => {
    const { classifier, rows, report } = await recordedRun(SCHEDULE_A_HEADER);
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    const text = JSON.stringify(rows);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Person 1']) {
      expect(text).not.toContain(marker);
    }
    const coded = rows.filter((row) => row.industryKey === 'naics-54');
    expect(coded.length).toBeGreaterThan(0);
    expect(coded.every((row) => row.contributorsCapped === 5)).toBe(true);
    expect(report.categoryCents.rule).toBe(coded.reduce((sum, row) => sum + row.amountCents, 0));
  });

  it('contributorsCapped counts distinct contributors up to five', async () => {
    const { rows } = await recordedRun(SCHEDULE_A_HEADER);
    const individual = rows.filter((row) => row.contributorClass === 'True');
    expect(individual.length).toBeGreaterThan(0);
    expect(individual.every((row) => row.organisationName === null)).toBe(true);
    for (const row of individual) {
      expect(row.contributorsCapped).not.toBeNull();
      expect(row.contributorsCapped ?? 0).toBeLessThanOrEqual(5);
    }
    // The fixture's own individuals are one name and one ZIP code: one contributor.
    const { rows: plain } = await houseRows();
    for (const row of plain.filter((r) => r.contributorClass === 'True')) {
      expect(row.contributorsCapped).toBe(1);
    }
  });

  it('with no recorded header the employer and occupation are not read', async () => {
    const { classifier, rows } = await recordedRun(null);
    const individual = classifier.texts.filter((text) => text.kind === 'individual');
    expect(individual.length).toBeGreaterThan(0);
    expect(individual.every((text) => text.employer === null && text.occupation === null)).toBe(
      true,
    );
    expect(rows.some((row) => row.industryKey !== null && row.contributorClass === 'True')).toBe(
      false,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The Schedule D expenditures (PIPE-money-state step 4b)

const AVERY = 'CC-25-00101';
const BLAKE = 'CC-25-00102';
const CASEY = 'CC-25-00103';
const DANA = 'CC-25-00104';

function expendituresOf(
  adapter: ReturnType<typeof makeVaElectAdapter>,
  ctx: RunContext,
  window: StateWindow,
): AsyncIterable<StateExpenditureRow> {
  if (adapter.expenditures === undefined) throw new Error('va-elect has no expenditures');
  return adapter.expenditures(ctx, window);
}

/** The House filers' Schedule D rows of their 2025 window, through one adapter. */
async function houseExpenditures(fetcher: FakeFetcher = fakeFetcher()): Promise<{
  adapter: ReturnType<typeof makeVaElectAdapter>;
  ctx: RunContext;
  window: StateWindow;
  rows: StateExpenditureRow[];
}> {
  const adapter = makeVaElectAdapter(NO_RECORD);
  const ctx = context(fetcher);
  const filers = houseFilers(await collect(adapter.filers(ctx)));
  const window = houseWindow(filers.map((filer) => filer.filerId));
  expect(window.filerIds).toEqual([AVERY, BLAKE, CASEY]);
  return { adapter, ctx, window, rows: await collect(expendituresOf(adapter, ctx, window)) };
}

function vaSpending(
  window: StateWindow,
  rows: readonly StateExpenditureRow[],
  purposeMap: PurposeMapLookup,
): ReturnType<typeof buildStateSpendingLines> {
  return buildStateSpendingLines({
    scope: testScope.scope,
    profile: vaElectProfile,
    stateSiteUrl: testScope.state_site_url,
    reads: [{ window, rows, totals: [] }],
    purposeMap,
    now: NOW.toISOString(),
  });
}

const YARD_SIGNS: PurposeMapLookup = (text) =>
  text !== null && normaliseSpendingText(text) === 'YARD SIGNS' ? 'materials' : null;

describe('the va-elect expenditures', () => {
  it('the Schedule D read takes no address or contact column, and its item or service is the only purpose text', async () => {
    for (const column of [...VA_SCHEDULE_D_COLUMNS, ...Object.values(VA_SCHEDULE_D_OPTIONAL)]) {
      expect(column).not.toMatch(/address|city|state|phone|email|authoriz/iu);
    }
    const { rows } = await houseExpenditures();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual([
        'amountCents',
        'date',
        'filerId',
        'payeeEntityCode',
        'payeeName',
        'payeeZip',
        'purposeCode',
        'purposeText',
        'reportId',
      ]);
      expect(row.purposeCode).toBeNull();
    }
    const text = stringsOf(rows);
    for (const value of ['123 Fixture St', 'Testville', 'ZZ', 'FIXTURE-D1', 'FIXTURE-U1']) {
      expect(text).not.toContain(value);
    }
    expect(new Set(rows.map((row) => row.purposeText))).toEqual(
      new Set(['Yard signs', 'Field staff', 'Consulting', 'Digital ads', 'Bank fees', 'Refund']),
    );
  });

  it("a superseded original's Schedule D rows are counted and not yielded, an empty date takes the report's end date, and an amount that does not parse yields an unreadable row", async () => {
    const { adapter, rows } = await houseExpenditures();
    expect(rows.map((row) => [row.filerId, row.reportId, row.date, row.amountCents])).toEqual([
      [AVERY, '1001', '2025-05-02', 120_000],
      [AVERY, '1001', '2025-05-30', 130_000],
      [AVERY, '1001', '2025-06-01', 50_000],
      [AVERY, '1001', '2025-06-05', 15_000],
      [AVERY, '1001', '2025-06-30', 80_000],
      [BLAKE, '1002', '', 0],
      [BLAKE, '1002', '2025-06-03', -7_500],
      [CASEY, '1010', '2025-05-10', 40_000],
      [AVERY, '1011', '2025-08-02', 70_000],
      [AVERY, '1011', '2025-08-20', 10_000],
    ]);
    const report = adapter.report();
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toContainEqual({ reason: 'superseded_original', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'date_from_report', count: 1 });
    expect(report.rowsDropped).toContainEqual({ reason: 'expenditure_row_invalid', count: 1 });
  });

  it('a payee flagged as no individual is an organisation; an individual, or a flagged payee with a given name, carries no entity code', () => {
    const present = new Set([...VA_SCHEDULE_D_COLUMNS, ...Object.values(VA_SCHEDULE_D_OPTIONAL)]);
    const report = { filerId: AVERY, endDate: '2025-06-30' };
    const base = {
      ReportId: '1001',
      FirstName: '',
      LastOrCompanyName: 'Fixture Printing Company',
      ZipCode: '00000',
      IsIndividual: 'False',
      TransactionDate: '2025-05-02 00:00:00',
      Amount: '10.00',
      ItemOrService: 'Yard signs',
      AddressLine1: '123 Fixture St',
    };
    expect(parseVaExpenditureRow(base, '1001', report, present)).toEqual({
      row: {
        filerId: AVERY,
        reportId: '1001',
        date: '2025-05-02',
        amountCents: 1_000,
        purposeCode: null,
        purposeText: 'Yard signs',
        payeeName: 'Fixture Printing Company',
        payeeEntityCode: 'False',
        payeeZip: null,
      },
      note: null,
    });
    const named = parseVaExpenditureRow(
      { ...base, FirstName: 'Fixture', LastOrCompanyName: 'Person' },
      '1001',
      report,
      present,
    ).row;
    expect([named.payeeName, named.payeeEntityCode, named.payeeZip]).toEqual([
      'Fixture Person',
      null,
      '00000',
    ]);
    const person = parseVaExpenditureRow(
      { ...base, IsIndividual: 'True', FirstName: 'Fixture', LastOrCompanyName: 'Person' },
      '1001',
      report,
      present,
    ).row;
    expect([person.payeeName, person.payeeEntityCode]).toEqual(['Fixture Person', 'True']);
    // Without the flag in the header every payee is an individual; without the item, no text.
    const bare = new Set(VA_SCHEDULE_D_COLUMNS);
    const unflagged = parseVaExpenditureRow(base, '1001', report, bare).row;
    expect([unflagged.payeeEntityCode, unflagged.purposeText, unflagged.payeeZip]).toEqual([
      null,
      null,
      null,
    ]);
    expect(vaElectProfile.payeeEntityClasses).toEqual({
      True: 'individual',
      False: 'organisation',
    });
  });

  it('Virginia files no expenditure code: an unreviewed item is not_categorised, a reviewed one is placed by the map, and organisations are named while individuals are only counted', async () => {
    const { window, rows } = await houseExpenditures();
    expect(vaElectProfile.purposeClasses).toBeUndefined();
    const none = vaSpending(window, rows, NO_PURPOSE_MAP);
    expect(
      none.lines.map((line) => [
        line.state_filer_id,
        line.purpose,
        line.basis,
        line.amount_cents,
        line.count,
      ]),
    ).toEqual([
      [AVERY, 'not_categorised', 'none', 475_000, 7],
      // BLAKE's one readable row is a -7,500 correction: the filer gets no line (D-1060 item 1).
      [CASEY, 'not_categorised', 'none', 40_000, 1],
    ]);
    expect(none.report.rows.unknown_code).toBe(0);
    expect(none.report.filers_withheld).toEqual({ negative_group: 1 });
    const mapped = vaSpending(window, rows, YARD_SIGNS);
    const avery = mapped.lines.filter((line) => line.state_filer_id === AVERY);
    expect(avery.map((line) => [line.purpose, line.basis, line.amount_cents, line.count])).toEqual([
      ['materials', 'purpose_map', 320_000, 3],
      ['not_categorised', 'none', 155_000, 4],
    ]);
    expect(avery.every((line) => line.filer_itemised_cents === 475_000)).toBe(true);
    // One distinct individual: the total is withheld; the materials line paid none.
    expect(avery.every((line) => line.individual_payees_cents === null)).toBe(true);
    expect(avery.map((line) => line.individual_payees_few)).toEqual([false, true]);
    expect(avery.find((line) => line.purpose === 'not_categorised')?.source_url).toBe(
      vaReportUrl('1011'),
    );
    expect(
      mapped.payees.map((payee) => [
        payee.line_source_key,
        payee.payee_name,
        payee.payee_entity,
        payee.amount_cents,
        payee.count,
        payee.latest_date,
        payee.source_url,
      ]),
    ).toEqual(
      [
        [
          `VA:2025:${AVERY}:spend:materials`,
          'Fixture Printing Company',
          'False',
          320_000,
          3,
          '2025-08-02',
          vaReportUrl('1011'),
        ],
        [
          `VA:2025:${AVERY}:spend:not_categorised`,
          'Fixture Media Group',
          'False',
          80_000,
          1,
          '2025-06-30',
          vaReportUrl('1001'),
        ],
        [
          `VA:2025:${CASEY}:spend:materials`,
          'Fixture Printing Company',
          'False',
          40_000,
          1,
          '2025-05-10',
          vaReportUrl('1010'),
        ],
      ].sort((a, b) => byteOrder(String(a[0]), String(b[0]))),
    );
    for (const line of mapped.lines) {
      expect(BMoneySpendingLineSchema.safeParse(line).success).toBe(true);
    }
    for (const payee of mapped.payees) {
      expect(BMoneySpendingPayeeSchema.safeParse(payee).success).toBe(true);
    }
    // No individual's name, ZIP code or purpose text is in any output.
    const text = stringsOf([mapped.lines, mapped.payees, mapped.queue, mapped.report]);
    for (const value of ['Fixture Person', 'Person', '00000', 'Yard signs', 'Field staff']) {
      expect(text).not.toContain(value);
    }
  });

  it('with no report totals in its files every Virginia filer is no_second_source, and an unreadable row is counted', async () => {
    const { adapter, window, rows } = await houseExpenditures();
    expect('expenditureTotals' in adapter).toBe(false);
    const out = vaSpending(window, rows, NO_PURPOSE_MAP);
    expect(out.lines.every((line) => line.totals_agreement === 'no_second_source')).toBe(true);
    expect(out.lines.every((line) => line.second_source_cents === null)).toBe(true);
    expect(out.queue).toEqual([]);
    expect(out.report.rows.unreadable).toBe(1);
    expect(out.report.filers_by_agreement).toEqual({
      agrees: 0,
      conflict: 0,
      no_second_source: 2,
    });
    expect(out.report.filers_withheld).toEqual({ negative_group: 1 });
  });

  it("each month's Schedule D is read once per run however many windows ask for it", async () => {
    const fetcher = fakeFetcher();
    const { adapter, ctx } = await houseExpenditures(fetcher);
    const dates = windowDates(
      'election_cycle_by_chamber',
      2027,
      'senate',
      vaElectProfile.termYears,
    );
    const senate: StateWindow = {
      rule: 'election_cycle_by_chamber',
      cycle: 2027,
      from: dates.from,
      to: dates.to,
      chamber: 'senate',
      filerIds: [DANA],
    };
    const rows = await collect(expendituresOf(adapter, ctx, senate));
    expect(rows.map((row) => [row.reportId, row.date, row.amountCents, row.payeeName])).toEqual([
      ['1004', '2025-03-05', 25_000, 'Fixture Postal Service Center'],
      ['1012', '2025-08-21', 9_000, 'Fixture Postal Service Center'],
    ]);
    const scheduleD = fetcher.urls.filter((url) => url.endsWith('/ScheduleD.csv'));
    expect(scheduleD.length).toBeGreaterThan(0);
    expect(new Set(scheduleD).size).toBe(scheduleD.length);
    // The senate window reaches a later month than the House window did.
    expect(scheduleD.at(-1)).toBe(vaFileUrl(ABSENT, 'ScheduleD.csv'));
    expect(fetcher.fetchCalls + fetcher.downloadCalls).toBe(0);
  });

  it('spending rows are assigned to windows by transaction date across boundary-straddling and late-filed reports', async () => {
    // A report covering 2025-12-01..2026-01-15 in folder 2025_10 (and a late amendment in 2026_05)
    // holds a 2025-12-20 row (belongs in 2025 House window) and a 2026-01-05 row (belongs in 2027).
    const straddlingReport =
      '1099,CC-25-00101,Friends of Avery Fixtureone,Candidate Campaign Committee,Avery Fixtureone,False,False,2025-12-01 00:00:00,2026-01-15 00:00:00,123 Fixture St,,Testville,ZZ,00000,2026-01-16 00:00:00,0,FIXTURE-A1,House of Delegates,12,2025 November General,True,555-0100,fixture@example.test,Fixture Person,FIXTURE-U99';
    const straddlingRows = [
      'FIXTURE-D91,1099,,,,Fixture Printing Company,,,123 Fixture St,,Testville,ZZ,00000,False,2025-12-20 00:00:00,250.00,Fixture Person,Yard signs,FIXTURE-U99',
      'FIXTURE-D92,1099,,,,Fixture Printing Company,,,123 Fixture St,,Testville,ZZ,00000,False,2026-01-05 00:00:00,300.00,Fixture Person,Yard signs,FIXTURE-U99',
    ].join('\n');
    const fetcher = fakeFetcher({
      transform: (month, file, text) => {
        if (month !== '2025_10') return text;
        const base = text.endsWith('\n') ? text : `${text}\n`;
        if (file === 'Report.csv') return `${base}${straddlingReport}\n`;
        if (file === 'ScheduleD.csv') return `${base}${straddlingRows}\n`;
        return text;
      },
    });
    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));

    const win2025 = houseWindow([AVERY]);
    const rows2025 = await collect(expendituresOf(adapter, ctx, win2025));
    expect(rows2025.filter((row) => row.reportId === '1099')).toEqual([
      expect.objectContaining({
        filerId: AVERY,
        reportId: '1099',
        date: '2025-12-20',
        amountCents: 25_000,
      }),
    ]);

    const win2027: StateWindow = {
      rule: 'election_cycle_by_chamber',
      cycle: 2027,
      from: '2026-01-01',
      to: '2027-12-31',
      chamber: 'house',
      filerIds: [AVERY],
    };
    const rows2027 = await collect(expendituresOf(adapter, ctx, win2027));
    expect(rows2027.filter((row) => row.reportId === '1099')).toEqual([
      expect.objectContaining({
        filerId: AVERY,
        reportId: '1099',
        date: '2026-01-05',
        amountCents: 30_000,
      }),
    ]);
  });

  it('a missing Schedule D column fails with VaFieldsChanged naming it, and a window of another rule is refused', async () => {
    const renamed = fakeFetcher({
      transform: (_month, file, text) =>
        file === 'ScheduleD.csv' ? text.replace(',Amount,', ',AmountRenamed,') : text,
    });
    await expect(houseExpenditures(renamed)).rejects.toMatchObject({
      datasetId: VA_DATASET_ID,
      column: 'Amount',
    });
    const adapter = makeVaElectAdapter(NO_RECORD);
    const ctx = context(fakeFetcher());
    await expect(
      collect(
        expendituresOf(adapter, ctx, {
          ...houseWindow([AVERY]),
          rule: 'two_year_dated',
        }),
      ),
    ).rejects.toBeInstanceOf(VaWindowRuleUnsupported);
  });
});
