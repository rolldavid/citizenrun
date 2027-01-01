// Colorado's candidate registrations in TRACER, the Secretary of State's campaign finance system: a
// candidate's affidavit registers the candidacy for an election year, and TRACER's candidate
// search exports the year's registrations as CSV (CandidateName, Party, ElectionYear,
// Jurisdiction, Office, District, CampaignStatus, CandidateStatus, CandidateID). A registration is
// a candidacy fact and nothing more, so every row is `committee_registered`; a terminated
// registration is not read as a withdrawal. The export carries no contact column.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { filingParty } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  MultiPartSource,
  ParseResult,
  ParsedFiling,
  RawPart,
  RawSnapshot,
} from '../../types.ts';

export const CO_TRACER_CANDIDATES_SOURCE_ID = 'co-tracer-candidates';
export const CO_STATE = 'CO';
export const CO_TRACER_SEARCH_URL =
  'https://tracer.sos.colorado.gov/PublicSite/SearchPages/CandidateSearch.aspx';
const TRACER_CSV_MAX_BYTES = 20_000_000;
/** Extended pre-answer headers timeout for TRACER's slow ASP.NET search and CSV export endpoints. */
export const CO_TRACER_HEADERS_TIMEOUT_MS = 60_000;
/** Default TRACER status values queried separately (`1` = Active, `4` = Terminated) when absent from HTML. */
const DEFAULT_TRACER_STATUS_CODES: readonly { readonly code: string; readonly label: string }[] = [
  { code: '1', label: 'active' },
  { code: '4', label: 'terminated' },
];

/** The export's column headings, in file order. */
export const CO_TRACER_COLUMNS: readonly string[] = [
  'CandidateName',
  'Party',
  'ElectionYear',
  'Jurisdiction',
  'Office',
  'District',
  'CampaignStatus',
  'CandidateStatus',
  'CandidateID',
];

/** The combined body's header: each row's export address and label, then the export's columns. */
const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...CO_TRACER_COLUMNS];
const COLUMN = {
  url: 0,
  label: 1,
  name: 2,
  party: 3,
  year: 4,
  jurisdiction: 5,
  office: 6,
  district: 7,
  candidateStatus: 9,
} as const;

/**
 * Offices TRACER registers whose regular election is not the November general of the year: special
 * district boards (May of odd years, or a date of the district's own), charter commissions, and
 * associate courts. School boards vote on the November coordinated election day in odd-numbered
 * years (C.R.S. § 22-31-104), so odd-year school board registrations are emitted while even-year
 * school board registrations stay withheld.
 */
const NOT_NOVEMBER_GENERAL =
  /\b(?:district director|metropolitan district|charter commission|associate court)\b/iu;
const SCHOOL_BOARD = /\bschool board\b/iu;
/** A judge stands for retention at the November general. */
const JUDGE = /\bjudge\b/iu;
/** The jurisdiction of a state, district or judicial office. */
const STATEWIDE = /^statewide$/iu;
const YEAR = /^\d{4}$/u;
/** The first and last election years a registration may name. */
const FIRST_YEAR = 2000;
const LAST_YEAR = 2100;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

const BOM = String.fromCharCode(0xfeff);

function decode(raw: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

function records(text: string): string[][] {
  try {
    return parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a CSV file');
  }
}

/**
 * One line of the export: every field is quoted and the fields are joined by `","`, but a quote
 * inside a field is not doubled (`"DOE, JOHN "JD""`), so the line is split on the separator rather
 * than read as CSV.
 */
function exportLine(line: string): string[] {
  if (line.length < 2 || !line.startsWith('"') || !line.endsWith('"')) {
    throw new FilingFormatError('a line of a part is not the export');
  }
  return line.slice(1, -1).split('","').map(clean);
}

/** One export's rows; FilingFormatError when it is not the export. */
function exportRows(part: RawPart): string[][] {
  const text = decode(part.body);
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('a part is a page, not the export');
  }
  const [header, ...data] = text
    .split(/\r?\n/u)
    .filter((line) => line.trim() !== '')
    .map(exportLine);
  if (
    header?.length !== CO_TRACER_COLUMNS.length ||
    header.some((column, index) => column !== CO_TRACER_COLUMNS[index])
  ) {
    throw new FilingFormatError('a part does not have the export header');
  }
  for (const record of data) {
    if (record.length !== CO_TRACER_COLUMNS.length) {
      throw new FilingFormatError('a row does not fit the header');
    }
  }
  return data;
}

