// The Tennessee Secretary of State adapter: the year's candidate lists page links one Excel list per
// office group (Governor, United States Senate and House, Tennessee Senate and House), each the
// candidates who qualified for one election. Each list is a part; `combineParts` turns every
// workbook's first sheet into rows of one CSV body, keeping every column. The lists carry each
// candidate's city of residence: `parse` reads only the allow-listed columns, by index.
//
// sos.tn.gov and its document host answer the pipeline with a "Request blocked" page, so the live
// fetch ends `challenge` or `fetch_failed`; the lists arrive as owner-saved archive captures through
// `filings seed`, whose sidecar records each capture.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { XlsxFormatError } from '../../../lib/xlsx.ts';
import { readFirstSheetSync } from '../../../lib/xlsx-sync.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot, readRawBody, recordRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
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
import { resolveOffice } from './contest-map.ts';
import { TN_SOS_PRESENCE_STATUS, tnParty } from './status-map.ts';

export const TN_SOS_SOURCE_ID = 'tn-sos';
export const TN_STATE = 'TN';
/** The host of the list files. */
export const TN_DOCUMENT_HOST = 'sos-prod.tnsosgovfiles.com';

/** The page that links a year's lists. */
export function tnListPageUrl(year: number): string {
  return `https://sos.tn.gov/elections/${String(year)}-candidate-lists`;
}

/** The sheet's columns, as the lists write them; `Party Name` on some lists is `Party` here. */
export const TN_SOS_COLUMNS: readonly string[] = ['Office', 'Candidate', 'Party', 'City'];
/** The header aliases a list's own header may use for a column of TN_SOS_COLUMNS. */
const HEADER_ALIASES: Readonly<Record<string, string>> = { 'party name': 'Party' };
/** The column that holds a candidate's city of residence: kept in the body, never parsed. */
export const TN_SOS_PERSONAL_COLUMNS: readonly string[] = ['City'];

const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...TN_SOS_COLUMNS];
const COLUMN = { label: 1, office: 2, candidate: 3, party: 4 } as const;

/** The list's placeholder for an office nobody qualified for: not a candidate, so not a row. */
const NO_CANDIDATE = /^no candidates? qualified$/iu;

const MONTHS: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * A list file's label from its own name's month and year (`Governor_Nov2026.xlsx` is
 * `November 2026`); null when the name carries none.
 */
export function tnLabelOfFile(url: string): string | null {
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  const match = /_([A-Za-z]{3})[a-z]*(\d{4})\.xlsx$/u.exec(name);
  if (match === null) {
    return null;
  }
  const month = MONTHS.find((m) => m.slice(0, 3).toLowerCase() === (match[1] ?? '').toLowerCase());
  return month === undefined ? null : `${month} ${match[2] ?? ''}`;
}

/** The month (`YYYY-MM`) a label names (`November 2026`); null when it names none. */
function monthOfLabel(label: string): string | null {
  const match = /^([A-Za-z]+) (\d{4})$/u.exec(label.trim());
  if (match === null) {
    return null;
  }
  const index = MONTHS.findIndex((m) => m.toLowerCase() === (match[1] ?? '').toLowerCase());
  return index === -1 ? null : `${match[2] ?? ''}-${String(index + 1).padStart(2, '0')}`;
}

/**
 * The election a list is for: the one Tennessee election date of the context in the label's month,
 * with the kind most of that date's elections have; null when the month holds none or several dates.
 */
export function resolveTnElection(
  label: string,
  parse: ParseContext,
): { date: string; kind: ElectionKind } | null {
  const month = monthOfLabel(label);
  if (month === null) {
    return null;
  }
  const inMonth = parse.elections.filter((election) => election.date.startsWith(`${month}-`));
  const dates = new Set(inMonth.map((election) => election.date));
  const [date] = dates;
  if (dates.size !== 1 || date === undefined) {
    return null;
  }
  const counts = new Map<ElectionKind, number>();
  for (const election of inMonth) {
    counts.set(election.kind, (counts.get(election.kind) ?? 0) + 1);
  }
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const top = ranked[0];
  if (top === undefined || (ranked[1] !== undefined && ranked[1][1] === top[1])) {
    return null;
  }
  return { date, kind: top[0] };
}

