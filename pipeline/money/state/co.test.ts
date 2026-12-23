// The Colorado adapter (`co-tracer`, PIPE-money-state) on the cut, redacted copies of the yearly
// contribution files and candidate registration exports the owner saved under __fixtures__/co:
// the filers and their seats, the rows and the amendment rule, the stored editions it reads, the
// header checks, the join tiers and the receipt links. No case fetches: the saves are stored in a
// memory bucket as the owner-saves loader stores them, zipped here with a stored-method writer.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { combineCoTracerParts } from '../../filings/adapters/co-tracer-candidates/adapter.ts';
import { putRawSnapshot } from '../../filings/raw-snapshot.ts';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchResult, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { coTracerFileUrl } from '../../sources/co-tracer-bulk.ts';
import { EditionRecordSchema } from '../../sources/dataset.ts';
import {
  CO_DATASET_ID,
  CO_REGISTRATIONS_SOURCE,
  CO_TRACER_ID,
  CoFieldsChanged,
  CoTracerError,
  cleanAmount,
  coFilersOf,
  coRecords,
  coTracerEntry,
  coTracerProfile,
  contributionTypeOf,
  contributorClassOf,
  makeCoTracerAdapter,
  matchRegistration,
  parseCoDate,
  parseCoRegistrations,
  splitRegistrantName,
} from '../../sources/states/co-tracer.ts';
import type { CoAdapterDeps, CoRegistration } from '../../sources/states/co-tracer.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { stateAdapterFor } from './adapters.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'CO',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'co');
const NOW = new Date('2026-12-20T12:00:00.000Z');
const TODAY = '2026-12-20';
const NO_PAIRS: ReadonlySet<string> = new Set();
/** A seat held reads every two-year period since 2018 (D-1024). */
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const PERIOD = { from: '2023-01-01', to: '2024-12-31', cycle: 2024 } as const;
const YEARS = [2023, 2024] as const;
const SAVED_ON = '2026-12-06';
const REGISTRATIONS_URL = 'https://tracer.sos.colorado.gov/PublicSite/Search.aspx';

function fixtureFile(name: string): string {
  const path = join(FIXTURE_DIR, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name}`);
  }
  return path;
}

type Row = Record<string, string>;
type Table = { header: string[]; rows: Row[] };

function fields(line: string): string[] {
  return line.slice(1, -1).split('","');
}

/** A saved export (every field quoted, joined by `","`), read as the adapter reads it. */
function exportTable(text: string): Table {
  const [head = '', ...rest] = text.split(/\r?\n/u).filter((line) => line !== '');
  const header = fields(head);
  return {
    header,
    rows: rest.map((line) => {
      const cells = fields(line);
      return Object.fromEntries(header.map((column, i) => [column, cells[i] ?? '']));
    }),
  };
}

function exportText(table: Table): string {
  const lines = [table.header, ...table.rows.map((row) => table.header.map((c) => row[c] ?? ''))];
  return lines.map((cells) => `"${cells.join('","')}"\r\n`).join('');
}

const FILES: ReadonlyMap<number, Table> = new Map(
  YEARS.map((year) => [
    year,
    exportTable(readFileSync(fixtureFile(`${String(year)}_ContributionData.csv`), 'utf8')),
  ]),
);
const HEADER = FILES.get(2024)?.header ?? [];
const ALL_ROWS: readonly Row[] = YEARS.flatMap((year) => FILES.get(year)?.rows ?? []);

function centsOf(row: Row): number {
  return parseCents(cleanAmount(row['ContributionAmount'] ?? ''));
}

function dateOf(row: Row): string | null {
  return parseCoDate(row['ContributionDate'] ?? '');
}

function inPeriod(row: Row): boolean {
  const date = dateOf(row);
  return date !== null && date >= PERIOD.from && date <= PERIOD.to;
}

/** The record ids of the reversal pairs: a record marked amended and the linked row reversing it. */
function reversalPairs(rows: readonly Row[]): Set<string> {
  const out = new Set<string>();
  for (const original of rows.filter((row) => row['Amended'] === 'Y')) {
    const reversal = rows.find(
      (row) =>
        row['Amendment'] === 'Y' &&
        row['AmendedRecordID'] === original['RecordID'] &&
        row['ContributionType'] !== 'Returned Contributions' &&
        centsOf(row) === -centsOf(original),
    );
    if (reversal !== undefined) {
      out.add(original['RecordID'] ?? '');
      out.add(reversal['RecordID'] ?? '');
    }
  }
  return out;
}

const SUPERSEDED = reversalPairs(ALL_ROWS);

/** The rows the adapter keeps: itemised contributions in the period, less the reversal pairs. */
function kept(row: Row): boolean {
  return (
    inPeriod(row) &&
    ['Monetary (Itemized)', 'Non-Monetary (Itemized)', 'Non-Monetary (Coordinated)'].includes(
      contributionTypeOf(row['ContributionType'] ?? ''),
    ) &&
    !SUPERSEDED.has(row['RecordID'] ?? '')
  );
}

const FILER_IDS = [...new Set(ALL_ROWS.map((row) => row['CO_ID'] ?? ''))].sort();

function window(filerIds: readonly string[] = FILER_IDS): StateWindow {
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
// The stored saves: a stored-method zip per year, its edition record and the registrations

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

/** Stores a year's file as the owner-saves loader stores an edition: the zip and its record. */
async function storeEdition(bucket: MemoryBucket, year: number, table: Table): Promise<void> {
  const name = `${String(year)}_ContributionData.csv.zip`;
  const zip = storedZip([
    { name: name.replace(/\.zip$/u, ''), bytes: Buffer.from(exportText(table), 'utf8') },
  ]);
  const written = await bucket.putBytes(
    `datasets/${CO_DATASET_ID}/${String(year)}/${name}`,
    zip,
    'application/zip',
  );
  await bucket.putJson(
    `datasets/${CO_DATASET_ID}/${String(year)}/_edition.json`,
    {
      dataset: CO_DATASET_ID,
      edition: String(year),
      downloaded_on: SAVED_ON,
      source_url: coTracerFileUrl(year, 'Contribution'),
      seeded: true,
      files: [
        {
          name,
          url: null,
          sha256: written.sha256,
          bytes: written.bytes,
          etag: null,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
}

const REGISTRATION_FILES = readdirSync(FIXTURE_DIR)
  .filter((name) => /^tracer-candidate-list-\d{4}\.csv$/u.test(name))
  .sort();

/** The saved registration exports combined as `filings seed` stores them. */
function registrationsBody(): Uint8Array {
  return combineCoTracerParts(
    REGISTRATION_FILES.map((name) => ({
      url: `${REGISTRATIONS_URL}#${name}`,
      label: name.slice(-8, -4),
      fetchedAt: '2026-12-08T06:15:15.000Z',
      body: new Uint8Array(readFileSync(fixtureFile(name))),
    })),
  );
}

