// The California adapter (`ca-calaccess`, PIPE-money-state) on the cut, redacted copy of the
// Secretary of State's export under __fixtures__/ca: the covers, the Schedule A receipts, the
// amendment rule, the summaries and the totals check, the header checks, the join tiers and the
// receipt links. No case fetches: a fake fetcher serves a zip built in memory from the saved
// tables with a stored-method writer local to this file.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchResult, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import { StageMetaSchema } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_CALACCESS_ZIP,
  CA_COVER_MEMBER,
  CA_DATASET_ID,
  CA_EXPENSE_COLUMNS,
  CA_EXPENSE_MEMBER,
  CA_PAYEE_ENTITY_CLASSES,
  CA_PURPOSE_CLASSES,
  CA_RECEIPTS_MEMBER,
  CA_STATEWIDE_OFFICES,
  CA_SUMMARY_MEMBER,
  CaCalaccessError,
  CaFieldsChanged,
  CaSourceRefused,
  caCalaccessEntry,
  caCalaccessProfile,
  cleanAmount,
  makeCaCalaccessAdapter,
  parseCaDate,
} from '../../sources/states/ca-calaccess.ts';
import type { CaAdapterDeps } from '../../sources/states/ca-calaccess.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import {
  buildStateReceipts,
  classify,
  donorIndex,
  latestSummaries,
  personTotals,
  secondSourceSum,
  spellingKey,
} from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { totalsCheckFields } from './scope.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines } from './spending.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'CA',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ca');
const NOW = new Date('2026-12-20T12:00:00.000Z');
const TODAY = '2026-12-20';
const NO_PAIRS: ReadonlySet<string> = new Set();
/** A seat held reads every two-year period since 2018 (D-1024). */
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const LAST_MODIFIED = 'Sun, 20 Dec 2026 10:05:24 GMT';

/** `<dir>/<name>`; throws naming the file when it does not exist. */
function fixtureFile(name: string): string {
  const path = join(FIXTURE_DIR, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name}`);
  }
  return path;
}

function tableBytes(name: string): Buffer {
  return readFileSync(fixtureFile(name));
}

type Row = Record<string, string>;
type Table = { header: string[]; rows: Row[] };

/** A saved tab-separated table, read as the adapter reads it. */
function tsvTable(bytes: Buffer): Table {
  const lines = bytes
    .toString('utf8')
    .split(/\r?\n/u)
    .filter((line) => line !== '');
  const [head = '', ...rest] = lines;
  const header = head.split('\t').map((column) => column.trim());
  return {
    header,
    rows: rest.map((line) => {
      const cells = line.split('\t');
      return Object.fromEntries(header.map((column, i) => [column, (cells[i] ?? '').trim()]));
    }),
  };
}

function encodeTsv(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.join('\t')).join('\n')}\n`, 'utf8');
}

const COVERS = tsvTable(tableBytes('CVR_CAMPAIGN_DISCLOSURE_CD.TSV'));
const RECEIPTS = tsvTable(tableBytes('RCPT_CD.TSV'));
const SUMMARIES = tsvTable(tableBytes('SMRY_CD.TSV'));
const EXPENSES = tsvTable(tableBytes('EXPN_CD.TSV'));
/** Form 460 line 6 and Schedule E's summary lines of the fixture filings. */
const PAYMENTS = tsvTable(tableBytes('SMRY_CD-payments.TSV'));

