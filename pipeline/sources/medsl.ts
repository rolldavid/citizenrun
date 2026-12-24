// MEDSL precinct-level returns by individual state for the general elections of 2018 to 2024
// (PIPE-results-money; D-322, D-331, D-332, D-922): every year from its by-state release on the
// Harvard Dataverse. Every request goes through the fetcher, every file through ensureDatasetFile;
// a file behind a guestbook is never fetched past the guestbook (needs_seed). A guestbook year with
// a GitHub copy (2018, 2020) reads the state's file from it when its MD5 is the Dataverse file's
// (medsl-mirror.ts, D-1016). Local returns are read only for the contests the contest inventory
// places (D-942 O-B). A state's file is found by its postal code or its spelled-out name (2022
// names files `ak22_cleaned.tab`, `colorado_cleaned.tab` and `2022-wa-local-precinct-general.tab`
// alike).
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import type { CsvError } from 'csv-parse';
import { parse as parseSync } from 'csv-parse/sync';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readInMemory } from '../lib/fetch/recipes/json-export.ts';
import type { FetchResult, Fetcher } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import {
  EDITION_FILES_DIR,
  EDITION_RECORD_FILE,
  datasetTempFile,
  ensureDatasetFile,
  readEditionRecord,
  rememberEditionRecord,
} from './dataset.ts';
import type { EnsureDatasetFileOptions } from './dataset.ts';
import { MEDSL_MIRRORS, loadMirrorFile } from './medsl-mirror.ts';

export const SOURCE_IDS = [
  'medsl-precinct-2018',
  'medsl-precinct-2020',
  'medsl-precinct-2022',
  'medsl-precinct-2024',
] as const;
export const MEDSL_YEARS = [2018, 2020, 2022, 2024] as const;
export type MedslYear = (typeof MEDSL_YEARS)[number];
/** The columns read (PIPE-results-money). */
export const MEDSL_COLUMNS = [
  'year',
  'stage',
  'special',
  'state_po',
  'office',
  'district',
  'candidate',
  'party_simplified',
  'writein',
  'votes',
  'magnitude',
  'date',
  'dataverse',
] as const;
/**
 * The candidate's exact party label (D-944). Every file from MEDSL_PARTY_DETAILED_FROM on must carry
 * it; an older file without it falls back to `party_simplified`.
 */
export const MEDSL_PARTY_DETAILED = 'party_detailed';
export const MEDSL_PARTY_DETAILED_FROM = 2024;
/**
 * The dataverses stage 7 reads. LOCAL rows are read for the contests the contest inventory places
 * (D-942 O-B, amending D-322), through the LOCAL reader, which gives them their place columns.
 */
export const MEDSL_READ_DATAVERSES = ['SENATE', 'HOUSE', 'STATE', 'LOCAL'] as const;

export type MedslRow = {
  year: number;
  stage: string;
  special: boolean;
  statePo: string;
  office: string;
  district: string;
  candidate: string;
  /** `party_detailed` as written, spaces collapsed; null when the file has no such column. */
  partyDetailed: string | null;
  partySimplified: string;
  writein: boolean;
  votes: number;
  magnitude: number | null;
  date: string;
  dataverse: string;
  mode: string | null;
  precinctKey: string | null;
};
export type MedslSkip = { skip: 'bad_votes' | 'bad_bool' | 'bad_date' | 'other_state' };

export type MedslYearSource =
  | {
      readonly status: 'ok';
      readonly datasetId: string;
      readonly edition: string;
      readonly sourceUrl: string;
      readonly lines: () => AsyncIterable<string>;
    }
  | {
      readonly status: 'needs_seed' | 'not_found' | 'failed';
      readonly datasetId: string;
      readonly detail: string;
    };

const DATAVERSE = 'https://dataverse.harvard.edu';
export const DATAVERSE_SEARCH_URL = `${DATAVERSE}/api/search?q=precinct&subtree=medsl&type=dataset&per_page=100`;
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;
/** The largest state file of a year is several hundred megabytes. */
const MEDSL_MAX_BYTES = 1_000_000_000;
const HEAD_BYTES = 65_536;
const DETAIL_ITEMS = 5;
const TOKEN_SPLIT = /[-_.\s]/;
/** The 51 codes a Dataverse file name may name. */
const STATE_CODES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((row) => row.code));
/**
 * The 51 names a Dataverse file name may spell out (`colorado_cleaned.tab`,
 * `south_carolina_cleaned.tab`, `louisiana_20240306.csv`), as lower-case words, the names of most
 * words first so that `west_virginia` is never read as Virginia.
 */
const STATE_NAMES: readonly { readonly code: string; readonly words: readonly string[] }[] = [
  ...PIPELINE_STATES.map((row) => ({ code: row.code, words: row.name.toLowerCase().split(' ') })),
].sort((a, b) => b.words.length - a.words.length);
/**
 * Stage values a file writes for a stage MedslRow names otherwise: Georgia's 2022 file writes its
 * December general runoff `GEN RUNOFF`. Any other value is kept as written.
 */
export const MEDSL_STAGE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'GEN RUNOFF': 'RUNOFF',
});

/** A header line without every column of MEDSL_COLUMNS; `missing` names them. */
export class MedslHeaderError extends Error {
  override readonly name = 'MedslHeaderError';
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(`the MEDSL header lacks ${missing.join(', ')}`);
    this.missing = missing;
  }
}

