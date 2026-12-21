// The Texas adapter (`tx-tec`, PIPE-money-state-tx) on the cut, redacted copy of the commission's
// files under __fixtures__/tx: the filer roles, the contribution rows, the header checks, the join
// tiers and the receipt links. No case fetches: a fake fetcher serves a zip built in memory from
// the saved files with a stored-method writer local to this file.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32, deflateRawSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import { createLogger, looksPersonal } from '@citizenrun/shared';
import { hostAllowed } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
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
  TX_CONTRIB_COLUMNS,
  TX_DATASET_ID,
  TX_FILER_COLUMNS,
  TX_STATEWIDE_OFFICES,
  TX_TEC_ZIP,
  TxFieldsChanged,
  TxSourceRefused,
  TxTecError,
  cleanAmount,
  makeTxTecAdapter,
  parseSourceDate,
  parseTxContribution,
  parseTxFilerRows,
  txCandidateName,
  txTecEntry,
  txTecProfile,
} from '../../sources/states/tx-tec.ts';
import type { TxAdapterDeps } from '../../sources/states/tx-tec.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { SidecarSchema, readSavedSample } from '../../testing/saved-sample.ts';
import { parseCents } from '../amounts.ts';
import { STATE_SCOPE_STATEWIDE_TYPES } from './inputs.ts';
import type { StatePerson } from './inputs.ts';
import { filerNameVariants, proposeLinks, usedLinks } from './join.ts';
import type { UsedLink } from './join.ts';
import { buildStateReceipts, classify, donorIndex, spellingKey } from './rows.ts';
import { unclassifiedStateClassifier } from './rows-individuals.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateScopeEntry, StateWindow } from './types.ts';

const testScope: StateScopeEntry = {
  scope: 'TX',
  topic_lines_live: false,
  window_rule: 'two_year_dated',
  topics_matched_on: null,
  official_hosts: ['fixture.example'],
  totals_as_filed: false,
  state_site_url: 'https://fixture.example/search',
};

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'tx');
const NOW = new Date('2026-12-14T12:00:00.000Z');
const TODAY = '2026-12-14';
const NO_PAIRS: ReadonlySet<string> = new Set();
/** A seat held reads every two-year period since 2018 (D-1024). */
const CYCLES_SINCE_2018 = [2018, 2020, 2022, 2024, 2026];
const LAST_MODIFIED = 'Wed, 10 Dec 2026 08:00:00 GMT';

/** `<dir>/<name>`; throws naming the file when it does not exist. */
function fixtureFile(dir: string, name: string): string {
  const path = join(dir, name);
  if (!existsSync(path)) {
    throw new Error(`no fixture named ${name}`);
  }
  return path;
}

function fixtureBytes(name: string): Buffer {
  return readFileSync(fixtureFile(FIXTURE_DIR, name));
}

type Record_ = Record<string, string>;

