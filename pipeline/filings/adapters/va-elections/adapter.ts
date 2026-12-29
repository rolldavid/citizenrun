// The Virginia Department of Elections adapter (PIPE-adapter-va): the HTML candidate list pages of
// the index, every office from the U.S. Senate down to town councils, status `qualified`. The pages
// carry each candidate's campaign email, phone and address (D-084): `combineParts` copies the table
// cells into the snapshot body only, and `parse` reads each row by the indexes of its allow-listed
// columns, so no contact column is ever read into a variable. Never a spreadsheet link (pages.ts).
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fact } from '../../../lib/facts.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { mergeFacts } from '../../cross-check.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import {
  putRawSnapshot,
  rawSnapshotKey,
  readRawBody,
  recordRawSnapshot,
} from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { PRESENCE_STATUS } from '../../status-map.ts';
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
import { isLocalSpecial, resolveOffice } from './contest-map.ts';
import { resolveVaElection } from './elections.ts';
import { vaNotRunningFacts, vaQuote, vaRowFacts } from './facts.ts';
import {
  VA_INDEX_URL,
  VA_LOCAL_PARTY_YEARS,
  VA_PREVIOUS_INDEX_URL,
  VA_SOURCE_ID,
  VA_STATE,
  listPageUrls,
  listPreviousLocalPartyPageUrls,
} from './pages.ts';
import { vaParty } from './status-map.ts';
import { extractVaXlsxRows, isXlsxBytes, looksLikeListHeader } from './xlsx.ts';

/** The list table's header, in order, as the pages write it (the first row of the table, no th cells). */
export const VA_COLUMNS: readonly string[] = [
  'Locality',
  'Office Ballot Order',
  'Party Ballot Order',
  'Office Title',
  'District',
  'Number of Seats',
  'Office Term',
  'Special Office Unexpired Term End Date',
  'Candidate Party',
  'Candidate Name',
  'Incumbent',
  'Campaign Email',
  'Campaign Website',
  'Campaign Phone',
  'Campaign Address Line 1',
  'Campaign Address Line 2',
  'Campaign City',
  'Campaign State',
  'Campaign Zip',
];

/** The campaign's email, phone and address columns, as headed on the pages; `parse` never reads them. */
export const VA_CONTACT_COLUMNS: readonly string[] = [
  'Campaign Email',
  'Campaign Phone',
  'Campaign Address Line 1',
  'Campaign Address Line 2',
  'Campaign City',
  'Campaign State',
  'Campaign Zip',
];

/** `Candidate Name` is written first name first (`Jane Q. Public Jr.`); a comma appears only before some suffixes. */
export const VA_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The two columns the combined body adds before the table's own. */
const PREFIX = ['PartUrl', 'PartLabel'] as const;
const HEADER: readonly string[] = [...PREFIX, ...VA_COLUMNS];

function at(column: string): number {
  return HEADER.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  url: 0,
  label: 1,
  locality: at('Locality'),
  office: at('Office Title'),
  district: at('District'),
  seats: at('Number of Seats'),
  term: at('Office Term'),
  party: at('Candidate Party'),
  name: at('Candidate Name'),
  incumbent: at('Incumbent'),
} as const;

/**
 * The fewest fields a row may have: every allow-listed column. A few rows of the pages lack a trailing
 * contact cell; their allow-listed cells are in place, which the Incumbent check confirms.
 */
const MIN_FIELDS = COLUMN.incumbent + 1;
const INCUMBENT = /^(?:yes|no)$/i;
/** The jurisdiction of a row of a page with no locality column (the federal page). */
const STATEWIDE_JURISDICTION = 'Virginia';

/** The jurisdiction of a filing seen in `localities`: Virginia when a copy came from a page with no locality, the one locality, else null. */
function jurisdictionOf(localities: ReadonlySet<string | null>): string | null {
  if (localities.has(STATEWIDE_JURISDICTION)) {
    return STATEWIDE_JURISDICTION;
  }
  const [only] = localities;
  return localities.size === 1 ? (only ?? null) : null;
}