/** The period the capture cut to: the last complete two-year period before its own. */
function capturePeriod(): { from: string; to: string; cycle: number } {
  const { fetchedAt } = JSON.parse(readFileSync(fixtureFile('RCPT_CD.TSV.meta.json'), 'utf8')) as {
    fetchedAt: string;
  };
  const year = Number.parseInt(fetchedAt.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

const PERIOD = capturePeriod();

function amendOf(row: Row): number {
  return Number.parseInt(row['AMEND_ID'] ?? '', 10);
}

/** Each filing's latest amendment over the three tables. */
function latestAmends(
  tables: readonly Table[] = [COVERS, RECEIPTS, SUMMARIES],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const table of tables) {
    for (const row of table.rows) {
      const id = row['FILING_ID'] ?? '';
      out.set(id, Math.max(out.get(id) ?? -1, amendOf(row)));
    }
  }
  return out;
}

const LATEST = latestAmends();

/** The cover of a filing's latest amendment. */
function coverOf(filingId: string): Row | undefined {
  return COVERS.rows.find(
    (row) => row['FILING_ID'] === filingId && amendOf(row) === LATEST.get(filingId),
  );
}

function filerOfFiling(filingId: string): string {
  return coverOf(filingId)?.['FILER_ID'] ?? '';
}

function dateOf(row: Row): string | null {
  return parseCaDate(row['RCPT_DATE'] ?? '');
}

function inPeriod(row: Row): boolean {
  const date = dateOf(row);
  return date !== null && date >= PERIOD.from && date <= PERIOD.to;
}

function centsOf(row: Row, column = 'AMOUNT'): number {
  return parseCents(cleanAmount(row[column] ?? ''));
}

/** The receipts the adapter keeps: Schedule A or C, no memo, no transfer, the filing's latest amendment, in the period. */
function kept(row: Row): boolean {
  return (
    (row['FORM_TYPE'] === 'A' || row['FORM_TYPE'] === 'C') &&
    (row['MEMO_CODE'] ?? '') === '' &&
    (row['TRAN_TYPE'] ?? '') !== 'X' &&
    amendOf(row) === LATEST.get(row['FILING_ID'] ?? '') &&
    inPeriod(row)
  );
}

const FIXTURE_FILER_IDS = [
  ...new Set(RECEIPTS.rows.map((row) => filerOfFiling(row['FILING_ID'] ?? ''))),
]
  .filter((id) => id !== '')
  .sort();

function window(filerIds: readonly string[] = FIXTURE_FILER_IDS): StateWindow {
  return {
    rule: 'two_year_dated',
    cycle: PERIOD.cycle,
    from: PERIOD.from,
    to: PERIOD.to,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

// ---------------------------------------------------------------------------------------------
// A stored-method zip, read by readZipSequential as it reads the export

function storedZip(entries: readonly { name: string; bytes: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.bytes.length, 18);
    local.writeUInt32LE(entry.bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, entry.bytes);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.bytes.length, 20);
    central.writeUInt32LE(entry.bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + entry.bytes.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/** The member order of the export as the capture recorded it. */
function recordedOrder(): string[] {
  return (
    JSON.parse(readFileSync(fixtureFile('zip-entries.json'), 'utf8')) as { entries: string[] }
  ).entries;
}

/** The test archive: the three tables in the export's order, with one other member before them. */
function testZip(
  opts: {
    covers?: Table;
    receipts?: Table;
    summaries?: Table;
    expenses?: Table;
    reversed?: boolean;
  } = {},
): Buffer {
  const bytes = new Map<string, Buffer>([
    [CA_COVER_MEMBER, encodeTsv(opts.covers ?? COVERS)],
    [CA_EXPENSE_MEMBER, encodeTsv(opts.expenses ?? EXPENSES)],
    [CA_RECEIPTS_MEMBER, encodeTsv(opts.receipts ?? RECEIPTS)],
    [CA_SUMMARY_MEMBER, encodeTsv(opts.summaries ?? SUMMARIES)],
  ]);
  const order = recordedOrder().filter((name) => bytes.has(name));
  if (opts.reversed === true) order.reverse();
  return storedZip([
    { name: 'CalAccess/DATA/FIXTURE_CD.TSV', bytes: Buffer.from('FIXTURE_ID\r\n1\r\n', 'utf8') },
    ...order.map((name) => ({ name, bytes: bytes.get(name) ?? Buffer.alloc(0) })),
  ]);
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

function fakeFetcher(answer: Buffer | Exclude<StreamResult, { kind: 'streamed' }>): FakeFetcher {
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
    async stream(req, consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>) {
      urls.push(req.url);
      if (!Buffer.isBuffer(answer)) {
        return answer;
      }
      const chunks: Buffer[] = [];
      for (let at = 0; at < answer.length; at += 1024) {
        chunks.push(answer.subarray(at, at + 1024));
      }
      const verdict = await consume(Readable.from(chunks), {
        status: 200,
        contentType: 'application/zip',
        etag: null,
        lastModified: LAST_MODIFIED,
        contentRange: null,
        contentLength: answer.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: answer.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

function context(fetcher: Fetcher): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
}

/** A fixture `ca-calaccess-cf` register entry; `files` as given. */
function sourceEntry(files: SourceEntry['files']): SourceEntry {
  return SourceEntrySchema.parse({
    id: CA_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: CA_CALACCESS_ZIP,
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    ...(files === undefined ? {} : { files }),
  });
}

function recorded(receiptColumns: readonly string[] = RECEIPTS.header): CaAdapterDeps {
  return {
    sources: () =>
      Promise.resolve([
        sourceEntry([
          { name: CA_COVER_MEMBER, columns: COVERS.header },
          { name: CA_RECEIPTS_MEMBER, columns: [...receiptColumns] },
          { name: CA_SUMMARY_MEMBER, columns: SUMMARIES.header },
        ]),
      ]),
  };
}

const RECORDED = recorded();

/** No rows: what an adapter without summaries reads. */
async function* NO_ROWS(): AsyncGenerator<never> {}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: {
    zip?: Buffer;
    filerIds?: readonly string[];
    deps?: CaAdapterDeps;
  } = {},
) {
  const fetcher = fakeFetcher(opts.zip ?? testZip());
  const adapter = makeCaCalaccessAdapter(opts.deps ?? RECORDED);
  const ctx = context(fetcher);
  const filers = await collect(adapter.filers(ctx));
  const w = window(opts.filerIds);
  const rows = await collect(adapter.contributions(ctx, w));
  const summaries = await collect(adapter.summaries?.(ctx, w) ?? NO_ROWS());
  return { adapter, fetcher, filers, rows, summaries, report: adapter.report() };
}

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

function upperTokens(value: string): string[] {
  return value
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

const FORM_WORDS = new Set([
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
  'CORP',
  'CORPORATION',
  'CO',
  'COMPANY',
  'THE',
  'OF',
  'AND',
  'PAC',
]);

function spellingFamily(name: string): string {
  return upperTokens(name)
    .filter((token) => !FORM_WORDS.has(token))
    .join(' ');
}

function person(
  extra: Partial<StatePerson> & Pick<StatePerson, 'firstName' | 'lastName' | 'chamber'>,
): StatePerson {
  return {
    personKey: 'openstates:fixture-1',
    role: 'officeholder',
    name: `${extra.firstName ?? ''} ${extra.lastName ?? ''}`,
    officeKey: 'ca-fixture-office',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

/** A filer of the fixture whose seat and family name no other fixture filer shares. */
function soleHolder(filers: readonly StateFiler[]): StateFiler {
  const familyOf = (filer: StateFiler): string =>
    filerNameVariants(filer.candidateName, 'last_first')[0]?.last ?? '';
  const found = filers.find(
    (filer) =>
      filer.district !== null &&
      filers.filter(
        (other) =>
          other.officeText === filer.officeText &&
          other.district === filer.district &&
          familyOf(other) === familyOf(filer),
      ).length === 1,
  );
  if (found === undefined) {
    throw new Error('the covers hold no filer with a seat of its own');
  }
  return found;
}

/** A summary table of every fixture filing with a cover in the period: F460 line 1 as given. */
function summaryTable(
  lines: readonly { filingId: string; form: string; line: string; cents: number }[],
): Table {
  return {
    header: SUMMARIES.header,
    rows: lines.map((line) => ({
      FILING_ID: line.filingId,
      AMEND_ID: String(LATEST.get(line.filingId) ?? 0),
      LINE_ITEM: line.line,
      REC_TYPE: 'SMRY',
      FORM_TYPE: line.form,
      AMOUNT_A: (line.cents / 100).toFixed(2),
      AMOUNT_B: '',
      AMOUNT_C: '',
      ELEC_DT: '',
    })),
  };
}

/** The filings of the fixture covers whose period ends in the period, with their kept receipts' cents. */
function periodFilings(): { filingId: string; filerId: string; cents: number }[] {
  return [...LATEST.keys()]
    .map((filingId) => {
      const cover = coverOf(filingId);
      const thru = parseCaDate(cover?.['THRU_DATE'] ?? '');
      const from = parseCaDate(cover?.['FROM_DATE'] ?? '');
      return { filingId, cover, thru, from };
    })
    .filter(
      (f) =>
        f.cover !== undefined &&
        f.thru !== null &&
        f.from !== null &&
        f.thru >= PERIOD.from &&
        f.thru <= PERIOD.to,
    )
    .map((f) => ({
      filingId: f.filingId,
      filerId: f.cover?.['FILER_ID'] ?? '',
      cents: RECEIPTS.rows
        .filter((row) => row['FILING_ID'] === f.filingId && kept(row))
        .reduce((sum, row) => sum + centsOf(row), 0),
    }));
}

// ---------------------------------------------------------------------------------------------

describe('the ca-calaccess parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { filers, rows, summaries, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf([filers, rows, summaries, report])) {
      expect(looksPersonal(text), text).toBe(false);
      for (const fixtureValue of ['Testville', '00000', '555-0100', 'fixture@example.test']) {
        expect(text).not.toContain(fixtureValue);
      }
    }
    expect(stringsOf(rows).some((text) => text === 'Person' || text === 'Fixture')).toBe(false);
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const individuals = RECEIPTS.rows.filter((row) => row['ENTITY_CD'] === 'IND' && kept(row));
    expect(individuals.length).toBeGreaterThan(0);
    const { rows } = await run();
    const byFiler = new Map<string, number>();
    for (const row of individuals) {
      const filerId = filerOfFiling(row['FILING_ID'] ?? '');
      byFiler.set(filerId, (byFiler.get(filerId) ?? 0) + centsOf(row));
    }
    const totals = rows.filter((row) => row.contributorClass === 'IND');
    expect(
      totals.map((row) => [row.filerId, row.amountCents, row.organisationName, row.industryKey]),
    ).toEqual(
      [...byFiler]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([filerId, cents]) => [filerId, cents, null, null]),
    );
  });

  it("every class in the capture's codes file is in the profile, mapped by the filed code only", () => {
    const codes = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as Record<
      string,
      Record<string, number>
    >;
    // The classes the Assembly and Senate committees' Schedule A rows of the period file.
    const filed = Object.keys(codes['receiptEntityChamberScheduleA'] ?? {});
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      expect(Object.hasOwn(caCalaccessProfile.classes, code), code).toBe(true);
    }
    expect(caCalaccessProfile.classes['IND']).toBe('individual');
    expect(caCalaccessProfile.classes['PTY']).toBe('party_caucus');
  });

  it("a report's superseded amendment adds no row", async () => {
    const { rows, report } = await run();
    const expected = RECEIPTS.rows.filter(kept).reduce((sum, row) => sum + centsOf(row), 0);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(expected);
    const superseded = RECEIPTS.rows.filter(
      (row) =>
        amendOf(row) < (LATEST.get(row['FILING_ID'] ?? '') ?? 0) &&
        inPeriod(row) &&
        FIXTURE_FILER_IDS.includes(filerOfFiling(row['FILING_ID'] ?? '')),
    );
    expect(report.duplicatesRemoved).toBe(superseded.length);
  });

  it("a filing's earlier amendment adds no row", async () => {
    const template = RECEIPTS.rows.find(kept);
    if (template === undefined) throw new Error('no kept receipt');
    const filingId = template['FILING_ID'] ?? '';
    const latest = LATEST.get(filingId) ?? 0;
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        { ...template, AMEND_ID: String(latest + 1), AMOUNT: '250.00' },
        { ...template, AMEND_ID: String(latest), AMOUNT: '999.00' },
      ],
    };
    const { rows, report } = await run({
      zip: testZip({ receipts }),
      filerIds: [filerOfFiling(filingId)],
    });
    expect(rows.map((row) => [row.reportId, row.amountCents])).toEqual([[filingId, 25_000]]);
    expect(report.duplicatesRemoved).toBe(1);
    expect(report.rowsDropped).toContainEqual({ reason: 'superseded_amendment', count: 1 });
  });

  it('memo entries, other schedules and rows outside the window add no row', async () => {
    const template = RECEIPTS.rows.find(kept);
    if (template === undefined) throw new Error('no kept receipt');
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        { ...template, AMOUNT: '100.00' },
        { ...template, AMOUNT: '200.00', MEMO_CODE: 'X' },
        { ...template, AMOUNT: '400.00', FORM_TYPE: 'I' },
        { ...template, AMOUNT: '800.00', RCPT_DATE: `1/1/${String(PERIOD.cycle - 3)} 12:00:00 AM` },
      ],
    };
    const { rows, report } = await run({
      zip: testZip({ receipts }),
      filerIds: [filerOfFiling(template['FILING_ID'] ?? '')],
    });
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(10_000);
    expect(report.rowsDropped).toEqual(
      expect.arrayContaining([
        { reason: 'memo', count: 1 },
        { reason: 'schedule_other', count: 1 },
      ]),
    );
  });

  it("a transfer from the candidate's own other committee is dropped: a PAC gift and the transfer give $5,000, not $10,000", async () => {
    const gift = RECEIPTS.rows.find((row) => kept(row) && row['ENTITY_CD'] === 'COM');
    if (gift === undefined) throw new Error("no committee's receipt");
    const filingId = gift['FILING_ID'] ?? '';
    const filerId = filerOfFiling(filingId);
    const cover = coverOf(filingId);
    if (cover === undefined) throw new Error('no cover of the gift');
    // The candidate's other committee: another listed filer, its covers naming the same candidate.
    const otherFiler = '900000010';
    const covers: Table = {
      header: COVERS.header,
      rows: [...COVERS.rows, { ...cover, FILING_ID: '900000011', FILER_ID: otherFiler }],
    };
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        { ...gift, AMOUNT: '5000.00', TRAN_TYPE: '' },
        {
          ...gift,
          CTRIB_NAML: 'Fixture Candidate Committee 2020',
          AMOUNT: '5000.00',
          TRAN_TYPE: 'X',
          CMTE_ID: otherFiler,
        },
      ],
    };
    const { filers, rows, report } = await run({
      zip: testZip({ covers, receipts }),
      filerIds: [filerId],
    });
    const candidateOf = (id: string): string | undefined =>
      filers.find((filer) => filer.filerId === id)?.candidateName;
    expect(candidateOf(otherFiler)).toBeDefined();
    expect(candidateOf(otherFiler)).toBe(candidateOf(filerId));
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(500_000);
    expect(rows.map((row) => row.organisationName)).toEqual([gift['CTRIB_NAML']]);
    expect(report.rowsDropped).toContainEqual({ reason: 'transfer', count: 1 });
  });

  it("a non-individual's last-name column holding a person's name or an address is never named or classified", async () => {
    const org = RECEIPTS.rows.find((row) => kept(row) && row['ENTITY_CD'] === 'COM');
    if (org === undefined) throw new Error("no committee's receipt");
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        { ...org, AMOUNT: '100.00' },
        // A person filed as another entity: the first-name column is filled.
        { ...org, ENTITY_CD: 'OTH', CTRIB_NAML: 'Person', CTRIB_NAMF: 'Fixture', AMOUNT: '200.00' },
        // An address in the name column.
        { ...org, ENTITY_CD: 'OTH', CTRIB_NAML: '123 Fixture St', AMOUNT: '400.00' },
        { ...org, ENTITY_CD: 'PTY', CTRIB_NAML: 'Fixture Party (916) 555-0100', AMOUNT: '800.00' },
      ],
    };
    const classifier = recordingClassifier();
    const { rows, report } = await run({
      zip: testZip({ receipts }),
      filerIds: [filerOfFiling(org['FILING_ID'] ?? '')],
      deps: { ...RECORDED, classifier },
    });
    expect(
      rows.map((row) => [row.contributorClass, row.amountCents, row.organisationName]),
    ).toEqual([
      ['COM', 10_000, org['CTRIB_NAML']],
      ['OTH', 20_000, null],
      ['OTH', 40_000, null],
      ['PTY', 80_000, null],
    ]);
    expect(rows.slice(1).every((row) => row.industryKey === null)).toBe(true);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: org['CTRIB_NAML'], connectedOrg: null },
    ]);
    for (const text of stringsOf(rows)) {
      expect(looksPersonal(text), text).toBe(false);
      expect(text).not.toBe('Person');
    }
    expect(report.rowsDropped).toContainEqual({ reason: 'organisation_name_personal', count: 3 });
    expect(report.rowsDropped.some((entry) => entry.reason === 'entity_unnamed')).toBe(false);
  });

  it('a row that files no class counts in one total with no name and no category', async () => {
    const template = RECEIPTS.rows.find((row) => row['ENTITY_CD'] === 'IND' && kept(row));
    if (template === undefined) throw new Error("no individual's receipt");
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        { ...template, ENTITY_CD: '', CTRIB_NAML: 'Fixture Organisation', AMOUNT: '100.00' },
        { ...template, ENTITY_CD: '', AMOUNT: '50.00' },
      ],
    };
    const classifier = recordingClassifier();
    const { rows } = await run({
      zip: testZip({ receipts }),
      filerIds: [filerOfFiling(template['FILING_ID'] ?? '')],
      deps: { ...RECORDED, classifier },
    });
    expect(
      rows.map((row) => [
        row.contributorClass,
        row.amountCents,
        row.organisationName,
        row.industryKey,
      ]),
    ).toEqual([['', 15_000, null, null]]);
    expect(classifier.texts).toEqual([]);
    const classified = classify(rows, caCalaccessProfile);
    expect(classified.contractBreaches).toBe(0);
    expect(classified.rows.map((row) => row.category)).toEqual(['unclassified']);
  });

  it('a class the profile does not hold is yielded with no name and reported by classify', async () => {
    const template = RECEIPTS.rows.find(
      (row) => kept(row) && caCalaccessProfile.classes[row['ENTITY_CD'] ?? ''] === 'organisation',
    );
    if (template === undefined) throw new Error("no organisation's receipt");
    const { rows } = await run({
      zip: testZip({
        receipts: { header: RECEIPTS.header, rows: [{ ...template, ENTITY_CD: 'ZZZ' }] },
      }),
      filerIds: [filerOfFiling(template['FILING_ID'] ?? '')],
    });
    expect(rows.map((row) => [row.contributorClass, row.organisationName])).toEqual([
      ['ZZZ', null],
    ]);
    expect(classify(rows, caCalaccessProfile).unknownClasses).toEqual(['ZZZ']);
  });

  it("an organisation's row keeps its name as filed from the last-name column", async () => {
    const org = RECEIPTS.rows.find(
      (row) => kept(row) && caCalaccessProfile.classes[row['ENTITY_CD'] ?? ''] === 'organisation',
    );
    if (org === undefined) throw new Error("no organisation's receipt");
    const { rows } = await run();
    expect(rows).toContainEqual({
      filerId: filerOfFiling(org['FILING_ID'] ?? ''),
      reportId: org['FILING_ID'],
      date: dateOf(org),
      amountCents: centsOf(org),
      contributorClass: org['ENTITY_CD'],
      organisationName: org['CTRIB_NAML'],
      industryKey: null,
      contributorsCapped: null,
    });
  });

  it('rejects impossible calendar dates such as February 30', () => {
    expect(parseCaDate('2/29/2024 12:00:00 AM')).toBe('2024-02-29');
    expect(parseCaDate('2/29/2023 12:00:00 AM')).toBeNull();
    expect(parseCaDate('2/30/2024 12:00:00 AM')).toBeNull();
    expect(parseCaDate('4/31/2024')).toBeNull();
    expect(parseCaDate('13/1/2024')).toBeNull();
  });

  it('counts Schedule C in-kind contributions in receipts and adds Form 460 line 4 to summaries', async () => {
    const filing = periodFilings()[0];
    if (filing === undefined) throw new Error('no fixture filing in the period');
    const org = RECEIPTS.rows.find(
      (row) => kept(row) && row['FILING_ID'] === filing.filingId && row['ENTITY_CD'] === 'COM',
    );
    const ind = RECEIPTS.rows.find(
      (row) => kept(row) && row['FILING_ID'] === filing.filingId && row['ENTITY_CD'] === 'IND',
    );
    if (org === undefined || ind === undefined) throw new Error('missing fixture receipts');
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        { ...org, FORM_TYPE: 'A', AMOUNT: '100.00' },
        {
          ...org,
          FORM_TYPE: 'C',
          CTRIB_NAML: 'California Forestry Association PAC',
          AMOUNT: '170.95',
        },
        { ...ind, FORM_TYPE: 'C', AMOUNT: '50.00' },
      ],
    };
    const summaries = summaryTable([
      { filingId: filing.filingId, form: 'F460', line: '1', cents: 10_000 },
      { filingId: filing.filingId, form: 'F460', line: '4', cents: 22_095 },
      { filingId: filing.filingId, form: 'A', line: '2', cents: 0 },
      { filingId: filing.filingId, form: 'C', line: '2', cents: 0 },
    ]);
    const { rows, summaries: out } = await run({
      zip: testZip({ receipts, summaries }),
      filerIds: [filing.filerId],
    });
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(32_095);
    expect(rows.map((row) => row.organisationName).filter((n): n is string => n !== null)).toEqual([
      org['CTRIB_NAML'],
      'California Forestry Association PAC',
    ]);
    expect(out.map((s) => [s.contributionsCents, s.unitemisedCents])).toEqual([[32_095, 0]]);
  });

  it('withholds person-shaped comma names filed under an organisation code without sending them to the classifier', async () => {
    const org = RECEIPTS.rows.find((row) => kept(row) && row['ENTITY_CD'] === 'COM');
    if (org === undefined) throw new Error("no committee's receipt");
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        { ...org, ENTITY_CD: 'OTH', CTRIB_NAML: 'Smith, Jane', CTRIB_NAMF: '', AMOUNT: '150.00' },
        {
          ...org,
          ENTITY_CD: 'OTH',
          CTRIB_NAML: 'Smith, Jane PAC',
          CTRIB_NAMF: '',
          AMOUNT: '250.00',
        },
      ],
    };
    const classifier = recordingClassifier();
    const { rows, report } = await run({
      zip: testZip({ receipts }),
      filerIds: [filerOfFiling(org['FILING_ID'] ?? '')],
      deps: { ...RECORDED, classifier },
    });
    expect(rows.map((row) => [row.organisationName, row.amountCents])).toEqual([
      [null, 15_000],
      ['Smith, Jane PAC', 25_000],
    ]);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Smith, Jane PAC', connectedOrg: null },
    ]);
    expect(report.rowsDropped).toContainEqual({ reason: 'organisation_name_personal', count: 1 });
  });

  it('classifies donors only after applying the amendment rule', async () => {
    const ind = RECEIPTS.rows.find((row) => kept(row) && row['ENTITY_CD'] === 'IND');
    const org = RECEIPTS.rows.find(
      (row) => kept(row) && row['FILING_ID'] === ind?.['FILING_ID'] && row['ENTITY_CD'] === 'COM',
    );
    if (org === undefined || ind === undefined) throw new Error('missing fixture receipts');
    const latest = LATEST.get(org['FILING_ID'] ?? '') ?? 0;
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [
        {
          ...org,
          AMEND_ID: String(latest),
          CTRIB_NAML: 'Superseded Organisation PAC',
          AMOUNT: '900.00',
        },
        {
          ...ind,
          AMEND_ID: String(latest),
          CTRIB_EMP: 'SUPERSEDED EMPLOYER',
          CTRIB_OCC: 'SUPERSEDED OCCUPATION',
          AMOUNT: '800.00',
        },
        {
          ...org,
          AMEND_ID: String(latest + 1),
          CTRIB_NAML: 'Current Organisation PAC',
          AMOUNT: '100.00',
        },
        {
          ...ind,
          AMEND_ID: String(latest + 1),
          CTRIB_EMP: 'CURRENT EMPLOYER',
          CTRIB_OCC: 'CURRENT OCCUPATION',
          AMOUNT: '200.00',
        },
      ],
    };
    const classifier = recordingClassifier({ 'CURRENT EMPLOYER': 'naics-54' });
    const { rows, report } = await run({
      zip: testZip({ receipts }),
      filerIds: [filerOfFiling(org['FILING_ID'] ?? '')],
      deps: { ...RECORDED, classifier },
    });
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(30_000);
    expect(report.duplicatesRemoved).toBe(2);
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Current Organisation PAC', connectedOrg: null },
      { kind: 'individual', employer: 'CURRENT EMPLOYER', occupation: 'CURRENT OCCUPATION' },
    ]);
  });
});