/** A line the CSV parser cannot read; names the line number and never its text. */
export class MedslFormatError extends Error {
  override readonly name: string = 'MedslFormatError';
  readonly line: number | null;

  constructor(line: number | null) {
    super(`malformed MEDSL file${line === null ? '' : ` at line ${String(line)}`}`);
    this.line = line;
  }
}

/**
 * The lines a spreadsheet sheet holds. A state file of exactly this many lines was cut there when
 * it was saved from a spreadsheet (California's 2022 file is), so its totals are not the count.
 */
export const SPREADSHEET_SHEET_LINES = 1_048_576;

/** A file cut at SPREADSHEET_SHEET_LINES: its year fails as a malformed file does. */
export class MedslTruncatedError extends MedslFormatError {
  override readonly name: string = 'MedslTruncatedError';
}

/**
 * A row's date as YYYY-MM-DD: written so, or written M/D/YY or M/D/YYYY (California's 2022 file
 * writes `11/8/22`) when that year is the row's `year`; null for anything else.
 */
export function medslDate(date: string, year: string): string | null {
  const text = date.trim();
  const yearText = year.trim();
  if (!/^\d{4}$/.test(yearText)) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return text;
  }
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text);
  if (match === null) {
    return null;
  }
  const [, monthText = '', dayText = '', writtenYear = ''] = match;
  const rowYear = Number(yearText);
  const fullYear =
    writtenYear.length === 4
      ? Number(writtenYear)
      : rowYear % 100 === Number(writtenYear)
        ? rowYear
        : null;
  if (fullYear !== rowYear) {
    return null;
  }
  const month = Number(monthText);
  const day = Number(dayText);
  const when = new Date(Date.UTC(fullYear, month - 1, day));
  if (when.getUTCMonth() !== month - 1 || when.getUTCDate() !== day) {
    return null;
  }
  return when.toISOString().slice(0, 10);
}

/**
 * Missing columns of MEDSL_COLUMNS in a header line (empty when complete); with a `year` from
 * MEDSL_PARTY_DETAILED_FROM on, `party_detailed` is required too.
 */
export function missingMedslColumns(
  header: readonly string[],
  year: number | null = null,
): readonly string[] {
  const names = new Set(header.map((name) => name.trim()));
  const required: readonly string[] =
    year !== null && year >= MEDSL_PARTY_DETAILED_FROM
      ? [...MEDSL_COLUMNS, MEDSL_PARTY_DETAILED]
      : MEDSL_COLUMNS;
  return required.filter((column) => !names.has(column));
}

