// The Iowa adapter (`ia-ecdb`, PIPE-money-state) on the cut, redacted copies of the Board's
// contributions and committees exports from the state's data hub, under __fixtures__/ia: the
// filers from the committees file, the contributor forms the filings record, the dropped
// transaction types, the header checks, the form session's exports, the join tiers and the
// receipt links. No case fetches: a fake form session serves each export as a zip built in memory
// from the saved files.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { parse as parseCsv } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { ROW_FLOOR_CENTS } from '@citizenrun/shared/funding';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema, loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { FormExportError } from '../../lib/fetch/form-export.ts';
import type { FormSession, FormStep } from '../../lib/fetch/form-export.ts';
import type { FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  IA_CHAMBER_TYPES,
  IA_CLASS,
  IA_COMMITTEES_DATASET_ID,
  IA_COMMITTEES_PAGE,
  IA_COMMITTEE_COLUMNS,
  IA_CONTRIBUTIONS_PAGE,
  IA_CONTRIBUTION_COLUMNS,
  IA_DATASET_ID,
  IA_DOWNLOAD_STEPS,
  IA_EXPORT_SELECTOR,
  IA_PARTY_COMMITTEE_TYPES,
  IA_STATEWIDE_TYPES,
  IaEcdbError,
  IaFieldsChanged,
  IaSourceNotCleared,
  IaSourceRefused,
  cleanAmount,
  iaEcdbEntry,
  iaEcdbProfile,
  makeIaEcdbAdapter,
  parseIaDate,
} from '../../sources/states/ia-ecdb.ts';
import type { IaAdapterDeps } from '../../sources/states/ia-ecdb.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { loadStateReportDates } from './due.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, personTotals, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { totalsCheckFields } from './scope.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'IA',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'ia');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const TODAY = '2026-12-21';
const NO_PAIRS: ReadonlySet<string> = new Set();
/** A seat held reads every two-year period since 2018 (D-1024). */
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];