describe('the ca-calaccess covers', () => {
  it('an Assembly office code maps to the house and a Senate code to the senate', () => {
    expect(caCalaccessProfile.chamberOf('ASM')).toBe('house');
    expect(caCalaccessProfile.chamberOf(' sen ')).toBe('senate');
    expect(caCalaccessProfile.chamberOf('GOV')).toBeNull();
    expect(caCalaccessProfile.chamberOf(null)).toBeNull();
  });

  it("a filer is named by the cover's candidate, never by the committee's name, and its seat is its newest filing's", async () => {
    const { filers } = await run();
    expect(filers.length).toBeGreaterThan(0);
    for (const filer of filers) {
      const covers = COVERS.rows.filter((row) => row['FILER_ID'] === filer.filerId);
      expect(covers.length).toBeGreaterThan(0);
      const last = covers[0]?.['CAND_NAML'] ?? '';
      expect(filer.candidateName.startsWith(last)).toBe(true);
      expect(covers.some((row) => row['FILER_NAML'] === filer.candidateName)).toBe(false);
      expect(['ASM', 'SEN']).toContain(filer.officeText);
      expect(filer.electionYear).toBeNull();
    }
  });

  it('a cover for another office or of another committee kind lists no filer', async () => {
    const template = COVERS.rows.find(
      (row) => row['OFFICE_CD'] === 'ASM' || row['OFFICE_CD'] === 'SEN',
    );
    if (template === undefined) throw new Error('no chamber cover');
    const covers: Table = {
      header: COVERS.header,
      rows: [
        { ...template, FILING_ID: '900000001', FILER_ID: '900000001', OFFICE_CD: 'SCJ' },
        { ...template, FILING_ID: '900000002', FILER_ID: '900000002', ENTITY_CD: 'RCP' },
        { ...template, FILING_ID: '900000003', FILER_ID: '900000003', FORM_TYPE: 'F450' },
        { ...template, FILING_ID: '900000004', FILER_ID: '900000004' },
      ],
    };
    const { filers } = await run({ zip: testZip({ covers }) });
    expect(filers.map((filer) => filer.filerId)).toEqual(['900000004']);
  });

  it('maps ELECT_DATE to the election cycle so separate cycle committees propose cleanly instead of becoming ambiguous', async () => {
    const template = COVERS.rows.find((row) => row['OFFICE_CD'] === 'SEN');
    if (template === undefined) throw new Error('no senate cover');
    const covers: Table = {
      header: COVERS.header,
      rows: [
        {
          ...template,
          FILING_ID: '900000101',
          AMEND_ID: '0',
          FILER_ID: '900000101',
          CAND_NAML: 'Rivera',
          CAND_NAMF: 'Elena',
          OFFICE_CD: 'SEN',
          DIST_NO: '12',
          ELECT_DATE: '11/8/2022 12:00:00 AM',
          FROM_DATE: '7/1/2022 12:00:00 AM',
          THRU_DATE: '12/31/2022 12:00:00 AM',
        },
        {
          ...template,
          FILING_ID: '900000102',
          AMEND_ID: '0',
          FILER_ID: '900000102',
          CAND_NAML: 'Rivera',
          CAND_NAMF: 'Elena',
          OFFICE_CD: 'SEN',
          DIST_NO: '12',
          ELECT_DATE: '3/5/2024 12:00:00 AM',
          FROM_DATE: '1/1/2024 12:00:00 AM',
          THRU_DATE: '6/30/2024 12:00:00 AM',
        },
        {
          ...template,
          FILING_ID: '900000103',
          AMEND_ID: '0',
          FILER_ID: '900000102',
          CAND_NAML: 'Rivera',
          CAND_NAMF: 'Elena',
          OFFICE_CD: 'SEN',
          DIST_NO: '12',
          ELECT_DATE: '',
          FROM_DATE: '7/1/2024 12:00:00 AM',
          THRU_DATE: '12/31/2024 12:00:00 AM',
        },
      ],
    };
    const { filers } = await run({ zip: testZip({ covers }) });
    expect(filers.map((f) => [f.filerId, f.electionYear])).toEqual([
      ['900000101', 2022],
      ['900000102', 2024],
    ]);
    const senator = person({
      firstName: 'Elena',
      lastName: 'Rivera',
      chamber: 'senate',
      district: 12,
    });
    const { proposals } = proposeLinks({
      persons: [senator],
      filers,
      profile: caCalaccessProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals.map((p) => [p.filerId, p.cycle, p.outcome])).toEqual([
      ['900000101', 2022, 'proposed'],
      ['900000102', 2024, 'proposed'],
    ]);
  });

  it('decodes Latin-1 and UTF-8 accented candidate names cleanly for matching', async () => {
    const template = COVERS.rows.find((row) => row['OFFICE_CD'] === 'ASM');
    if (template === undefined) throw new Error('no assembly cover');
    const rowLatin1 = COVERS.header.map((col) => {
      if (col === 'FILING_ID') return '900000201';
      if (col === 'AMEND_ID') return '0';
      if (col === 'FILER_ID') return '900000201';
      if (col === 'CAND_NAML') return 'Lim\u00f3n';
      if (col === 'CAND_NAMF') return 'Jos\u00e9';
      if (col === 'OFFICE_CD') return 'ASM';
      if (col === 'DIST_NO') return '15';
      return template[col] ?? '';
    });
    const rowUtf8 = COVERS.header.map((col) => {
      if (col === 'FILING_ID') return '900000202';
      if (col === 'AMEND_ID') return '0';
      if (col === 'FILER_ID') return '900000202';
      if (col === 'CAND_NAML') return 'Pe\u00f1a';
      if (col === 'CAND_NAMF') return 'Sof\u00eda';
      if (col === 'OFFICE_CD') return 'ASM';
      if (col === 'DIST_NO') return '16';
      return template[col] ?? '';
    });
    const coverBytes = Buffer.concat([
      Buffer.from(`${COVERS.header.join('\t')}\n`, 'utf8'),
      Buffer.from(`${rowLatin1.join('\t')}\n`, 'latin1'),
      Buffer.from(`${rowUtf8.join('\t')}\n`, 'utf8'),
    ]);
    const zip = storedZip([
      { name: CA_COVER_MEMBER, bytes: coverBytes },
      { name: CA_EXPENSE_MEMBER, bytes: encodeTsv(EXPENSES) },
      { name: CA_RECEIPTS_MEMBER, bytes: encodeTsv(RECEIPTS) },
      { name: CA_SUMMARY_MEMBER, bytes: encodeTsv(SUMMARIES) },
    ]);
    const { filers } = await run({ zip });
    expect(filers.map((f) => [f.filerId, f.candidateName])).toEqual([
      ['900000201', 'Lim\u00f3n, Jos\u00e9'],
      ['900000202', 'Pe\u00f1a, Sof\u00eda'],
    ]);
    const member = person({
      firstName: 'Jos\u00e9',
      lastName: 'Lim\u00f3n',
      chamber: 'house',
      district: 15,
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [member],
      filers,
      profile: caCalaccessProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals.every((p) => p.outcome === 'proposed' && p.filerId === '900000201')).toBe(
      true,
    );
  });
});

describe('the ca-calaccess statewide campaigns', () => {
  /** The captured statewide campaign's tables, cut and redacted as the chambers'. */
  const SW_COVERS = tsvTable(tableBytes('statewide-CVR_CAMPAIGN_DISCLOSURE_CD.TSV'));
  const SW_RECEIPTS = tsvTable(tableBytes('statewide-RCPT_CD.TSV'));
  const SW_SUMMARIES = tsvTable(tableBytes('statewide-SMRY_CD.TSV'));
  const merged = (base: Table, extra: Table): Table => ({
    header: base.header,
    rows: [...base.rows, ...extra.rows],
  });
  const bothZip = (): Buffer =>
    testZip({
      covers: merged(COVERS, SW_COVERS),
      receipts: merged(RECEIPTS, SW_RECEIPTS),
      summaries: merged(SUMMARIES, SW_SUMMARIES),
    });
  const statewideIds = [...new Set(SW_COVERS.rows.map((row) => row['FILER_ID'] ?? ''))]
    .filter((id) => id !== '')
    .sort();
  const namesOf = (filer: StateFiler): { firstName: string | null; lastName: string | null } => {
    const variant = filerNameVariants(filer.candidateName, caCalaccessProfile.nameFormat)[0];
    return { firstName: variant?.first ?? null, lastName: variant?.last ?? null };
  };
  const readCodes = (name: string): Record<string, Record<string, number>> =>
    JSON.parse(readFileSync(fixtureFile(name), 'utf8')) as Record<string, Record<string, number>>;

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    expect(SW_COVERS.header).toEqual(COVERS.header);
    expect(SW_RECEIPTS.header).toEqual(RECEIPTS.header);
    expect(SW_SUMMARIES.header).toEqual(SUMMARIES.header);
    // Every statewide office code the capture counted is one the export's covers file, and each
    // resolves to an office type and to no chamber.
    const filed = new Set(
      Object.keys(readCodes('codes.json').coverOffices ?? {}).map((key) => key.split('|')[1]),
    );
    const counted = Object.keys(readCodes('statewide-codes.json').statewideOffices ?? {});
    expect(counted.length).toBeGreaterThan(0);
    for (const code of counted) {
      expect(filed.has(code), code).toBe(true);
      expect(caCalaccessProfile.statewideOfficeOf?.(code), code).toBe(CA_STATEWIDE_OFFICES[code]);
      expect(caCalaccessProfile.chamberOf(code), code).toBeNull();
    }
    expect(caCalaccessProfile.statewideOfficeOf?.(' gov ')).toBe('governor');
    expect(caCalaccessProfile.statewideOfficeOf?.('BOE')).toBe('statewide-executive-other');
    // Chamber, trial court, local and retirement board codes name no statewide office.
    for (const code of ['ASM', 'SEN', 'SCJ', 'MAY', 'CSU', 'PER', 'OTH', '']) {
      expect(caCalaccessProfile.statewideOfficeOf?.(code), code).toBeNull();
    }
    expect(caCalaccessProfile.statewideOfficeOf?.(null)).toBeNull();

    const { filers } = await run({ zip: bothZip() });
    expect(filers.map((filer) => filer.filerId).sort()).toEqual(
      [...FIXTURE_FILER_IDS, ...statewideIds].sort(),
    );
    for (const filer of filers) {
      const statewide = statewideIds.includes(filer.filerId);
      const office = caCalaccessProfile.statewideOfficeOf?.(filer.officeText) ?? null;
      expect(office === null, filer.filerId).toBe(!statewide);
      expect(caCalaccessProfile.chamberOf(filer.officeText) === null, filer.filerId).toBe(
        statewide,
      );
      expect(filer.electionYear).toBeNull();
    }
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run({ zip: bothZip() });
    const statewideFiler = filers.find((filer) => statewideIds.includes(filer.filerId));
    if (statewideFiler === undefined) throw new Error('no statewide filer');
    const office = caCalaccessProfile.statewideOfficeOf?.(statewideFiler.officeText) ?? null;
    expect(office).not.toBeNull();
    const statewide = person({
      ...namesOf(statewideFiler),
      personKey: 'wikidata:Q-fixture-ca-statewide',
      chamber: null,
      officeTypeId: office ?? '',
    });
    const propose = (who: StatePerson) =>
      proposeLinks({
        persons: [who],
        filers,
        profile: caCalaccessProfile,
        rule: 'two_year_dated',
        pairs: NO_PAIRS,
        today: TODAY,
      });

    const own = propose(statewide);
    expect(own.noFiler).toEqual([]);
    expect(new Set(own.proposals.map((p) => p.tier))).toEqual(new Set(['office_full_name']));
    expect(new Set(own.proposals.map((p) => p.filerId))).toEqual(new Set([statewideFiler.filerId]));
    expect(new Set(own.proposals.map((p) => p.outcome))).toEqual(new Set(['proposed']));

    // Another statewide office of the same name: the office disagrees, so full_name decides.
    const other = propose({ ...statewide, officeTypeId: 'governor' });
    expect(new Set(other.proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));

    // A legislator of the same name is never tried on office_full_name, nor matched by chamber.
    const legislator = propose(
      person({ ...namesOf(statewideFiler), chamber: 'house', district: 1 }),
    );
    expect(legislator.proposals.some((p) => p.tier === 'office_full_name')).toBe(false);
    expect(legislator.proposals.some((p) => p.tier.startsWith('chamber_'))).toBe(false);
  });

  it("the statewide filer's window yields its rows and its summaries", async () => {
    const { rows, summaries } = await run({ zip: bothZip(), filerIds: statewideIds });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => statewideIds.includes(row.filerId))).toBe(true);
    const latest = latestAmends([SW_COVERS, SW_RECEIPTS, SW_SUMMARIES]);
    const keptHere = (row: Row): boolean =>
      (row['FORM_TYPE'] === 'A' || row['FORM_TYPE'] === 'C') &&
      (row['MEMO_CODE'] ?? '') === '' &&
      amendOf(row) === latest.get(row['FILING_ID'] ?? '') &&
      inPeriod(row);
    const organisations = SW_RECEIPTS.rows
      .filter((row) => keptHere(row) && row['ENTITY_CD'] !== 'IND')
      .map((row) => row['CTRIB_NAML'] ?? '')
      .sort();
    expect(organisations.length).toBeGreaterThan(0);
    expect(
      rows
        .map((row) => row.organisationName)
        .filter((name): name is string => name !== null)
        .sort(),
    ).toEqual(organisations);
    const total = rows.reduce((sum, row) => sum + row.amountCents, 0);
    expect(total).toBe(
      SW_RECEIPTS.rows.filter(keptHere).reduce((sum, row) => sum + centsOf(row), 0),
    );
    // Each filing's own contributions line at its latest amendment, as filed.
    const lines = SW_SUMMARIES.rows.filter(
      (row) =>
        row['FORM_TYPE'] === 'F460' &&
        row['LINE_ITEM'] === '1' &&
        amendOf(row) === latest.get(row['FILING_ID'] ?? ''),
    );
    expect(lines.length).toBeGreaterThan(0);
    expect(summaries.map((s) => [s.reportId, s.contributionsCents]).sort()).toEqual(
      lines.map((row) => [row['FILING_ID'] ?? '', centsOf(row, 'AMOUNT_A')]).sort(),
    );
    expect(summaries.every((s) => statewideIds.includes(s.filerId))).toBe(true);
  });
});