/** The header line's delimiter and column names; MedslFormatError when the line cannot be read. */
function parseHeader(line: string): { delimiter: string; header: string[] } {
  const headerLine = line.replace(/^\uFEFF/, '');
  const delimiter = headerLine.includes('\t') ? '\t' : ',';
  try {
    const records: string[][] = parseSync(headerLine, { delimiter, relax_quotes: false });
    return { delimiter, header: (records[0] ?? []).map((name) => name.trim()) };
  } catch {
    throw new MedslFormatError(1);
  }
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** A `stage` value trimmed, upper-cased and spaces collapsed, through MEDSL_STAGE_ALIASES. */
export function medslStage(value: string): string {
  const stage = collapse(value).toUpperCase();
  return MEDSL_STAGE_ALIASES[stage] ?? stage;
}

/**
 * A non-negative whole number written with digits, or with a fraction of zeros only (some states'
 * files write `198.0`); null for anything else.
 */
function wholeNumber(value: string): number | null {
  const text = value.trim();
  if (!/^\d+(\.0+)?$/.test(text)) {
    return null;
  }
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : null;
}

function parseBool(value: string): boolean | null {
  const upper = value.trim().toUpperCase();
  return upper === 'TRUE' ? true : upper === 'FALSE' ? false : null;
}

/** One record of a state-year file as a MedslRow, or the reason it is skipped. */
function toRow(
  record: Readonly<Record<string, string>>,
  state: string,
  precinctColumns: boolean,
  modeColumn: boolean,
  detailedColumn: boolean,
): MedslRow | MedslSkip {
  const field = (name: string): string => record[name] ?? '';
  const statePo = field('state_po').trim().toUpperCase();
  if (statePo !== state) {
    return { skip: 'other_state' };
  }
  const special = parseBool(field('special'));
  const writein = parseBool(field('writein'));
  if (special === null || writein === null) {
    return { skip: 'bad_bool' };
  }
  const votes = wholeNumber(field('votes'));
  if (votes === null) {
    return { skip: 'bad_votes' };
  }
  const yearText = field('year').trim();
  const date = medslDate(field('date'), yearText);
  if (date === null) {
    return { skip: 'bad_date' };
  }
  const seats = wholeNumber(field('magnitude'));
  const magnitude = seats !== null && seats > 0 ? seats : null;
  return {
    year: Number(yearText),
    stage: medslStage(field('stage')),
    special,
    statePo,
    office: collapse(field('office')).toUpperCase(),
    district: collapse(field('district')),
    candidate: collapse(field('candidate')),
    partyDetailed: detailedColumn ? collapse(field(MEDSL_PARTY_DETAILED)) : null,
    partySimplified: collapse(field('party_simplified')),
    writein,
    votes,
    magnitude,
    date,
    dataverse: collapse(field('dataverse')).toUpperCase(),
    mode: modeColumn ? collapse(field('mode')).toUpperCase() : null,
    precinctKey: precinctColumns
      ? `${field('county_fips').trim()}|${field('jurisdiction_fips').trim()}|${collapse(field('precinct'))}`
      : null,
  };
}

/**
 * Streams the rows of one state-year file, comma or tab separated (decided from the header line).
 * Throws MedslHeaderError when a column of MEDSL_COLUMNS is missing (with a `year` from
 * MEDSL_PARTY_DETAILED_FROM on, also `party_detailed`) and MedslFormatError on a line the parser
 * cannot read. Every column outside MedslRow is dropped here.
 */
export async function* readMedslRows(
  lines: AsyncIterable<string>,
  state: string,
  year: number | null = null,
): AsyncIterable<MedslRow | MedslSkip> {
  const iterator = lines[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true) {
    throw new MedslHeaderError(missingMedslColumns([], year));
  }
  const { delimiter, header } = parseHeader(first.value);
  const missing = missingMedslColumns(header, year);
  if (missing.length > 0) {
    throw new MedslHeaderError(missing);
  }
  const names = new Set(header);
  const detailedColumn = names.has(MEDSL_PARTY_DETAILED);
  const precinctColumns = ['county_fips', 'jurisdiction_fips', 'precinct'].every((name) =>
    names.has(name),
  );
  const modeColumn = names.has('mode');
  async function* rest(): AsyncIterable<string> {
    for (;;) {
      const next = await iterator.next();
      if (next.done === true) {
        return;
      }
      yield `${next.value}\n`;
    }
  }
  const parser = parse({
    delimiter,
    columns: header,
    from_line: 1,
    relax_quotes: false,
    skip_empty_lines: true,
  });
  const source = Readable.from(rest());
  source.on('error', (error) => parser.destroy(error));
  source.pipe(parser);
  try {
    for await (const record of parser as AsyncIterable<Record<string, string>>) {
      yield toRow(record, state, precinctColumns, modeColumn, detailedColumn);
    }
  } catch (error) {
    const code = (error as Partial<CsvError> | null)?.code;
    if (typeof code === 'string' && code.startsWith('CSV_')) {
      const line = (error as Partial<CsvError>).lines;
      throw new MedslFormatError(typeof line === 'number' ? line + 1 : null);
    }
    throw error;
  } finally {
    source.unpipe(parser);
    parser.destroy();
    source.destroy();
  }
}

/** True when `head` (the first bytes of a body) is a zip, or a text whose first line holds every MEDSL column. */
export function looksLikeMedslFile(head: Uint8Array, year: number | null = null): boolean {
  if (ZIP_SIGNATURE.every((byte, i) => head[i] === byte)) {
    return true;
  }
  const text = Buffer.from(head)
    .toString('utf8')
    .replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  const names = firstLine.split(delimiter).map((name) => name.trim().replace(/^"|"$/g, ''));
  return missingMedslColumns(names, year).length === 0;
}

// --- picking a state's file ---

function tokens(name: string): readonly string[] {
  return name.split(TOKEN_SPLIT);
}

/**
 * True when a file name holds the token `local` (D-322). Such a file is a state's file only when the
 * release holds no other file of the state: 2022 names eight states' whole files
 * `2022-<st>-local-precinct-general`.
 */
function isLocal(name: string): boolean {
  return tokens(name).includes('local');
}

/** A README, a codebook or another document: never a state's returns (D-922). */
function isDocument(name: string): boolean {
  return /^(readme|codebook)/i.test(name) || /\.(md|pdf)$/i.test(name);
}

/** The file name without its extension (D-922). */
function stem(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export type DataverseFile = {
  readonly id: number;
  /** The name Dataverse publishes; for an ingested table, the name of its `.tab` conversion. */
  readonly name: string;
  /** The checksum of the uploaded file (for an ingested table, of the original upload). */
  readonly md5: string | null;
  /** The name of the original upload when Dataverse ingested the file, else null (D-922). */
  readonly originalName: string | null;
};
export type DataverseDataset = {
  readonly doi: string;
  readonly title: string;
  readonly releaseDate: string;
  readonly version: string;
  /** True when the dataset's metadata names a guestbook. */
  readonly guestbook: boolean;
  readonly files: readonly DataverseFile[];
};

/**
 * The states a file name holds as tokens (D-922): on the name without its extension, split at `-`,
 * `_`, `.` and spaces, the lower- or upper-case code directly followed or not by a two-digit year
 * (`nc24`), or the state's name spelled out in words of any case (`colorado`, `south_carolina`;
 * a name's words are taken once, so `west_virginia` is not Virginia).
 */
function stateTokens(name: string, codes: ReadonlySet<string>): readonly string[] {
  const found = new Set<string>();
  const parts = tokens(stem(name));
  const lower = parts.map((part) => part.toLowerCase());
  for (let i = 0; i < parts.length;) {
    const named = STATE_NAMES.find(({ words }) =>
      words.every((word, offset) => lower[i + offset] === word),
    );
    if (named !== undefined) {
      if (codes.has(named.code)) {
        found.add(named.code);
      }
      i += named.words.length;
      continue;
    }
    const match = /^([a-z]{2}|[A-Z]{2})(\d{2})?$/.exec(parts[i] ?? '');
    const code = match?.[1]?.toUpperCase();
    if (code !== undefined && codes.has(code)) {
      found.add(code);
    }
    i += 1;
  }
  return [...found];
}

/** The files a pick reads: documents dropped. */
function candidateFiles(dataset: DataverseDataset): readonly DataverseFile[] {
  return dataset.files.filter((file) => !isDocument(file.name));
}

/**
 * The states of a by-individual-state release (D-922): after dropping documents, at least one file
 * name holds a state token and every file name holding a state token holds exactly one. Null when
 * the dataset does not qualify.
 */
export function byStateCoverage(
  dataset: DataverseDataset,
  codes: ReadonlySet<string>,
): ReadonlySet<string> | null {
  const states = new Set<string>();
  for (const file of candidateFiles(dataset)) {
    const found = stateTokens(file.name, codes);
    if (found.length > 1) {
      return null;
    }
    const [code] = found;
    if (code !== undefined) {
      states.add(code);
    }
  }
  return states.size === 0 ? null : states;
}

/** True when the dataset is a by-individual-state release (see byStateCoverage). */
export function isByStateRelease(dataset: DataverseDataset, codes: ReadonlySet<string>): boolean {
  return byStateCoverage(dataset, codes) !== null;
}

/** A year's recorded file names by state (PIPE-results-money step 1, D-922 as changed by D-940). */
export type MedslFileAliases = Readonly<Partial<Record<number, Readonly<Record<string, string>>>>>;

/**
 * File aliases: the file of a state in a year's release whose name holds no state token, named
 * where the pick rules of D-922 find none, each recorded with the release's file list and the date
 * read in `data/sources.yaml`. An alias is used only when every row of the file carries the state's
 * `state_po`. The 2022 release's file list read on 2026-12-14 names a file the pick rules find for
 * every state (a state token, the state's whole name or a `local` file of the state), and each of
 * the eleven files the 2022 run had missed holds rows of its state only, so no year needs one.
 */
export const MEDSL_FILE_ALIASES: MedslFileAliases = Object.freeze({});

/** The release file a recorded alias names, by its published or its original name. */
function aliasFile(
  release: DataverseDataset,
  year: number,
  state: string,
  aliases: MedslFileAliases,
): DataverseFile | null {
  const name = aliases[year]?.[state];
  if (name === undefined) {
    return null;
  }
  return release.files.find((entry) => entry.name === name || entry.originalName === name) ?? null;
}

/**
 * The state's file of the year's by-state release, or why there is none (D-922). Of several
 * qualifying datasets the one covering the most states is used; a tie is `not_found` with their
 * DOIs. A file of local returns is read only when the state has no other file. Of several files of
 * the state the one with the shortest name without its extension is taken when exactly one is
 * shortest; otherwise the state is `not_found` with the file names. When the release has no file
 * of the state, a file `aliases` names for the year and state is taken and marked `alias`; its rows
 * are checked when it is read.
 */
export function pickDataverseFile(
  datasets: readonly DataverseDataset[],
  year: number,
  state: string,
  codes: ReadonlySet<string>,
  aliases: MedslFileAliases = MEDSL_FILE_ALIASES,
): { dataset: DataverseDataset; file: DataverseFile; alias?: true } | { notFound: string } {
  const releases = datasets.flatMap((dataset) => {
    if (!dataset.title.includes(String(year)) || !dataset.title.includes('Precinct')) {
      return [];
    }
    const states = byStateCoverage(dataset, codes);
    return states === null ? [] : [{ dataset, states: states.size }];
  });
  const most = Math.max(0, ...releases.map((release) => release.states));
  const top = releases.filter((release) => release.states === most);
  const [first] = top;
  if (first === undefined) {
    return { notFound: 'no_dataset' };
  }
  if (top.length > 1) {
    return {
      notFound: `several:${top
        .slice(0, DETAIL_ITEMS)
        .map((release) => release.dataset.doi)
        .join(',')}`,
    };
  }
  const release = first.dataset;
  const own = candidateFiles(release).filter((entry) =>
    stateTokens(entry.name, codes).includes(state),
  );
  const whole = own.filter((entry) => !isLocal(entry.name));
  const files = whole.length > 0 ? whole : own;
  const shortest = Math.min(...files.map((entry) => stem(entry.name).length));
  const picked = files.filter((entry) => stem(entry.name).length === shortest);
  const [file] = picked;
  if (file === undefined) {
    const alias = aliasFile(release, year, state, aliases);
    return alias === null
      ? { notFound: `no_file:${release.doi}` }
      : { dataset: release, file: alias, alias: true };
  }
  if (picked.length > 1) {
    return {
      notFound: `several:${files
        .slice(0, DETAIL_ITEMS)
        .map((entry) => entry.name)
        .join(',')}`,
    };
  }
  return { dataset: release, file };
}

// --- requests ---

const SearchSchema = z.looseObject({
  data: z.looseObject({
    items: z.array(
      z.looseObject({
        name: z.string().max(500),
        global_id: z.string().regex(/^doi:10\.\d+\/.+$/),
      }),
    ),
  }),
});
/** A guestbook id: Dataverse writes it on the dataset and on its version when one is set. */
const GuestbookIdSchema = z.int().nullable().optional();
const DatasetSchema = z.looseObject({
  data: z.looseObject({
    guestbookId: GuestbookIdSchema,
    latestVersion: z.looseObject({
      guestbookId: GuestbookIdSchema,
      releaseTime: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
      versionNumber: z.int().min(0).optional(),
      versionMinorNumber: z.int().min(0).optional(),
      files: z.array(
        z.looseObject({
          dataFile: z.looseObject({
            id: z.int().min(1),
            filename: z.string().min(1).max(300),
            originalFileName: z.string().min(1).max(300).nullable().optional(),
            md5: z.string().optional(),
            checksum: z.looseObject({ type: z.string(), value: z.string() }).optional(),
          }),
        }),
      ),
    }),
  }),
});

/** A request that did not answer with a body. */
class MedslRequestError extends Error {
  override readonly name = 'MedslRequestError';
  readonly reason: string;

  constructor(reason: string) {
    super(`a MEDSL request failed: ${reason}`);
    this.reason = reason;
  }
}

function failureReason(result: Exclude<FetchResult, { kind: 'ok' }>): string {
  switch (result.kind) {
    case 'disallowed':
      return result.reason;
    case 'error':
      return result.reason;
    case 'challenge':
      return 'challenge';
    case 'not_modified':
      return 'not_modified';
  }
}

/** The largest catalog answer read (the search and a dataset's metadata are tens of kilobytes). */
const JSON_MAX_BYTES = 20_000_000;

/** A catalog answer's bytes: from the cache, or in a dry run (which writes no cache) read in memory. */
async function answerBytes(ctx: RunContext, url: string): Promise<Uint8Array> {
  if (ctx.bucket.dryRun) {
    const read = await readInMemory(ctx.fetcher, { url, class: 'api' }, JSON_MAX_BYTES);
    if (read.kind !== 'read') {
      throw new MedslRequestError(failureReason(read));
    }
    return read.bytes;
  }
  const result = await ctx.fetcher.fetch({ url, class: 'api' });
  if (result.kind !== 'ok') {
    throw new MedslRequestError(failureReason(result));
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new MedslRequestError('not_cached');
  }
  return bytes;
}

async function fetchJson<T>(ctx: RunContext, url: string, schema: z.ZodType<T>): Promise<T> {
  const bytes = await answerBytes(ctx, url);
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new MedslRequestError('not_json');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new MedslRequestError('unexpected_json');
  }
  return parsed.data;
}

async function headOf(ctx: RunContext, key: string): Promise<Uint8Array> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return new Uint8Array();
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of found.body as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= HEAD_BYTES) {
      break;
    }
  }
  found.body.destroy();
  return new Uint8Array(Buffer.concat(chunks).subarray(0, HEAD_BYTES));
}