/** The records of a saved CSV, read as the adapter reads it (Latin-1). */
function csvRecords(bytes: Buffer): { header: string[]; rows: Record_[] } {
  const records = parse(bytes.toString('latin1'), {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
  const [header = [], ...rest] = records;
  return {
    header,
    rows: rest.map((values) =>
      Object.fromEntries(header.map((column, i) => [column, values[i] ?? ''])),
    ),
  };
}

function csvField(text: string): string {
  return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
}

function encodeCsv(header: readonly string[], rows: readonly Record_[]): Buffer {
  const lines = [header, ...rows.map((row) => header.map((column) => row[column] ?? ''))].map(
    (fields) => fields.map(csvField).join(','),
  );
  return Buffer.from(`${lines.join('\n')}\n`, 'latin1');
}

const FILERS = csvRecords(fixtureBytes('filers.csv'));
const CONTRIBS = csvRecords(fixtureBytes('contribs.csv'));

/** The period the capture cut to: the last complete two-year period before its own. */
function capturePeriod(): { from: string; to: string; cycle: number } {
  const sidecar = JSON.parse(fixtureBytes('contribs.csv.meta.json').toString('utf8')) as {
    fetchedAt: string;
  };
  const year = Number.parseInt(sidecar.fetchedAt.slice(0, 4), 10);
  const end = (year % 2 === 0 ? year : year + 1) - 2;
  return { from: `${String(end - 1)}-01-01`, to: `${String(end)}-12-31`, cycle: end };
}

const PERIOD = capturePeriod();

function dateOf(row: Record_): string {
  const raw = row['contributionDt'] ?? '';
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

function inPeriod(row: Record_): boolean {
  const date = dateOf(row);
  return date >= PERIOD.from && date <= PERIOD.to;
}

function centsOf(row: Record_): number {
  return parseCents(cleanAmount(row['contributionAmount'] ?? ''));
}

const FIXTURE_FILER_IDS = [...new Set(CONTRIBS.rows.map((row) => row['filerIdent'] ?? ''))].sort();

function window(
  filerIds: readonly string[] = FIXTURE_FILER_IDS,
  rule: StateWindow['rule'] = 'two_year_dated',
): StateWindow {
  return {
    rule,
    cycle: PERIOD.cycle,
    from: PERIOD.from,
    to: PERIOD.to,
    chamber: null,
    filerIds: [...filerIds].sort(),
  };
}

// ---------------------------------------------------------------------------------------------
// A stored-method zip, read by readZipSequential as it reads the commission's file

function storedZip(
  entries: readonly { name: string; bytes: Buffer }[],
  opts: { deflateWithDescriptor?: boolean } = {},
): Buffer {
  const deflate = opts.deflateWithDescriptor === true;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.bytes);
    const data = deflate ? deflateRawSync(entry.bytes) : entry.bytes;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 0x0008 : 0, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(deflate ? 0 : crc, 14);
    local.writeUInt32LE(deflate ? 0 : data.length, 18);
    local.writeUInt32LE(deflate ? 0 : entry.bytes.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);
    let size = 30 + name.length + data.length;
    if (deflate) {
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(data.length, 8);
      descriptor.writeUInt32LE(entry.bytes.length, 12);
      locals.push(descriptor);
      size += 16;
    }
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 0x0008 : 0, 8);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.bytes.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += size;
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

/** The test archive: contribs.csv as contribs_01.csv, a cont_ss.csv, the out-of-window rows as contribs_02.csv, filers.csv last. */
function testZip(
  opts: {
    contribs?: Buffer;
    contribsName?: string;
    filers?: Buffer;
    deflateWithDescriptor?: boolean;
  } = {},
): Buffer {
  const outside = CONTRIBS.rows.filter((row) => !inPeriod(row));
  const entries = [
    {
      name: opts.contribsName ?? 'contribs_01.csv',
      bytes: opts.contribs ?? fixtureBytes('contribs.csv'),
    },
    { name: 'cont_ss.csv', bytes: Buffer.from('recordType,fixtureColumn\nFIXTURE,1\n', 'latin1') },
    { name: 'contribs_02.csv', bytes: encodeCsv(CONTRIBS.header, outside) },
    { name: 'filers.csv', bytes: opts.filers ?? fixtureBytes('filers.csv') },
  ];
  return storedZip(entries, { deflateWithDescriptor: opts.deflateWithDescriptor ?? false });
}

// ---------------------------------------------------------------------------------------------
// The fake fetcher and context

type FakeFetcher = Fetcher & {
  readonly urls: string[];
  readonly fetchCalls: number;
  readonly downloadCalls: number;
};

function fakeFetcher(
  answer: Buffer | Exclude<StreamResult, { kind: 'streamed' }>,
  failAfterBytes: number | null = null,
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
      if (!Buffer.isBuffer(answer)) {
        return answer;
      }
      const chunks: Buffer[] = [];
      for (let at = 0; at < answer.length; at += 1024) {
        chunks.push(answer.subarray(at, at + 1024));
      }
      async function* body(): AsyncGenerator<Buffer> {
        let sent = 0;
        for (const chunk of chunks) {
          if (failAfterBytes !== null && sent >= failAfterBytes) {
            throw new Error('fixture connection reset');
          }
          sent += chunk.length;
          yield chunk;
          await Promise.resolve();
        }
      }
      const verdict = await consume(Readable.from(body()), {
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

type LogLine = { event: string } & Record<string, unknown>;

function context(fetcher: Fetcher, lines: LogLine[] = []): RunContext {
  const log = createLogger({
    service: 'pipeline',
    level: 'info',
    sink: (line) => {
      lines.push(JSON.parse(line) as LogLine);
    },
  });
  return fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW, log });
}

/** A fixture `tx-tec-cf` register entry; `files` as given. */
function sourceEntry(files: SourceEntry['files']): SourceEntry {
  return SourceEntrySchema.parse({
    id: TX_DATASET_ID,
    kind: 'dataset',
    name: 'Fixture dataset',
    publisher: 'Fixture publisher',
    url: TX_TEC_ZIP,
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

const RECORDED: TxAdapterDeps = {
  sources: () =>
    Promise.resolve([
      sourceEntry([
        { name: 'filers.csv', columns: FILERS.header },
        { name: 'contribs_01.csv', columns: CONTRIBS.header },
      ]),
    ]),
};

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

async function run(
  opts: {
    zip?: Buffer;
    filerIds?: readonly string[];
    deps?: TxAdapterDeps;
    lines?: LogLine[];
  } = {},
) {
  const fetcher = fakeFetcher(opts.zip ?? testZip());
  const adapter = makeTxTecAdapter(opts.deps ?? RECORDED);
  const ctx = context(fetcher, opts.lines);
  const filers = await collect(adapter.filers(ctx));
  const rows = await collect(adapter.contributions(ctx, window(opts.filerIds)));
  return { adapter, fetcher, filers, rows, report: adapter.report() };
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
    officeKey: 'tx-fixture-office',
    district: null,
    raceKey: null,
    electionKey: null,
    electionYear: null,
    ...extra,
  };
}

/** An officeholder account of the fixture whose seat and family name no other fixture filer shares. */
function soleHolder(filers: readonly StateFiler[]): StateFiler {
  const holders = filers.filter((filer) => txTecProfile.chamberOf(filer.officeText) !== null);
  const familyOf = (filer: StateFiler): string =>
    filerNameVariants(filer.candidateName, 'last_first')[0]?.last ?? '';
  const found = holders.find(
    (filer) =>
      filer.district !== null &&
      holders.filter(
        (other) =>
          other.officeText === filer.officeText &&
          other.district === filer.district &&
          familyOf(other) === familyOf(filer),
      ).length === 1,
  );
  if (found === undefined) {
    throw new Error('filers.csv holds no officeholder account with a seat of its own');
  }
  return found;
}

// ---------------------------------------------------------------------------------------------

describe('the tx-tec parsers', () => {
  it('addresses, phones and employers are dropped at parse', async () => {
    const { filers, rows, report } = await run();
    expect(rows.length).toBeGreaterThan(0);
    const strings = stringsOf([filers, rows, report]);
    for (const text of strings) {
      expect(looksPersonal(text), text).toBe(false);
      for (const fixtureValue of [
        '123 Fixture St',
        'Testville',
        '00000',
        '555-0100',
        'fixture@example.test',
        'Person',
      ]) {
        expect(text).not.toContain(fixtureValue);
      }
    }
  });

  it("an individual's rows leave the adapter only as one total per filer, class and category, with no name", async () => {
    const individuals = CONTRIBS.rows.filter(
      (row) =>
        row['contributorPersentTypeCd'] === 'INDIVIDUAL' &&
        inPeriod(row) &&
        row['infoOnlyFlag'] !== 'Y',
    );
    const byFiler = new Map<string, Record_[]>();
    for (const row of individuals) {
      const id = row['filerIdent'] ?? '';
      byFiler.set(id, [...(byFiler.get(id) ?? []), row]);
    }
    const [filerId, filed] = [...byFiler.entries()].find(([, list]) => list.length >= 4) ?? [];
    if (filerId === undefined || filed === undefined) {
      throw new Error("contribs.csv holds no filer with four individuals' rows");
    }
    const { rows } = await run();
    const totals = rows.filter(
      (row) => row.filerId === filerId && row.contributorClass === 'INDIVIDUAL',
    );
    expect(totals).toEqual([
      {
        filerId,
        reportId: expect.any(String) as string,
        date: [...filed.map(dateOf)].sort().at(-1),
        amountCents: filed.reduce((sum, row) => sum + centsOf(row), 0),
        contributorClass: 'INDIVIDUAL',
        organisationName: null,
        industryKey: null,
        contributorsCapped: expect.any(Number) as number,
      },
    ]);
    expect(
      rows
        .filter((row) => row.contributorClass === 'INDIVIDUAL')
        .every((row) => row.organisationName === null),
    ).toBe(true);
  });

  it('infoOnlyFlag Y rows are dropped and counted as duplicates removed', async () => {
    const info = CONTRIBS.rows.filter((row) => row['infoOnlyFlag'] === 'Y' && inPeriod(row));
    expect(info.length).toBeGreaterThan(0);
    const { rows, report } = await run();
    expect(report.duplicatesRemoved).toBe(info.length);
    expect(report.rowsDropped).toContainEqual({ reason: 'info_only', count: info.length });
    const filed = CONTRIBS.rows.filter((row) => inPeriod(row) && row['infoOnlyFlag'] !== 'Y');
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(
      filed.reduce((sum, row) => sum + centsOf(row), 0),
    );
  });

  it('rows outside the window and rows of unwanted filers are not read', async () => {
    const outside = CONTRIBS.rows.filter((row) => !inPeriod(row));
    expect(outside.length).toBeGreaterThanOrEqual(2);
    const left = FIXTURE_FILER_IDS.find((id) =>
      CONTRIBS.rows.some((row) => row['filerIdent'] === id && inPeriod(row)),
    );
    if (left === undefined) throw new Error('contribs.csv holds no row in the period');
    const wanted = FIXTURE_FILER_IDS.filter((id) => id !== left);
    const { rows, report } = await run({ filerIds: wanted });
    expect(rows.some((row) => row.filerId === left)).toBe(false);
    expect(rows.every((row) => row.date >= PERIOD.from && row.date <= PERIOD.to)).toBe(true);
    expect(report.rowsRead).toBe(
      CONTRIBS.rows.filter((row) => wanted.includes(row['filerIdent'] ?? '') && inPeriod(row))
        .length,
    );
  });

  it('an ENTITY row keeps its organisation name as filed and an ENTITY row with an empty name keeps its dollars with no name', async () => {
    const entity = CONTRIBS.rows.find(
      (row) =>
        row['contributorPersentTypeCd'] === 'ENTITY' &&
        inPeriod(row) &&
        row['infoOnlyFlag'] !== 'Y',
    );
    if (entity === undefined) throw new Error('contribs.csv holds no ENTITY row in the period');
    const named = parseTxContribution(entity, window(), new Set(FIXTURE_FILER_IDS));
    expect(named).toEqual({
      kind: 'named',
      row: {
        filerId: entity['filerIdent'],
        reportId: entity['reportInfoIdent'],
        date: dateOf(entity),
        amountCents: centsOf(entity),
        contributorClass: 'ENTITY',
        organisationName: (entity['contributorNameOrganization'] ?? '').trim(),
        industryKey: null,
        contributorsCapped: null,
      },
    });
    const blank = { ...entity, contributorNameOrganization: '  ' };
    const unnamed = parseTxContribution(blank, window(), new Set(FIXTURE_FILER_IDS));
    expect(unnamed).toEqual({
      kind: 'named',
      row: expect.objectContaining({
        organisationName: null,
        amountCents: centsOf(entity),
      }) as StateContributionRow,
    });
    // Through the adapter: the dollars stay, with no name, and the row is counted.
    const contribs = encodeCsv(
      CONTRIBS.header,
      CONTRIBS.rows.map((row) => (row === entity ? blank : row)),
    );
    const { rows, report } = await run({ zip: testZip({ contribs }) });
    expect(report.rowsDropped).toContainEqual({ reason: 'entity_unnamed', count: 1 });
    expect(
      rows.filter(
        (row) =>
          row.contributorClass === 'ENTITY' &&
          row.organisationName === null &&
          row.amountCents === centsOf(entity),
      ),
    ).toHaveLength(1);
  });

  it('one filer per filerIdent: a COH row with a hold office wins over an SPAC row of the same id, and the honorific is removed from the name', () => {
    const coh = FILERS.rows.find(
      (row) =>
        row['filerTypeCd'] === 'COH' &&
        txTecProfile.chamberOf(row['filerHoldOfficeCd'] ?? null) !== null,
    );
    if (coh === undefined) throw new Error('filers.csv holds no COH row with a hold office');
    const name = coh['filerName'] ?? '';
    const honoured = { ...coh, filerName: `${name} (The Honorable)` };
    const spac = { ...coh, filerTypeCd: 'SPAC' };
    const parsed = parseTxFilerRows([spac, honoured]);
    expect(parsed.filers).toEqual([
      {
        filerId: coh['filerIdent'],
        officeText: (coh['filerHoldOfficeCd'] ?? '').trim(),
        district: (coh['filerHoldOfficeDistrict'] ?? '').trim() || null,
        candidateName: name.trim(),
        electionYear: null,
      },
    ]);
    expect(parsed.variants).toBe(1);
    expect(txCandidateName(`${name} (Hon.)`)).toBe(name.trim());
    expect(txCandidateName(`${name} (Fixture)`)).toBe(`${name} (Fixture)`.trim());
    // A seek office is used only when the hold office is not a chamber's.
    const seeking = {
      ...coh,
      filerHoldOfficeCd: '',
      filerHoldOfficeDistrict: '',
      ctaSeekOfficeCd: 'STATESEN',
      ctaSeekOfficeDistrict: '01',
    };
    expect(parseTxFilerRows([seeking]).filers[0]).toEqual(
      expect.objectContaining({ officeText: 'STATESEN', district: '01' }),
    );
    expect(parseTxFilerRows([{ ...seeking, ctaSeekOfficeCd: 'FIXTURE' }]).dropped).toEqual({
      role_other_office: 1,
    });
    expect(parseTxFilerRows([{ ...coh, filerIdent: 'X1' }]).dropped).toEqual({
      filer_id_invalid: 1,
    });
  });

  it('the fixture filers are the officeholder and speaker accounts and the committees, every other role counted by its code', () => {
    const parsed = parseTxFilerRows(FILERS.rows);
    const kept = FILERS.rows.filter((row) =>
      ['COH', 'SPK', 'SPAC'].includes(row['filerTypeCd'] ?? ''),
    );
    expect(parsed.filers.length).toBeGreaterThan(0);
    expect(parsed.filers.map((filer) => filer.filerId)).toEqual(
      [...new Set(kept.map((row) => row['filerIdent'] ?? ''))].sort(),
    );
    const others = FILERS.rows.filter(
      (row) => !['COH', 'SPK', 'SPAC'].includes(row['filerTypeCd'] ?? ''),
    );
    for (const row of others) {
      expect(parsed.dropped[`role:${row['filerTypeCd'] ?? ''}`]).toBeGreaterThan(0);
    }
    expect(parsed.filers.every((filer) => filer.electionYear === null)).toBe(true);
  });

  it('a contributor class other than INDIVIDUAL or ENTITY is yielded with no name and makes classify report it', async () => {
    const target = CONTRIBS.rows.find(
      (row) =>
        row['contributorPersentTypeCd'] === 'ENTITY' &&
        inPeriod(row) &&
        row['infoOnlyFlag'] !== 'Y',
    );
    if (target === undefined) throw new Error('contribs.csv holds no ENTITY row in the period');
    const contribs = encodeCsv(
      CONTRIBS.header,
      CONTRIBS.rows.map((row) =>
        row === target ? { ...row, contributorPersentTypeCd: 'FIXTURECODE' } : row,
      ),
    );
    const { rows } = await run({ zip: testZip({ contribs }) });
    const odd = rows.filter((row) => row.contributorClass === 'FIXTURECODE');
    expect(odd).toEqual([
      expect.objectContaining({ organisationName: null, amountCents: centsOf(target) }),
    ]);
    expect(classify(rows, txTecProfile).unknownClasses).toEqual(['FIXTURECODE']);
    expect(
      classify(
        rows.filter((row) => row !== odd[0]),
        txTecProfile,
      ).unknownClasses,
    ).toEqual([]);
  });

  it('every code of codes.json is mapped by the filed code only', () => {
    const codes = JSON.parse(fixtureBytes('codes.json').toString('utf8')) as {
      contributorPersentTypeCd: Record<string, number>;
      filerTypeCd: Record<string, number>;
    };
    expect(txTecProfile.classes).toEqual({ INDIVIDUAL: 'individual', ENTITY: 'organisation' });
    for (const code of Object.keys(codes.contributorPersentTypeCd).filter((c) => c !== '')) {
      expect(['INDIVIDUAL', 'ENTITY']).toContain(code);
    }
    expect(Object.keys(codes.filerTypeCd)).toEqual(expect.arrayContaining(['COH', 'SPAC']));
    expect(Object.values(txTecProfile.classes)).not.toContain('party_caucus');
  });

  it('an impossible date and an unparsable amount drop the row as row_invalid', async () => {
    expect(parseSourceDate('20230101')).toBe('2023-01-01');
    expect(parseSourceDate('')).toBeNull();
    for (const bad of ['20230230', '20231301', '2023-01-01', '2023011', 'FIXTURE']) {
      expect(() => parseSourceDate(bad)).toThrow('row_invalid');
    }
    expect(cleanAmount(' $1,234.50 ')).toBe('1234.50');
    expect(parseCents(cleanAmount('$12,000'))).toBe(1_200_000);
    const [first, second] = CONTRIBS.rows.filter(
      (row) => inPeriod(row) && row['infoOnlyFlag'] !== 'Y',
    );
    if (first === undefined || second === undefined) throw new Error('too few rows in the period');
    const wanted = new Set(FIXTURE_FILER_IDS);
    const impossible = { ...first, contributionDt: `${PERIOD.from.slice(0, 4)}0230` };
    const unparsable = { ...second, contributionAmount: '12.345' };
    expect(parseTxContribution(impossible, window(), wanted)).toEqual({
      kind: 'drop',
      reason: 'row_invalid',
    });
    expect(parseTxContribution(unparsable, window(), wanted)).toEqual({
      kind: 'drop',
      reason: 'row_invalid',
    });
    expect(parseTxContribution({ ...second, reportInfoIdent: 'R-1' }, window(), wanted)).toEqual({
      kind: 'drop',
      reason: 'row_invalid',
    });
    const contribs = encodeCsv(
      CONTRIBS.header,
      CONTRIBS.rows.map((row) => (row === first ? impossible : row === second ? unparsable : row)),
    );
    const { report } = await run({ zip: testZip({ contribs }) });
    expect(report.rowsDropped).toContainEqual({ reason: 'row_invalid', count: 2 });
  });

  it('a zip of deflated entries with data descriptors gives the same rows', async () => {
    const stored = await run();
    const deflated = await run({ zip: testZip({ deflateWithDescriptor: true }) });
    expect(deflated.rows).toEqual(stored.rows);
    expect(deflated.filers).toEqual(stored.filers);
  });

  it('a body that fails inside a deflated entry fails the read instead of leaving it waiting', async () => {
    const zip = testZip({ deflateWithDescriptor: true });
    const fetcher = fakeFetcher(zip, Math.floor(zip.length / 8));
    const adapter = makeTxTecAdapter(RECORDED);
    await expect(collect(adapter.contributions(context(fetcher), window()))).rejects.toThrow(
      'fixture connection reset',
    );
  });

  it('an entry named contribs_100.csv is read', async () => {
    const first = await run();
    const renamed = await run({ zip: testZip({ contribsName: 'contribs_100.csv' }) });
    expect(renamed.rows).toEqual(first.rows);
    expect(renamed.rows.length).toBeGreaterThan(0);
  });
});

describe('the tx-tec header checks and the source', () => {
  it('a missing column fails with TxFieldsChanged naming it', async () => {
    const header = CONTRIBS.header.map((column) =>
      column === 'infoOnlyFlag' ? 'fixtureFlag' : column,
    );
    const contribs = encodeCsv(
      header,
      CONTRIBS.rows.map((row) => ({ ...row, fixtureFlag: row['infoOnlyFlag'] ?? '' })),
    );
    const failed = run({ zip: testZip({ contribs }) });
    await expect(failed).rejects.toBeInstanceOf(TxFieldsChanged);
    await expect(failed).rejects.toMatchObject({
      column: 'infoOnlyFlag',
      datasetId: TX_DATASET_ID,
    });
    const filersHeader = FILERS.header.filter((column) => column !== 'filerTypeCd');
    const filers = encodeCsv(filersHeader, FILERS.rows);
    await expect(run({ zip: testZip({ filers }) })).rejects.toMatchObject({
      name: 'TxFieldsChanged',
      column: 'filerTypeCd',
    });
  });

  it("the recorded headers are read from the entry's files items", async () => {
    const lacking: TxAdapterDeps = {
      sources: () =>
        Promise.resolve([
          sourceEntry([
            { name: 'filers.csv', columns: FILERS.header },
            {
              name: 'contribs_01.csv',
              columns: CONTRIBS.header.filter((column) => column !== 'infoOnlyFlag'),
            },
          ]),
        ]),
    };
    await expect(run({ deps: lacking })).rejects.toMatchObject({
      name: 'TxFieldsChanged',
      column: 'infoOnlyFlag',
    });
    const lines: LogLine[] = [];
    const unrecorded: TxAdapterDeps = { sources: () => Promise.resolve([sourceEntry(undefined)]) };
    const { rows } = await run({ deps: unrecorded, lines });
    expect(rows.length).toBeGreaterThan(0);
    const logged = lines.filter((line) => line.event === 'tx_tec.fields_unrecorded');
    expect(logged.map((line) => line['file'])).toEqual(['filers.csv', 'contribs_01.csv']);
    expect(logged.every((line) => line['dataset'] === TX_DATASET_ID)).toBe(true);
    // The fixture headers hold every column the adapter reads.
    expect(TX_FILER_COLUMNS.filter((column) => !FILERS.header.includes(column))).toEqual([]);
    expect(TX_CONTRIB_COLUMNS.filter((column) => !CONTRIBS.header.includes(column))).toEqual([]);
  });

  it('a window whose rule is not two_year_dated is refused', async () => {
    const fetcher = fakeFetcher(testZip());
    const adapter = makeTxTecAdapter(RECORDED);
    for (const rule of ['latest_campaign', 'election_cycle_by_chamber'] as const) {
      await expect(
        collect(adapter.contributions(context(fetcher), window(FIXTURE_FILER_IDS, rule))),
      ).rejects.toMatchObject({
        name: 'TxTecError',
        reason: 'window_rule_unsupported',
      });
    }
    expect(fetcher.urls).toEqual([]);
    expect(new TxTecError('window_rule_unsupported').message).toBe('window_rule_unsupported');
  });

  it('a challenge or a robots refusal throws TxSourceRefused and yields no row', async () => {
    for (const [answer, reason] of [
      [{ kind: 'challenge', status: 403 }, 'challenge'],
      [{ kind: 'disallowed', reason: 'blocked_host' }, 'blocked_host'],
    ] as const) {
      const fetcher = fakeFetcher(answer);
      const adapter = makeTxTecAdapter(RECORDED);
      const yielded: StateContributionRow[] = [];
      const reading = (async () => {
        for await (const row of adapter.contributions(context(fetcher), window()))
          yielded.push(row);
      })();
      await expect(reading).rejects.toBeInstanceOf(TxSourceRefused);
      await expect(reading).rejects.toMatchObject({ datasetId: TX_DATASET_ID, reason });
      expect(yielded).toEqual([]);
      await expect(collect(adapter.filers(context(fetcher)))).rejects.toBeInstanceOf(
        TxSourceRefused,
      );
    }
  });

  it('the adapter writes nothing to the bucket and never calls fetch() or download()', async () => {
    const fetcher = fakeFetcher(testZip());
    const bucket = createMemoryBucket();
    const adapter = makeTxTecAdapter(RECORDED);
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    await collect(adapter.filers(ctx));
    await collect(adapter.contributions(ctx, window()));
    expect(bucket.keys()).toEqual([]);
    expect(fetcher.fetchCalls).toBe(0);
    expect(fetcher.downloadCalls).toBe(0);
    expect(fetcher.urls).toEqual([TX_TEC_ZIP, TX_TEC_ZIP]);
    const report = adapter.report();
    expect(report.requests).toBe(2);
    expect(report.datasets).toEqual({
      [TX_DATASET_ID]: { edition: '2026-12-10', downloaded_on: TODAY, source_url: TX_TEC_ZIP },
    });
  });
});

describe('the tx-tec join and links', () => {
  it("a Texas row links to the scope's state_site_url", async () => {
    const { rows } = await run();
    const classified = classify(rows, txTecProfile);
    expect(classified.unknownClasses).toEqual([]);
    const sums = new Map<string, { filerId: string; spelling: string; cents: number }>();
    for (const row of classified.rows) {
      if (row.organisationName === null) continue;
      const key = JSON.stringify([row.filerId, spellingKey(row.organisationName)]);
      const known = sums.get(key) ?? {
        filerId: row.filerId,
        spelling: row.organisationName,
        cents: 0,
      };
      known.cents += row.amountCents;
      sums.set(key, known);
    }
    const big = [...sums.values()].find((sum) => sum.cents >= 100_000);
    if (big === undefined)
      throw new Error('contribs.csv holds no organisation spelling of $1,000 or more');
    const donors = donorIndex({
      state: 'TX',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: [
        {
          key: 'state:TX:fixture-donor-1',
          name: 'Fixture Donor 1',
          spellings: [big.spelling],
          decidedOn: '2026-12-01',
        },
      ],
    });
    const links: UsedLink[] = [
      {
        personKey: 'openstates:fixture-1',
        filerId: big.filerId,
        cycle: PERIOD.cycle,
        method: 'state_rule',
        reviewedOn: '2026-12-01',
        committeeName: 'Fixture Campaign',
      },
    ];
    for (const scope of [
      testScope,
      { ...testScope, state_site_url: 'https://fixture.example/other' },
    ]) {
      const built = buildStateReceipts({
        state: 'TX',
        scopeEntry: scope,
        profile: txTecProfile,
        links,
        windows: [window([big.filerId])],
        rows: classified.rows,
        spending: [],
        donors,
        today: TODAY,
        now: NOW.toISOString(),
      });
      expect(built.receipts.length).toBeGreaterThan(0);
      expect(built.receipts.some((receipt) => receipt.channel === 'state_direct')).toBe(true);
      for (const receipt of built.receipts) {
        expect(receipt.source_url).toBe(scope.state_site_url);
        expect(hostAllowed(receipt.source_url, scope.official_hosts)).toBe(true);
      }
    }
  });

  it('an unreviewed spelling produces no named row', async () => {
    const { rows } = await run();
    const classified = classify(rows, txTecProfile).rows;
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
      throw new Error('contribs.csv holds no organisation under two spellings');
    const [kept, omitted] = [...pair].sort();
    const listed = [...new Set(named.map((row) => spellingKey(row.organisationName ?? '')))].filter(
      (spelling) => spelling !== omitted,
    );
    expect(listed).toContain(kept);
    const donors = donorIndex({
      state: 'TX',
      reviewedOn: '2026-12-01',
      sha256: 'a'.repeat(64),
      donors: listed.map((spelling, i) => ({
        key: `state:TX:fixture-donor-${String(i + 1)}`,
        name: `Fixture Donor ${String(i + 1)}`,
        spellings: [spelling],
        decidedOn: '2026-12-01',
      })),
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
      state: 'TX',
      scopeEntry: testScope,
      profile: txTecProfile,
      links,
      windows: [window(filerIds)],
      rows: classified,
      spending: [],
      donors,
      today: TODAY,
      now: NOW.toISOString(),
    });
    const omittedCents = named
      .filter((row) => spellingKey(row.organisationName ?? '') === omitted)
      .reduce((sum, row) => sum + row.amountCents, 0);
    const unnamedEntityCents = classified
      .filter((row) => row.category === 'organisation' && row.organisationName === null)
      .reduce((sum, row) => sum + row.amountCents, 0);
    expect(omittedCents).not.toBe(0);
    expect(built.unnamedOrgCents).toBe(omittedCents + unnamedEntityCents);
    const entities = new Set(donors.values());
    expect(built.receipts.every((receipt) => entities.has(receipt.entity_key))).toBe(true);
    expect(JSON.stringify(built.receipts).toUpperCase()).not.toContain(omitted);
  });

  it('a filer whose family name matches and whose given name does not is queued, not linked', async () => {
    const { filers } = await run();
    const filer = soleHolder(filers);
    const family = filerNameVariants(filer.candidateName, 'last_first')[0]?.last ?? null;
    const chamber = txTecProfile.chamberOf(filer.officeText);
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
      profile: txTecProfile,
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
      state: txTecEntry.state,
      rule: 'two_year_dated',
      proposals,
      noFiler,
      entries: [],
      filers: new Map(filers.map((f) => [f.filerId, f])),
    });
    expect(used.links).toEqual([]);
    expect(used.queue).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          kind: 'state_given_name_disagrees',
          personKey: someone.personKey,
          cycle,
        }),
      ),
    );
  });

  it('a member is matched to the officeholder account by chamber, district and family name', async () => {
    const { filers } = await run();
    const filer = soleHolder(filers);
    const parts = filerNameVariants(filer.candidateName, 'last_first')[0];
    const chamber = txTecProfile.chamberOf(filer.officeText);
    if (chamber === null || parts === undefined) throw new Error('not a chamber');
    const member = person({
      firstName: parts.first,
      lastName: parts.last,
      chamber,
      district: Number(filer.district),
    });
    const { proposals } = proposeLinks({
      persons: [member],
      filers,
      profile: txTecProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    expect(proposals).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          filerId: filer.filerId,
          cycle,
          tier: 'chamber_district_family',
          outcome: 'proposed',
        }),
      ),
    );
  });

  it("a specific-purpose committee whose name holds the member's full name is found by the full_name tier", async () => {
    const { filers } = await run();
    const committees = filers.filter((filer) => filer.officeText === null);
    const holders = filers.filter((filer) => txTecProfile.chamberOf(filer.officeText) !== null);
    const districts = new Set(filers.map((filer) => Number(filer.district)));
    const found = holders
      .map((holder) => {
        const parts = filerNameVariants(holder.candidateName, 'last_first')[0];
        // The first given name of two or more letters: "Last, F. Given" is known by "Given".
        const comma = holder.candidateName.indexOf(',');
        const given = upperTokens(holder.candidateName.slice(comma + 1)).find((t) => t.length >= 2);
        const family = upperTokens(parts?.last ?? '');
        const committee = committees.find((spac) => {
          const tokens = new Set(upperTokens(spac.candidateName));
          return (
            given !== undefined &&
            family.length > 0 &&
            tokens.has(given) &&
            family.every((t) => tokens.has(t))
          );
        });
        return committee === undefined || given === undefined
          ? null
          : { holder, committee, given, last: parts?.last ?? null };
      })
      .find((item) => item !== null);
    if (found === undefined) {
      throw new Error("filers.csv holds no SPAC named with a member's full name");
    }
    let district = 900;
    while (districts.has(district)) district += 1;
    const chamber = txTecProfile.chamberOf(found.holder.officeText);
    if (chamber === null) throw new Error('not a chamber');
    const member = person({ firstName: found.given, lastName: found.last, chamber, district });
    const { proposals } = proposeLinks({
      persons: [member],
      filers: committees,
      profile: txTecProfile,
      rule: 'two_year_dated',
      pairs: NO_PAIRS,
      today: TODAY,
    });
    const proposal = proposals.find((item) => item.filerId === found.committee.filerId);
    expect(proposal).toEqual(expect.objectContaining({ tier: 'full_name' }));
    // Recorded: a committee's name read as a person's name may give either outcome.
    expect(['proposed', 'given_name_disagrees']).toContain(proposal?.outcome);
  });
});