describe('the ca-calaccess summaries and the totals check', () => {
  it('summaries yield the contributions line, not loans', async () => {
    const filing = periodFilings()[0];
    if (filing === undefined) throw new Error('no fixture filing in the period');
    const summaries = summaryTable([
      { filingId: filing.filingId, form: 'F460', line: '1', cents: 123_400 },
      { filingId: filing.filingId, form: 'F460', line: '2', cents: 500_000 },
      { filingId: filing.filingId, form: 'A', line: '2', cents: 4_500 },
      { filingId: filing.filingId, form: 'F460', line: '5', cents: 623_400 },
    ]);
    const { summaries: out } = await run({
      zip: testZip({ summaries }),
      filerIds: [filing.filerId],
    });
    const cover = coverOf(filing.filingId);
    expect(out).toEqual([
      {
        filerId: filing.filerId,
        reportId: filing.filingId,
        periodFrom: parseCaDate(cover?.['FROM_DATE'] ?? ''),
        periodTo: parseCaDate(cover?.['THRU_DATE'] ?? ''),
        contributionsCents: 123_400,
        unitemisedCents: 4_500,
      },
    ]);
  });

  it("a summary of a filing's earlier amendment is not read", async () => {
    const filing = periodFilings()[0];
    if (filing === undefined) throw new Error('no fixture filing in the period');
    const latest = LATEST.get(filing.filingId) ?? 0;
    const table = summaryTable([
      { filingId: filing.filingId, form: 'F460', line: '1', cents: 100_000 },
    ]);
    const old = { ...(table.rows[0] ?? {}), AMEND_ID: String(latest - 1), AMOUNT_A: '7.00' };
    const { summaries: out } = await run({
      zip: testZip({ summaries: { header: table.header, rows: [old, ...table.rows] } }),
      filerIds: [filing.filerId],
    });
    expect(out.map((row) => row.contributionsCents)).toEqual([100_000]);
  });

  it('a run with summaries stores agrees for matching fixture totals and conflict for a fixture whose summary is 1% higher', async () => {
    const filings = periodFilings().filter((f) => f.cents > 0);
    const filerId = filings[0]?.filerId;
    if (filerId === undefined) throw new Error('no fixture filing with receipts in the period');
    const own = filings.filter((f) => f.filerId === filerId);
    const check = async (bump: number) => {
      const summaries = summaryTable(
        own.map((f, i) => ({
          filingId: f.filingId,
          form: 'F460',
          line: '1',
          cents: f.cents + (i === 0 ? bump : 0),
        })),
      );
      const { rows, summaries: out } = await run({
        zip: testZip({ summaries }),
        filerIds: [filerId],
      });
      const w = window([filerId]);
      const classified = classify(rows, caCalaccessProfile).rows;
      const totals = personTotals([filerId], w, classified);
      const second = secondSourceSum([filerId], w, latestSummaries(out));
      const url = testScope.state_site_url;
      return totalsCheckFields(
        totals.totalCents,
        second === null ? null : { cents: second.cents, url },
      );
    };
    const total = own.reduce((sum, f) => sum + f.cents, 0);
    expect(await check(0)).toEqual({
      second_source_cents: total,
      second_source_url: testScope.state_site_url,
      totals_agreement: 'agrees',
    });
    const onePercent = Math.ceil(total / 100);
    expect(await check(onePercent)).toEqual({
      second_source_cents: total + onePercent,
      second_source_url: testScope.state_site_url,
      totals_agreement: 'conflict',
    });
  });

  it('a filer whose rows dropped a transfer offers no summary, so the check reads no_second_source and not conflict', async () => {
    const filings = periodFilings().filter((f) => f.cents > 0);
    const filerId = filings[0]?.filerId;
    if (filerId === undefined) throw new Error('no fixture filing with receipts in the period');
    const own = filings.filter((f) => f.filerId === filerId);
    const template = RECEIPTS.rows.find(
      (row) => kept(row) && row['FILING_ID'] === own[0]?.filingId,
    );
    if (template === undefined) throw new Error('no kept receipt of the filing');
    const transferCents = 250_000;
    // Form 460 line 1 counts the transfer with the filing's itemised contributions.
    const summaries = summaryTable(
      own.map((f, i) => ({
        filingId: f.filingId,
        form: 'F460',
        line: '1',
        cents: f.cents + (i === 0 ? transferCents : 0),
      })),
    );
    const transfer: Row = {
      ...template,
      ENTITY_CD: 'COM',
      CTRIB_NAML: 'Fixture Candidate Committee 2020',
      CTRIB_NAMF: '',
      AMOUNT: (transferCents / 100).toFixed(2),
      TRAN_TYPE: 'X',
    };
    const check = async (receipts: Table) => {
      const { rows, summaries: out } = await run({
        zip: testZip({ receipts, summaries }),
        filerIds: [filerId],
      });
      const w = window([filerId]);
      const totals = personTotals([filerId], w, classify(rows, caCalaccessProfile).rows);
      const second = secondSourceSum([filerId], w, latestSummaries(out));
      return {
        summaries: out.length,
        totalCents: totals.totalCents,
        fields: totalsCheckFields(
          totals.totalCents,
          second === null ? null : { cents: second.cents, url: testScope.state_site_url },
        ),
      };
    };
    const total = own.reduce((sum, f) => sum + f.cents, 0);
    expect(await check({ header: RECEIPTS.header, rows: [...RECEIPTS.rows, transfer] })).toEqual({
      summaries: 0,
      totalCents: total,
      fields: {
        second_source_cents: null,
        second_source_url: null,
        totals_agreement: 'no_second_source',
      },
    });
    // Dated outside the window, the transfer still sits in line 1 of a filing ending in it.
    const early = { ...transfer, RCPT_DATE: `1/1/${String(PERIOD.cycle - 3)} 12:00:00 AM` };
    expect(
      (await check({ header: RECEIPTS.header, rows: [...RECEIPTS.rows, early] })).summaries,
    ).toBe(0);
    // A transfer of a superseded amendment withholds nothing.
    const latest = LATEST.get(template['FILING_ID'] ?? '') ?? 0;
    if (latest < 1) throw new Error('the filing has no earlier amendment');
    const superseded = { ...transfer, AMEND_ID: String(latest - 1) };
    expect(
      (await check({ header: RECEIPTS.header, rows: [...RECEIPTS.rows, superseded] })).summaries,
    ).toBe(own.length);
  });

  it("a transfer withholds only its own filer's summaries", async () => {
    const withTransfer = periodFilings().find((f) => f.cents > 0);
    if (withTransfer === undefined)
      throw new Error('no fixture filing with receipts in the period');
    const template = RECEIPTS.rows.find(
      (row) => kept(row) && row['FILING_ID'] === withTransfer.filingId,
    );
    if (template === undefined) throw new Error('no kept receipt of the filing');
    const others = periodFilings().filter((f) => f.filerId !== withTransfer.filerId);
    expect(others.length).toBeGreaterThan(0);
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [...RECEIPTS.rows, { ...template, ENTITY_CD: 'COM', CTRIB_NAMF: '', TRAN_TYPE: 'X' }],
    };
    const { summaries: before } = await run();
    const { summaries: after } = await run({ zip: testZip({ receipts }) });
    expect(after).toEqual(before.filter((row) => row.filerId !== withTransfer.filerId));
    expect(new Set(after.map((row) => row.filerId))).toEqual(new Set(others.map((f) => f.filerId)));
  });

  it('the summaries read alone, with no contributions pass, are withheld for a transfer too', async () => {
    const withTransfer = periodFilings().find((f) => f.cents > 0);
    if (withTransfer === undefined)
      throw new Error('no fixture filing with receipts in the period');
    const template = RECEIPTS.rows.find(
      (row) => kept(row) && row['FILING_ID'] === withTransfer.filingId,
    );
    if (template === undefined) throw new Error('no kept receipt of the filing');
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [...RECEIPTS.rows, { ...template, ENTITY_CD: 'COM', CTRIB_NAMF: '', TRAN_TYPE: 'X' }],
    };
    const alone = async (zip: Buffer) => {
      const adapter = makeCaCalaccessAdapter(RECORDED);
      const ctx = context(fakeFetcher(zip));
      return collect(adapter.summaries?.(ctx, window()) ?? NO_ROWS());
    };
    const before = await alone(testZip());
    expect(before.some((row) => row.filerId === withTransfer.filerId)).toBe(true);
    expect(await alone(testZip({ receipts }))).toEqual(
      before.filter((row) => row.filerId !== withTransfer.filerId),
    );
  });

  it('the entire run streams the export once across filers, multiple windows, summaries and spending', async () => {
    const fetcher = fakeFetcher(testZip());
    const adapter = makeCaCalaccessAdapter(RECORDED);
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    const w1 = window();
    const w2: StateWindow = {
      ...w1,
      cycle: PERIOD.cycle - 2,
      from: `${String(PERIOD.cycle - 3)}-01-01`,
      to: `${String(PERIOD.cycle - 2)}-12-31`,
    };
    await collect(adapter.contributions(ctx, w1));
    await collect(adapter.contributions(ctx, w2));
    await collect(adapter.summaries?.(ctx, w1) ?? NO_ROWS());
    await collect(adapter.summaries?.(ctx, w2) ?? NO_ROWS());
    await collect(adapter.expenditures(ctx, w1));
    await collect(adapter.expenditureTotals(ctx, w1));
    expect(fetcher.urls).toEqual([CA_CALACCESS_ZIP]);
    expect(adapter.report().requests).toBe(1);
  });

  it('a missing FROM_DATE on one filing withholds all summaries for that filer in the window', async () => {
    const multiFiler = FIXTURE_FILER_IDS.find(
      (id) => periodFilings().filter((f) => f.filerId === id).length >= 2,
    );
    if (multiFiler === undefined) throw new Error('no fixture filer with two period filings');
    const own = periodFilings().filter((f) => f.filerId === multiFiler);
    const missingFromId = own[0]?.filingId ?? '';
    const covers: Table = {
      header: COVERS.header,
      rows: COVERS.rows.map((row) =>
        row['FILING_ID'] === missingFromId ? { ...row, FROM_DATE: '' } : row,
      ),
    };
    const { summaries } = await run({ zip: testZip({ covers }) });
    expect(summaries.some((s) => s.filerId === multiFiler)).toBe(false);
    // Other filers with valid FROM_DATE keep their summaries.
    expect(summaries.length).toBeGreaterThan(0);
  });

  it('an unreadable receipt row withholds all summaries for that filer in the window', async () => {
    const filing = periodFilings().find((f) => f.cents > 0);
    if (filing === undefined) throw new Error('no fixture filing with receipts');
    const template = RECEIPTS.rows.find((row) => kept(row) && row['FILING_ID'] === filing.filingId);
    if (template === undefined) throw new Error('no kept receipt');
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [...RECEIPTS.rows, { ...template, AMOUNT: 'not-a-number' }],
    };
    const { summaries } = await run({ zip: testZip({ receipts }) });
    expect(summaries.some((s) => s.filerId === filing.filerId)).toBe(false);
    expect(summaries.length).toBeGreaterThan(0);
  });

  it('skips processing when the export is unchanged by conditional request or validator match', async () => {
    const zip = testZip();
    const notModifiedFetcher = fakeFetcher({ kind: 'not_modified', finalUrl: CA_CALACCESS_ZIP });
    const adapterA = makeCaCalaccessAdapter(RECORDED);
    const bucketA = createMemoryBucket();
    await bucketA.putJson(
      bucketKeys.stageMeta('s07-money-state', 'CA'),
      {
        stage: 's07-money-state',
        state: 'CA',
        run_id: 'prior-run',
        started_at: '2026-12-20T00:00:00.000Z',
        finished_at: '2026-12-20T00:05:00.000Z',
        git_sha: null,
        files: [],
        checks: [],
        datasets: {
          [CA_DATASET_ID]: {
            edition: '2026-12-20',
            downloaded_on: '2026-12-20',
            source_url: CA_CALACCESS_ZIP,
          },
        },
      },
      StageMetaSchema,
    );
    const ctxA = fixtureContext({ bucket: bucketA, fetcher: notModifiedFetcher, now: NOW });
    expect(await adapterA.changed(ctxA)).toBe(false);

    // Matching Last-Modified and Content-Length also reports unchanged without reading zip entries.
    const sameFetcher = fakeFetcher(zip);
    const adapterB = makeCaCalaccessAdapter({
      ...RECORDED,
      previous: { lastModified: LAST_MODIFIED, contentLength: zip.length },
    });
    const ctxB = context(sameFetcher);
    expect(await adapterB.changed(ctxB)).toBe(false);
    expect(await collect(adapterB.filers(ctxB))).toEqual([]);
    expect(sameFetcher.urls).toHaveLength(1);
  });
});

