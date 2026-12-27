// North Carolina's past candidacies (D-1024): the State Board's candidate files of 2018 to 2024, one
// Candidate_Listing_<year>.csv a year, read as the current adapter reads its year (PIPE-adapter-nc).
// The files before 2022 have the earlier layout, without `email`. Each file holds candidates' contact
// data (D-084): it is downloaded straight into raw/filings/, never through the fetch cache, and the
// parts are combined into one body by copying their bytes; `parse` reads allow-listed columns only.
import { parse as parseCsv } from 'csv-parse/sync';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { appendAll } from '../../../lib/arrays.ts';
import { putRawSnapshot, readRawBody, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawPart,
  RawSnapshot,
} from '../../types.ts';
import { NC_COLUMNS, NC_COLUMNS_BEFORE_2022, parseNcListText } from './adapter.ts';
import { NC_LIST_PAGE } from './fetch.ts';

/** The source id of the past years' rows. */
export const NC_HISTORY_SOURCE_ID = 'nc-sbe-history';

/** The past years read (including odd-year municipal filings) from 2018 through 2025. */
export const NC_HISTORY_YEARS: readonly number[] = Object.freeze([
  2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025,
]);

/** The candidate listing years used to verify local office term lengths (2020 through 2026). */
export const NC_TERM_HISTORY_YEARS: readonly number[] = Object.freeze([
  2020, 2021, 2022, 2023, 2024, 2025, 2026,
]);

/** Contest-level term metadata read strictly from non-personal columns of an NC SBE candidate file. */
export type NcContestTermRow = {
  readonly year: number;
  readonly electionDate: string;
  readonly countyName: string;
  readonly contestName: string;
  readonly isUnexpired: boolean;
  readonly hasPrimary: boolean | null;
  readonly isPartisan: boolean | null;
  readonly voteFor: number | null;
  readonly termYears: number;
  readonly sourceUrl: string;
};

const US_DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/u;
const WHOLE_NUMBER_RE = /^[1-9]\d*$/u;
const UNEXPIRED_CONTEST_RE = /\b(?:UNEXPIRED|UNEX|SHORT TERM|VACANCY)\b/iu;

function parseUsIsoDate(value: string): string | null {
  const m = US_DATE_RE.exec(value.trim());
  if (m === null) return null;
  const [, mm = '', dd = '', yyyy = ''] = m;
  return `${yyyy}-${mm}-${dd}`;
}

function parseBoolFlag(value: string): boolean | null {
  const upper = value.trim().toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;
  return null;
}

/**
 * Pure: extracts deduplicated contest-level term rows from one NC SBE Candidate_Listing CSV.
 * Reads only allow-listed contest metadata columns (`election_dt`, `county_name`, `contest_name`,
 * `is_unexpired`, `has_primary`, `is_partisan`, `vote_for`, `term`); candidate names and contact
 * columns are never read.
 */