async function md5Of(ctx: RunContext, key: string): Promise<string | null> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return null;
  }
  const hash = createHash('md5');
  for await (const chunk of found.body as AsyncIterable<Buffer>) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

/** The text lines of a stored file: its one `.csv`, `.tab` or `.txt` member when it is a zip. */
function storedLines(ctx: RunContext, key: string, name: string): () => AsyncIterable<string> {
  return async function* lines(): AsyncIterable<string> {
    if (name.toLowerCase().endsWith('.zip')) {
      const temp = await datasetTempFile(ctx, key, '.zip');
      try {
        const members = (await listZip(temp.path)).filter((entry) =>
          /\.(csv|tab|txt)$/i.test(entry.name),
        );
        const [member] = members;
        if (member === undefined || members.length !== 1) {
          throw new MedslFormatError(null);
        }
        const body = await openZipEntry(temp.path, member.name);
        yield* createInterface({ input: body, crlfDelay: Infinity });
      } finally {
        await temp.remove();
      }
      return;
    }
    const found = await ctx.bucket.getStream(key);
    if (found === null) {
      throw new MedslFormatError(null);
    }
    yield* createInterface({ input: found.body, crlfDelay: Infinity });
  };
}

/**
 * A year's lines whose header is checked against that year's columns first (MedslHeaderError), so
 * a file from MEDSL_PARTY_DETAILED_FROM on without `party_detailed` fails its year for the state.
 * A file of exactly SPREADSHEET_SHEET_LINES lines fails at its end (MedslTruncatedError), so no
 * row of a cut file is counted.
 */