describe('the ca-calaccess header checks and the source', () => {
  it('a selected column missing from the header fails with CaFieldsChanged', async () => {
    const drop = (table: Table, column: string): Table => ({
      header: table.header.filter((c) => c !== column),
      rows: table.rows,
    });
    await expect(
      run({ zip: testZip({ covers: drop(COVERS, 'OFFICE_CD') }) }),
    ).rejects.toMatchObject({
      name: 'CaFieldsChanged',
      datasetId: CA_DATASET_ID,
      column: 'OFFICE_CD',
    });
    await expect(run({ zip: testZip({ receipts: drop(RECEIPTS, 'AMOUNT') }) })).rejects.toThrow(
      CaFieldsChanged,
    );
    await expect(
      run({ zip: testZip({ summaries: drop(SUMMARIES, 'AMOUNT_A') }) }),
    ).rejects.toMatchObject({ column: 'AMOUNT_A' });
  });

  it("a column read that the register's recorded header lacks fails before any request", async () => {
    const fetcher = fakeFetcher(testZip());
    const adapter = makeCaCalaccessAdapter(
      recorded(RECEIPTS.header.filter((column) => column !== 'RCPT_DATE')),
    );
    const ctx = context(fetcher);
    await expect(collect(adapter.filers(ctx))).rejects.toMatchObject({
      column: 'RCPT_DATE',
    });
    expect(fetcher.urls).toHaveLength(0);
  });

  it('the members are read in whatever order the zip holds them', async () => {
    const forward = await run();
    const reversed = await run({ zip: testZip({ reversed: true }) });
    expect(reversed.rows).toEqual(forward.rows);
    expect(reversed.summaries).toEqual(forward.summaries);
    expect(reversed.filers).toEqual(forward.filers);
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeCaCalaccessAdapter(RECORDED);
    const ctx = context(fakeFetcher(testZip()));
    await expect(
      collect(adapter.contributions(ctx, { ...window(), rule: 'latest_campaign' })),
    ).rejects.toThrow(CaCalaccessError);
  });

  it('a challenge or a robots refusal throws CaSourceRefused and yields no row', async () => {
    for (const answer of [
      { kind: 'challenge', status: 403 } as const,
      { kind: 'disallowed', reason: 'blocked_host' } as const,
    ]) {
      const adapter = makeCaCalaccessAdapter(RECORDED);
      const ctx = context(fakeFetcher(answer));
      await expect(collect(adapter.filers(ctx))).rejects.toThrow(CaSourceRefused);
    }
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const fetcher = fakeFetcher(testZip());
    const bucket = createMemoryBucket();
    const adapter = makeCaCalaccessAdapter(RECORDED);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    await collect(adapter.summaries?.(ctx, window()) ?? NO_ROWS());
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    expect(adapter.report().datasets).toEqual({
      [CA_DATASET_ID]: {
        edition: '2026-12-20',
        downloaded_on: TODAY,
        source_url: CA_CALACCESS_ZIP,
      },
    });
  });
});