// ---------------------------------------------------------------------------------------------
// Statewide campaigns

const STATEWIDE = csvRecords(fixtureBytes('statewide-filers.csv'));
const OFFICE_CODES = JSON.parse(fixtureBytes('office-codes.json').toString('utf8')) as {
  filerHoldOfficeCd: Record<string, number>;
  ctaSeekOfficeCd: Record<string, number>;
};

/** The saved statewide rows of one held and one sought office code; throws when none is saved. */
function statewideRow(hold: string, seek: string): Record_ {
  const row = STATEWIDE.rows.find(
    (item) =>
      (item['filerHoldOfficeCd'] ?? '').trim() === hold &&
      (item['ctaSeekOfficeCd'] ?? '').trim() === seek,
  );
  if (row === undefined) {
    throw new Error(`statewide-filers.csv holds no account holding ${hold} and seeking ${seek}`);
  }
  return row;
}

describe('the tx-tec statewide campaigns', () => {
  it("every statewide code the adapter maps is a code of the capture's office-codes.json and names a statewide office type; the chamber codes and the trial courts' are not statewide", () => {
    const seen = new Set([
      ...Object.keys(OFFICE_CODES.filerHoldOfficeCd),
      ...Object.keys(OFFICE_CODES.ctaSeekOfficeCd),
    ]);
    for (const [code, type] of Object.entries(TX_STATEWIDE_OFFICES)) {
      expect(seen.has(code), code).toBe(true);
      expect(STATE_SCOPE_STATEWIDE_TYPES, code).toContain(type);
      expect(txTecProfile.statewideOfficeOf?.(` ${code.toLowerCase()} `)).toBe(type);
      expect(txTecProfile.chamberOf(code), code).toBeNull();
    }
    for (const code of ['STATEREP', 'STATESEN', 'JUDGEDIST', 'DISTATTY']) {
      expect(seen.has(code), code).toBe(true);
      expect(txTecProfile.statewideOfficeOf?.(code) ?? null, code).toBeNull();
    }
    expect(txTecProfile.statewideOfficeOf?.(null) ?? null).toBeNull();
    expect(txTecProfile.statewideTermYears ?? null).toBeNull();
  });

  it('a statewide filer is resolved to its office type and a legislative one is not', async () => {
    const governor = statewideRow('GOVERNOR', 'GOVERNOR');
    const legislator = statewideRow('STATEREP', 'GOVERNOR');
    const board = statewideRow('STATEEDU', 'GOVERNOR');
    const seeker = STATEWIDE.rows.find(
      (row) =>
        (row['filerHoldOfficeCd'] ?? '').trim() === '' &&
        (row['ctaSeekOfficeCd'] ?? '').trim() === 'GOVERNOR',
    );
    if (seeker === undefined) throw new Error('statewide-filers.csv holds no candidate account');
    const filers = encodeCsv(FILERS.header, [...FILERS.rows, ...STATEWIDE.rows]);
    const listed = (await run({ zip: testZip({ filers }) })).filers;
    const byId = (row: Record_): StateFiler | undefined =>
      listed.find((filer) => filer.filerId === (row['filerIdent'] ?? '').trim());

    const held = byId(governor);
    expect(held).toEqual(
      expect.objectContaining({ officeText: 'GOVERNOR', district: null, electionYear: null }),
    );
    expect(txTecProfile.statewideOfficeOf?.(held?.officeText ?? null)).toBe('governor');
    expect(txTecProfile.chamberOf(held?.officeText ?? null)).toBeNull();
    // A sought office is the filer's office when it holds none.
    expect(txTecProfile.statewideOfficeOf?.(byId(seeker)?.officeText ?? null)).toBe('governor');
    // A seat held outranks the statewide office sought: the account is the member's.
    const member = byId(legislator);
    expect(member?.officeText).toBe('STATEREP');
    expect(txTecProfile.chamberOf(member?.officeText ?? null)).toBe('house');
    expect(txTecProfile.statewideOfficeOf?.(member?.officeText ?? null) ?? null).toBeNull();
    // A districted statewide board seat keeps its district.
    expect(byId(board)).toEqual(
      expect.objectContaining({
        officeText: 'STATEEDU',
        district: (board['filerHoldOfficeDistrict'] ?? '').trim(),
      }),
    );
    expect(txTecProfile.statewideOfficeOf?.('STATEEDU')).toBe('state-education-board');
    // The legislative fixture filers are unchanged by the statewide rows.
    const legislative = (await run()).filers;
    for (const filer of legislative) {
      expect(listed).toContainEqual(filer);
    }
  });

  it('a statewide person is linked only through office_full_name or full_name, and a legislator never through office_full_name', async () => {
    const filers = encodeCsv(FILERS.header, [...FILERS.rows, ...STATEWIDE.rows]);
    const listed = (await run({ zip: testZip({ filers }) })).filers;
    const governorRow = statewideRow('GOVERNOR', 'GOVERNOR');
    const filer = listed.find((item) => item.filerId === (governorRow['filerIdent'] ?? '').trim());
    if (filer === undefined) throw new Error('the governor account is not listed');
    const parts = filerNameVariants(filer.candidateName, 'last_first')[0];
    if (parts === undefined) throw new Error('the governor account has no name');
    const governor = person({
      personKey: 'roster:fixture-governor',
      firstName: parts.first,
      lastName: parts.last,
      chamber: null,
      officeTypeId: 'governor',
    });
    const propose = (persons: StatePerson[]) =>
      proposeLinks({
        persons,
        filers: listed,
        profile: txTecProfile,
        rule: 'two_year_dated',
        pairs: NO_PAIRS,
        today: TODAY,
      }).proposals;

    const linked = propose([governor]);
    expect(linked).toEqual(
      CYCLES_SINCE_2018.map((cycle) =>
        expect.objectContaining({
          personKey: governor.personKey,
          filerId: filer.filerId,
          cycle,
          tier: 'office_full_name',
          outcome: 'proposed',
        }),
      ),
    );
    // The same name in another statewide office is never matched by office; at most by full name.
    const general = propose([{ ...governor, officeTypeId: 'attorney-general' }]);
    expect(general.every((proposal) => proposal.tier === 'full_name')).toBe(true);
    // A legislator of the same name is tried on the chamber tiers and full_name only.
    const member = propose([
      { ...governor, chamber: 'house', district: 999, officeTypeId: 'state-house' },
    ]);
    expect(member.some((proposal) => proposal.tier === 'office_full_name')).toBe(false);
    for (const proposal of [...linked, ...general]) {
      expect(['office_full_name', 'full_name']).toContain(proposal.tier);
    }
  });
});