/** `<dir>/<name>`; throws naming the file when it does not exist. */
function fixtureFile(name: string): string {
  const path = join(FIXTURE_DIR, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name}`);
  }
  return path;
}

type Row = Record<string, string>;
type Table = { header: string[]; rows: Row[] };

/** A saved CSV, read as the adapter reads it. */
function csvTable(bytes: Buffer): Table {
  const records: string[][] = parseCsv(bytes, { bom: true, relax_quotes: true });
  const [head = [], ...rest] = records;
  const header = head.map((column) => column.trim());
  return {
    header,
    rows: rest.map((cells) =>
      Object.fromEntries(header.map((column, i) => [column, (cells[i] ?? '').trim()])),
    ),
  };
}

function csvField(value: string): string {
  return /[",\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value;
}

function encodeCsv(table: Table): Buffer {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return Buffer.from(`${lines.map((cells) => cells.map(csvField).join(',')).join('\n')}\n`);
}

// ---------------------------------------------------------------------------------------------
// Stored-method zips, as the data hub serves its exports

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

/** The contributions export: the rows split over two numbered files, each with the header, and a readme. */
function contributionsZip(table: Table): Buffer {
  const half = Math.ceil(table.rows.length / 2);
  return storedZip([
    {
      name: 'iowa_campaign_contributions_received_917_rows_part_0002.csv',
      bytes: encodeCsv({ header: table.header, rows: table.rows.slice(half) }),
    },
    { name: 'readme.txt', bytes: Buffer.from('fixture\n') },
    {
      name: 'iowa_campaign_contributions_received_917_rows_part_0001.csv',
      bytes: encodeCsv({ header: table.header, rows: table.rows.slice(0, half) }),
    },
  ]);
}

function committeesZip(table: Table): Buffer {
  return storedZip([
    {
      name: 'registered_political_candidates_committees_and_entities_in_iowa_704_rows.csv',
      bytes: encodeCsv(table),
    },
  ]);
}

const CONTRIBUTIONS = csvTable(readFileSync(fixtureFile('contributions.csv')));
const COMMITTEES = csvTable(readFileSync(fixtureFile('committees.csv')));

/** The period the capture cut to: the last complete two-year period before its own. */
function capturePeriod(): { from: string; to: string; cycle: number } {
  const { fetchedAt } = JSON.parse(
    readFileSync(fixtureFile('contributions.csv.meta.json'), 'utf8'),
  ) as { fetchedAt: string };
  const year = Number.parseInt(fetchedAt.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

const PERIOD = capturePeriod();

function dateOf(row: Row): string | null {
  return parseIaDate(row['contribution_received_date'] ?? '');
}

function inPeriod(row: Row): boolean {
  const date = dateOf(row);
  return date !== null && date >= PERIOD.from && date <= PERIOD.to;
}

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['amount'] ?? ''));
}

/** The rows the adapter keeps: contributions and in-kind contributions in the period. */
function kept(row: Row): boolean {
  return ['CON', 'INK'].includes(row['transaction_type'] ?? '') && inPeriod(row);
}

const PARTY_CODES = new Set(
  COMMITTEES.rows
    .filter((row) => IA_PARTY_COMMITTEE_TYPES.includes(row['committee_type'] ?? ''))
    .map((row) => row['committee_number'] ?? ''),
);

/** The contributor form a row records, decided here from the columns it fills. */
function formOf(row: Row): string {
  const person = (row['first_nm'] ?? '') !== '' || (row['last_nm'] ?? '') !== '';
  const organisation = (row['organization_nm'] ?? '') !== '';
  const committee = row['contr_committee_cd'] ?? '';
  if (committee !== '' && !person) {
    return PARTY_CODES.has(committee) ? 'PARTY_COMMITTEE' : 'COMMITTEE';
  }
  if (organisation && !person && committee === '') return 'ORGANIZATION';
  if (person && !organisation && committee === '') return 'INDIVIDUAL';
  return 'UNCLASSIFIED';
}

const CHAMBER_CODES = COMMITTEES.rows
  .filter((row) => Object.hasOwn(IA_CHAMBER_TYPES, row['committee_type'] ?? ''))
  .map((row) => row['committee_number'] ?? '');

const FIXTURE_FILER_IDS = [...new Set(CONTRIBUTIONS.rows.map((row) => row['committee_cd'] ?? ''))]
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

function rowOf(predicate: (row: Row) => boolean, what: string): Row {
  const row = CONTRIBUTIONS.rows.find(predicate);
  if (row === undefined) throw new Error(`the fixture holds no ${what}`);
  return row;
}

// ---------------------------------------------------------------------------------------------
// The fake form session, fetcher and context

type ExportCall = {
  readonly pageUrl: string;
  readonly state: string;
  readonly steps: readonly FormStep[];
  readonly exportSelector: string;
  readonly maxBytes: number;
};

type Answer = Buffer | FormExportError;

type FakeSession = {
  readonly calls: ExportCall[];
  readonly opened: () => number;
  readonly closed: () => number;
  readonly open: (ctx: RunContext) => Promise<FormSession>;
};

function fakeSession(answers: { committees?: Answer; contributions?: Answer } = {}): FakeSession {
  const calls: ExportCall[] = [];
  let opened = 0;
  let closed = 0;
  const session: FormSession = {
    exportAfterForm(opts) {
      calls.push({
        pageUrl: opts.pageUrl,
        state: opts.state,
        steps: opts.steps,
        exportSelector: opts.exportSelector,
        maxBytes: opts.maxBytes,
      });
      const answer =
        opts.pageUrl === IA_COMMITTEES_PAGE
          ? (answers.committees ?? committeesZip(COMMITTEES))
          : opts.pageUrl === IA_CONTRIBUTIONS_PAGE
            ? (answers.contributions ?? contributionsZip(CONTRIBUTIONS))
            : new FormExportError('http_status', 404);
      if (answer instanceof FormExportError) {
        return Promise.reject(answer);
      }
      return Promise.resolve({
        bytes: new Uint8Array(answer),
        finalUrl: 'https://fixture.example/download',
      });
    },
    readDocument() {
      return Promise.reject(new Error('the adapter read a document'));
    },
    requestLog() {
      return [
        { host: 'data.iowa.gov', path: '/catalog/dataset/704', at: 0 },
        { host: 'data.iowa.gov', path: '/catalog/dataset/917', at: 2_000 },
      ];
    },
    close() {
      closed += 1;
      return Promise.resolve();
    },
  };
  return {
    calls,
    opened: () => opened,
    closed: () => closed,
    open: () => {
      opened += 1;
      return Promise.resolve(session);
    },
  };
}

type FakeFetcher = Fetcher & { readonly calls: () => number };

/** A fetcher the adapter must never use: every request is counted and refused. */
function fakeFetcher(): FakeFetcher {
  let calls = 0;
  const refuse = (): Promise<never> => {
    calls += 1;
    return Promise.reject(new Error('the adapter used the fetcher'));
  };
  return {
    calls: () => calls,
    fetch: (): Promise<FetchResult> => refuse(),
    download: (): Promise<FetchResult> => refuse(),
    stream: (): Promise<StreamResult> => refuse(),
  };
}

function context(fetcher: Fetcher = fakeFetcher()): RunContext {
  const log = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
}

/** A fixture `ia-ecdb-cf` or `ia-ecdb-committees` register entry with the recorded field list given. */
function sourceEntry(
  fields: readonly string[] | null,
  extra: Partial<Record<'forbidden' | 'link_only', boolean>> = {},
  id: string = IA_DATASET_ID,
  url: string = id === IA_DATASET_ID ? IA_CONTRIBUTIONS_PAGE : IA_COMMITTEES_PAGE,
): SourceEntry {
  return SourceEntrySchema.parse({
    id,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url,
    terms_url: null,
    terms_read_on: null,
    basis: 'Fixture',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'unknown',
    notes: null,
    ...extra,
    ...(fields === null ? {} : { fields: [...fields] }),
  });
}

function recorded(
  fields: readonly string[] | null = CONTRIBUTIONS.header,
  committeeFields: readonly string[] | null = COMMITTEES.header,
): IaAdapterDeps {
  return {
    sources: () =>
      Promise.resolve([
        sourceEntry(fields),
        sourceEntry(committeeFields, {}, IA_COMMITTEES_DATASET_ID, IA_COMMITTEES_PAGE),
      ]),
  };
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: {
    contributions?: Table;
    committees?: Table;
    filerIds?: readonly string[];
    deps?: IaAdapterDeps;
    session?: FakeSession;
  } = {},
) {
  const session =
    opts.session ??
    fakeSession({
      ...(opts.contributions === undefined
        ? {}
        : { contributions: contributionsZip(opts.contributions) }),
      ...(opts.committees === undefined ? {} : { committees: committeesZip(opts.committees) }),
    });
  const fetcher = fakeFetcher();
  const adapter = makeIaEcdbAdapter({
    ...recorded(),
    ...opts.deps,
    openSession: session.open,
  });
  const ctx = context(fetcher);
  const filers = await collect(adapter.filers(ctx));
  const rows = await collect(adapter.contributions(ctx, window(opts.filerIds)));
  return { adapter, session, fetcher, filers, rows, report: adapter.report() };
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
    officeKey: 'ia-fixture-office',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

const ORGANISATION_TEMPLATE = rowOf(
  (row) => kept(row) && formOf(row) === 'ORGANIZATION',
  "organisation's contribution in the period",
);
const INDIVIDUAL_TEMPLATE = rowOf(
  (row) => kept(row) && formOf(row) === 'INDIVIDUAL',
  "individual's contribution in the period",
);

// ---------------------------------------------------------------------------------------------

describe('the ia-ecdb parsers', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { filers, rows, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf([filers, rows, report])) {
      expect(looksPersonal(text), text).toBe(false);
      for (const fixtureValue of ['123 Fixture St', 'Testville', '00000', '555-0100', 'Person']) {
        expect(text).not.toContain(fixtureValue);
      }
      expect(text).not.toContain('fixture@example.test');
      expect(text).not.toMatch(/^FIXTURE-\d+$/u);
    }
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const individuals = CONTRIBUTIONS.rows.filter(
      (row) => kept(row) && formOf(row) === 'INDIVIDUAL',
    );
    expect(new Set(individuals.map((row) => row['committee_cd'])).size).toBe(2);
    const { rows } = await run();
    const totals = new Map<string, number>();
    for (const row of individuals) {
      const key = `${row['committee_cd'] ?? ''}|INDIVIDUAL`;
      totals.set(key, (totals.get(key) ?? 0) + centsOf(row));
    }
    const out = rows.filter((row) => row.contributorClass === IA_CLASS.individual);
    expect(
      out.map((row) => [
        `${row.filerId}|${row.contributorClass}`,
        row.amountCents,
        row.organisationName,
        row.industryKey,
      ]),
    ).toEqual(
      [...totals]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, cents]) => [key, cents, null, null]),
    );
    expect(JSON.stringify(rows)).not.toContain('Fixture');
  });

  it("every class in the capture's codes file is in the profile, mapped by the filed form only", () => {
    const codes = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as {
      contributions: { classes: Record<string, number> };
    };
    const filed = Object.keys(codes.contributions.classes);
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      expect(Object.hasOwn(iaEcdbProfile.classes, code), code).toBe(true);
    }
    expect(iaEcdbProfile.classes).toEqual({
      INDIVIDUAL: 'individual',
      ORGANIZATION: 'organisation',
      COMMITTEE: 'organisation',
      PARTY_COMMITTEE: 'party_caucus',
      UNCLASSIFIED: 'unclassified',
    });
    for (const row of CONTRIBUTIONS.rows) {
      expect(Object.hasOwn(iaEcdbProfile.classes, formOf(row))).toBe(true);
    }
  });

  it("a report's superseded amendment adds no row", async () => {
    // The file names no report or amendment and lists each report's rows as last filed: every
    // row of the window counts once, nothing is removed, and two equal gifts are two gifts.
    expect(iaEcdbProfile.duplicateRule).toBe('none');
    const { rows, report } = await run();
    const expected = CONTRIBUTIONS.rows.filter(kept).reduce((sum, row) => sum + centsOf(row), 0);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(expected);
    expect(report.duplicatesRemoved).toBe(0);
    const again = await run({
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [ORGANISATION_TEMPLATE, ORGANISATION_TEMPLATE],
      },
      filerIds: [ORGANISATION_TEMPLATE['committee_cd'] ?? ''],
    });
    expect(again.rows.map((row) => row.amountCents)).toEqual([
      centsOf(ORGANISATION_TEMPLATE),
      centsOf(ORGANISATION_TEMPLATE),
    ]);
    expect(again.report.duplicatesRemoved).toBe(0);
  });

  it('loans received and other transaction types are dropped and counted, and rows outside the window add no row', async () => {
    const template = ORGANISATION_TEMPLATE;
    const { rows, report } = await run({
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [
          { ...template, amount: '100' },
          { ...template, amount: '200', transaction_type: 'INK' },
          { ...template, amount: '400', transaction_type: 'LOANREC' },
          { ...template, amount: '800', transaction_type: '52402' },
          {
            ...template,
            amount: '1600',
            contribution_received_date: `${String(PERIOD.cycle - 3)}-01-01`,
          },
          { ...template, amount: '12.345' },
          { ...template, contribution_received_date: '' },
        ],
      },
      filerIds: [template['committee_cd'] ?? ''],
    });
    expect(rows.map((row) => row.amountCents)).toEqual([10_000, 20_000]);
    expect(report.rowsDropped).toEqual([
      { reason: 'loan', count: 1 },
      { reason: 'row_invalid', count: 2 },
      { reason: 'transaction_type_other', count: 1 },
    ]);
  });

  it('the fixture rows of loans received are dropped as loans', async () => {
    const loans = CONTRIBUTIONS.rows.filter(
      (row) => inPeriod(row) && row['transaction_type'] === 'LOANREC',
    );
    const { report } = await run();
    expect(report.rowsDropped.find((entry) => entry.reason === 'loan')?.count ?? 0).toBe(
      loans.length,
    );
  });

  it("a row filling both a person's and an organisation's columns, or neither, counts in one total with no name and no category", async () => {
    const { rows } = await run({
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [
          {
            ...INDIVIDUAL_TEMPLATE,
            organization_nm: 'Fixture Organisation PAC',
            amount: '100',
          },
          {
            ...INDIVIDUAL_TEMPLATE,
            first_nm: '',
            last_nm: '',
            organization_nm: '',
            contr_committee_cd: '',
            amount: '50',
          },
        ],
      },
      filerIds: [INDIVIDUAL_TEMPLATE['committee_cd'] ?? ''],
      deps: { classifier: recordingClassifier() },
    });
    expect(
      rows.map((row) => [
        row.contributorClass,
        row.amountCents,
        row.organisationName,
        row.industryKey,
        row.contributorsCapped,
      ]),
    ).toEqual([['UNCLASSIFIED', 15_000, null, null, null]]);
    const classified = classify(rows, iaEcdbProfile);
    expect(classified.contractBreaches).toBe(0);
    expect(classified.rows.map((row) => row.category)).toEqual(['unclassified']);
  });

  it("a contributing committee registered as a central committee is a party, any other committee's row and an organisation's keep their names", async () => {
    const party = rowOf(
      (row) => kept(row) && formOf(row) === 'PARTY_COMMITTEE',
      "party committee's contribution in the period",
    );
    const committee = rowOf(
      (row) => kept(row) && formOf(row) === 'COMMITTEE',
      "committee's contribution in the period",
    );
    const { rows } = await run();
    const byClass = (code: string): StateContributionRow[] =>
      rows.filter((row) => row.contributorClass === code);
    expect(byClass(IA_CLASS.party).map((row) => row.organisationName)).toContain(
      party['organization_nm'],
    );
    expect(byClass(IA_CLASS.committee).map((row) => row.organisationName)).toContain(
      committee['organization_nm'],
    );
    expect(rows).toContainEqual({
      filerId: ORGANISATION_TEMPLATE['committee_cd'],
      reportId: (dateOf(ORGANISATION_TEMPLATE) ?? '').slice(0, 4),
      date: dateOf(ORGANISATION_TEMPLATE),
      amountCents: centsOf(ORGANISATION_TEMPLATE),
      contributorClass: IA_CLASS.organisation,
      organisationName: ORGANISATION_TEMPLATE['organization_nm'],
      industryKey: null,
      contributorsCapped: null,
    });
    // A party committee known only as a recipient of the contributions file is a party too.
    const unregistered = await run({
      committees: {
        header: COMMITTEES.header,
        rows: COMMITTEES.rows.filter(
          (row) => row['committee_number'] !== party['contr_committee_cd'],
        ),
      },
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [
          party,
          {
            ...party,
            committee_cd: party['contr_committee_cd'] ?? '',
            committee_type: 'County Central Committee',
            contr_committee_cd: '',
          },
        ],
      },
      filerIds: [party['committee_cd'] ?? ''],
    });
    expect(unregistered.rows.map((row) => row.contributorClass)).toEqual([IA_CLASS.party]);
    expect(classify(rows, iaEcdbProfile).unknownClasses).toEqual([]);
  });

  it("the file's amounts and dates are read exactly", () => {
    expect(parseCents(cleanAmount('250'))).toBe(25_000);
    expect(parseCents(cleanAmount('25.5'))).toBe(2_550);
    expect(parseCents(cleanAmount('$1,228.58'))).toBe(122_858);
    expect(parseCents(cleanAmount('-50'))).toBe(-5_000);
    expect(() => parseCents(cleanAmount('12.345'))).toThrow();
    expect(parseIaDate('2024-09-16')).toBe('2024-09-16');
    expect(parseIaDate('2024-09-16 00:00:00')).toBe('2024-09-16');
    expect(parseIaDate('2024-02-30')).toBeNull();
    expect(parseIaDate('9/16/2024')).toBeNull();
    expect(parseIaDate('')).toBeNull();
  });
});

describe('the ia-ecdb filers', () => {
  it('a State House committee maps to the house and a State Senate committee to the senate', () => {
    expect(iaEcdbProfile.chamberOf('State House')).toBe('house');
    expect(iaEcdbProfile.chamberOf('State Senate')).toBe('senate');
    expect(iaEcdbProfile.chamberOf(' State Senate ')).toBe('senate');
    expect(iaEcdbProfile.chamberOf('County Candidate - Supervisor')).toBeNull();
    expect(iaEcdbProfile.chamberOf('Governor')).toBeNull();
    expect(iaEcdbProfile.chamberOf(null)).toBeNull();
  });

  it("a filer takes its candidate, office and district from the committees file's latest registration, and no election year", async () => {
    const { filers } = await run();
    expect(filers.map((filer) => filer.filerId)).toEqual([...new Set(CHAMBER_CODES)].sort());
    for (const filer of filers) {
      const registered = COMMITTEES.rows.filter((row) => row['committee_number'] === filer.filerId);
      const latest = registered.reduce((best, row) =>
        Number(row['election_year'] ?? 0) > Number(best['election_year'] ?? 0) ? row : best,
      );
      expect(filer).toEqual({
        filerId: latest['committee_number'],
        officeText: latest['committee_type'],
        district: latest['district'] === '' ? null : latest['district'],
        candidateName: latest['candidate_name'],
        electionYear: null,
      });
      expect(iaEcdbProfile.chamberOf(filer.officeText)).not.toBeNull();
    }
  });

  it('a committee registered for another office lists no filer, and a chamber recipient the file does not register is a filer named by its committee name with most rows', async () => {
    const other = COMMITTEES.rows.find(
      (row) =>
        !Object.hasOwn(IA_CHAMBER_TYPES, row['committee_type'] ?? '') &&
        !IA_PARTY_COMMITTEE_TYPES.includes(row['committee_type'] ?? ''),
    );
    if (other === undefined) throw new Error('the committees fixture holds no other office');
    const template = INDIVIDUAL_TEMPLATE;
    const { filers } = await run({
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [
          // An older row filing another office's committee as a House committee.
          {
            ...template,
            committee_cd: other['committee_number'] ?? '',
            committee_type: 'State House',
          },
          {
            ...template,
            committee_cd: '99001',
            committee_type: 'State Senate',
            committee_nm: 'Fixture Committee A',
          },
          {
            ...template,
            committee_cd: '99001',
            committee_type: 'State Senate',
            committee_nm: 'Fixture Committee B',
          },
          {
            ...template,
            committee_cd: '99001',
            committee_type: 'State Senate',
            committee_nm: 'Fixture Committee B',
          },
          {
            ...template,
            committee_cd: '99002',
            committee_type: 'County Candidate - Sheriff',
            committee_nm: 'Fixture Committee C',
          },
        ],
      },
    });
    const ids = filers.map((filer) => filer.filerId);
    expect(ids).not.toContain(other['committee_number']);
    expect(ids).not.toContain('99002');
    expect(filers.find((filer) => filer.filerId === '99001')).toEqual({
      filerId: '99001',
      officeText: 'State Senate',
      district: null,
      candidateName: 'Fixture Committee B',
      electionYear: null,
    });
  });
});

describe('the ia-ecdb statewide campaigns', () => {
  /** The captured statewide committee's rows and registration, cut and redacted as the chambers'. */
  const STATEWIDE = csvTable(readFileSync(fixtureFile('statewide-contributions.csv')));
  const STATEWIDE_COMMITTEES = csvTable(readFileSync(fixtureFile('statewide-committees.csv')));
  const statewideIds = [...new Set(STATEWIDE.rows.map((row) => row['committee_cd'] ?? ''))]
    .filter((id) => id !== '')
    .sort();
  const both = {
    contributions: {
      header: CONTRIBUTIONS.header,
      rows: [...CONTRIBUTIONS.rows, ...STATEWIDE.rows],
    },
    committees: {
      header: COMMITTEES.header,
      rows: [...COMMITTEES.rows, ...STATEWIDE_COMMITTEES.rows],
    },
  };
  const namesOf = (filer: StateFiler): { firstName: string | null; lastName: string | null } => {
    const variant = filerNameVariants(filer.candidateName, 'first_last')[0];
    return { firstName: variant?.first ?? null, lastName: variant?.last ?? null };
  };

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    expect(STATEWIDE.header).toEqual(CONTRIBUTIONS.header);
    expect(STATEWIDE_COMMITTEES.header).toEqual(COMMITTEES.header);
    expect(statewideIds).toHaveLength(1);
    // Every statewide committee type the capture counted in both files is mapped, and no other.
    const { committeeTypes, recipientTypes } = JSON.parse(
      readFileSync(fixtureFile('statewide-codes.json'), 'utf8'),
    ) as { committeeTypes: Record<string, number>; recipientTypes: Record<string, number> };
    const mapped = Object.keys(IA_STATEWIDE_TYPES).sort();
    expect(Object.keys(committeeTypes).sort()).toEqual(mapped);
    expect(Object.keys(recipientTypes).sort()).toEqual(mapped);
    // The capture's codes file holds no other statewide office's committee type.
    const { committees } = JSON.parse(readFileSync(fixtureFile('codes.json'), 'utf8')) as {
      committees: { committeeTypes: Record<string, number> };
    };
    const candidateTypes = Object.keys(committees.committeeTypes).filter(
      (type) =>
        !Object.hasOwn(IA_CHAMBER_TYPES, type) &&
        !IA_PARTY_COMMITTEE_TYPES.includes(type) &&
        !/^(City|County|School|Other|Local)\b|PAC$/u.test(type),
    );
    expect(candidateTypes.sort()).toEqual(mapped);
    for (const [type, office] of Object.entries(IA_STATEWIDE_TYPES)) {
      expect(iaEcdbProfile.statewideOfficeOf?.(type)).toBe(office);
      expect(iaEcdbProfile.statewideOfficeOf?.(` ${type} `)).toBe(office);
      expect(iaEcdbProfile.chamberOf(type)).toBeNull();
    }
    for (const type of ['State House', 'State Senate', 'County Candidate - Attorney', 'Iowa PAC']) {
      expect(iaEcdbProfile.statewideOfficeOf?.(type), type).toBeNull();
    }
    expect(iaEcdbProfile.statewideOfficeOf?.(null)).toBeNull();

    const { filers } = await run(both);
    expect(filers.map((filer) => filer.filerId).filter((id) => statewideIds.includes(id))).toEqual(
      statewideIds,
    );
    for (const filer of filers) {
      const statewide = statewideIds.includes(filer.filerId);
      const office = iaEcdbProfile.statewideOfficeOf?.(filer.officeText) ?? null;
      const chamber = iaEcdbProfile.chamberOf(filer.officeText);
      expect(office === null, filer.filerId).toBe(!statewide);
      expect(chamber === null, filer.filerId).toBe(statewide);
      expect(filer.electionYear).toBeNull();
    }
    const registration = STATEWIDE_COMMITTEES.rows[0];
    expect(filers.find((filer) => statewideIds.includes(filer.filerId))).toMatchObject({
      officeText: registration?.['committee_type'],
      candidateName: registration?.['candidate_name'],
    });

    // A statewide recipient the committees file does not register is a filer named by its
    // committee name; a county candidate's is not.
    const template = STATEWIDE.rows[0] ?? {};
    const unregistered = await run({
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [
          ...CONTRIBUTIONS.rows,
          {
            ...template,
            committee_cd: '99011',
            committee_type: 'Treasurer of State',
            committee_nm: 'Fixture Committee D',
          },
          {
            ...template,
            committee_cd: '99012',
            committee_type: 'County Candidate - Treasurer',
            committee_nm: 'Fixture Committee E',
          },
        ],
      },
    });
    const ids = unregistered.filers.map((filer) => filer.filerId);
    expect(ids).not.toContain('99012');
    expect(unregistered.filers.find((filer) => filer.filerId === '99011')).toEqual({
      filerId: '99011',
      officeText: 'Treasurer of State',
      district: null,
      candidateName: 'Fixture Committee D',
      electionYear: null,
    });
  });

  it('a statewide person is linked only through office_full_name or full_name', async () => {
    const { filers } = await run(both);
    const statewideFiler = filers.find((filer) => statewideIds.includes(filer.filerId));
    if (statewideFiler === undefined) throw new Error('no statewide filer');
    const office = iaEcdbProfile.statewideOfficeOf?.(statewideFiler.officeText) ?? null;
    expect(office).not.toBeNull();
    const names = namesOf(statewideFiler);
    const statewide = person({
      ...names,
      personKey: 'wikidata:Q-fixture-ia-statewide',
      chamber: null,
      officeTypeId: office ?? '',
    });
    const propose = (who: StatePerson) =>
      proposeLinks({
        persons: [who],
        filers,
        profile: iaEcdbProfile,
        rule: 'two_year_dated',
        pairs: NO_PAIRS,
        today: TODAY,
      });

    const own = propose(statewide);
    expect(own.noFiler).toEqual([]);
    expect(new Set(own.proposals.map((p) => p.tier))).toEqual(new Set(['office_full_name']));
    expect(new Set(own.proposals.map((p) => p.filerId))).toEqual(new Set([statewideFiler.filerId]));
    expect(new Set(own.proposals.map((p) => p.outcome))).toEqual(new Set(['proposed']));
    expect(own.proposals.map((p) => p.cycle)).toEqual(CYCLES_SINCE_2018);

    // Another statewide office of the same name: the office disagrees, so full_name decides.
    const other = propose({
      ...statewide,
      officeTypeId: office === 'governor' ? 'attorney-general' : 'governor',
    });
    expect(new Set(other.proposals.map((p) => p.tier))).toEqual(new Set(['full_name']));

    // The same office and family name with another given name is never proposed.
    const stranger = propose({ ...statewide, firstName: 'Fixture', name: 'Fixture' });
    expect(stranger.proposals.some((p) => p.outcome === 'proposed')).toBe(false);

    // A legislator of the same name is never tried on office_full_name, nor matched by chamber.
    const legislator = propose(person({ ...names, chamber: 'house', district: 1 }));
    expect(legislator.proposals.some((p) => p.tier === 'office_full_name')).toBe(false);
    expect(legislator.proposals.some((p) => p.tier.startsWith('chamber_'))).toBe(false);
  });

  it("the statewide committee's window yields its rows: organisations named, individuals as totals", async () => {
    const { rows } = await run({ ...both, filerIds: statewideIds });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => statewideIds.includes(row.filerId))).toBe(true);
    const keptRows = STATEWIDE.rows.filter(kept);
    const named = keptRows
      .filter((row) => !['INDIVIDUAL', 'UNCLASSIFIED'].includes(formOf(row)))
      .map((row) => (row['organization_nm'] ?? '').trim().replace(/\s+/gu, ' '))
      .filter((name) => name !== '')
      .sort();
    expect(named.length).toBeGreaterThan(0);
    expect(
      rows
        .map((row) => row.organisationName)
        .filter((name): name is string => name !== null)
        .sort(),
    ).toEqual(named);
    const individuals = keptRows.filter((row) => formOf(row) === 'INDIVIDUAL');
    expect(individuals.length).toBeGreaterThan(0);
    const individualRows = rows.filter((row) => row.contributorClass === IA_CLASS.individual);
    expect(individualRows.every((row) => row.organisationName === null)).toBe(true);
    expect(individualRows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(
      individuals.reduce((sum, row) => sum + centsOf(row), 0),
    );
  });
});

describe('the ia-ecdb totals check', () => {
  it('with no summary file the adapter has no summaries and the run stores no_second_source', async () => {
    const adapter = iaEcdbEntry.create(unclassifiedStateClassifier());
    expect('summaries' in adapter).toBe(false);
    const { rows } = await run();
    const w = window();
    const totals = personTotals(FIXTURE_FILER_IDS, w, classify(rows, iaEcdbProfile).rows);
    expect(totals.totalCents).toBeGreaterThan(0);
    expect(totalsCheckFields(totals.totalCents, null)).toEqual({
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    });
  });
});

describe('the ia-ecdb exports and the source', () => {
  it('the live exports select no individual: each press is the dataset page’s own Download control, once per run', async () => {
    const session = fakeSession();
    const fetcher = fakeFetcher();
    const adapter = makeIaEcdbAdapter({ ...recorded(), openSession: session.open });
    const ctx = context(fetcher);
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    await collect(
      adapter.contributions(ctx, {
        ...window(),
        cycle: PERIOD.cycle - 2,
        from: `${String(PERIOD.cycle - 3)}-01-01`,
        to: `${String(PERIOD.cycle - 2)}-12-31`,
      }),
    );
    expect(session.opened()).toBe(1);
    expect(session.closed()).toBe(1);
    expect(session.calls.map((call) => call.pageUrl)).toEqual([
      IA_COMMITTEES_PAGE,
      IA_CONTRIBUTIONS_PAGE,
    ]);
    for (const call of session.calls) {
      const url = new URL(call.pageUrl);
      expect(url.search).toBe('');
      expect(url.host).toBe('data.iowa.gov');
      expect(call.pageUrl).not.toMatch(/\$select|\$where|first_nm|last_nm/u);
      expect(call.steps).toEqual(IA_DOWNLOAD_STEPS);
      expect(call.exportSelector).toBe(IA_EXPORT_SELECTOR);
      expect(call.state).toBe('IA');
    }
    expect(fetcher.calls()).toBe(0);
    expect(adapter.report().requests).toBe(2);
  });

  it('a selected column missing from the header fails with IaFieldsChanged', async () => {
    for (const column of ['committee_cd', 'amount', 'organization_nm', 'contr_committee_cd']) {
      await expect(
        run({
          contributions: {
            header: CONTRIBUTIONS.header.filter((c) => c !== column),
            rows: CONTRIBUTIONS.rows,
          },
        }),
      ).rejects.toMatchObject({ name: 'IaFieldsChanged', datasetId: IA_DATASET_ID, column });
    }
    for (const column of ['committee_number', 'committee_type', 'candidate_name', 'district']) {
      await expect(
        run({
          committees: {
            header: COMMITTEES.header.filter((c) => c !== column),
            rows: COMMITTEES.rows,
          },
        }),
      ).rejects.toMatchObject({
        name: 'IaFieldsChanged',
        datasetId: IA_COMMITTEES_DATASET_ID,
        column,
      });
    }
    for (const column of IA_CONTRIBUTION_COLUMNS) expect(CONTRIBUTIONS.header).toContain(column);
    for (const column of IA_COMMITTEE_COLUMNS) expect(COMMITTEES.header).toContain(column);
    await expect(
      run({
        session: fakeSession({
          contributions: storedZip([{ name: 'empty.csv', bytes: Buffer.alloc(0) }]),
        }),
      }),
    ).rejects.toMatchObject({
      name: 'IaFieldsChanged',
      datasetId: IA_DATASET_ID,
    });
    await expect(
      run({
        session: fakeSession({
          committees: storedZip([{ name: 'empty.csv', bytes: Buffer.alloc(0) }]),
        }),
      }),
    ).rejects.toMatchObject({
      name: 'IaFieldsChanged',
      datasetId: IA_COMMITTEES_DATASET_ID,
    });
  });

  it('an unrecorded column or absent field list fails closed before opening a session', async () => {
    for (const [deps, datasetId, column] of [
      [recorded(CONTRIBUTIONS.header.filter((c) => c !== 'amount')), IA_DATASET_ID, 'amount'],
      [recorded(null), IA_DATASET_ID, IA_CONTRIBUTION_COLUMNS[0]],
      [
        recorded(
          CONTRIBUTIONS.header,
          COMMITTEES.header.filter((c) => c !== 'committee_number'),
        ),
        IA_COMMITTEES_DATASET_ID,
        'committee_number',
      ],
      [recorded(CONTRIBUTIONS.header, null), IA_COMMITTEES_DATASET_ID, IA_COMMITTEE_COLUMNS[0]],
    ] as const) {
      const session = fakeSession();
      await expect(run({ session, deps })).rejects.toMatchObject({
        name: 'IaFieldsChanged',
        datasetId,
        column,
      });
      expect(session.opened()).toBe(0);
    }
  });

  it('a page whose Download control is gone fails with IaFieldsChanged naming the control', async () => {
    await expect(
      run({
        session: fakeSession({
          contributions: new FormExportError('control_missing', null, IA_EXPORT_SELECTOR),
        }),
      }),
    ).rejects.toMatchObject({ name: 'IaFieldsChanged', column: IA_EXPORT_SELECTOR });
    await expect(
      run({
        session: fakeSession({
          committees: new FormExportError('control_missing', null, IA_EXPORT_SELECTOR),
        }),
      }),
    ).rejects.toBeInstanceOf(IaFieldsChanged);
  });

  it('a challenge or a robots refusal throws IaSourceRefused and yields no row', async () => {
    for (const reason of ['challenge', 'disallowed'] as const) {
      await expect(
        run({ session: fakeSession({ committees: new FormExportError(reason, 403) }) }),
      ).rejects.toBeInstanceOf(IaSourceRefused);
    }
    await expect(
      run({ session: fakeSession({ contributions: new FormExportError('timeout', null) }) }),
    ).rejects.toMatchObject({ name: 'IaExportFailed', reason: 'timeout' });
  });

  it('a register entry that is missing, forbidden or link only opens no session', async () => {
    const okContrib = sourceEntry(CONTRIBUTIONS.header);
    const okCommittees = sourceEntry(
      COMMITTEES.header,
      {},
      IA_COMMITTEES_DATASET_ID,
      IA_COMMITTEES_PAGE,
    );
    for (const entries of [
      [],
      [okContrib],
      [okCommittees],
      [sourceEntry(CONTRIBUTIONS.header, { forbidden: true }), okCommittees],
      [sourceEntry(CONTRIBUTIONS.header, { link_only: true }), okCommittees],
      [
        okContrib,
        sourceEntry(
          COMMITTEES.header,
          { forbidden: true },
          IA_COMMITTEES_DATASET_ID,
          IA_COMMITTEES_PAGE,
        ),
      ],
      [
        okContrib,
        sourceEntry(
          COMMITTEES.header,
          { link_only: true },
          IA_COMMITTEES_DATASET_ID,
          IA_COMMITTEES_PAGE,
        ),
      ],
    ]) {
      const session = fakeSession();
      await expect(
        run({ session, deps: { sources: () => Promise.resolve(entries) } }),
      ).rejects.toBeInstanceOf(IaSourceNotCleared);
      expect(session.opened()).toBe(0);
    }
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeIaEcdbAdapter({ ...recorded(), openSession: fakeSession().open });
    await expect(
      collect(adapter.contributions(context(), { ...window(), rule: 'latest_campaign' })),
    ).rejects.toBeInstanceOf(IaEcdbError);
  });

  it('an export that is one file and not a zip is read the same', async () => {
    const session = fakeSession({
      contributions: encodeCsv(CONTRIBUTIONS),
      committees: encodeCsv(COMMITTEES),
    });
    const plain = await run({ session });
    const zipped = await run();
    expect(plain.rows).toEqual(zipped.rows);
    expect(plain.filers).toEqual(zipped.filers);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const fetcher = fakeFetcher();
    const bucket = createMemoryBucket();
    const adapter = makeIaEcdbAdapter({ ...recorded(), openSession: fakeSession().open });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.calls()).toBe(0);
    expect(adapter.report().datasets).toEqual({
      [IA_DATASET_ID]: { edition: TODAY, downloaded_on: TODAY, source_url: IA_CONTRIBUTIONS_PAGE },
      [IA_COMMITTEES_DATASET_ID]: {
        edition: TODAY,
        downloaded_on: TODAY,
        source_url: IA_COMMITTEES_PAGE,
      },
    });
  });
});

/** The named rows raised to the receipt floor, so one row makes a receipt: these cases test naming and links, not amounts. */
function atFloor(rows: readonly StateContributionRow[]): StateContributionRow[] {
  return rows.map((row) =>
    row.organisationName === null
      ? row
      : { ...row, amountCents: Math.max(row.amountCents, ROW_FLOOR_CENTS) },
  );
}

describe('the ia-ecdb join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run();
    const classified = classify(atFloor(rows), iaEcdbProfile);
    expect(classified.unknownClasses).toEqual([]);
    const named = classified.rows.find((row) => row.organisationName !== null);
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'IA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:IA:fixture-donor-1',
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
    expect(iaEcdbProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'IA',
      scopeEntry: testScope,
      profile: iaEcdbProfile,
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
    const classified = classify(atFloor(rows), iaEcdbProfile).rows;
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
    if (pair === undefined) throw new Error('the rows hold no organisation under two spellings');
    const [reviewed, omitted] = [...pair].sort();
    const donors = donorIndex({
      state: 'IA',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:IA:fixture-donor-1',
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
      state: 'IA',
      scopeEntry: testScope,
      profile: iaEcdbProfile,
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
    const filer = filers.find((f) => f.district !== null);
    if (filer === undefined) throw new Error('no filer with a district');
    const family =
      filerNameVariants(filer.candidateName, iaEcdbProfile.nameFormat)[0]?.last ?? null;
    const chamber = iaEcdbProfile.chamberOf(filer.officeText);
    if (chamber === null || family === null) throw new Error('not a chamber filer');
    const someone = person({
      firstName: 'Fixture',
      lastName: family,
      chamber,
      district: Number(filer.district),
    });
    const { proposals, noFiler } = proposeLinks({
      persons: [someone],
      filers,
      profile: iaEcdbProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(noFiler).toEqual([]);
    // A registration's election year links no single period: the filer is proposed for each
    // two-year period since 2018 of the seat held.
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
      state: iaEcdbEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map<string, StateFiler>(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue.length).toBe(proposals.length);
    expect(CYCLES_SINCE_2018).toContain(PERIOD.cycle);
  });
});

describe('the ia-ecdb entry, the saved files and the report dates', () => {
  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(iaEcdbEntry.id).toBe('ia-ecdb');
    expect(iaEcdbEntry.state).toBe('IA');
    expect(iaEcdbEntry.profile).toBe(iaEcdbProfile);
    expect(iaEcdbProfile.termYears).toBeNull();
    expect(iaEcdbProfile.tiers).toEqual([
      'chamber_district_family',
      'chamber_full_name',
      'full_name',
    ]);
    expect(iaEcdbProfile.datasets).toEqual([IA_DATASET_ID, IA_COMMITTEES_DATASET_ID]);
    expect(iaEcdbProfile.reportUrl('2024', '1234')).toBeNull();
  });

  it('data/sources.yaml records dataset 917 with amount and dataset 704 with committee columns', async () => {
    const sources = await loadSources();
    const contributions = sources.find((entry) => entry.id === IA_DATASET_ID);
    const committees = sources.find((entry) => entry.id === IA_COMMITTEES_DATASET_ID);
    expect(contributions?.url).toBe(IA_CONTRIBUTIONS_PAGE);
    expect(committees?.url).toBe(IA_COMMITTEES_PAGE);
    for (const column of IA_CONTRIBUTION_COLUMNS) {
      expect(contributions?.fields, column).toContain(column);
    }
    for (const column of IA_COMMITTEE_COLUMNS) {
      expect(committees?.fields, column).toContain(column);
    }
  });

  it('every saved file has a sidecar of the six allowed keys, the file a cut and redacted original', async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(files.filter((name) => name.startsWith('zz-'))).toEqual([]);
    expect(files).toEqual([
      'codes.json',
      'committees.csv',
      'contributions.csv',
      'statewide-codes.json',
      'statewide-committees.csv',
      'statewide-contributions.csv',
    ]);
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
      expect(new URL(meta.url).host).toBe('data.iowa.gov');
      if (!name.endsWith('codes.json')) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      }
    }
    const statewide = csvTable(readFileSync(fixtureFile('statewide-contributions.csv')));
    for (const row of [...CONTRIBUTIONS.rows, ...statewide.rows]) {
      expect(['', 'Fixture']).toContain(row['first_nm']);
      expect(['', 'Person']).toContain(row['last_nm']);
      expect(['', '123 Fixture St']).toContain(row['address_line_1']);
      expect(row['address_line_2']).toBe('');
      expect(['', 'Testville']).toContain(row['city']);
      expect(['', '00000']).toContain(row['zip_code']);
      expect(row['check_number'] ?? '').toMatch(/^(|FIXTURE-\d+)$/u);
    }
    const statewideCommittees = csvTable(readFileSync(fixtureFile('statewide-committees.csv')));
    for (const row of [...COMMITTEES.rows, ...statewideCommittees.rows]) {
      for (const column of COMMITTEES.header) {
        if (
          /_(name|address|city_state_zip|phone|email)$/u.test(column) &&
          column !== 'committee_name' &&
          column !== 'candidate_name'
        ) {
          expect([
            '',
            'Fixture Person',
            '123 Fixture St',
            'Testville',
            '555-0100',
            'fixture@example.test',
          ]).toContain(row[column]);
        }
      }
    }
  });

  it("the report dates file parses, ascending, from the Board's page of reports and due dates", () => {
    const file = loadStateReportDates(repoRoot(), ['IA']).get('IA');
    expect(file?.state).toBe('IA');
    expect(new URL(file?.source_url ?? 'https://invalid.example').host).toBe('ethics.iowa.gov');
    const dates = file?.dates.map((entry) => entry.date) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    expect([...dates].sort()).toEqual(dates);
    for (const entry of file?.dates ?? []) {
      expect(entry.quote).toMatch(/^Report [Dd]ue /u);
    }
  });
});

describe('the ia-ecdb contributor classifier', () => {
  const filerId = INDIVIDUAL_TEMPLATE['committee_cd'] ?? '';

  function individual(n: number, zip: string): Row {
    return {
      ...INDIVIDUAL_TEMPLATE,
      first_nm: 'Fixture',
      last_nm: `Person ${String(n)}`,
      zip_code: zip,
      amount: '100',
    };
  }

  it('an individual is classified on no text, and contributorsCapped counts distinct names and ZIP codes up to five', async () => {
    const classifier = recordingClassifier();
    const { rows, report } = await run({
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [1, 2, 3, 4, 5, 6, 6].map((n) => individual(n, '00000')),
      },
      filerIds: [filerId],
      deps: { classifier },
    });
    expect(classifier.texts).toEqual(
      Array.from({ length: 7 }, () => ({ kind: 'individual', employer: null, occupation: null })),
    );
    expect(classifier.hashes()).toBe(7);
    expect(
      rows.map((row) => [
        row.contributorClass,
        row.industryKey,
        row.amountCents,
        row.contributorsCapped,
      ]),
    ).toEqual([[IA_CLASS.individual, null, 70_000, 5]]);
    expect(report.categoryCents).toEqual({ rule: 0, model: 0, none: 70_000 });
    expect(JSON.stringify(rows)).not.toContain('Person');
  });

  it("an organisation's filed name reaches the classifier as an organisation's and its code is the row's proposal", async () => {
    const classifier = recordingClassifier({
      [ORGANISATION_TEMPLATE['organization_nm'] ?? '']: 'naics-52',
    });
    const { rows } = await run({
      contributions: { header: CONTRIBUTIONS.header, rows: [ORGANISATION_TEMPLATE] },
      filerIds: [ORGANISATION_TEMPLATE['committee_cd'] ?? ''],
      deps: { classifier },
    });
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: ORGANISATION_TEMPLATE['organization_nm'], connectedOrg: null },
    ]);
    expect(rows.map((row) => row.industryKey)).toEqual(['naics-52']);
  });

  it('without the ZIP code in the recorded field list no contributor is counted', async () => {
    const classifier = recordingClassifier();
    const { rows } = await run({
      contributions: { header: CONTRIBUTIONS.header, rows: [individual(1, '00000')] },
      filerIds: [filerId],
      deps: { ...recorded(CONTRIBUTIONS.header.filter((c) => c !== 'zip_code')), classifier },
    });
    expect(classifier.hashes()).toBe(0);
    expect(rows.map((row) => row.contributorsCapped)).toEqual([null]);
  });

  it('withholds person-shaped names and personal contact strings in organization_nm without classifying them', async () => {
    const classifier = recordingClassifier({ 'SMITH, JANE': 'naics-52' });
    const { rows } = await run({
      contributions: {
        header: CONTRIBUTIONS.header,
        rows: [
          { ...ORGANISATION_TEMPLATE, organization_nm: 'SMITH, JANE' },
          { ...ORGANISATION_TEMPLATE, organization_nm: '123 Main St' },
        ],
      },
      filerIds: [ORGANISATION_TEMPLATE['committee_cd'] ?? ''],
      deps: { classifier },
    });
    expect(rows.map((row) => [row.organisationName, row.industryKey])).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(classifier.texts).toEqual([]);
  });
});