describe('the ca-calaccess join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(rows, caCalaccessProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'CA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:CA:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [named.organisationName ?? ''],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const links: UsedLink[] = [
      {
        personKey: 'openstates:fixture-1',
        filerId: named.filerId,
        cycle: PERIOD.cycle,
        method: 'state_rule',
        reviewedOn: '2026-12-01',
        committeeName: 'Fixture Campaign',
      },
    ];
    expect(caCalaccessProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'CA',
      scopeEntry: testScope,
      profile: caCalaccessProfile,
      links,
      windows: [window([named.filerId])],
      rows: classified.rows,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    expect(built.receipts.length).toBeGreaterThan(0);
    for (const receipt of built.receipts) {
      expect(receipt.source_url).toBe(testScope.state_site_url);
      expect(hostAllowed(receipt.source_url, testScope.official_hosts)).toBe(true);
    }
  });

  it('an unreviewed spelling is never named', async () => {
    const { rows } = await run();
    const classified = classify(rows, caCalaccessProfile).rows;
    const named = classified.filter((row) => row.organisationName !== null);
    const families = new Map<string, Set<string>>();
    for (const row of named) {
      const family = spellingFamily(row.organisationName ?? '');
      families.set(
        family,
        (families.get(family) ?? new Set()).add(spellingKey(row.organisationName ?? '')),
      );
    }
    const pair = [...families.values()].find((spellings) => spellings.size >= 2);
    if (pair === undefined)
      throw new Error('the receipts hold no organisation under two spellings');
    const [reviewed, omitted] = [...pair].sort();
    const donors = donorIndex({
      state: 'CA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:CA:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [reviewed ?? ''],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const filerIds = [...new Set(classified.map((row) => row.filerId))].sort();
    const links: UsedLink[] = filerIds.map((filerId, i) => ({
      personKey: `openstates:fixture-${String(i + 1)}`,
      filerId,
      cycle: PERIOD.cycle,
      method: 'state_rule',
      reviewedOn: '2026-12-01',
      committeeName: 'Fixture Campaign',
    }));
    const built = buildStateReceipts({
      state: 'CA',
      scopeEntry: testScope,
      profile: caCalaccessProfile,
      links,
      windows: [window(filerIds)],
      rows: classified,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    const entities = new Set(donors.values());
    expect(built.receipts.some((receipt) => receipt.channel === 'state_direct')).toBe(true);
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(omitted);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filers } = await run();
    const filer = soleHolder(filers);
    const family = filerNameVariants(filer.candidateName, 'last_first')[0]?.last ?? null;
    const chamber = caCalaccessProfile.chamberOf(filer.officeText);
    if (chamber === null) throw new Error('not a chamber');
    const someone = person({
      firstName: 'Fixture',
      lastName: family,
      chamber,
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: caCalaccessProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    expect(proposals).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          personKey: someone.personKey,
          filerId: filer.filerId,
          cycle,
          tier: 'chamber_district_family',
          outcome: 'given_name_disagrees',
        }),
      ),
    );
    const used = usedLinks({
      state: caCalaccessEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.length).toBe(CYCLES_SINCE_2018.length);
  });
});