/** One field quoted RFC 4180 style. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** A part's sheet rows less its header, refused when the header is not the lists' columns. */
function partRows(part: RawPart): (string | null)[][] {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(part.body);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new FilingFormatError('a part is not a readable workbook');
    }
    throw error;
  }
  const [header, ...data] = rows;
  const named = (header ?? []).map((cell) => {
    const text = (cell ?? '').trim();
    return HEADER_ALIASES[text.toLowerCase()] ?? text;
  });
  if (
    named.length !== TN_SOS_COLUMNS.length ||
    named.some((column, index) => column !== TN_SOS_COLUMNS[index])
  ) {
    throw new FilingFormatError('a part does not have the lists header');
  }
  if (data.some((row) => row.length > TN_SOS_COLUMNS.length)) {
    throw new FilingFormatError('a row does not fit the header');
  }
  return data;
}

/** One CSV from the parts, sorted by url: `PartUrl,PartLabel,` then the lists' columns; same parts, same bytes. */
export function combineTnParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of [...parts].sort((a, b) => byteOrder(a.url, b.url))) {
    for (const row of partRows(part)) {
      const cells = TN_SOS_COLUMNS.map((_, index) => row[index] ?? '');
      lines.push([part.url, part.label ?? '', ...cells].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').replace(/\s+/gu, ' ').trim();
}

/** `<office> District N` split into the office and `District N`; the whole text and null otherwise. */
export function splitOffice(text: string): { office: string; district: string | null } {
  const match = /^(.*?)\s+(District\s+\d{1,3})$/iu.exec(text);
  if (match === null) {
    return { office: text, district: null };
  }
  return { office: (match[1] ?? '').trim(), district: (match[2] ?? '').replace(/\s+/gu, ' ') };
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields; `skip` for the no-candidate placeholder; null when it cannot be read. */
function readRecord(
  record: readonly string[],
  parse: ParseContext,
  sourceUrl: string,
): Read | 'skip' | null {
  if (record.length !== HEADER.length) {
    return null;
  }
  const officeText = cell(record, COLUMN.office);
  const name = cell(record, COLUMN.candidate);
  if (NO_CANDIDATE.test(name)) {
    return 'skip';
  }
  const label = cell(record, COLUMN.label);
  if (officeText === '' || name === '' || label === '') {
    return null;
  }
  const election = resolveTnElection(label, parse);
  if (election === null) {
    return null;
  }
  const { district } = splitOffice(officeText);
  const partyCell = cell(record, COLUMN.party);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, 'first_last'),
    office_text: officeText,
    district_text: district,
    jurisdiction_text: null,
    party: partyCell === '' ? null : tnParty(partyCell),
    filed_on: null,
    status: TN_SOS_PRESENCE_STATUS,
    election_date: election.date,
    source_url: sourceUrl,
  };
  return { row: draft, electionKind: election.kind, officeHint: resolveOffice(draft, parse) };
}

const BOM = String.fromCharCode(0xfeff);

/** Pure: the combined body of the lists to allow-listed rows. */
export function parseTnLists(raw: Uint8Array, parse: ParseContext): ParseResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== HEADER.length ||
    header.some((column, index) => column !== HEADER[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  let errors = 0;
  const partyLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    let sourceUrl: string;
    try {
      sourceUrl = new URL(cell(record, 0)).href;
    } catch {
      errors += 1;
      continue;
    }
    const read = readRecord(record, parse, sourceUrl);
    if (read === 'skip') {
      continue;
    }
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: TN_STATE,
      source: TN_SOS_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    const plain = JSON.stringify(read);
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, plain);
    rows.push({ ...read, facts: [] });
  }
  return { rows, errors, partyLabels: [...partyLabels].sort(byteOrder), statusLabels: [] };
}