type Store = {
  editions?: ReadonlyMap<number, Table>;
  registrations?: boolean;
};

async function storedBucket(store: Store = {}): Promise<MemoryBucket> {
  const bucket = createMemoryBucket();
  for (const [year, table] of store.editions ?? FILES) {
    await storeEdition(bucket, year, table);
  }
  if (store.registrations ?? true) {
    await putRawSnapshot(bucket, {
      state: 'CO',
      source: CO_REGISTRATIONS_SOURCE,
      now: new Date('2026-12-08T06:15:15.000Z'),
      ext: 'csv',
      body: registrationsBody(),
      url: REGISTRATIONS_URL,
      status: 200,
      parts: REGISTRATION_FILES.map((name) => `${REGISTRATIONS_URL}#${name}`),
    });
  }
  return bucket;
}

// ---------------------------------------------------------------------------------------------
// The fetcher that must never be called, and the context

type NoFetcher = Fetcher & { readonly calls: () => number };

function noFetcher(): NoFetcher {
  let calls = 0;
  return {
    calls: () => calls,
    fetch(): Promise<FetchResult> {
      calls += 1;
      return Promise.reject(new Error('the adapter called fetch()'));
    },
    download(): Promise<FetchResult> {
      calls += 1;
      return Promise.reject(new Error('the adapter called download()'));
    },
    stream(): Promise<StreamResult> {
      calls += 1;
      return Promise.reject(new Error('the adapter called stream()'));
    },
  };
}

function context(bucket: MemoryBucket, fetcher: Fetcher = noFetcher()): RunContext {
  return fixtureContext({ bucket, fetcher, now: NOW });
}