describe('the ca-calaccess entry and the saved files', () => {
  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(caCalaccessEntry.id).toBe('ca-calaccess');
    expect(caCalaccessEntry.state).toBe('CA');
    expect(caCalaccessEntry.profile).toBe(caCalaccessProfile);
    expect(caCalaccessProfile.duplicateRule).toBe('superseded_original');
    expect(caCalaccessProfile.termYears).toBeNull();
    expect(caCalaccessProfile.datasets).toEqual([CA_DATASET_ID]);
    expect('summaries' in caCalaccessEntry.create(unclassifiedStateClassifier())).toBe(true);
  });

  it('every saved file has a sidecar of the six allowed keys, the tables a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(files.filter((name) => name.startsWith('zz-'))).toEqual([]);
    const allowed = new Set([
      'url',
      'fetchedAt',
      'sha256',
      'contentType',
      'originalSha256',
      'transformations',
    ]);
    for (const name of files) {
      const raw = JSON.parse(readFileSync(fixtureFile(`${name}.meta.json`), 'utf8')) as Record<
        string,
        unknown
      >;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(fixtureFile(name));
      expect(meta.url).toBe(CA_CALACCESS_ZIP);
      if (
        name === 'CVR_CAMPAIGN_DISCLOSURE_CD.TSV' ||
        name === 'RCPT_CD.TSV' ||
        name === 'EXPN_CD.TSV' ||
        name === 'statewide-CVR_CAMPAIGN_DISCLOSURE_CD.TSV' ||
        name === 'statewide-RCPT_CD.TSV'
      ) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      }
    }
  });
});