/** One CSV from the exports, sorted by address and then label: same exports, same bytes. */
export function combineCoTracerParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of sorted) {
    for (const row of exportRows(part)) {
      lines.push([part.url, part.label ?? '', ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index] ?? '');
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/**
 * One record to its allow-listed fields; `withheld` for an office whose election is not the
 * November general; `skip` for an empty row; null when it cannot be read. The registration's
 * election is the November general of its election year (a judge's: its retention).
 */
function readRecord(record: readonly string[]): Read | 'withheld' | 'skip' | null {
  if (record.length !== HEADER.length) {
    return null;
  }
  const name = cell(record, COLUMN.name);
  const office = cell(record, COLUMN.office);
  if (name === '' && office === '') {
    return 'skip';
  }
  let url: string;
  try {
    url = new URL(cell(record, COLUMN.url)).href;
  } catch {
    return null;
  }
  const year = cell(record, COLUMN.year);
  if (
    name === '' ||
    office === '' ||
    !YEAR.test(year) ||
    Number(year) < FIRST_YEAR ||
    Number(year) > LAST_YEAR
  ) {
    return null;
  }
  if (NOT_NOVEMBER_GENERAL.test(office) || (SCHOOL_BOARD.test(office) && Number(year) % 2 === 0)) {
    return 'withheld';
  }
  const jurisdiction = cell(record, COLUMN.jurisdiction);
  const county = jurisdiction === '' || STATEWIDE.test(jurisdiction) ? null : jurisdiction;
  const district = cell(record, COLUMN.district);
  const row: AllowedFilingRow = {
    name,
    ...nameParts(name, 'last_first'),
    // The office as the registration names it, with its county and district: one candidate can
    // register for one office in two places.
    office_text: [office, county, district === '' ? null : district]
      .filter((part): part is string => part !== null)
      .join(', '),
    district_text: district === '' ? null : district,
    jurisdiction_text: county,
    party: filingParty(cell(record, COLUMN.party)),
    filed_on: null,
    status: 'committee_registered',
    election_date: novemberElectionDay(Number(year)),
    source_url: url,
  };
  return { row, electionKind: JUDGE.test(office) ? 'retention' : 'general', officeHint: null };
}

/** Pure: the combined body of the exports to allow-listed rows. */
export function parseCoTracerLists(raw: Uint8Array): ParseResult {
  const text = decode(raw);
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  const [header, ...data] = records(text);
  if (
    header?.length !== HEADER.length ||
    header.some((column, index) => column !== HEADER[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  let errors = 0;
  let withheld = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const status = cell(record, COLUMN.candidateStatus);
    if (status !== '') {
      statusLabels.add(status);
    }
    const read = readRecord(record);
    if (read === 'skip') {
      continue;
    }
    if (read === 'withheld') {
      withheld += 1;
      continue;
    }
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: CO_STATE,
      source: CO_TRACER_CANDIDATES_SOURCE_ID,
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
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
  };
}

function mapTracerRefusal(
  answer: Exclude<Awaited<ReturnType<typeof readInMemory>>, { readonly kind: 'read' }>,
): FilingFetchError {
  if (answer.kind === 'challenge') {
    return new FilingFetchError('challenge');
  }
  if (answer.kind === 'disallowed') {
    return new FilingFetchError('disallowed');
  }
  if (answer.kind === 'error' && answer.status === 403) {
    return new FilingFetchError('disallowed');
  }
  return new FilingFetchError('fetch_failed');
}

function extractAspnetHidden(html: string): Map<string, string> {
  const $ = load(html);
  const fields = new Map<string, string>();
  for (const el of $('input[type="hidden"][name]').toArray()) {
    const name = $(el).attr('name');
    if (name !== undefined && name !== '') {
      fields.set(name, $(el).attr('value') ?? '');
    }
  }
  return fields;
}

function findControlName(html: string, suffix: string): string {
  const $ = load(html);
  for (const el of $('input[name],select[name]').toArray()) {
    const name = $(el).attr('name') ?? '';
    if (name === suffix || name.endsWith(`$${suffix}`) || name.endsWith(`:${suffix}`)) {
      return name;
    }
  }
  return suffix;
}

/** Extracts election years offered by TRACER's year selector within `[minYear, maxYear]`. */
export function extractTracerYears(html: string, minYear: number, maxYear: number): number[] {
  const $ = load(html);
  const years = new Set<number>();
  for (const el of $('select[name*="lstElectionYear"] option').toArray()) {
    const raw = ($(el).attr('value') ?? $(el).text()).trim();
    if (/^\d{4}$/u.test(raw)) {
      const y = Number(raw);
      if (y >= minYear && y <= maxYear) {
        years.add(y);
      }
    }
  }
  return [...years].sort((a, b) => a - b);
}

/** Extracts Active and Terminated option codes from TRACER's `ddlStatus` select element. */
export function extractTracerStatuses(
  html: string,
): readonly { readonly code: string; readonly label: string }[] {
  const $ = load(html);
  const found: { readonly code: string; readonly label: string }[] = [];
  const seen = new Set<string>();
  for (const el of $('select[name*="ddlStatus"] option').toArray()) {
    const code = ($(el).attr('value') ?? '').trim();
    const text = clean($(el).text()).toLowerCase();
    if (!/^\d+$/u.test(code) || seen.has(code)) continue;
    if (text === 'active' || text === 'terminated') {
      seen.add(code);
      found.push({ code, label: text });
    }
  }
  return found.length > 0 ? found : DEFAULT_TRACER_STATUS_CODES;
}

/**
 * Queries TRACER CandidateSearch.aspx per election year and status (Active and Terminated
 * separately to avoid server timeouts), posts the CSV export control, combines all CSV parts,
 * and writes one snapshot to the bucket.
 */
export async function fetchCoTracerLists(ctx: AdapterContext): Promise<RawSnapshot> {
  const landing = await readInMemory(
    ctx.run.fetcher,
    {
      url: CO_TRACER_SEARCH_URL,
      class: 'adapter',
      method: 'GET',
      state: CO_STATE,
      purpose: `snapshot:${CO_TRACER_CANDIDATES_SOURCE_ID}`,
      headersTimeoutMs: CO_TRACER_HEADERS_TIMEOUT_MS,
    },
    PAGE_MAX_BYTES,
  );
  if (landing.kind !== 'read') {
    throw mapTracerRefusal(landing);
  }
  const landingHtml = Buffer.from(landing.bytes).toString('utf8');
  const currentYear = ctx.run.now.getUTCFullYear();
  const todayIso = ctx.run.now.toISOString().slice(0, 10);
  // Once the current year's November general election has passed, advance minYear so we query
  // upcoming cycles instead of timing out on the finished prior-year general table.
  const minYear = todayIso > novemberElectionDay(currentYear) ? currentYear + 1 : currentYear;
  const discoveredYears = extractTracerYears(landingHtml, minYear, minYear + 2);
  const years = discoveredYears.length > 0 ? discoveredYears : [minYear, minYear + 1];
  const statuses = extractTracerStatuses(landingHtml);
  const hiddenLanding = extractAspnetHidden(landingHtml);
  const yearField = findControlName(landingHtml, 'lstElectionYear');
  const statusField = findControlName(landingHtml, 'ddlStatus');
  const searchField = findControlName(landingHtml, 'btnSearch');
  const partyField = findControlName(landingHtml, 'ucddlParty');
  const jurisdictionField = findControlName(landingHtml, 'ddlJurisdiction');

  const parts: RawPart[] = [];
  let lastError: FilingFetchError | null = null;
  for (const year of years) {
    for (const status of statuses) {
      const searchParams = new URLSearchParams();
      for (const [k, v] of hiddenLanding) {
        searchParams.set(k, v);
      }
      if (landingHtml.includes(partyField)) {
        searchParams.set(partyField, '-1');
      }
      if (landingHtml.includes(jurisdictionField)) {
        searchParams.set(jurisdictionField, 'Select all jurisdictions...');
      }
      searchParams.set(yearField, String(year));
      searchParams.set(statusField, status.code);
      searchParams.set(searchField, 'Search');
      const searchAnswer = await readInMemory(
        ctx.run.fetcher,
        {
          url: CO_TRACER_SEARCH_URL,
          class: 'adapter',
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new TextEncoder().encode(searchParams.toString()),
          state: CO_STATE,
          purpose: `snapshot:${CO_TRACER_CANDIDATES_SOURCE_ID}`,
          headersTimeoutMs: CO_TRACER_HEADERS_TIMEOUT_MS,
        },
        PAGE_MAX_BYTES,
      );
      if (searchAnswer.kind !== 'read') {
        const refusal = mapTracerRefusal(searchAnswer);
        if (refusal.reason === 'challenge' || refusal.reason === 'disallowed') {
          throw refusal;
        }
        lastError = refusal;
        continue;
      }
      const resultsHtml = Buffer.from(searchAnswer.bytes).toString('utf8');
      const exportControl = findControlName(resultsHtml, 'ibtnCSV');
      if (!resultsHtml.includes('ibtnCSV')) {
        continue;
      }
      const hiddenResults = extractAspnetHidden(resultsHtml);
      const exportParams = new URLSearchParams();
      for (const [k, v] of hiddenResults) {
        exportParams.set(k, v);
      }
      exportParams.set(`${exportControl}.x`, '1');
      exportParams.set(`${exportControl}.y`, '1');
      const exportAnswer = await readInMemory(
        ctx.run.fetcher,
        {
          url: CO_TRACER_SEARCH_URL,
          class: 'adapter',
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new TextEncoder().encode(exportParams.toString()),
          state: CO_STATE,
          purpose: `snapshot:${CO_TRACER_CANDIDATES_SOURCE_ID}`,
          headersTimeoutMs: CO_TRACER_HEADERS_TIMEOUT_MS,
        },
        TRACER_CSV_MAX_BYTES,
      );
      if (exportAnswer.kind !== 'read') {
        const refusal = mapTracerRefusal(exportAnswer);
        if (refusal.reason === 'challenge' || refusal.reason === 'disallowed') {
          throw refusal;
        }
        lastError = refusal;
        continue;
      }
      const text = decode(exportAnswer.bytes).trim();
      if (text === '' || text.startsWith('<')) {
        continue;
      }
      parts.push({
        url: CO_TRACER_SEARCH_URL,
        label: `election year ${String(year)} (${status.label})`,
        fetchedAt: ctx.run.now.toISOString(),
        body: exportAnswer.bytes,
      });
    }
  }
  if (parts.length === 0) {
    throw (
      lastError ?? new FilingFetchError('fetch_failed', 'TRACER returned no exportable CSV parts')
    );
  }
  let body: Uint8Array;
  try {
    body = combineCoTracerParts(parts);
  } catch {
    throw new FilingFetchError('fetch_failed', 'TRACER export did not match expected CSV header');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: CO_STATE,
    source: CO_TRACER_CANDIDATES_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: CO_TRACER_SEARCH_URL,
    status: 200,
    parts: [CO_TRACER_SEARCH_URL],
  });
}

/** The Colorado TRACER candidate registrations adapter. */
export const coTracerCandidates: FilingAdapter & MultiPartSource = {
  id: CO_TRACER_CANDIDATES_SOURCE_ID,
  state: CO_STATE,
  class: 'single_file',
  conditional: false,
  // County offices register in TRACER too (commissioners, sheriffs, clerks and the rest).
  coversLocalOffices: true,
  fetch: fetchCoTracerLists,
  parse: parseCoTracerLists,
  combineParts: combineCoTracerParts,
};