/** A fixture `co-tracer-contribution` register entry; `files` as given. */
function sourceEntry(files: SourceEntry['files']): SourceEntry {
  return SourceEntrySchema.parse({
    id: CO_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: coTracerFileUrl(2024, 'Contribution'),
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

function recorded(columns: readonly string[] = HEADER): CoAdapterDeps {
  return {
    sources: () =>
      Promise.resolve([
        sourceEntry([{ name: '2024_ContributionData.csv', columns: [...columns] }]),
      ]),
  };
}

const RECORDED = recorded();

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: { store?: Store; filerIds?: readonly string[]; deps?: CoAdapterDeps } = {},
) {
  const bucket = await storedBucket(opts.store);
  const fetcher = noFetcher();
  const adapter = makeCoTracerAdapter(opts.deps ?? RECORDED);
  const ctx = context(bucket, fetcher);
  const filers = await collect(adapter.filers(ctx));
  const rows = await collect(adapter.contributions(ctx, window(opts.filerIds)));
  return { adapter, bucket, fetcher, filers, rows, report: adapter.report() };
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
    officeKey: 'co-fixture-office',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

/** A fixture row of `filerId` turned into a made-up one: fixture names, the given cells. */
function madeUp(filerId: string, cells: Row): Row {
  const template = ALL_ROWS.find(
    (row) => row['CO_ID'] === filerId && row['ContributorType'] === 'Individual' && kept(row),
  );
  if (template === undefined) throw new Error(`no individual's row of ${filerId}`);
  return {
    ...template,
    LastName: 'Person',
    FirstName: 'Fixture',
    Zip: '00000',
    Amended: 'N',
    Amendment: 'N',
    AmendedRecordID: '0',
    ...cells,
  };
}

/** The given rows as the 2024 file, beside a 2023 file of the header alone. */
function only2024(rows: readonly Row[]): Map<number, Table> {
  return new Map([
    [2023, { header: HEADER, rows: [] }],
    [2024, { header: HEADER, rows: [...rows] }],
  ]);
}

/**
 * The saved files with one more row of each organisation's spelling of 2024 for $1,000, so each
 * spelling's group passes the row floor: the names are as filed, the added amounts made up.
 */
function aboveFloor(): Map<number, Table> {
  const table = FILES.get(2024) ?? { header: HEADER, rows: [] };
  const extra = table.rows
    .filter(
      (row) =>
        kept(row) &&
        ['organisation', 'party_caucus'].includes(
          coTracerProfile.classes[row['ContributorType'] ?? ''] ?? '',
        ),
    )
    .map((row, i) => ({
      ...row,
      RecordID: `FIXTURE-${String(800 + i)}`,
      ContributionAmount: '1000',
    }));
  return new Map([...FILES, [2024, { header: table.header, rows: [...table.rows, ...extra] }]]);
}

// ---------------------------------------------------------------------------------------------

describe('the co-tracer rows', () => {
  it('addresses, phones and emails are dropped at parse', async () => {
    const { filers, rows, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    for (const text of stringsOf([filers, rows, report])) {
      expect(looksPersonal(text), text).toBe(false);
      for (const fixtureValue of ['Testville', '00000', '123 Fixture St', 'FIXTURE-']) {
        expect(text).not.toContain(fixtureValue);
      }
    }
    expect(stringsOf(rows).some((text) => text === 'Person' || text === 'Fixture')).toBe(false);
  });

  it("an individual's rows leave the adapter only as one total per filer and class, with no name", async () => {
    const individuals = ALL_ROWS.filter(
      (row) => row['ContributorType'] === 'Individual' && kept(row),
    );
    expect(individuals.length).toBeGreaterThan(0);
    const byFiler = new Map<string, number>();
    for (const row of individuals) {
      const filerId = row['CO_ID'] ?? '';
      byFiler.set(filerId, (byFiler.get(filerId) ?? 0) + centsOf(row));
    }
    const { rows } = await run();
    const totals = rows.filter((row) => row.contributorClass === 'Individual');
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
    const filed = Object.keys(codes['contributorTypes'] ?? {});
    expect(filed.length).toBeGreaterThan(0);
    for (const code of filed) {
      expect(Object.hasOwn(coTracerProfile.classes, code), code).toBe(true);
    }
    expect(coTracerProfile.classes['Individual']).toBe('individual');
    expect(coTracerProfile.classes['Political Party Committee']).toBe('party_caucus');
    expect(coTracerProfile.classes['Candidate']).toBe('self');
    expect(coTracerProfile.classes['']).toBe('unclassified');
  });

  it("a report's superseded amendment adds no row", async () => {
    expect(SUPERSEDED.size).toBeGreaterThan(0);
    const { rows, report } = await run();
    const expected = ALL_ROWS.filter(kept).reduce((sum, row) => sum + centsOf(row), 0);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(expected);
    const superseded = ALL_ROWS.filter(
      (row) => SUPERSEDED.has(row['RecordID'] ?? '') && inPeriod(row),
    );
    expect(report.duplicatesRemoved).toBe(superseded.length);
    expect(report.rowsDropped).toContainEqual({
      reason: 'superseded_amendment',
      count: superseded.length,
    });
  });

  it('an amended record replaces its original', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const original = madeUp(filerId, {
      RecordID: 'FIXTURE-901',
      Amended: 'Y',
      ContributionAmount: '100',
    });
    const reversal = madeUp(filerId, {
      RecordID: 'FIXTURE-902',
      Amended: 'Y',
      Amendment: 'Y',
      AmendedRecordID: 'FIXTURE-901',
      ContributionAmount: '-100',
    });
    const amended = madeUp(filerId, {
      RecordID: 'FIXTURE-903',
      Amendment: 'Y',
      AmendedRecordID: 'FIXTURE-901',
      ContributionAmount: '150',
    });
    const { rows, report } = await run({
      store: { editions: only2024([original, reversal, amended]) },
      filerIds: [filerId],
    });
    expect(rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 15_000],
    ]);
    expect(report.duplicatesRemoved).toBe(2);
  });

  it('a reversal filed in a later year still supersedes the record it reverses', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const original = madeUp(filerId, {
      RecordID: 'FIXTURE-901',
      Amended: 'Y',
      ContributionAmount: '100',
    });
    const reversal = madeUp(filerId, {
      RecordID: 'FIXTURE-902',
      Amendment: 'Y',
      AmendedRecordID: 'FIXTURE-901',
      ContributionAmount: '-100',
      ContributionDate: '2025-02-01 00:00:00',
    });
    const editions = new Map([
      [2023, { header: HEADER, rows: [] }],
      [2024, { header: HEADER, rows: [original] }],
      [2025, { header: HEADER, rows: [reversal] }],
    ]);
    const { rows, report } = await run({ store: { editions }, filerIds: [filerId] });
    expect(rows).toEqual([]);
    expect(report.duplicatesRemoved).toBe(1);
  });

  it('a refund linked to its contribution leaves the contribution as filed and is dropped', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const original = madeUp(filerId, {
      RecordID: 'FIXTURE-901',
      Amended: 'Y',
      ContributionAmount: '250',
    });
    const refund = madeUp(filerId, {
      RecordID: 'FIXTURE-902',
      Amendment: 'Y',
      AmendedRecordID: 'FIXTURE-901',
      ContributionAmount: '-50',
      ContributionType: 'Returned Contributions',
    });
    const { rows, report } = await run({
      store: { editions: only2024([original, refund]) },
      filerIds: [filerId],
    });
    expect(rows.map((row) => row.amountCents)).toEqual([25_000]);
    expect(report.duplicatesRemoved).toBe(0);
    expect(report.rowsDropped).toContainEqual({ reason: 'refund', count: 1 });
  });

  it('rows not itemised, other receipts and rows outside the window add no row and are counted', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const rows = [
      madeUp(filerId, {
        RecordID: 'FIXTURE-901',
        ContributionType: 'Monetary (Non-Itemized)',
        ContributorType: '',
      }),
      madeUp(filerId, { RecordID: 'FIXTURE-902', ContributionType: 'Other Receipts' }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-903',
        ContributionType: 'NSF',
        ContributionAmount: '-10',
      }),
      madeUp(filerId, { RecordID: 'FIXTURE-904', ContributionDate: '2022-12-31 00:00:00' }),
      madeUp(filerId, { RecordID: 'FIXTURE-905', ContributionAmount: '20' }),
    ];
    const result = await run({ store: { editions: only2024(rows) }, filerIds: [filerId] });
    expect(result.rows.map((row) => row.amountCents)).toEqual([2_000]);
    expect(result.report.rowsDropped).toEqual([
      { reason: 'not_itemised', count: 1 },
      { reason: 'other_receipt', count: 1 },
      { reason: 'refund', count: 1 },
    ]);
  });

  it("the candidate's own money, an LLC member's and an unclassified row count in totals with no name", async () => {
    const filerId = FILER_IDS[0] ?? '';
    const rows = [
      madeUp(filerId, {
        RecordID: 'FIXTURE-901',
        ContributorType: 'Candidate',
        ContributionAmount: '500',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-902',
        ContributorType: 'Individual (Member of LLC: FIXTURE ORGANISATION LLC)',
        ContributionType: 'Monetary (Itemized) - LLC Contribution (Total Amount: 450.00)',
        ContributionAmount: '225',
      }),
      madeUp(filerId, { RecordID: 'FIXTURE-903', ContributorType: '', ContributionAmount: '7' }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-904',
        ContributorType: 'Unknown',
        ContributionAmount: '3',
      }),
    ];
    const result = await run({ store: { editions: only2024(rows) }, filerIds: [filerId] });
    expect(
      result.rows.map((row) => [row.contributorClass, row.amountCents, row.organisationName]),
    ).toEqual([
      ['', 700, null],
      ['Candidate', 50_000, null],
      ['Individual (Member of LLC)', 22_500, null],
      ['Unknown', 300, null],
    ]);
    expect(JSON.stringify(result.rows)).not.toContain('FIXTURE ORGANISATION');
    const classified = classify(result.rows, coTracerProfile);
    expect(classified.unknownClasses).toEqual([]);
    expect(classified.rows.map((row) => row.category)).toEqual([
      'unclassified',
      'self',
      'individual',
      'unclassified',
    ]);
  });

  it("an organisation's row keeps its name as filed from the last-name column", async () => {
    const { rows } = await run();
    const organisations = ALL_ROWS.filter(
      (row) => kept(row) && ['Political Committee', 'Other'].includes(row['ContributorType'] ?? ''),
    );
    expect(organisations.length).toBeGreaterThan(0);
    for (const row of organisations) {
      expect(rows).toContainEqual(
        expect.objectContaining({
          filerId: row['CO_ID'],
          organisationName: row['LastName'],
          amountCents: centsOf(row),
          contributorClass: row['ContributorType'],
        }),
      );
    }
  });

  it('a row filed in a later year counts in the window it is dated in', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const late = madeUp(filerId, {
      RecordID: 'FIXTURE-901',
      ContributionAmount: '30',
      ContributionDate: '2024-12-30 00:00:00',
      FiledDate: '2025-01-15 00:00:00',
    });
    const editions = new Map([...FILES, [2025, { header: HEADER, rows: [late] }]]);
    const before = await run({ filerIds: [filerId] });
    const after = await run({ store: { editions }, filerIds: [filerId] });
    const sum = (rows: readonly StateContributionRow[]): number =>
      rows.reduce((total, row) => total + row.amountCents, 0);
    expect(sum(after.rows) - sum(before.rows)).toBe(3_000);
    expect(after.report.datasets[CO_DATASET_ID]?.edition).toBe('2025');
  });

  it('withholds person-shaped, personal-data or first-named organisation rows while keeping real organisation names', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const rows = [
      madeUp(filerId, {
        RecordID: 'FIXTURE-911',
        ContributorType: 'Other',
        LastName: 'DOE, JANE',
        FirstName: '',
        ContributionAmount: '200',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-912',
        ContributorType: 'Business',
        LastName: '123 Fixture St',
        FirstName: '',
        ContributionAmount: '250',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-913',
        ContributorType: 'Business',
        LastName: 'person@example.test',
        FirstName: '',
        ContributionAmount: '300',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-914',
        ContributorType: 'Corporation',
        LastName: 'Fixture',
        FirstName: 'Alex',
        ContributionAmount: '350',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-915',
        ContributorType: 'Political Committee',
        LastName: 'DOE, JANE PAC',
        FirstName: '',
        ContributionAmount: '400',
      }),
    ];
    const result = await run({ store: { editions: only2024(rows) }, filerIds: [filerId] });
    expect(
      result.rows.map((row) => [row.contributorClass, row.amountCents, row.organisationName]),
    ).toEqual([
      ['Other', 20_000, null],
      ['Business', 25_000, null],
      ['Business', 30_000, null],
      ['Corporation', 35_000, null],
      ['Political Committee', 40_000, 'DOE, JANE PAC'],
    ]);
    expect(result.report.rowsDropped).toContainEqual({ reason: 'entity_unnamed', count: 4 });
  });

  it('counts itemised and coordinated non-monetary in-kind receipts in totals', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const rows = [
      madeUp(filerId, {
        RecordID: 'FIXTURE-921',
        ContributorType: 'Political Committee',
        ContributionType: 'Non-Monetary (Itemized)',
        LastName: 'FIXTURE IN-KIND PAC',
        FirstName: '',
        ContributionAmount: '125.50',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-922',
        ContributorType: 'Political Party Committee',
        ContributionType: 'Non-Monetary (Coordinated)',
        LastName: 'FIXTURE PARTY COMMITTEE',
        FirstName: '',
        ContributionAmount: '74.50',
      }),
    ];
    const result = await run({ store: { editions: only2024(rows) }, filerIds: [filerId] });
    expect(result.rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(20_000);
    expect(result.rows.map((row) => row.organisationName)).toEqual([
      'FIXTURE IN-KIND PAC',
      'FIXTURE PARTY COMMITTEE',
    ]);
  });

  it('keeps only the latest record in a multi-step amendment chain', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const rows = [
      madeUp(filerId, {
        RecordID: 'FIXTURE-931',
        Amended: 'Y',
        ContributionAmount: '100',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-932',
        Amended: 'Y',
        Amendment: 'Y',
        AmendedRecordID: 'FIXTURE-931',
        ContributionAmount: '-100',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-933',
        Amended: 'Y',
        Amendment: 'Y',
        AmendedRecordID: 'FIXTURE-931',
        ContributionAmount: '150',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-934',
        Amended: 'N',
        Amendment: 'Y',
        AmendedRecordID: 'FIXTURE-933',
        ContributionAmount: '-150',
      }),
      madeUp(filerId, {
        RecordID: 'FIXTURE-935',
        Amended: 'N',
        Amendment: 'Y',
        AmendedRecordID: 'FIXTURE-933',
        ContributionAmount: '225',
      }),
    ];
    const result = await run({ store: { editions: only2024(rows) }, filerIds: [filerId] });
    expect(result.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 22_500],
    ]);
    expect(result.report.duplicatesRemoved).toBe(4);
  });

  it('an amended original with a replacement and no reversal row is superseded rather than double-counted', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const original = madeUp(filerId, {
      RecordID: 'FIXTURE-941',
      Amended: 'Y',
      ContributionAmount: '100',
    });
    const replacement = madeUp(filerId, {
      RecordID: 'FIXTURE-942',
      Amended: 'N',
      Amendment: 'Y',
      AmendedRecordID: 'FIXTURE-941',
      ContributionAmount: '150',
    });
    const result = await run({
      store: { editions: only2024([original, replacement]) },
      filerIds: [filerId],
    });
    expect(result.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 15_000],
    ]);
    expect(result.report.duplicatesRemoved).toBe(1);
  });

  it('a linked replacement supersedes its target even when the original was not flagged Amended', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const original = madeUp(filerId, {
      RecordID: 'FIXTURE-943',
      Amended: 'N',
      ContributionAmount: '100',
    });
    const replacement = madeUp(filerId, {
      RecordID: 'FIXTURE-944',
      Amended: 'N',
      Amendment: 'Y',
      AmendedRecordID: 'FIXTURE-943',
      ContributionAmount: '125',
    });
    const result = await run({
      store: { editions: only2024([original, replacement]) },
      filerIds: [filerId],
    });
    expect(result.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 12_500],
    ]);
    expect(result.report.duplicatesRemoved).toBe(1);
  });

  it('a mismatched or unmatched negative reversal is superseded and never reduces the replacement total', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const mismatched = await run({
      store: {
        editions: only2024([
          madeUp(filerId, {
            RecordID: 'FIXTURE-945',
            Amended: 'Y',
            ContributionAmount: '100',
          }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-946',
            Amended: 'Y',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-945',
            ContributionAmount: '-50',
          }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-947',
            Amended: 'N',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-945',
            ContributionAmount: '150',
          }),
        ]),
      },
      filerIds: [filerId],
    });
    expect(mismatched.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 15_000],
    ]);
    expect(mismatched.report.duplicatesRemoved).toBe(2);

    const unmatched = await run({
      store: {
        editions: only2024([
          madeUp(filerId, {
            RecordID: 'FIXTURE-948',
            Amended: 'Y',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-PRIOR',
            ContributionAmount: '-100',
          }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-949',
            Amended: 'N',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-PRIOR',
            ContributionAmount: '150',
          }),
        ]),
      },
      filerIds: [filerId],
    });
    expect(unmatched.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 15_000],
    ]);
    expect(unmatched.report.duplicatesRemoved).toBe(1);
  });

  it('multi-step amendments without reversals keep only the final version, while split replacements keep all unamended parts', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const chained = await run({
      store: {
        editions: only2024([
          madeUp(filerId, { RecordID: 'FIXTURE-951', Amended: 'Y', ContributionAmount: '100' }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-952',
            Amended: 'Y',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-951',
            ContributionAmount: '150',
          }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-953',
            Amended: 'N',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-952',
            ContributionAmount: '225',
          }),
        ]),
      },
      filerIds: [filerId],
    });
    expect(chained.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 22_500],
    ]);
    expect(chained.report.duplicatesRemoved).toBe(2);

    const sameTarget = await run({
      store: {
        editions: only2024([
          madeUp(filerId, { RecordID: 'FIXTURE-961', Amended: 'Y', ContributionAmount: '100' }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-962',
            Amended: 'Y',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-961',
            ContributionAmount: '150',
          }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-963',
            Amended: 'N',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-961',
            ContributionAmount: '225',
          }),
        ]),
      },
      filerIds: [filerId],
    });
    expect(sameTarget.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 22_500],
    ]);
    expect(sameTarget.report.duplicatesRemoved).toBe(2);

    const split = await run({
      store: {
        editions: only2024([
          madeUp(filerId, { RecordID: 'FIXTURE-971', Amended: 'Y', ContributionAmount: '100' }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-972',
            Amended: 'N',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-971',
            ContributionAmount: '60',
          }),
          madeUp(filerId, {
            RecordID: 'FIXTURE-973',
            Amended: 'N',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-971',
            ContributionAmount: '40',
          }),
        ]),
      },
      filerIds: [filerId],
    });
    expect(split.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 10_000],
    ]);
    expect(split.report.duplicatesRemoved).toBe(1);
  });

  it('a later-year replacement without a reversal supersedes the prior-year original, and a self-referencing row stays kept', async () => {
    const filerId = FILER_IDS[0] ?? '';
    const crossYear = await run({
      store: {
        editions: new Map([
          [2023, { header: HEADER, rows: [] }],
          [
            2024,
            {
              header: HEADER,
              rows: [
                madeUp(filerId, {
                  RecordID: 'FIXTURE-981',
                  Amended: 'Y',
                  ContributionAmount: '100',
                }),
              ],
            },
          ],
          [
            2025,
            {
              header: HEADER,
              rows: [
                madeUp(filerId, {
                  RecordID: 'FIXTURE-982',
                  Amended: 'N',
                  Amendment: 'Y',
                  AmendedRecordID: 'FIXTURE-981',
                  ContributionAmount: '150',
                  FiledDate: '2025-01-15 00:00:00',
                }),
              ],
            },
          ],
        ]),
      },
      filerIds: [filerId],
    });
    expect(crossYear.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 15_000],
    ]);
    expect(crossYear.report.duplicatesRemoved).toBe(1);

    const selfRef = await run({
      store: {
        editions: only2024([
          madeUp(filerId, {
            RecordID: 'FIXTURE-991',
            Amended: 'Y',
            Amendment: 'Y',
            AmendedRecordID: 'FIXTURE-991',
            ContributionAmount: '100',
          }),
        ]),
      },
      filerIds: [filerId],
    });
    expect(selfRef.rows.map((row) => [row.contributorClass, row.amountCents])).toEqual([
      ['Individual', 10_000],
    ]);
    expect(selfRef.report.duplicatesRemoved).toBe(0);
  });
});