export function yearChecked(
  lines: () => AsyncIterable<string>,
  year: MedslYear,
): () => AsyncIterable<string> {
  return async function* checked(): AsyncIterable<string> {
    let count = 0;
    for await (const line of lines()) {
      count += 1;
      if (count === 1) {
        const missing = missingMedslColumns(parseHeader(line).header, year);
        if (missing.length > 0) {
          throw new MedslHeaderError(missing);
        }
      }
      yield line;
    }
    if (count === SPREADSHEET_SHEET_LINES) {
      throw new MedslTruncatedError(count);
    }
  };
}

type Downloaded = { key: string } | { status: 'needs_seed' | 'failed'; detail: string };

type StatusRecorder = {
  /** The run context with a fetcher that keeps the HTTP status of each failed download. */
  readonly ctx: RunContext;
  /** The status of the last download of a URL that ended in an error, by URL. */
  readonly statuses: Map<string, number | null>;
};
const recorders = new WeakMap<RunContext, StatusRecorder>();

/** One recorder per run context, so a download's HTTP status can be told apart (D-922). */
function recorder(ctx: RunContext): StatusRecorder {
  let found = recorders.get(ctx);
  if (found === undefined) {
    const statuses = new Map<string, number | null>();
    const fetcher: Fetcher = {
      fetch: (req) => ctx.fetcher.fetch(req),
      stream: (req, consume) => ctx.fetcher.stream(req, consume),
      async download(req, key) {
        const result = await ctx.fetcher.download(req, key);
        if (result.kind === 'error') {
          statuses.set(req.url, result.status);
        } else {
          statuses.delete(req.url);
        }
        return result;
      },
    };
    found = { ctx: Object.freeze({ ...ctx, fetcher }), statuses };
    recorders.set(ctx, found);
  }
  return found;
}