function fetchError(kind: Exclude<FetchResult, { kind: 'ok' }>['kind']): FilingFetchError {
  switch (kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/** The https Excel list links of the page on the document host, in page order, each once. */
export function listLinks(html: string, pageUrl: string): string[] {
  const $ = load(html);
  const out: string[] = [];
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      continue;
    }
    if (
      url.protocol === 'https:' &&
      url.host === TN_DOCUMENT_HOST &&
      /\.xlsx$/iu.test(url.pathname) &&
      !out.includes(url.href)
    ) {
      out.push(url.href);
    }
  }
  return out;
}

/**
 * The adapter's fetch: the year's list page through `fetcher.fetch` (it holds no personal data),
 * then each Excel list it links downloaded straight into raw/filings/ (never the fetch cache), the
 * parts combined into one CSV body with `parts`. Any refusal ends the fetch with its reason.
 */
export async function fetchTnLists(ctx: AdapterContext, fetcher: Fetcher): Promise<RawSnapshot> {
  const pageUrl = tnListPageUrl(Number(ctx.run.today.slice(0, 4)));
  const page = await fetcher.fetch({ url: pageUrl, class: 'adapter', state: TN_STATE });
  if (page.kind !== 'ok') {
    throw fetchError(page.kind);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'the list page is not in the cache');
  }
  const links = listLinks(Buffer.from(html).toString('utf8'), page.finalUrl);
  if (links.length === 0) {
    throw new FilingFetchError('fetch_failed', 'the list page links no list');
  }
  const parts: RawPart[] = [];
  let last = ctx.run.now.getTime();
  for (const url of links) {
    const started = new Date(Math.max(Date.now(), last + 1000));
    last = started.getTime();
    const iso = started.toISOString();
    const bodyKey = bucketKeys.rawFilings(
      TN_STATE,
      iso.slice(0, 10),
      TN_SOS_SOURCE_ID,
      iso.slice(11, 19).replaceAll(':', ''),
      'xlsx',
    );
    const result = await fetcher.download(
      { url, class: 'adapter', state: TN_STATE, purpose: `snapshot:${TN_SOS_SOURCE_ID}` },
      bodyKey,
    );
    if (result.kind !== 'ok') {
      throw fetchError(result.kind);
    }
    await recordRawSnapshot(ctx.run.bucket, {
      bodyKey,
      url,
      fetchedAt: iso,
      status: result.status,
      etag: result.etag,
      lastModified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
    });
    parts.push({
      url,
      label: tnLabelOfFile(url),
      fetchedAt: iso,
      body: await readRawBody(ctx.run.bucket, bodyKey),
    });
  }
  const body = combineTnParts(parts);
  await mergeParts(
    ctx.run.bucket,
    TN_SOS_SOURCE_ID,
    parts.map((part) => ({ url: part.url, label: part.label, seenAt: part.fetchedAt })),
  );
  return putRawSnapshot(ctx.run.bucket, {
    state: TN_STATE,
    source: TN_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: pageUrl,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** The adapter with its own fetcher (the run's when null). */
export function createTnSos(deps: {
  readonly fetcher: Fetcher | null;
}): FilingAdapter & MultiPartSource {
  return {
    id: TN_SOS_SOURCE_ID,
    state: TN_STATE,
    class: 'fragmented',
    conditional: false,
    coversLocalOffices: false,
    fetch: (ctx) => fetchTnLists(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseTnLists,
    combineParts: combineTnParts,
  };
}

/** The Tennessee adapter; its fetch uses the run's fetcher. */
export const tnSos: FilingAdapter & MultiPartSource = createTnSos({ fetcher: null });