describe('the co-tracer filers', () => {
  it('a House registration maps to the house and a Senate one to the senate', () => {
    expect(coTracerProfile.chamberOf('Colorado House')).toBe('house');
    expect(coTracerProfile.chamberOf('COLORADO  SENATE')).toBe('senate');
    expect(coTracerProfile.chamberOf('Governor')).toBeNull();
    expect(coTracerProfile.chamberOf(null)).toBeNull();
  });

  it("each committee is listed with its candidate's registered seat, by the candidate name as filed", async () => {
    const { filers } = await run();
    expect(filers.map((filer) => filer.filerId)).toEqual(FILER_IDS);
    const registrations = parseCoRegistrations(registrationsBody());
    for (const filer of filers) {
      const match = matchRegistration(filer.candidateName, registrations);
      if (match.kind !== 'one') throw new Error('a filer matched no single registrant');
      expect(filer.officeText).toBe(match.registration.office);
      expect(filer.district).toMatch(/^\d+$/u);
      expect(filer.electionYear).toBeNull();
      expect(
        ALL_ROWS.some(
          (row) => row['CO_ID'] === filer.filerId && row['CandidateName'] === filer.candidateName,
        ),
      ).toBe(true);
    }
    expect(new Set(filers.map((f) => coTracerProfile.chamberOf(f.officeText)))).toEqual(
      new Set(['house', 'senate']),
    );
  });

  it('a committee for another office, or whose name two registrants share, lists no filer', () => {
    const registration = (name: string, office: string, year = 2024): CoRegistration => {
      const split = splitRegistrantName(name);
      if (split === null) throw new Error('unreadable');
      return { name, ...split, year, office, district: '7' };
    };
    const registrations = [
      registration('PERSON, FIXTURE', 'Colorado House', 2022),
      registration('PERSON, FIXTURE', 'Colorado Senate', 2024),
      registration('OTHER, FIXTURE A', 'Colorado House'),
      registration('OTHER, FIXTURE B', 'Colorado Senate'),
      registration('PERSON-NICK, JONATHAN "JON"', 'Colorado House'),
    ];
    const committees = new Map([
      ['1', new Map([['FIXTURE PERSON', 3]])],
      ['2', new Map([['FIXTURE OTHER', 2]])],
      ['3', new Map([['FIXTURE NOBODY', 1]])],
      ['4', new Map([['JON PERSON-NICK', 1]])],
    ]);
    const { filers, counts } = coFilersOf(committees, registrations);
    expect(filers).toEqual([
      {
        filerId: '1',
        officeText: 'Colorado Senate',
        district: '7',
        candidateName: 'FIXTURE PERSON',
        electionYear: null,
      },
      {
        filerId: '4',
        officeText: 'Colorado House',
        district: '7',
        candidateName: 'JON PERSON-NICK',
        electionYear: null,
      },
    ]);
    expect(counts).toEqual({ registration_ambiguous: 1, committee_not_chamber: 1 });
  });

  it('no stored registrations fails the filers with registrations_missing', async () => {
    const bucket = await storedBucket({ registrations: false });
    const adapter = makeCoTracerAdapter(RECORDED);
    await expect(collect(adapter.filers(context(bucket)))).rejects.toMatchObject({
      name: 'CoTracerError',
      reason: 'registrations_missing',
    });
  });
});