/**
 * Downloads one file of a dataset. When the dataset's metadata names a guestbook, Dataverse
 * answers the file request with HTTP 400: that is `needs_seed` with detail `guestbook` (08 14.2
 * item 9; D-922), never a guestbook response. A 400 on a dataset with no guestbook stays `failed`.
 */
async function download(
  ctx: RunContext,
  opts: EnsureDatasetFileOptions,
  guestbook: boolean,
): Promise<Downloaded> {
  const recording = recorder(ctx);
  const result = await ensureDatasetFile(recording.ctx, {
    ...opts,
    maxBytes: MEDSL_MAX_BYTES,
    perFileRecord: true,
  });
  if ('key' in result) {
    // The edition record was written through the recording context; read it into this one so
    // `datasetEntry` finds it.
    await readEditionRecord(ctx, opts.dataset, opts.edition);
    return { key: result.key };
  }
  if ('needsSeed' in result) {
    return { status: 'needs_seed', detail: 'not_the_file' };
  }
  if (guestbook && recording.statuses.get(opts.url) === 400) {
    return { status: 'needs_seed', detail: 'guestbook' };
  }
  return { status: 'failed', detail: result.failed };
}

const CATALOG_CACHE_KEY = bucketKeys.dataset('medsl-dataverse-catalog', 'latest', 'catalog.json');
/** Reuse a stored Dataverse catalog across parallel CI state jobs for 6 hours before refreshing. */
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const CachedCatalogSchema = z.object({
  fetchedAt: z.string(),
  datasets: z.array(
    z.object({
      doi: z.string(),
      title: z.string(),
      releaseDate: z.string(),
      version: z.string(),
      guestbook: z.boolean(),
      files: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          md5: z.string().nullable(),
          originalName: z.string().nullable(),
        }),
      ),
    }),
  ),
});

const catalogs = new WeakMap<RunContext, Promise<readonly DataverseDataset[]>>();

async function fetchDataverseCatalog(ctx: RunContext): Promise<readonly DataverseDataset[]> {
  const search = await fetchJson(ctx, DATAVERSE_SEARCH_URL, SearchSchema);
  const datasets: DataverseDataset[] = [];
  for (const item of search.data.items) {
    if (!/\b\d{4}\b/.test(item.name) || !item.name.includes('Precinct')) {
      continue;
    }
    const meta = await fetchJson(
      ctx,
      `${DATAVERSE}/api/datasets/:persistentId/?persistentId=${item.global_id}`,
      DatasetSchema,
    );
    const version = meta.data.latestVersion;
    datasets.push({
      doi: item.global_id,
      title: item.name,
      releaseDate: version.releaseTime.slice(0, 10),
      version: `${String(version.versionNumber ?? 0)}.${String(version.versionMinorNumber ?? 0)}`,
      guestbook: (meta.data.guestbookId ?? null) !== null || (version.guestbookId ?? null) !== null,
      files: version.files.map(({ dataFile }) => ({
        id: dataFile.id,
        name: dataFile.filename,
        originalName: dataFile.originalFileName ?? null,
        md5:
          dataFile.md5 ??
          (dataFile.checksum?.type.toUpperCase() === 'MD5' ? dataFile.checksum.value : null),
      })),
    });
  }
  return datasets;
}

/**
 * The MEDSL precinct datasets of the Dataverse with their files, read once per run context and
 * shared across parallel state jobs via a 24-hour bucket cache. If Dataverse is transiently
 * unreachable (e.g. HTTP 504), a previously cached catalog is reused so state runs stay resilient.
 */
function dataverseCatalog(ctx: RunContext): Promise<readonly DataverseDataset[]> {
  let found = catalogs.get(ctx);
  if (found === undefined) {
    found = (async () => {
      const cached = await ctx.bucket.readIndexFile(CATALOG_CACHE_KEY, CachedCatalogSchema);
      const cachedAt = cached ? Date.parse(cached.fetchedAt) : Number.NaN;
      const age = ctx.now.getTime() - cachedAt;
      if (
        ctx.isCi &&
        cached &&
        cached.datasets.length > 0 &&
        Number.isFinite(age) &&
        age >= 0 &&
        age < CATALOG_TTL_MS
      ) {
        return cached.datasets;
      }
      try {
        const datasets = await fetchDataverseCatalog(ctx);
        if (datasets.length > 0 && !ctx.bucket.dryRun) {
          await ctx.bucket.putJson(
            CATALOG_CACHE_KEY,
            { fetchedAt: ctx.now.toISOString(), datasets },
            CachedCatalogSchema,
          );
        }
        return datasets;
      } catch (error) {
        if (cached && cached.datasets.length > 0) {
          ctx.log.warn('medsl.catalog_stale_fallback', {
            fetchedAt: cached.fetchedAt,
            datasets: cached.datasets.length,
            reason: error instanceof Error ? error.message : String(error),
          });
          return cached.datasets;
        }
        throw error;
      }
    })();
    found.catch(() => {
      catalogs.delete(ctx);
    });
    catalogs.set(ctx, found);
  }
  return found;
}

/** True when a row of the file carries another state's `state_po` (an alias is then refused). */
async function holdsOtherState(
  lines: () => AsyncIterable<string>,
  state: string,
  year: MedslYear,
): Promise<boolean> {
  for await (const row of readMedslRows(lines(), state, year)) {
    if ('skip' in row && row.skip === 'other_state') {
      return true;
    }
  }
  return false;
}

