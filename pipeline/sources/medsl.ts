// MEDSL precinct-level returns by individual state for the general elections of 2018 to 2024
// (PIPE-results-money; D-322, D-331, D-332): the 2024 files from the lab's GitHub
// repository, the other years from the Harvard Dataverse. Every request goes through the fetcher,
// every file through ensureDatasetFile; a file behind a guestbook form is never fetched past the
// form (needs_seed). Local returns are never read (D-322).
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { parse } from 'csv-parse';
import type { CsvError } from 'csv-parse';
import { parse as parseSync } from 'csv-parse/sync';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { datasetTempFile, ensureDatasetFile, readEditionRecord } from './dataset.ts';
import type { EnsureDatasetFileOptions } from './dataset.ts';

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
/** LOCAL is never used (D-322). */
export const MEDSL_READ_DATAVERSES = ['SENATE', 'HOUSE', 'STATE'] as const;

export type MedslRow = {
  year: number;
  stage: string;
  special: boolean;
  statePo: string;
  office: string;
  district: string;
  candidate: string;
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

export const GITHUB_REPOSITORY = 'MEDSL/2024-elections-official';
const GITHUB_API = `https://api.github.com/repos/${GITHUB_REPOSITORY}`;
const RAW_HOST = `https://raw.githubusercontent.com/${GITHUB_REPOSITORY}`;
const MEDIA_HOST = `https://media.githubusercontent.com/media/${GITHUB_REPOSITORY}`;
const DATAVERSE = 'https://dataverse.harvard.edu';
export const DATAVERSE_SEARCH_URL = `${DATAVERSE}/api/search?q=precinct&subtree=medsl&type=dataset&per_page=100`;
const LFS_POINTER = 'version https://git-lfs.github.com/spec/v1';
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;
/** The largest state file of a year is several hundred megabytes. */
const MEDSL_MAX_BYTES = 1_000_000_000;
const HEAD_BYTES = 65_536;
const DETAIL_ITEMS = 5;
const TOKEN_SPLIT = /[-_.]/;
/** The 51 codes a Dataverse file name may name. */
const STATE_CODES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((row) => row.code));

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
  override readonly name = 'MedslFormatError';
  readonly line: number | null;

  constructor(line: number | null) {
    super(`malformed MEDSL file${line === null ? '' : ` at line ${String(line)}`}`);
    this.line = line;
  }
}