describe('the co-tracer saves and header checks', () => {
  it('a selected column missing from the header fails with CoFieldsChanged', async () => {
    const without = (column: string): Map<number, Table> =>
      new Map(
        [...FILES].map(([year, table]) => [
          year,
          { header: table.header.filter((c) => c !== column), rows: table.rows },
        ]),
      );
    await expect(run({ store: { editions: without('ContributorType') } })).rejects.toMatchObject({
      name: 'CoFieldsChanged',
      datasetId: CO_DATASET_ID,
      column: 'ContributorType',
    });
    await expect(run({ store: { editions: without('AmendedRecordID') } })).rejects.toThrow(
      CoFieldsChanged,
    );
  });

  it("a column read that the register's recorded header lacks fails before any row is read", async () => {
    await expect(
      run({ deps: recorded(HEADER.filter((column) => column !== 'FiledDate')) }),
    ).rejects.toMatchObject({ name: 'CoFieldsChanged', column: 'FiledDate' });
  });

  it('a year of the window with no stored edition fails rather than reading as no money', async () => {
    await expect(
      run({ store: { editions: new Map([[2024, FILES.get(2024) ?? { header: [], rows: [] }]]) } }),
    ).rejects.toMatchObject({ name: 'CoTracerError', reason: 'edition_missing' });
    const gap = new Map([...FILES, [2026, { header: HEADER, rows: [] }]]);
    await expect(run({ store: { editions: gap } })).rejects.toMatchObject({
      reason: 'edition_missing',
    });
  });

  it("in an odd year the current window needs no edition after the run year's, and runs", async () => {
    const editions = new Map([...FILES, [2025, { header: HEADER, rows: [] }]]);
    const current: StateWindow = { ...window(), cycle: 2026, from: '2025-01-01', to: '2026-12-31' };
    const at = async (now: string) => {
      const bucket = await storedBucket({ editions });
      const adapter = makeCoTracerAdapter(RECORDED);
      const ctx = fixtureContext({ bucket, fetcher: noFetcher(), now: new Date(now) });
      await collect(adapter.filers(ctx));
      return collect(adapter.contributions(ctx, current));
    };
    await expect(at('2025-06-01T12:00:00.000Z')).resolves.toEqual([]);
    // A window that has not begun reads nothing yet.
    await expect(at('2024-12-20T12:00:00.000Z')).resolves.toEqual([]);
    // Once its last year has begun, that year's edition is needed.
    await expect(at('2026-03-01T12:00:00.000Z')).rejects.toMatchObject({
      name: 'CoTracerError',
      reason: 'edition_missing',
    });
  });

  it('a save that is not a zip is refused', async () => {
    const bucket = await storedBucket();
    await bucket.putBytes(
      `datasets/${CO_DATASET_ID}/2024/2024_ContributionData.csv.zip`,
      Buffer.from(exportText(FILES.get(2024) ?? { header: [], rows: [] }), 'utf8'),
      'application/zip',
    );
    const adapter = makeCoTracerAdapter(RECORDED);
    await expect(collect(adapter.filers(context(bucket)))).rejects.toMatchObject({
      reason: 'edition_refused',
    });
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const adapter = makeCoTracerAdapter(RECORDED);
    const ctx = context(await storedBucket());
    await expect(
      collect(adapter.contributions(ctx, { ...window(), rule: 'latest_campaign' })),
    ).rejects.toThrow(CoTracerError);
  });

  it('the adapter writes nothing to the bucket and never calls fetch()', async () => {
    const bucket = await storedBucket();
    const before = bucket.keys();
    const fetcher = noFetcher();
    const adapter = makeCoTracerAdapter(RECORDED);
    const ctx = context(bucket, fetcher);
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    expect(bucket.keys()).toEqual(before);
    expect(fetcher.calls()).toBe(0);
    const report = adapter.report();
    expect(report.requests).toBe(0);
    expect(report.datasets).toEqual({
      [CO_DATASET_ID]: {
        edition: '2024',
        downloaded_on: SAVED_ON,
        source_url: coTracerFileUrl(2024, 'Contribution'),
      },
    });
  });

  it('a field broken over lines is joined to its record, and a broken line is counted', async () => {
    const lines: AsyncIterable<string> = Readable.from([
      '"A","B","C"',
      '"1","two',
      'lines","3"',
      '"4","5"',
      '"6","7","8"',
    ]);
    const counts = { malformed: 0 };
    const records = await collect(coRecords(lines, counts));
    expect(records).toEqual([
      ['A', 'B', 'C'],
      ['1', 'two\nlines', '3'],
      ['6', '7', '8'],
    ]);
    expect(counts.malformed).toBe(1);
  });

  it('dates, amounts and the filed types read as the files write them', () => {
    expect(parseCoDate('2024-06-25 00:00:00')).toBe('2024-06-25');
    expect(parseCoDate('2024-02-30 00:00:00')).toBeNull();
    expect(parseCoDate('')).toBeNull();
    expect(cleanAmount('$1,250.50')).toBe('1250.50');
    expect(contributorClassOf('Individual (Member of LLC: FIXTURE ORGANISATION LLC)')).toBe(
      'Individual (Member of LLC)',
    );
    expect(
      contributionTypeOf('Monetary (Itemized) - LLC Contribution (Total Amount: 450.00)'),
    ).toBe('Monetary (Itemized)');
  });
});