/** An alias file is used only when every row carries the state's `state_po`; else `not_found`. */
async function checkedAlias(
  source: MedslYearSource,
  state: string,
  year: MedslYear,
  alias: boolean,
): Promise<MedslYearSource> {
  if (!alias || source.status !== 'ok') {
    return source;
  }
  return (await holdsOtherState(source.lines, state, year))
    ? { status: 'not_found', datasetId: source.datasetId, detail: 'alias_other_state' }
    : source;
}

async function loadDataverse(
  ctx: RunContext,
  year: MedslYear,
  state: string,
  aliases: MedslFileAliases,
): Promise<MedslYearSource> {
  const datasetId = `medsl-precinct-${String(year)}`;
  // The state asked for is always a code, so a fixture state reads like the others.
  const codes = new Set([...STATE_CODES, state]);
  const picked = pickDataverseFile(await dataverseCatalog(ctx), year, state, codes, aliases);
  if ('notFound' in picked) {
    return { status: 'not_found', datasetId, detail: picked.notFound };
  }
  return checkedAlias(
    await loadPicked(ctx, year, state, datasetId, picked),
    state,
    year,
    picked.alias === true,
  );
}

/** Reads the picked file of the release: a seeded copy, the year's mirror, or a download. */
async function loadPicked(
  ctx: RunContext,
  year: MedslYear,
  state: string,
  datasetId: string,
  picked: { dataset: DataverseDataset; file: DataverseFile },
): Promise<MedslYearSource> {
  const { dataset, file } = picked;
  const edition = dataset.releaseDate;
  const sourceUrl = `https://doi.org/${dataset.doi.slice('doi:'.length)}`;
  // An ingested table is read as it was uploaded, never as Dataverse's `.tab` conversion, and its
  // MD5 is that of the upload (D-922).
  const fileName = file.originalName ?? file.name;
  const fileUrl = `${DATAVERSE}/api/access/datafile/${String(file.id)}${
    file.originalName === null ? '' : '?format=original'
  }`;
  const where = `file=${fileName};doi=${dataset.doi};url=${fileUrl}`;
  // A file the owner seeded (`datasets seed`), or an already-stored release copy whose MD5 matches
  // the catalog entry, is read as it is without re-fetching from Dataverse.
  const record = await readEditionRecord(ctx, datasetId, edition);
  const seededKey = bucketKeys.dataset(datasetId, edition, fileName);
  const fileExists = (await ctx.bucket.head(seededKey)) !== null;
  const hasStored =
    record !== null && record.files.some((entry) => entry.name === fileName) && fileExists;
  const seeded = record?.seeded === true && hasStored;
  const verifiedStored =
    !seeded &&
    fileExists &&
    file.md5 !== null &&
    (await md5Of(ctx, seededKey)) === file.md5 &&
    looksLikeMedslFile(await headOf(ctx, seededKey), year);
  if (verifiedStored && record === null) {
    rememberEditionRecord(ctx, {
      dataset: datasetId,
      edition,
      downloaded_on: /^\d{4}-\d{2}-\d{2}$/.test(edition) ? edition : ctx.today,
      source_url: sourceUrl,
      seeded: false,
      files: [],
    });
  }
  const mirror = MEDSL_MIRRORS[year];
  if (!seeded && !verifiedStored && dataset.guestbook && mirror !== undefined) {
    // The Dataverse would answer 400 behind its guestbook: the year's GitHub copy is read instead,
    // and only a copy whose CSV has the Dataverse MD5 is used.
    const copy = await loadMirrorFile(ctx, mirror, {
      datasetId,
      edition,
      sourceUrl,
      year,
      state,
      md5: file.md5,
    });
    if (copy.status !== 'ok') {
      const reason = copy.status === 'needs_seed' ? `guestbook;${copy.detail}` : copy.detail;
      return {
        status: copy.status,
        datasetId,
        detail: `${reason};${where};mirror=${copy.url}`,
      };
    }
    return {
      status: 'ok',
      datasetId,
      edition,
      sourceUrl,
      lines: yearChecked(copy.lines, year),
    };
  }
  let key: string;
  if (seeded || verifiedStored) {
    key = seededKey;
  } else {
    const got = await download(
      ctx,
      { dataset: datasetId, edition, url: fileUrl, file: fileName, sourceUrl },
      dataset.guestbook,
    );
    if (!('key' in got)) {
      return { status: got.status, datasetId, detail: `${got.detail};${where}` };
    }
    key = got.key;
    const md5 = file.md5 === null ? null : await md5Of(ctx, key);
    if (!looksLikeMedslFile(await headOf(ctx, key)) || (file.md5 !== null && md5 !== file.md5)) {
      await ctx.bucket.delete([key]);
      return { status: 'needs_seed', datasetId, detail: `not_the_file;${where}` };
    }
  }
  return {
    status: 'ok',
    datasetId,
    edition,
    sourceUrl,
    lines: yearChecked(storedLines(ctx, key, fileName), year),
  };
}

/**
 * Finds, downloads (ensureDatasetFile) and opens the state's file of one year. A request that
 * fails is `failed` with its reason; a body that is not the file, or a file behind a guestbook,
 * is `needs_seed`; a year or state with no file, or an alias file holding another state's rows, is
 * `not_found`.
 */
const PART_SUFFIX = /\.part-[^/]+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const FALLBACK_MEDSL_SOURCE_URL = `${DATAVERSE}/dataverse/medsl`;