describe('the tx-tec entry and the saved files', () => {
  it('the entry names the adapter, its state and its profile, with no report link', () => {
    expect(txTecEntry.id).toBe('tx-tec');
    expect(txTecEntry.profile).toBe(txTecProfile);
    expect(txTecEntry.create(unclassifiedStateClassifier())).not.toBe(
      txTecEntry.create(unclassifiedStateClassifier()),
    );
    expect(txTecProfile.tiers).toEqual([
      'chamber_district_family',
      'office_full_name',
      'full_name',
    ]);
    expect(txTecProfile.reportUrl('1', '2')).toBeNull();
    expect(txTecProfile.chamberOf(' staterep ')).toBe('house');
    expect(txTecProfile.chamberOf('STATESEN')).toBe('senate');
    expect(txTecProfile.chamberOf('GOVERNOR')).toBeNull();
    expect(txTecProfile.duplicateRule).toBe('info_only_flag');
    expect(txTecProfile.datasets).toEqual([TX_DATASET_ID]);
  });

  it('every committed fixture under __fixtures__/tx is either named zz- with no sidecar, or has a sidecar holding only url, fetchedAt, sha256, contentType and, together or not at all, originalSha256 and transformations; the sidecars of contribs.csv and filers.csv hold an originalSha256 of 64 lower-case hex characters different from their sha256 and transformations entries beginning `cut to ` and `redacted: `', async () => {
    const names = readdirSync(FIXTURE_DIR).sort();
    const sidecars = names.filter((name) => name.endsWith('.meta.json'));
    const files = names.filter((name) => !name.endsWith('.meta.json'));
    expect(files).toEqual([
      'codes.json',
      'contribs.csv',
      'filers.csv',
      'office-codes.json',
      'statewide-filers.csv',
      'zip-entries.json',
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
      if (name.startsWith('zz-')) {
        expect(sidecars).not.toContain(`${name}.meta.json`);
        continue;
      }
      const raw = JSON.parse(
        readFileSync(fixtureFile(FIXTURE_DIR, `${name}.meta.json`), 'utf8'),
      ) as Record<string, unknown>;
      expect(Object.keys(raw).filter((key) => !allowed.has(key))).toEqual([]);
      expect(SidecarSchema.safeParse(raw).success).toBe(true);
      const { meta } = await readSavedSample(fixtureFile(FIXTURE_DIR, name));
      expect(meta.url).toBe(TX_TEC_ZIP);
      expect(meta.originalSha256 === undefined).toBe(meta.transformations === undefined);
      const entries = meta.transformations ?? [];
      if (name === 'contribs.csv' || name === 'filers.csv' || name === 'statewide-filers.csv') {
        expect(meta.originalSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(meta.originalSha256).not.toBe(meta.sha256);
        expect(entries.some((entry) => entry.startsWith('cut to '))).toBe(true);
        expect(entries.some((entry) => entry.startsWith('redacted: '))).toBe(true);
      } else {
        expect(meta.originalSha256).toBeUndefined();
      }
    }
    expect(sidecars).toHaveLength(files.filter((name) => !name.startsWith('zz-')).length);
  });
});

describe('the tx-tec contributor classifier', () => {
  const template = CONTRIBS.rows.find(
    (row) =>
      row['contributorPersentTypeCd'] === 'INDIVIDUAL' &&
      inPeriod(row) &&
      row['infoOnlyFlag'] !== 'Y',
  );
  if (template === undefined)
    throw new Error("contribs.csv holds no individual's row in the period");
  const filerId = template['filerIdent'] ?? '';

  /** A made-up individual's row of the template's filer and report. */
  function individual(n: number, employer: string, last = `Person ${String(n)}`): Record_ {
    return {
      ...template,
      contributorNameFirst: 'Fixture',
      contributorNameLast: last,
      contributorStreetPostalCode: '00000',
      contributorEmployer: employer,
      contributorOccupation: 'FIXTURE OCCUPATION MARKER 1',
      contributionAmount: '100.00',
    };
  }

  it('employer and occupation reach the classifier and not the row', async () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      individual(n, n <= 6 ? 'FIXTURE EMPLOYER MARKER 1' : 'FIXTURE EMPLOYER 2'),
    );
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows: out, report } = await run({
      zip: testZip({ contribs: encodeCsv(CONTRIBS.header, rows) }),
      filerIds: [filerId],
      deps: { ...RECORDED, classifier },
    });
    expect(classifier.texts).toContainEqual({
      kind: 'individual',
      employer: 'FIXTURE EMPLOYER MARKER 1',
      occupation: 'FIXTURE OCCUPATION MARKER 1',
    });
    const text = JSON.stringify(out);
    for (const marker of ['MARKER', 'FIXTURE EMPLOYER', 'Person 1']) {
      expect(text).not.toContain(marker);
    }
    expect(out.map((row) => [row.industryKey, row.amountCents, row.contributorsCapped])).toEqual([
      [null, 10_000, 1],
      ['naics-54', 60_000, 5],
    ]);
    expect(report.categoryCents).toEqual({ rule: 60_000, model: 0, none: 10_000 });
  });

  it('contributorsCapped counts distinct contributors up to five', async () => {
    const rows = [
      individual(1, 'FIXTURE EMPLOYER 1'),
      individual(1, 'FIXTURE EMPLOYER 1'),
      individual(2, 'FIXTURE EMPLOYER 1'),
    ];
    const { rows: out } = await run({
      zip: testZip({ contribs: encodeCsv(CONTRIBS.header, rows) }),
      filerIds: [filerId],
      deps: { ...RECORDED, classifier: recordingClassifier() },
    });
    expect(out.map((row) => [row.amountCents, row.contributorsCapped])).toEqual([[30_000, 2]]);
  });

  it('without the employer and occupation in the recorded header neither is read', async () => {
    const recorded = CONTRIBS.header.filter(
      (column) => column !== 'contributorEmployer' && column !== 'contributorOccupation',
    );
    const classifier = recordingClassifier({ 'FIXTURE EMPLOYER MARKER 1': 'naics-54' });
    const { rows: out } = await run({
      zip: testZip({
        contribs: encodeCsv(CONTRIBS.header, [individual(1, 'FIXTURE EMPLOYER MARKER 1')]),
      }),
      filerIds: [filerId],
      deps: {
        classifier,
        sources: () =>
          Promise.resolve([
            sourceEntry([
              { name: 'filers.csv', columns: FILERS.header },
              { name: 'contribs_01.csv', columns: recorded },
            ]),
          ]),
      },
    });
    expect(classifier.texts).toEqual([{ kind: 'individual', employer: null, occupation: null }]);
    expect(out.map((row) => row.industryKey)).toEqual([null]);
  });
});