describe('the co-tracer join and links', () => {
  it("the report link is on a host of the scope's official_hosts", async () => {
    const { rows } = await run({ store: { editions: aboveFloor() } });
    const classified = classify(rows, coTracerProfile);
    expect(classified.unknownClasses).toEqual([]);
    // A row of a spelling whose group passes the row floor.
    const named = classified.rows.find(
      (row) => row.organisationName !== null && row.amountCents >= 100_000,
    );
    if (named === undefined) throw new Error('no named row');
    const donors = donorIndex({
      state: 'CO',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:CO:fixture-donor-1',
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
    expect(coTracerProfile.reportUrl(named.reportId, named.filerId)).toBeNull();
    const built = buildStateReceipts({
      state: 'CO',
      scopeEntry: testScope,
      profile: coTracerProfile,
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
    const { rows } = await run({ store: { editions: aboveFloor() } });
    const classified = classify(rows, coTracerProfile).rows;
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
      state: 'CO',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:CO:fixture-donor-1',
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
      state: 'CO',
      scopeEntry: testScope,
      profile: coTracerProfile,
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
    const filer = filers[0];
    if (filer === undefined) throw new Error('no filer');
    const family = filerNameVariants(filer.candidateName, 'first_last')[0]?.last ?? null;
    const chamber = coTracerProfile.chamberOf(filer.officeText);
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
      profile: coTracerProfile,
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
      state: coTracerEntry.state,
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

describe('the co-tracer entry and the saved files', () => {
  it('the entry names the adapter, its state and its profile, with no report link and no summaries', () => {
    expect(coTracerEntry.id).toBe(CO_TRACER_ID);
    expect(coTracerEntry.id).toBe('co-tracer');
    expect(coTracerEntry.state).toBe('CO');
    expect(coTracerEntry.profile).toBe(coTracerProfile);
    expect(coTracerProfile.duplicateRule).toBe('superseded_original');
    expect(coTracerProfile.termYears).toBeNull();
    expect(coTracerProfile.datasets).toEqual([CO_DATASET_ID]);
    expect(stateAdapterFor('CO')).toBe(coTracerEntry);
    expect('summaries' in coTracerEntry.create(unclassifiedStateClassifier())).toBe(false);
  });

  it('every saved file has a sidecar of the six allowed keys, the contribution files a cut and redacted original', async () => {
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
      expect(meta.url.startsWith('https://tracer.sos.colorado.gov/')).toBe(true);
      if (name.endsWith('_ContributionData.csv')) {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/u);
        expect(meta.transformations?.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(meta.transformations?.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      }
    }
  });
});

describe('the co-tracer contributor classifier', () => {
  const filerId = FILER_IDS[0] ?? '';

  function individual(n: number, employer: string): Row {
    return madeUp(filerId, {
      RecordID: `FIXTURE-${String(900 + n)}`,
      LastName: `Person ${String(n)}`,
      Employer: employer,
      Occupation: 'FIXTURE OCCUPATION MARKER 1',
      ContributionAmount: '100.00',
    });
  }

  it('employer and occupation reach the classifier and not the row', async () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      individual(n, n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2'),
    );
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const result = await run({
      store: { editions: only2024(rows) },
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    const text = JSON.stringify(result.rows);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Person 1']) {
      expect(text).not.toContain(marker);
    }
    expect(
      result.rows.map((row) => [row.industryKey, row.amountCents, row.contributorsCapped]),
    ).toEqual([
      [null, 10_000, 1],
      ['naics-54', 60_000, 5],
    ]);
    expect(result.report.categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('without the employer and occupation in the recorded header neither is read', async () => {
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const result = await run({
      store: { editions: only2024([individual(1, 'FIXTURE EMPLOYER MARKER 1')]) },
      filerIds: [filerId],
      deps: {
        ...recorded(HEADER.filter((c) => c !== 'Employer' && c !== 'Occupation')),
        classifier,
      },
    });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(result.rows.map((row) => row.industryKey)).toEqual([null]);
  });
});