const BOM = String.fromCharCode(0xfeff);

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function cellText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

/**
 * The federal page's table header: no locality, ballot order, seats or term columns. Its rows are
 * placed under VA_COLUMNS by column name, the missing cells empty.
 */
export const VA_FEDERAL_COLUMNS: readonly string[] = [
  'Office Title',
  'District',
  'Candidate Party',
  'Candidate Name',
  'Incumbent',
  'Campaign Email',
  'Campaign Website',
  'Campaign Phone',
  'Campaign Address Line 1',
  'Campaign Address Line 2',
  'Campaign City',
  'Campaign State',
  'Campaign Zip',
];

/** The table layouts the pages use; a table with any other header is not a candidate table. */
const LAYOUTS: readonly (readonly string[])[] = [VA_COLUMNS, VA_FEDERAL_COLUMNS];

/** Set of contact/PII column names dropped immediately while reading HTML tables. */
const VA_CONTACT_COLUMN_SET: ReadonlySet<string> = new Set(VA_CONTACT_COLUMNS);

/** A table row's cells under VA_COLUMNS: drops all contact/address/phone/email columns while reading. */
function underColumns(layout: readonly string[], cells: readonly string[]): string[] {
  const placed = VA_COLUMNS.map(() => '');
  cells.forEach((value, index) => {
    const column = layout[index];
    if (column === undefined || VA_CONTACT_COLUMN_SET.has(column)) {
      return;
    }
    const target = VA_COLUMNS.indexOf(column);
    if (target !== -1) {
      placed[target] = value;
    }
  });
  return placed;
}