export function parseNcContestTermsText(input: string, sourceUrl: string): NcContestTermRow[] {
  let text = input;
  if (text.startsWith('\uFEFF')) {
    text = text.slice(1);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is not a CSV file');
  }
  let records: string[][];
  try {
    records = parseCsv(text, {
      relax_column_count: true,
      relax_quotes: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  const layout = [NC_COLUMNS, NC_COLUMNS_BEFORE_2022].find(
    (columns) =>
      header !== undefined &&
      header.length === columns.length &&
      header.every((column, index) => column.trim() === columns[index]),
  );
  if (layout === undefined) {
    throw new FilingFormatError('the header is not the layout of the candidate file');
  }
  const idx = {
    electionDate: layout.indexOf('election_dt'),
    county: layout.indexOf('county_name'),
    contest: layout.indexOf('contest_name'),
    unexpired: layout.indexOf('is_unexpired'),
    hasPrimary: layout.indexOf('has_primary'),
    partisan: layout.indexOf('is_partisan'),
    voteFor: layout.indexOf('vote_for'),
    term: layout.indexOf('term'),
  };
  const seen = new Set<string>();
  const rows: NcContestTermRow[] = [];
  for (const record of data) {
    if (record.length !== layout.length) continue;
    const electionDate = parseUsIsoDate(record[idx.electionDate] ?? '');
    const contestName = (record[idx.contest] ?? '').trim();
    const termRaw = (record[idx.term] ?? '').trim();
    if (electionDate === null || contestName === '' || !WHOLE_NUMBER_RE.test(termRaw)) continue;
    const countyName = (record[idx.county] ?? '').trim();
    const termYears = Number(termRaw);
    const isUnexpired =
      parseBoolFlag(record[idx.unexpired] ?? '') === true || UNEXPIRED_CONTEST_RE.test(contestName);
    const hasPrimary = parseBoolFlag(record[idx.hasPrimary] ?? '');
    const isPartisan = parseBoolFlag(record[idx.partisan] ?? '');
    const vfRaw = (record[idx.voteFor] ?? '').trim();
    const voteFor = WHOLE_NUMBER_RE.test(vfRaw) ? Number(vfRaw) : null;
    const key = [
      electionDate,
      countyName,
      contestName,
      String(isUnexpired),
      String(hasPrimary),
      String(isPartisan),
      String(voteFor),
      String(termYears),
    ].join('\0');
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      year: Number(electionDate.slice(0, 4)),
      electionDate,
      countyName,
      contestName,
      isUnexpired,
      hasPrimary,
      isPartisan,
      voteFor,
      termYears,
      sourceUrl,
    });
  }
  return rows;
}

/**
 * Pure: extracts deduplicated contest-level term rows from a combined multi-year NC SBE history
 * body produced by `combineNcHistoryParts`.
 */
export function extractNcContestTerms(raw: Uint8Array): NcContestTermRow[] {
  const parts = splitParts(new TextDecoder('utf-8').decode(raw));
  if (parts.length === 0) {
    throw new FilingFormatError('the body holds no candidate file');
  }
  const rows: NcContestTermRow[] = [];
  for (const part of parts) {
    if (!LIST_URL.test(part.url)) {
      throw new FilingFormatError('a part is not a candidate file of the State Board');
    }
    appendAll(rows, parseNcContestTermsText(part.text, part.url));
  }
  return rows;
}

/** The marker line that opens each file in the combined body, followed by the file's URL. */
const PART_MARKER = '#nc-sbe-history ';

const LIST_URL =
  /^https:\/\/s3\.amazonaws\.com\/dl\.ncsbe\.gov\/Elections\/(\d{4})\/Candidate%20Filing\/Candidate_Listing_\1\.csv$/u;

/** The State Board's candidate file of a year. */
export function ncListUrl(year: number): string {
  return `https://s3.amazonaws.com/dl.ncsbe.gov/Elections/${String(year)}/Candidate%20Filing/Candidate_Listing_${String(year)}.csv`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The combined body: each part's URL on a marker line, then its bytes as they are, in byte order of
 * URL. A part whose URL is not a year's candidate file is refused with FilingFormatError.
 */
export function combineNcHistoryParts(parts: readonly RawPart[]): Uint8Array {
  const chunks: Buffer[] = [];
  for (const part of [...parts].sort((a, b) => byteOrder(a.url, b.url))) {
    if (!LIST_URL.test(part.url)) {
      throw new FilingFormatError('a part is not a candidate file of the State Board');
    }
    chunks.push(Buffer.from(`${PART_MARKER}${part.url}\n`, 'utf8'));
    chunks.push(Buffer.from(part.body));
    if (part.body.length > 0 && part.body[part.body.length - 1] !== 0x0a) {
      chunks.push(Buffer.from('\n', 'utf8'));
    }
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** The combined body's files: each with its URL and text. */
function splitParts(text: string): { url: string; text: string }[] {
  const parts: { url: string; text: string }[] = [];
  let current: { url: string; lines: string[] } | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith(PART_MARKER)) {
      if (current !== null) parts.push({ url: current.url, text: current.lines.join('\n') });
      current = { url: line.slice(PART_MARKER.length).trim(), lines: [] };
      continue;
    }
    if (current === null) {
      if (line.trim() === '') continue;
      throw new FilingFormatError('the body does not open with a candidate file');
    }
    current.lines.push(line);
  }
  if (current !== null) parts.push({ url: current.url, text: current.lines.join('\n') });
  return parts;
}

/**
 * Pure: the past years' rows, each file read by its layout (the one of 01/01/2022 or the earlier
 * one without `email`) with that file's URL as each row's source. Errors and labels are summed.
 */
export function parseNcHistory(raw: Uint8Array, parse: ParseContext): ParseResult {
  const parts = splitParts(new TextDecoder('utf-8').decode(raw));
  if (parts.length === 0) {
    throw new FilingFormatError('the body holds no candidate file');
  }
  const rows: ParsedFiling[] = [];
  const partyLabels = new Set<string>();
  let errors = 0;
  for (const part of parts) {
    if (!LIST_URL.test(part.url)) {
      throw new FilingFormatError('a part is not a candidate file of the State Board');
    }
    const result = parseNcListText(part.text, parse, {
      source: NC_HISTORY_SOURCE_ID,
      sourceUrl: part.url,
      layouts: [NC_COLUMNS, NC_COLUMNS_BEFORE_2022],
    });
    appendAll(rows, result.rows);
    errors += result.errors;
    for (const label of result.partyLabels) partyLabels.add(label);
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/** `raw/filings/NC/<YYYY-MM-DD>/nc-sbe-history/<HHMMSS>Z.csv` for the UTC time of `at`. */
function partKey(at: Date): string {
  const iso = at.toISOString();
  return bucketKeys.rawFilings(
    'NC',
    iso.slice(0, 10),
    NC_HISTORY_SOURCE_ID,
    iso.slice(11, 19).replaceAll(':', ''),
    'csv',
  );
}

/**
 * The fetch: each past year's file downloaded into raw/filings/ (a part's key a second after the
 * last), then the parts combined into one body. A year whose file answers 404 is left out and
 * logged by year; no file at all fails the source.
 */
export async function fetchNcHistory(ctx: AdapterContext, fetcher: Fetcher): Promise<RawSnapshot> {
  const parts: RawPart[] = [];
  let at = ctx.run.now.getTime();
  for (const year of NC_HISTORY_YEARS) {
    at += 1000;
    const started = new Date(at);
    const url = ncListUrl(year);
    const bodyKey = partKey(started);
    const result = await fetcher.download(
      { url, class: 'adapter', state: 'NC', purpose: `snapshot:${NC_HISTORY_SOURCE_ID}` },
      bodyKey,
    );
    if (result.kind === 'error' && result.status === 404) {
      ctx.run.log.warn('nc_history.year_missing', { year });
      continue;
    }
    if (result.kind !== 'ok') {
      throw new FilingFetchError(
        result.kind === 'disallowed' || result.kind === 'challenge' ? result.kind : 'fetch_failed',
      );
    }
    await recordRawSnapshot(ctx.run.bucket, {
      bodyKey,
      url,
      fetchedAt: started.toISOString(),
      status: result.status,
      etag: result.etag,
      lastModified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
    });
    parts.push({
      url,
      label: String(year),
      fetchedAt: started.toISOString(),
      body: await readRawBody(ctx.run.bucket, bodyKey),
    });
  }
  if (parts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no past candidate file could be read');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: 'NC',
    source: NC_HISTORY_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: combineNcHistoryParts(parts),
    url: NC_LIST_PAGE,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** The past years' adapter with its own fetcher, or the run's when `fetcher` is null. */
export function createNcSbeHistory(deps: {
  fetcher: Fetcher | null;
}): FilingAdapter & MultiPartSource {
  return {
    id: NC_HISTORY_SOURCE_ID,
    state: 'NC',
    class: 'single_file',
    // Four files; a past year's file seldom changes, so a weekly run is enough (D-083 is for one file).
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchNcHistory(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseNcHistory,
    combineParts: combineNcHistoryParts,
  };
}

/** North Carolina's past years' adapter (D-1024); its fetch uses the run's fetcher. */
export const ncSbeHistory: FilingAdapter & MultiPartSource = createNcSbeHistory({ fetcher: null });