function pickStoredFileName(
  fileNames: readonly string[],
  year: MedslYear,
  state: string,
  codes: ReadonlySet<string>,
  aliases: MedslFileAliases,
): { name: string; isAlias: boolean } | null {
  const own = fileNames.filter(
    (name) => !isDocument(name) && stateTokens(name, codes).includes(state),
  );
  const whole = own.filter((name) => !isLocal(name));
  const files = whole.length > 0 ? whole : own;
  if (files.length > 0) {
    const shortest = Math.min(...files.map((name) => stem(name).length));
    const picked = files.filter((name) => stem(name).length === shortest);
    if (picked.length === 1 && picked[0] !== undefined) {
      return { name: picked[0], isAlias: false };
    }
    return null;
  }
  const aliasName = aliases[year]?.[state];
  if (aliasName !== undefined && fileNames.includes(aliasName)) {
    return { name: aliasName, isAlias: true };
  }
  return null;
}

/**
 * Reads an already-stored or seeded MEDSL release from the bucket when Dataverse is unreachable or
 * blocked. Checks recorded files from `_edition.json` / `_files/` first, then falls back to direct
 * objects listed under the dataset prefix. Only returns a file that exists in storage and passes
 * the MEDSL header/format probe.
 */
async function loadStoredMedslYear(
  ctx: RunContext,
  year: MedslYear,
  state: string,
  datasetId: string,
  codes: ReadonlySet<string>,
  aliases: MedslFileAliases,
  reason: string,
): Promise<MedslYearSource | null> {
  const prefix = `datasets/${datasetId}/`;
  const editions = new Set<string>();
  const objectsByEdition = new Map<string, { name: string; lastModified: Date }[]>();
  for await (const obj of ctx.bucket.list(prefix)) {
    const rest = obj.key.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) continue;
    const edition = rest.slice(0, slash);
    const rel = rest.slice(slash + 1);
    editions.add(edition);
    if (
      rel === EDITION_RECORD_FILE ||
      rel.startsWith(`${EDITION_FILES_DIR}/`) ||
      rel.includes('/') ||
      PART_SUFFIX.test(rel)
    ) {
      continue;
    }
    const list = objectsByEdition.get(edition) ?? [];
    list.push({ name: rel, lastModified: obj.lastModified });
    objectsByEdition.set(edition, list);
  }
  const ordered = [...editions].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  for (const edition of ordered) {
    const record = await readEditionRecord(ctx, datasetId, edition);
    const candidates: { name: string; isAlias: boolean; unlisted: boolean }[] = [];
    if (record !== null && record.files.length > 0) {
      const fromRecord = pickStoredFileName(
        record.files.map((entry) => entry.name),
        year,
        state,
        codes,
        aliases,
      );
      if (fromRecord !== null) {
        candidates.push({ ...fromRecord, unlisted: false });
      }
    }
    const storedObjects = objectsByEdition.get(edition) ?? [];
    if (storedObjects.length > 0) {
      const fromListing = pickStoredFileName(
        storedObjects.map((entry) => entry.name),
        year,
        state,
        codes,
        aliases,
      );
      if (
        fromListing !== null &&
        !candidates.some((candidate) => candidate.name === fromListing.name)
      ) {
        candidates.push({ ...fromListing, unlisted: true });
      }
    }
    for (const candidate of candidates) {
      const key = bucketKeys.dataset(datasetId, edition, candidate.name);
      const info = await ctx.bucket.head(key);
      if (info === null) continue;
      if (!looksLikeMedslFile(await headOf(ctx, key), year)) continue;
      const sourceUrl = record?.source_url ?? FALLBACK_MEDSL_SOURCE_URL;
      if (record === null) {
        rememberEditionRecord(ctx, {
          dataset: datasetId,
          edition,
          downloaded_on: ISO_DATE.test(edition)
            ? edition
            : info.lastModified.toISOString().slice(0, 10),
          source_url: sourceUrl,
          seeded: false,
          files: [],
        });
      }
      ctx.log.warn('medsl.stored_edition_fallback', {
        dataset: datasetId,
        edition,
        state,
        reason,
        ...(candidate.unlisted ? { unlisted: true } : {}),
      });
      const source: MedslYearSource = {
        status: 'ok',
        datasetId,
        edition,
        sourceUrl,
        lines: yearChecked(storedLines(ctx, key, candidate.name), year),
      };
      return checkedAlias(source, state, year, candidate.isAlias);
    }
  }
  return null;
}

export async function loadMedslYear(
  ctx: RunContext,
  year: MedslYear,
  state: string,
  aliases: MedslFileAliases = MEDSL_FILE_ALIASES,
): Promise<MedslYearSource> {
  const datasetId = `medsl-precinct-${String(year)}`;
  try {
    const loaded = await loadDataverse(ctx, year, state, aliases);
    if (loaded.status === 'failed') {
      const codes = new Set([...STATE_CODES, state]);
      const stored = await loadStoredMedslYear(
        ctx,
        year,
        state,
        datasetId,
        codes,
        aliases,
        loaded.detail,
      );
      if (stored !== null) {
        return stored;
      }
    }
    return loaded;
  } catch (error) {
    if (error instanceof MedslRequestError) {
      const codes = new Set([...STATE_CODES, state]);
      const stored = await loadStoredMedslYear(
        ctx,
        year,
        state,
        datasetId,
        codes,
        aliases,
        error.reason,
      );
      if (stored !== null) {
        return stored;
      }
      return { status: 'failed', datasetId, detail: error.reason };
    }
    throw error;
  }
}