/** The rows of each candidate table of an HTML page or `.xlsx` spreadsheet under VA_COLUMNS, headers left out, and the page's heading; FilingFormatError for a part with no candidate table. */
function tableRows(part: RawPart): { rows: string[][]; heading: string } {
  if (isXlsxBytes(part.body) || /\.xlsx$/i.test(part.url)) {
    return extractVaXlsxRows(part.body, VA_COLUMNS);
  }
  let text = Buffer.from(part.body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  const $ = load(text);
  const rows: string[][] = [];
  let tables = 0;
  for (const table of $('table').toArray()) {
    const [first, ...rest] = $(table).find('tr').toArray();
    if (first === undefined) {
      continue;
    }
    const header = $(first)
      .find('td,th')
      .toArray()
      .map((cell) => cellText($(cell).text()));
    const layout = LAYOUTS.find(
      (columns) => header.length === columns.length && header.every((h, i) => h === columns[i]),
    );
    if (layout === undefined) {
      if (looksLikeListHeader(header)) {
        rows.push(VA_COLUMNS.map(() => ''));
      }
      continue;
    }
    tables += 1;
    for (const tr of rest) {
      const cells = $(tr)
        .find('td,th')
        .toArray()
        .map((cell) => cellText($(cell).text()));
      if (cells.some((cell) => cell !== '')) {
        rows.push(underColumns(layout, cells));
      }
    }
  }
  if (tables === 0) {
    throw new FilingFormatError('a part has no candidate table with a list header');
  }
  return { rows, heading: cellText($('h1').first().text()) };
}

/**
 * One CSV from the list pages, parts sorted by url then label: `PartUrl,PartLabel,` then VA_COLUMNS,
 * each table row prefixed with its page's URL and label (the page's heading when the part has no
 * label); every field quoted, `\r\n` line ends. Same parts, same bytes.
 */
export function combineVaParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of sorted) {
    const { rows, heading } = tableRows(part);
    const label = part.label ?? heading;
    for (const row of rows) {
      lines.push([part.url, label, ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** The FilingFetchError of a refused or failed request. */
function fetchError(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

type VaDeps = {
  /** The fetcher, or null for the run's. */
  readonly fetcher: Fetcher | null;
  /** The clock a page request's start time is read from. */
  readonly clock: () => Date;
};

/**
 * The adapter's fetch: the index through `fetcher.fetch` (falling back to the previous candidate
 * lists page when the index links no current list), then each list page or `.xlsx` spreadsheet,
 * one at a time, downloaded straight into raw/filings/, combined into one body with `parts`.
 * When no list is currently linked and an earlier snapshot exists, returns null (`not_modified`).
 */
export async function fetchVaLists(ctx: AdapterContext, deps: VaDeps): Promise<RawSnapshot | null> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const readIndex = async (
    url: string,
  ): Promise<readonly { readonly url: string; readonly label: string }[]> => {
    const res = await fetcher.fetch({ url, class: 'adapter', state: VA_STATE });
    if (res.kind !== 'ok') {
      throw fetchError(res);
    }
    const html = await ctx.run.bucket.getBytes(res.cacheKey);
    if (html === null) {
      throw new FilingFetchError('fetch_failed', 'the index is not in the cache');
    }
    return listPageUrls(Buffer.from(html).toString('utf8'), res.finalUrl, ctx.run.today);
  };
  let pages = await readIndex(VA_INDEX_URL);
  if (pages.length === 0) {
    pages = await readIndex(VA_PREVIOUS_INDEX_URL);
  }
  if (pages.length === 0) {
    if (ctx.previous !== null) {
      return null;
    }
    throw new FilingFetchError('fetch_failed', 'the index links no list page');
  }
  const parts: RawPart[] = [];
  let last = 0;
  for (const page of pages) {
    // Each page's key carries its request's start time, at least a second after the last, so no
    // two pages of one run share a key.
    const started = new Date(Math.max(deps.clock().getTime(), last + 1000));
    last = started.getTime();
    const ext = /\.xlsx$/i.test(page.url) ? 'xlsx' : 'html';
    const bodyKey = rawSnapshotKey(VA_STATE, VA_SOURCE_ID, started, ext);
    const result = await fetcher.download(
      { url: page.url, class: 'adapter', state: VA_STATE, purpose: `snapshot:${VA_SOURCE_ID}` },
      bodyKey,
    );
    if (result.kind !== 'ok') {
      throw fetchError(result);
    }
    await recordRawSnapshot(ctx.run.bucket, {
      bodyKey,
      url: page.url,
      fetchedAt: started.toISOString(),
      status: result.status,
      etag: result.etag,
      lastModified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
    });
    parts.push({
      url: page.url,
      label: page.label,
      fetchedAt: started.toISOString(),
      body: await readRawBody(ctx.run.bucket, bodyKey),
    });
  }
  const body = combineVaParts(parts);
  await mergeParts(
    ctx.run.bucket,
    VA_SOURCE_ID,
    parts.map((part) => ({ url: part.url, label: part.label, seenAt: part.fetchedAt })),
  );
  return putRawSnapshot(ctx.run.bucket, {
    state: VA_STATE,
    source: VA_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: VA_INDEX_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** The fields of one record `parse` keeps, read by index. */
type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
  readonly incumbent: string;
  readonly facts: readonly Fact[];
};

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** The office slug facts may be written on: a placed office that is not a placeholder (a whole body with no template). */
function factOffice(officeHint: string | null, parse: ParseContext): string | null {
  if (officeHint === null) {
    return null;
  }
  const office = parse.offices.find((candidate) => candidate.slug === officeHint);
  return office === undefined || office.placeholder ? null : officeHint;
}

/** One record to its allow-listed fields, or null when it is short, a required field is empty or its election cannot be placed. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length < MIN_FIELDS || record.length > HEADER.length) {
    return null;
  }
  const url = cell(record, COLUMN.url);
  const label = cell(record, COLUMN.label);
  const name = cell(record, COLUMN.name);
  const office = cell(record, COLUMN.office);
  const incumbent = cell(record, COLUMN.incumbent);
  if (
    url === '' ||
    name === '' ||
    office === '' ||
    (incumbent !== '' && !INCUMBENT.test(incumbent))
  ) {
    return null;
  }
  const first = resolveVaElection(label, null, parse);
  if (first === null) {
    return null;
  }
  const locality = cell(record, COLUMN.locality);
  const district = cell(record, COLUMN.district);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, VA_NAME_FORMAT),
    office_text: office,
    district_text: district === '' ? null : district,
    jurisdiction_text: locality === '' ? STATEWIDE_JURISDICTION : locality,
    party: vaParty(cell(record, COLUMN.party)),
    // Virginia publishes no filing date and has no "filed" stage (D-325).
    filed_on: null,
    status: PRESENCE_STATUS.VA,
    election_date: first.date,
    source_url: url,
  };
  const officeHint = resolveOffice(draft, parse);
  const election = resolveVaElection(label, officeHint, parse) ?? first;
  // A dated general list may explicitly mark individual contests as special.
  const kind = election.kind === 'general' && isLocalSpecial(office) ? 'special' : election.kind;
  const seats = cell(record, COLUMN.seats);
  const term = cell(record, COLUMN.term);
  return {
    row: { ...draft, election_date: election.date },
    electionKind: kind,
    officeHint,
    incumbent,
    facts: vaRowFacts({
      // A vacancy does not establish a regular term or the number of seats on a body.
      officeSlug: kind === 'special' ? null : factOffice(officeHint, parse),
      seatsText: seats,
      termText: term,
      quote: vaQuote({ locality, office, district, seats, term }),
      sourceUrl: url,
      checkedAt: parse.checkedAt,
    }),
  };
}

/** True when two reads of one key are one filing: they agree on every kept field but the locality and the page. */
function sameFiling(a: Read, b: Read): boolean {
  const plain = (read: Read): string =>
    JSON.stringify({
      ...read.row,
      jurisdiction_text: null,
      source_url: null,
      kind: read.electionKind,
      hint: read.officeHint,
      incumbent: read.incumbent.toLowerCase(),
    });
  return plain(a) === plain(b);
}

/** The officers a city may share with a county: one race, listed under each of the two. */
const SHARED_OFFICER =
  /^(?:sheriff|treasurer|commonwealth['’]s attorney|clerk of (?:the )?(?:circuit )?court|commissioner of (?:the )?revenue)$/iu;
const inCity = (read: Read): boolean => /\bcity$/iu.test(read.row.jurisdiction_text ?? '');
const inCounty = (read: Read): boolean => /\bcounty$/iu.test(read.row.jurisdiction_text ?? '');

/** True when two reads of one key are the race of an officer a city shares with a county. */
function sharedOfficer(a: Read, b: Read): boolean {
  return (
    SHARED_OFFICER.test(a.row.office_text) &&
    ((inCity(a) && inCounty(b)) || (inCounty(a) && inCity(b))) &&
    sameFiling(a, { ...b, officeHint: a.officeHint })
  );
}

/** Pure: the combined body of the list pages to allow-listed rows and office facts. */
function parseVaLists(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== HEADER.length ||
    header.some((column, index) => column.trim() !== HEADER[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  let errors = 0;
  // A federal or General Assembly seat is listed once per locality, and a filing can be on several
  // pages (all offices, and federal or local): its copies are one filing.
  const filings = new Map<string, { read: Read; readonly localities: Set<string | null> }>();
  const facts: Fact[] = [];
  const pageOffices = new Map<string, Map<string, { incumbentText: string }[]>>();
  const partyLabels = new Set<string>();
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const read = readRecord(record, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    facts.push(...read.facts);
    if (read.officeHint !== null && read.electionKind !== 'special' && read.incumbent !== '') {
      const byOffice =
        pageOffices.get(read.row.source_url) ?? new Map<string, { incumbentText: string }[]>();
      pageOffices.set(read.row.source_url, byOffice);
      const rows = byOffice.get(read.officeHint) ?? [];
      byOffice.set(read.officeHint, rows);
      rows.push({ incumbentText: read.incumbent });
    }
    const key = filingKey({
      state: VA_STATE,
      source: VA_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { read, localities: new Set([read.row.jurisdiction_text]) });
    } else if (sameFiling(seen.read, read)) {
      seen.localities.add(read.row.jurisdiction_text);
    } else if (sharedOfficer(seen.read, read)) {
      seen.localities.add(read.row.jurisdiction_text);
      // Placed in the county, whose office it is.
      if (inCounty(read)) {
        seen.read = read;
      }
    } else {
      errors += 1;
    }
  }
  for (const [sourceUrl, rowsByOffice] of pageOffices) {
    facts.push(
      ...vaNotRunningFacts({ parse, rowsByOffice, sourceUrl, checkedAt: parse.checkedAt }),
    );
  }
  // Facts that disagree for one office give none (mergeFacts); each kept fact rides on the first row of its office.
  const holderOffice = new Map(
    parse.officeholders.map((holder) => [holder.key, holder.officeSlug]),
  );
  const factsByOffice = new Map<string, Fact[]>();
  for (const fact of mergeFacts(facts).facts) {
    const office = fact.table === 'offices' ? fact.key : holderOffice.get(fact.key);
    if (office !== undefined) {
      factsByOffice.set(office, [...(factsByOffice.get(office) ?? []), fact]);
    }
  }
  const rows: ParsedFiling[] = [];
  for (const { read, localities } of filings.values()) {
    const row: AllowedFilingRow = { ...read.row, jurisdiction_text: jurisdictionOf(localities) };
    let rowFacts: readonly Fact[] = [];
    if (read.officeHint !== null) {
      rowFacts = factsByOffice.get(read.officeHint) ?? [];
      factsByOffice.delete(read.officeHint);
    }
    rows.push({
      row,
      electionKind: read.electionKind,
      officeHint: read.officeHint,
      facts: rowFacts,
    });
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/** The adapter with its own fetcher (the run's when null) and clock. */
export function createVaElections(deps: {
  fetcher: Fetcher | null;
  clock?: () => Date;
}): FilingAdapter & MultiPartSource {
  const fetchDeps: VaDeps = { fetcher: deps.fetcher, clock: deps.clock ?? (() => new Date()) };
  return {
    id: VA_SOURCE_ID,
    state: VA_STATE,
    class: 'single_file',
    // Several pages, and D-083's hourly cadence is for one file answering one conditional request.
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchVaLists(ctx, fetchDeps),
    parse: parseVaLists,
    combineParts: combineVaParts,
  };
}

/** The Virginia adapter; its fetch uses the run's fetcher. */
export const vaElections: FilingAdapter & MultiPartSource = createVaElections({ fetcher: null });

// --- Virginia county constitutional officer printed ballot party extraction (Nov 2023, 2024, 2026) ---

export type VaConstitutionalOfficeType =
  'sheriff' | 'county-row-other' | 'district-attorney' | 'county-treasurer' | 'county-assessor';

const VA_CONSTITUTIONAL_PATTERNS: readonly {
  readonly officeType: VaConstitutionalOfficeType;
  readonly officeLabel: string;
  readonly pattern: RegExp;
}[] = [
  { officeType: 'sheriff', officeLabel: 'Sheriff', pattern: /^sheriff\b/iu },
  {
    officeType: 'county-row-other',
    officeLabel: 'Clerk of Circuit Court',
    pattern: /^clerk\s+of\s+(?:the\s+)?(?:circuit\s+)?court\b/iu,
  },
  {
    officeType: 'district-attorney',
    officeLabel: "Commonwealth's Attorney",
    pattern: /^commonwealth['’]s\s+attorney\b/iu,
  },
  { officeType: 'county-treasurer', officeLabel: 'Treasurer', pattern: /^treasurer\b/iu },
  {
    officeType: 'county-assessor',
    officeLabel: 'Commissioner of Revenue',
    pattern: /^commissioner\s+of\s+(?:the\s+)?revenue\b/iu,
  },
];

const VA_NONPARTISAN_LOCAL_OFFICE_RE =
  /\b(?:city\s+council|town\s+council|school\s+board|mayor|town\s+recorder)\b/iu;

/**
 * Classifies a Virginia local office title into one of the five constitutional officer types
 * (Sheriff, Clerk of Circuit Court, Commonwealth's Attorney, Treasurer, Commissioner of Revenue),
 * or returns null for any other office (including council, mayor, and school board seats).
 */
export function classifyVaConstitutionalOffice(
  officeTitle: string,
): { readonly officeType: VaConstitutionalOfficeType; readonly officeLabel: string } | null {
  const cleaned = officeTitle.replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || VA_NONPARTISAN_LOCAL_OFFICE_RE.test(cleaned)) {
    return null;
  }
  for (const entry of VA_CONSTITUTIONAL_PATTERNS) {
    if (entry.pattern.test(cleaned)) {
      return { officeType: entry.officeType, officeLabel: entry.officeLabel };
    }
  }
  return null;
}

/** True when a Virginia local office is a nonpartisan council, mayor, or school board seat that must show no party. */
export function isVaNonPartisanCouncilOrSchoolSeat(officeTitle: string): boolean {
  return VA_NONPARTISAN_LOCAL_OFFICE_RE.test(officeTitle);
}

/** Allowed non-contact column aliases for historical 2023/2024/2026 VA local candidate tables. */
const VA_LOCAL_PARTY_HEADER_MAP: Readonly<
  Record<string, 'locality' | 'office' | 'district' | 'party' | 'name'>
> = Object.freeze({
  locality: 'locality',
  'locality name': 'locality',
  'county city': 'locality',
  'county or city': 'locality',
  jurisdiction: 'locality',
  'office title': 'office',
  office: 'office',
  'office name': 'office',
  'office sought': 'office',
  contest: 'office',
  district: 'district',
  'district name': 'district',
  'candidate party': 'party',
  party: 'party',
  'political party': 'party',
  'ballot party': 'party',
  'party affiliation': 'party',
  'candidate name': 'name',
  candidate: 'name',
  'ballot name': 'name',
  'name on ballot': 'name',
  'candidate ballot name': 'name',
  name: 'name',
});

const VA_DROP_PII_COLUMN_RE =
  /\b(?:address|home|mailing|residence|street|city|state|zip|postal|phone|telephone|tel|cell|mobile|email|e-?mail|fax)\b/iu;

function normalizeLocalPartyHeader(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

export type VaConstitutionalPartyRow = {
  readonly state: 'VA';
  readonly locality: string;
  readonly officeTitle: string;
  readonly officeType: VaConstitutionalOfficeType;
  readonly district: string | null;
  readonly candidateName: string;
  readonly partyPrinted: string;
  readonly partyKey: string;
  readonly electionYear: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type VaLocalPartyExtractionResult = {
  readonly rows: readonly VaConstitutionalPartyRow[];
  readonly skippedUnsupportedYear: number;
  readonly skippedPrimaryList: number;
  readonly skippedCouncilOrSchool: number;
  readonly skippedBlankParty: number;
  readonly droppedContactColumns: number;
};

const YEAR_TOKEN_RE = /(?<!\d)(20\d{2})(?!\d)/gu;
const NOVEMBER_LIST_RE = /\b(?:november|nov)\b/iu;
const PRIMARY_LIST_RE = /\bprimary\b/iu;

function extractEligibleLocalPartyYear(
  label: string,
  url: string,
): {
  readonly year: number | null;
  readonly reason: 'ok' | 'primary' | 'unsupported_year';
} {
  const combined = `${label} ${url}`;
  if (PRIMARY_LIST_RE.test(combined)) {
    return { year: null, reason: 'primary' };
  }
  if (!NOVEMBER_LIST_RE.test(combined)) {
    return { year: null, reason: 'unsupported_year' };
  }
  const years = [...new Set([...combined.matchAll(YEAR_TOKEN_RE)].map((m) => Number(m[1])))];
  const [only] = years;
  if (years.length !== 1 || only === undefined || !VA_LOCAL_PARTY_YEARS.has(only)) {
    return { year: null, reason: 'unsupported_year' };
  }
  return { year: only, reason: 'ok' };
}

/**
 * Extracts printed ballot party for Virginia county constitutional officers (Sheriff, Clerk of
 * Circuit Court, Commonwealth's Attorney, Treasurer, Commissioner of Revenue) ONLY from November
 * 2023, 2024, and 2026 general local candidate lists.
 *
 * Enforces every safety and accuracy guard while reading:
 * - Drops all home address, mailing address, phone, and email columns immediately at column-map
 *   time (never reads those cells into variables or output).
 * - Rejects 2021 (no party column) and 2022 (blank party on 1,030 council/mayor rows) lists.
 * - Rejects June 2025 and any other primary candidate lists (nominees are not winners).
 * - Rejects 2025 local lists (November 2025 local list returns 404; city officers stay open).
 * - Enforces no party on council, mayor, and school board seats, and never treats a blank party
 *   cell as Independent.
 */
export function extractVaLocalConstitutionalParties(
  parts: readonly Pick<RawPart, 'url' | 'label' | 'body'>[],
): VaLocalPartyExtractionResult {
  const rows: VaConstitutionalPartyRow[] = [];
  const seen = new Set<string>();
  let skippedUnsupportedYear = 0;
  let skippedPrimaryList = 0;
  let skippedCouncilOrSchool = 0;
  let skippedBlankParty = 0;
  let droppedContactColumns = 0;

  for (const part of parts) {
    let text = Buffer.from(part.body).toString('utf8');
    if (text.startsWith(BOM)) text = text.slice(BOM.length);
    const $ = load(text);
    const heading = cellText($('h1').first().text());
    const effectiveLabel = part.label ?? heading;

    const eligibility = extractEligibleLocalPartyYear(effectiveLabel, part.url);
    if (eligibility.reason === 'primary') {
      skippedPrimaryList += 1;
      continue;
    }
    if (eligibility.reason !== 'ok' || eligibility.year === null) {
      skippedUnsupportedYear += 1;
      continue;
    }
    const electionYear = eligibility.year;

    for (const table of $('table').toArray()) {
      const trs = $(table).find('tr').toArray();
      if (trs.length < 2) continue;
      const firstRow = trs[0];
      if (firstRow === undefined) continue;
      const rawHeaders = $(firstRow)
        .find('td,th')
        .toArray()
        .map((c) => cellText($(c).text()));

      let localityCol = -1;
      let officeCol = -1;
      let districtCol = -1;
      let partyCol = -1;
      let nameCol = -1;

      for (let col = 0; col < rawHeaders.length; col += 1) {
        const rawHeader = rawHeaders[col] ?? '';
        const norm = normalizeLocalPartyHeader(rawHeader);
        if (norm === '') continue;
        // Explicitly drop home address, phone, email, and mailing columns while reading headers.
        if (
          VA_DROP_PII_COLUMN_RE.test(norm) &&
          norm !== 'county city' &&
          norm !== 'county or city'
        ) {
          droppedContactColumns += 1;
          continue;
        }
        const mapped = VA_LOCAL_PARTY_HEADER_MAP[norm];
        if (mapped === 'locality' && localityCol === -1) localityCol = col;
        else if (mapped === 'office' && officeCol === -1) officeCol = col;
        else if (mapped === 'district' && districtCol === -1) districtCol = col;
        else if (mapped === 'party' && partyCol === -1) partyCol = col;
        else if (mapped === 'name' && nameCol === -1) nameCol = col;
      }

      // Require an explicit party column alongside office and candidate name (refuses 2021-style layouts).
      if (officeCol === -1 || nameCol === -1 || partyCol === -1) {
        continue;
      }

      for (const tr of trs.slice(1)) {
        const tdNodes = $(tr).find('td,th').toArray();
        // Read ONLY allow-listed column indexes; contact/home address/phone cells are never accessed.
        const locality = localityCol >= 0 ? cellText($(tdNodes[localityCol]).text()) : '';
        const officeTitle = cellText($(tdNodes[officeCol]).text());
        const districtRaw = districtCol >= 0 ? cellText($(tdNodes[districtCol]).text()) : '';
        const partyPrinted = cellText($(tdNodes[partyCol]).text());
        const candidateName = cellText($(tdNodes[nameCol]).text());

        if (officeTitle === '' || candidateName === '') continue;

        if (isVaNonPartisanCouncilOrSchoolSeat(officeTitle)) {
          skippedCouncilOrSchool += 1;
          continue;
        }

        const constitutional = classifyVaConstitutionalOffice(officeTitle);
        if (constitutional === null) continue;

        if (partyPrinted === '') {
          // Never default a blank party cell to Independent.
          skippedBlankParty += 1;
          continue;
        }

        const partyKey = vaParty(partyPrinted);
        if (partyKey === null) {
          skippedBlankParty += 1;
          continue;
        }

        const effectiveLocality = locality || districtRaw;
        if (effectiveLocality === '') continue;

        const dedupeKey = `${String(electionYear)}|${effectiveLocality.toUpperCase()}|${constitutional.officeType}|${candidateName.toUpperCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        rows.push({
          state: 'VA',
          locality: effectiveLocality,
          officeTitle: constitutional.officeLabel,
          officeType: constitutional.officeType,
          district: districtRaw === '' ? null : districtRaw,
          candidateName,
          partyPrinted,
          partyKey,
          electionYear,
          sourceUrl: part.url,
          quote: `${effectiveLocality} | ${constitutional.officeLabel} | ${candidateName} | ${partyPrinted} (${String(electionYear)})`,
        });
      }
    }
  }

  rows.sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      byteOrder(a.locality, b.locality) ||
      byteOrder(a.officeType, b.officeType) ||
      byteOrder(a.candidateName, b.candidateName),
  );

  return {
    rows,
    skippedUnsupportedYear,
    skippedPrimaryList,
    skippedCouncilOrSchool,
    skippedBlankParty,
    droppedContactColumns,
  };
}

/**
 * Fetches Virginia November 2023, 2024, and 2026 local candidate list pages from the previous
 * candidate lists archive (gracefully skipping 404 responses such as the missing November 2025
 * local list) and extracts county constitutional officer ballot parties with zero contact retention.
 */
export async function fetchVaLocalConstitutionalParties(
  ctx: AdapterContext,
  deps: Pick<VaDeps, 'fetcher'>,
): Promise<VaLocalPartyExtractionResult> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const indexRes = await fetcher.fetch({
    url: VA_PREVIOUS_INDEX_URL,
    class: 'adapter',
    state: VA_STATE,
  });
  if (indexRes.kind !== 'ok') {
    throw fetchError(indexRes);
  }
  const indexHtml = await ctx.run.bucket.getBytes(indexRes.cacheKey);
  if (indexHtml === null) {
    throw new FilingFetchError('fetch_failed', 'the previous candidate lists index is not cached');
  }
  const links = listPreviousLocalPartyPageUrls(
    Buffer.from(indexHtml).toString('utf8'),
    indexRes.finalUrl,
  );
  const parts: Pick<RawPart, 'url' | 'label' | 'body'>[] = [];
  for (const link of links) {
    const res = await fetcher.fetch({ url: link.url, class: 'adapter', state: VA_STATE });
    if (res.kind !== 'ok') {
      // Missing archive pages (such as a 404 on November 2025) leave those officers open rather than failing.
      if (res.kind === 'error' && res.status === 404) continue;
      throw fetchError(res);
    }
    const bytes = await ctx.run.bucket.getBytes(res.cacheKey);
    if (bytes === null) continue;
    parts.push({ url: res.finalUrl, label: link.label, body: bytes });
  }
  return extractVaLocalConstitutionalParties(parts);
}