/** Missing columns of MEDSL_COLUMNS in a header line (empty when complete). */
export function missingMedslColumns(header: readonly string[]): readonly string[] {
  const names = new Set(header.map((name) => name.trim()));
  return MEDSL_COLUMNS.filter((column) => !names.has(column));
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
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
  const date = field('date').trim();
  const yearText = field('year').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}$/.test(yearText)) {
    return { skip: 'bad_date' };
  }
  const seats = wholeNumber(field('magnitude'));
  const magnitude = seats !== null && seats > 0 ? seats : null;
  return {
    year: Number(yearText),
    stage: collapse(field('stage')).toUpperCase(),
    special,
    statePo,
    office: collapse(field('office')).toUpperCase(),
    district: collapse(field('district')),
    candidate: collapse(field('candidate')),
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
 * Throws MedslHeaderError when a column of MEDSL_COLUMNS is missing and MedslFormatError on a line
 * the parser cannot read. Every column outside MedslRow is dropped here.
 */
export async function* readMedslRows(
  lines: AsyncIterable<string>,
  state: string,
): AsyncIterable<MedslRow | MedslSkip> {
  const iterator = lines[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true) {
    throw new MedslHeaderError([...MEDSL_COLUMNS]);
  }
  const headerLine = first.value.replace(/^\uFEFF/, '');
  const delimiter = headerLine.includes('\t') ? '\t' : ',';
  let header: string[];
  try {
    const records: string[][] = parseSync(headerLine, { delimiter, relax_quotes: false });
    header = (records[0] ?? []).map((name) => name.trim());
  } catch {
    throw new MedslFormatError(1);
  }
  const missing = missingMedslColumns(header);
  if (missing.length > 0) {
    throw new MedslHeaderError(missing);
  }
  const names = new Set(header);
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
      yield toRow(record, state, precinctColumns, modeColumn);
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
export function looksLikeMedslFile(head: Uint8Array): boolean {
  if (ZIP_SIGNATURE.every((byte, i) => head[i] === byte)) {
    return true;
  }
  const text = Buffer.from(head)
    .toString('utf8')
    .replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  const names = firstLine.split(delimiter).map((name) => name.trim().replace(/^"|"$/g, ''));
  return missingMedslColumns(names).length === 0;
}

// --- picking a state's file ---

function tokens(name: string): readonly string[] {
  return name.split(TOKEN_SPLIT);
}

/** True when a path's segment or file name holds the token `local` (D-322). */
function isLocal(path: string): boolean {
  return path.split('/').some((segment) => tokens(segment).includes('local'));
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * The 2024 file of a state among the repository's paths: after dropping local returns, the one
 * path whose file name holds the lower-case state code and the word `precinct` as tokens and ends
 * `.csv` or `.zip`. Zero or several matches give `not_found` with the matching paths.
 */
export function pick2024Path(
  paths: readonly string[],
  state: string,
): { path: string } | { notFound: string } {
  const code = state.toLowerCase();
  const matches = paths.filter((path) => {
    if (isLocal(path)) {
      return false;
    }
    const name = baseName(path);
    const parts = tokens(name);
    return parts.includes(code) && parts.includes('precinct') && /\.(csv|zip)$/.test(name);
  });
  const [only] = matches;
  if (only !== undefined && matches.length === 1) {
    return { path: only };
  }
  return {
    notFound:
      matches.length === 0 ? 'no_file' : `several:${matches.slice(0, DETAIL_ITEMS).join(',')}`,
  };
}

export type DataverseFile = {
  readonly id: number;
  readonly name: string;
  readonly md5: string | null;
};
export type DataverseDataset = {
  readonly doi: string;
  readonly title: string;
  readonly releaseDate: string;
  readonly version: string;
  readonly files: readonly DataverseFile[];
};

/** The state codes a file name holds as tokens, lower- or upper-case. */
function stateTokens(name: string, codes: ReadonlySet<string>): readonly string[] {
  const found = new Set<string>();
  for (const part of tokens(name)) {
    if (/^[a-z]{2}$/.test(part) || /^[A-Z]{2}$/.test(part)) {
      const code = part.toUpperCase();
      if (codes.has(code)) {
        found.add(code);
      }
    }
  }
  return [...found];
}

/**
 * The by-individual-state release among a year's datasets: after dropping local files, at least
 * one file name holds a state token, every file name holding a state token holds exactly one, and
 * no state has two files.
 */
export function isByStateRelease(dataset: DataverseDataset, codes: ReadonlySet<string>): boolean {
  const perState = new Map<string, number>();
  let any = false;
  for (const file of dataset.files) {
    if (isLocal(file.name)) {
      continue;
    }
    const found = stateTokens(file.name, codes);
    if (found.length === 0) {
      continue;
    }
    if (found.length > 1) {
      return false;
    }
    any = true;
    const code = found[0] ?? '';
    perState.set(code, (perState.get(code) ?? 0) + 1);
  }
  return any && [...perState.values()].every((count) => count === 1);
}

/** The state's file of the year's one by-state release, or why there is none. */
export function pickDataverseFile(
  datasets: readonly DataverseDataset[],
  year: number,
  state: string,
  codes: ReadonlySet<string>,
): { dataset: DataverseDataset; file: DataverseFile } | { notFound: string } {
  const ofYear = datasets.filter(
    (dataset) => dataset.title.includes(String(year)) && dataset.title.includes('Precinct'),
  );
  const releases = ofYear.filter((dataset) => isByStateRelease(dataset, codes));
  const [release] = releases;
  if (release === undefined) {
    return { notFound: 'no_dataset' };
  }
  if (releases.length > 1) {
    return {
      notFound: `several:${releases
        .slice(0, DETAIL_ITEMS)
        .map((dataset) => dataset.doi)
        .join(',')}`,
    };
  }
  const file = release.files.find(
    (entry) => !isLocal(entry.name) && stateTokens(entry.name, codes).includes(state),
  );
  return file === undefined ? { notFound: `no_file:${release.doi}` } : { dataset: release, file };
}

// --- requests ---

const CommitSchema = z.looseObject({
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  commit: z.looseObject({
    committer: z.looseObject({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}T/) }),
  }),
});
const TreeSchema = z.looseObject({
  tree: z.array(z.looseObject({ path: z.string().min(1).max(500), type: z.string() })),
});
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
const DatasetSchema = z.looseObject({
  data: z.looseObject({
    latestVersion: z.looseObject({
      releaseTime: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
      versionNumber: z.int().min(0).optional(),
      versionMinorNumber: z.int().min(0).optional(),
      files: z.array(
        z.looseObject({
          dataFile: z.looseObject({
            id: z.int().min(1),
            filename: z.string().min(1).max(300),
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

async function fetchJson<T>(ctx: RunContext, url: string, schema: z.ZodType<T>): Promise<T> {
  const result = await ctx.fetcher.fetch({ url, class: 'api' });
  if (result.kind !== 'ok') {
    throw new MedslRequestError(failureReason(result));
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new MedslRequestError('not_cached');
  }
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

type Downloaded = { key: string } | { status: 'needs_seed' | 'failed'; detail: string };

async function download(ctx: RunContext, opts: EnsureDatasetFileOptions): Promise<Downloaded> {
  const result = await ensureDatasetFile(ctx, { ...opts, maxBytes: MEDSL_MAX_BYTES });
  if ('key' in result) {
    return { key: result.key };
  }
  return 'needsSeed' in result
    ? { status: 'needs_seed', detail: 'not_the_file' }
    : { status: 'failed', detail: result.failed };
}

const DATASET_2024 = 'medsl-precinct-2024';

async function load2024(ctx: RunContext, state: string): Promise<MedslYearSource> {
  const commit = await fetchJson(ctx, `${GITHUB_API}/commits/main`, CommitSchema);
  const tree = await fetchJson(
    ctx,
    `${GITHUB_API}/git/trees/${commit.sha}?recursive=1`,
    TreeSchema,
  );
  const picked = pick2024Path(
    tree.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path),
    state,
  );
  if ('notFound' in picked) {
    return { status: 'not_found', datasetId: DATASET_2024, detail: picked.notFound };
  }
  const edition = commit.commit.committer.date.slice(0, 10);
  const file = baseName(picked.path);
  const encoded = picked.path.split('/').map(encodeURIComponent).join('/');
  const sourceUrl = `https://github.com/${GITHUB_REPOSITORY}/blob/${commit.sha}/${encoded}`;
  const base = { dataset: DATASET_2024, edition, file, sourceUrl } as const;
  let got = await download(ctx, { ...base, url: `${RAW_HOST}/${commit.sha}/${encoded}` });
  if ('key' in got) {
    const head = Buffer.from(await headOf(ctx, got.key)).toString('utf8');
    if (head.startsWith(LFS_POINTER)) {
      // The raw host serves a pointer for a file stored with Git LFS; the media host serves the
      // file. A context of its own lets the same file be fetched again in this run.
      got = await download(
        { ...ctx },
        {
          ...base,
          url: `${MEDIA_HOST}/${commit.sha}/${encoded}`,
          unconditional: true,
        },
      );
    }
  }
  if (!('key' in got)) {
    return { status: got.status, datasetId: DATASET_2024, detail: `${got.detail};file=${file}` };
  }
  if (!looksLikeMedslFile(await headOf(ctx, got.key))) {
    await ctx.bucket.delete([got.key]);
    return { status: 'needs_seed', datasetId: DATASET_2024, detail: `not_the_file;file=${file}` };
  }
  return {
    status: 'ok',
    datasetId: DATASET_2024,
    edition,
    sourceUrl,
    lines: storedLines(ctx, got.key, file),
  };
}

const catalogs = new WeakMap<RunContext, Promise<readonly DataverseDataset[]>>();

/** The MEDSL precinct datasets of the Dataverse with their files, read once per run context. */
function dataverseCatalog(ctx: RunContext): Promise<readonly DataverseDataset[]> {
  let found = catalogs.get(ctx);
  if (found === undefined) {
    found = (async () => {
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
          files: version.files.map(({ dataFile }) => ({
            id: dataFile.id,
            name: dataFile.filename,
            md5:
              dataFile.md5 ??
              (dataFile.checksum?.type.toUpperCase() === 'MD5' ? dataFile.checksum.value : null),
          })),
        });
      }
      return datasets;
    })();
    found.catch(() => {
      catalogs.delete(ctx);
    });
    catalogs.set(ctx, found);
  }
  return found;
}

async function loadDataverse(
  ctx: RunContext,
  year: Exclude<MedslYear, 2024>,
  state: string,
): Promise<MedslYearSource> {
  const datasetId = `medsl-precinct-${String(year)}`;
  const picked = pickDataverseFile(await dataverseCatalog(ctx), year, state, STATE_CODES);
  if ('notFound' in picked) {
    return { status: 'not_found', datasetId, detail: picked.notFound };
  }
  const { dataset, file } = picked;
  const edition = dataset.releaseDate;
  const sourceUrl = `https://doi.org/${dataset.doi.slice('doi:'.length)}`;
  const fileUrl = `${DATAVERSE}/api/access/datafile/${String(file.id)}`;
  const where = `file=${file.name};doi=${dataset.doi};url=${fileUrl}`;
  // A file the owner seeded (`datasets seed`) is read as it is and never fetched over.
  const record = await readEditionRecord(ctx, datasetId, edition);
  const seededKey = bucketKeys.dataset(datasetId, edition, file.name);
  const seeded =
    record?.seeded === true &&
    record.files.some((entry) => entry.name === file.name) &&
    (await ctx.bucket.head(seededKey)) !== null;
  let key: string;
  if (seeded) {
    key = seededKey;
  } else {
    const got = await download(ctx, {
      dataset: datasetId,
      edition,
      url: fileUrl,
      file: file.name,
      sourceUrl,
    });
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
  return { status: 'ok', datasetId, edition, sourceUrl, lines: storedLines(ctx, key, file.name) };
}

/**
 * Finds, downloads (ensureDatasetFile) and opens the state's file of one year. A request that
 * fails is `failed` with its reason; a body that is not the file (a guestbook form) is
 * `needs_seed`; a year or state with no file is `not_found`.
 */
export async function loadMedslYear(
  ctx: RunContext,
  year: MedslYear,
  state: string,
): Promise<MedslYearSource> {
  const datasetId = `medsl-precinct-${String(year)}`;
  try {
    return year === 2024 ? await load2024(ctx, state) : await loadDataverse(ctx, year, state);
  } catch (error) {
    if (error instanceof MedslRequestError) {
      return { status: 'failed', datasetId, detail: error.reason };
    }
    throw error;
  }
}