describe('the ca-calaccess contributor classifier', () => {
  const template = RECEIPTS.rows.find((row) => row['ENTITY_CD'] === 'IND' && kept(row));
  if (template === undefined) throw new Error("the receipts hold no individual's row");
  const filerId = filerOfFiling(template['FILING_ID'] ?? '');

  function individual(n: number, employer: string): Row {
    return {
      ...template,
      CTRIB_NAMF: 'Fixture',
      CTRIB_NAML: `Person ${String(n)}`,
      CTRIB_ZIP4: '00000',
      CTRIB_EMP: employer,
      CTRIB_OCC: 'FIXTURE OCCUPATION MARKER 1',
      AMOUNT: '100.00',
    };
  }

  it('employer and occupation reach the classifier and not the row', async () => {
    const receipts: Table = {
      header: RECEIPTS.header,
      rows: [1, 2, 3, 4, 5, 6, 7].map((n) =>
        individual(n, n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2'),
      ),
    };
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows, report } = await run({
      zip: testZip({ receipts }),
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    const text = JSON.stringify(rows);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Person 1']) {
      expect(text).not.toContain(marker);
    }
    expect(rows.map((row) => [row.industryKey, row.amountCents, row.contributorsCapped])).toEqual([
      [null, 10_000, 1],
      ['naics-54', 60_000, 5],
    ]);
    expect(report.categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('without the employer and occupation in the recorded header neither is read', async () => {
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows } = await run({
      zip: testZip({
        receipts: { header: RECEIPTS.header, rows: [individual(1, 'FIXTURE EMPLOYER MARKER 1')] },
      }),
      filerIds: [filerId],
      deps: {
        ...recorded(RECEIPTS.header.filter((c) => c !== 'CTRIB_EMP' && c !== 'CTRIB_OCC')),
        classifier,
      },
    });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(rows.map((row) => row.industryKey)).toEqual([null]);
  });
});

describe('the ca-calaccess expenditures', () => {
  /** The summary table with the fixture filings' payments lines. */
  const WITH_PAYMENTS: Table = {
    header: SUMMARIES.header,
    rows: [...SUMMARIES.rows, ...PAYMENTS.rows],
  };
  const SPEND_LATEST = latestAmends([COVERS, EXPENSES, PAYMENTS]);

  /** The Schedule E rows the adapter keeps: no memo, the filing's latest amendment, in the period. */
  function keptExpense(row: Row): boolean {
    const date = parseCaDate(row['EXPN_DATE'] ?? '');
    return (
      row['FORM_TYPE'] === 'E' &&
      (row['MEMO_CODE'] ?? '') === '' &&
      amendOf(row) === SPEND_LATEST.get(row['FILING_ID'] ?? '') &&
      date !== null &&
      date >= PERIOD.from &&
      date <= PERIOD.to
    );
  }

  const SPEND_FILERS = [
    ...new Set(EXPENSES.rows.map((row) => filerOfFiling(row['FILING_ID'] ?? ''))),
  ].sort();

  async function spend(
    opts: { expenses?: Table; summaries?: Table; contributions?: boolean } = {},
  ) {
    const fetcher = fakeFetcher(
      testZip({
        summaries: opts.summaries ?? WITH_PAYMENTS,
        ...(opts.expenses === undefined ? {} : { expenses: opts.expenses }),
      }),
    );
    const adapter = makeCaCalaccessAdapter(RECORDED);
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    const w = window(SPEND_FILERS);
    if (opts.contributions !== false) await collect(adapter.contributions(ctx, w));
    const before = fetcher.urls.length;
    const rows = await collect(adapter.expenditures(ctx, w));
    const totals = await collect(adapter.expenditureTotals(ctx, w));
    return { adapter, fetcher, bucket, rows, totals, before, report: adapter.report() };
  }

  function lines(read: Pick<Awaited<ReturnType<typeof spend>>, 'rows' | 'totals'>) {
    return buildStateSpendingLines({
      scope: 'CA',
      profile: caCalaccessProfile,
      stateSiteUrl: testScope.state_site_url,
      reads: [{ window: window(SPEND_FILERS), rows: read.rows, totals: read.totals }],
      purposeMap: NO_PURPOSE_MAP,
      now: NOW.toISOString(),
    });
  }

  /** A kept Schedule E row of the fixture with the given cells. */
  function expenseLike(cells: Readonly<Record<string, string>>): Row {
    const template = EXPENSES.rows.find(keptExpense);
    if (template === undefined) throw new Error('no kept Schedule E row');
    return { ...template, ...cells };
  }

  it("the expenditure read selects no payee city or state, and no agent's, treasurer's or candidate's column", () => {
    for (const column of ['PAYEE_CITY', 'PAYEE_ST', 'AGENT_NAML', 'TRES_NAML', 'CAND_NAML']) {
      expect(CA_EXPENSE_COLUMNS).not.toContain(column);
    }
    for (const column of CA_EXPENSE_COLUMNS) {
      expect(EXPENSES.header).toContain(column);
    }
  });

  it("each filing's Schedule E payments at its latest amendment are read in the contributions stream; other schedules and earlier amendments are counted", async () => {
    const expected = EXPENSES.rows.filter(keptExpense);
    expect(expected.length).toBeGreaterThan(0);
    const read = await spend();
    expect(read.fetcher.urls.length).toBe(read.before);
    expect(read.fetcher.fetchCalls).toBe(0);
    expect(read.bucket.keys()).toEqual([]);
    expect(
      read.rows.map((row) => [row.reportId, row.date, row.amountCents, row.purposeCode]),
    ).toEqual(
      expected.map((row) => [
        row['FILING_ID'] ?? '',
        parseCaDate(row['EXPN_DATE'] ?? ''),
        centsOf(row),
        (row['EXPN_CODE'] ?? '') === '' ? null : row['EXPN_CODE'],
      ]),
    );
    const reasons = new Map(read.report.rowsDropped.map((entry) => [entry.reason, entry.count]));
    expect(reasons.get('expense_schedule_other')).toBe(
      EXPENSES.rows.filter(
        (row) =>
          row['FORM_TYPE'] !== 'E' && amendOf(row) === SPEND_LATEST.get(row['FILING_ID'] ?? ''),
      ).length,
    );
    expect(reasons.get('expense_superseded')).toBe(
      EXPENSES.rows.filter((row) => amendOf(row) < (SPEND_LATEST.get(row['FILING_ID'] ?? '') ?? 0))
        .length,
    );
    const alone = await spend({ contributions: false });
    expect(alone.fetcher.urls).toEqual([CA_CALACCESS_ZIP]);
    expect(alone.rows).toEqual(read.rows);
    expect(alone.totals).toEqual(read.totals);
  });

  it('Form 460 codes map to purposes by code only, and a code Schedule E does not list is not_categorised and counted', async () => {
    expect(CA_PURPOSE_CLASSES['CTB']).toBe('contributions');
    expect(CA_PURPOSE_CLASSES['TSF']).toBe('transfers');
    expect(CA_PURPOSE_CLASSES['CNS']).toBe('not_categorised');
    expect(Object.hasOwn(CA_PURPOSE_CLASSES, 'MON')).toBe(false);
    const read = await spend();
    const built = lines(read);
    const filed = new Set(
      read.rows
        .map((row) => CA_PURPOSE_CLASSES[row.purposeCode ?? ''])
        .filter((purpose) => purpose !== undefined && purpose !== 'not_categorised'),
    );
    expect(
      new Set(
        built.lines.filter((line) => line.basis === 'filed_code').map((line) => line.purpose),
      ),
    ).toEqual(filed);
    const unknown = lines({
      rows: [{ ...(read.rows[0] ?? expect.fail('no row')), purposeCode: 'MON' }],
      totals: [],
    });
    expect(unknown.lines.map((line) => [line.purpose, line.basis])).toEqual([
      ['not_categorised', 'none'],
    ]);
    expect(unknown.report.rows.unknown_code).toBe(1);
  });

  it("an organisation payee is named by its filed entity code; an individual, or an organisation's code with a first name, never", async () => {
    expect(CA_PAYEE_ENTITY_CLASSES['OTH']).toBe('organisation');
    expect(CA_PAYEE_ENTITY_CLASSES['IND']).toBe('individual');
    const read = await spend({
      expenses: {
        header: EXPENSES.header,
        rows: [
          ...EXPENSES.rows,
          expenseLike({ ENTITY_CD: 'OTH', PAYEE_NAMF: 'Fixture', PAYEE_NAML: 'Person' }),
        ],
      },
    });
    const built = lines(read);
    expect(built.payees.length).toBeGreaterThan(0);
    for (const payee of built.payees) {
      expect(payee.payee_name.startsWith('Fixture Organisation')).toBe(true);
      expect(['COM', 'OTH', 'PTY', 'RCP', 'SCC']).toContain(payee.payee_entity);
    }
    expect(JSON.stringify(built)).not.toContain('Person');
    expect(JSON.stringify(built)).not.toContain('Testville');
  });

  it('Form 460 line 6 is the second source: the fixture lines agree, and a line below the itemised sum conflicts', async () => {
    const read = await spend();
    expect(read.totals.map((total) => total.reportId).sort()).toEqual(
      [...new Set(EXPENSES.rows.filter(keptExpense).map((row) => row['FILING_ID'] ?? ''))].sort(),
    );
    for (const total of read.totals) {
      const line = PAYMENTS.rows.find(
        (row) =>
          row['FILING_ID'] === total.reportId &&
          row['FORM_TYPE'] === 'F460' &&
          row['LINE_ITEM'] === '6' &&
          amendOf(row) === SPEND_LATEST.get(total.reportId),
      );
      expect(total.totalCents).toBe(centsOf(line ?? {}, 'AMOUNT_A'));
    }
    const built = lines(read);
    expect(new Set(built.lines.map((line) => line.totals_agreement))).toEqual(new Set(['agrees']));
    const low: Table = {
      header: WITH_PAYMENTS.header,
      rows: WITH_PAYMENTS.rows.map((row) =>
        row['FORM_TYPE'] === 'F460' && row['LINE_ITEM'] === '6' ? { ...row, AMOUNT_A: '1' } : row,
      ),
    };
    const conflicted = lines(await spend({ summaries: low }));
    expect(new Set(conflicted.lines.map((line) => line.totals_agreement))).toEqual(
      new Set(['conflict']),
    );
    expect(conflicted.queue.map((item) => item.filerId)).toEqual(SPEND_FILERS);
  });

  it('a filing whose rows were read and that has no payments line offers no second source', async () => {
    const read = await spend({ summaries: SUMMARIES });
    expect(read.totals.length).toBeGreaterThan(0);
    expect(read.totals.every((total) => Number.isNaN(total.totalCents))).toBe(true);
    for (const line of lines(read).lines) {
      expect(line.totals_agreement).toBe('no_second_source');
    }
  });

  it("a payment filed without a date is dated by its statement's period end; a memo entry is dropped; an unreadable amount is yielded unreadable", async () => {
    const template = expenseLike({});
    const filing = coverOf(template['FILING_ID'] ?? '');
    const thru = parseCaDate(filing?.['THRU_DATE'] ?? '');
    const read = await spend({
      expenses: {
        header: EXPENSES.header,
        rows: [
          expenseLike({ EXPN_DATE: '', AMOUNT: '10' }),
          expenseLike({ MEMO_CODE: 'X', AMOUNT: '20' }),
          expenseLike({ AMOUNT: 'N/A' }),
        ],
      },
    });
    expect(
      read.rows.map((row) => [row.date, Number.isNaN(row.amountCents) ? null : row.amountCents]),
    ).toEqual([
      [thru, 1_000],
      [parseCaDate(template['EXPN_DATE'] ?? ''), null],
    ]);
    expect(read.report.rowsDropped).toContainEqual({ reason: 'expense_memo', count: 1 });
    const built = lines(read);
    expect(built.report.rows.unreadable).toBe(1);
    for (const line of built.lines) {
      expect(line.totals_agreement).toBe('no_second_source');
    }
  });

  it('an expenditure column missing from the header fails with CaFieldsChanged', async () => {
    const header = EXPENSES.header.filter((column) => column !== 'EXPN_CODE');
    await expect(spend({ expenses: { header, rows: EXPENSES.rows } })).rejects.toMatchObject({
      name: 'CaFieldsChanged',
      column: 'EXPN_CODE',
    });
  });
});
