// Indiana Secretary of State Election Division candidate lists parser: reads Excel workbooks
// published by the Election Division in both official formats — the flat primary workbook
// (`OFFICE`, `CANDIDATE NAME`, `POLITICAL PARTY`, `DISTRICT`, `DATE FILED`) and the sectioned
// general election workbook (`OFFICE CATEGORY:` sections with `BALLOT NAME`, `PARTY`,
// `OFFICE TITLE`, `FILED DATE`). Only the allow-listed columns are read in memory.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { XlsxFormatError } from '../../../lib/xlsx.ts';
import { readFirstSheetSync } from '../../../lib/xlsx-sync.ts';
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
import { electionOfLabel } from '../election-label.ts';

export const IN_SOS_SOURCE_ID = 'in-sos';
export const IN_STATE = 'IN';
export const IN_SOS_ELECTIONS_URL = 'https://www.in.gov/sos/elections/';
export const IN_SOS_PAGE_URL = 'https://www.in.gov/sos/elections/candidate-information/';
const IN_XLSX_MAX_BYTES = 20_000_000;
const IN_ALLOWED_HOSTS: ReadonlySet<string> = new Set(['www.in.gov', 'in.gov']);

/** The primary workbook's allow-listed header columns. */
export const IN_PRIMARY_COLUMNS: readonly string[] = [
  'OFFICE',
  'CANDIDATE NAME',
  'POLITICAL PARTY',
  'DISTRICT',
  'DATE FILED',
];

/** The general abbreviated workbook's allow-listed section header columns. */
export const IN_GENERAL_COLUMNS: readonly string[] = [
  'BALLOT NAME',
  'PARTY',
  'OFFICE TITLE',
  'FILED DATE',
];

/** The allow-listed columns written to the combined snapshot body. */
export const IN_SOS_COLUMNS: readonly string[] = [
  'OfficeCategory',
  'OfficeTitle',
  'District',
  'CandidateName',
  'Party',
  'DateFiled',
];

/** Contact or residence columns that are never copied if present in a workbook revision. */
export const IN_SOS_PERSONAL_COLUMNS: readonly string[] = [
  'Mailing Address',
  'Address',
  'Home Address',
  'Street Address',
  'Email',
  'Email Address',
  'Phone',
  'Phone Number',
  'City of Residence',
  'Zip',
];

const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...IN_SOS_COLUMNS];
const COLUMN = {
  url: 0,
  label: 1,
  officeCategory: 2,
  officeTitle: 3,
  district: 4,
  name: 5,
  party: 6,
  dateFiled: 7,
} as const;

const BOM = String.fromCharCode(0xfeff);
const BANNER_ELECTION = /\b\d{4}\s+(?:primary|general|special|municipal)\s+election\b/iu;
const SLASH_DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const EXCEL_SERIAL = /^\d{5}(?:\.\d+)?$/u;
const STATEWIDE = /^statewide$/iu;
const EMPTY_PARENS = /^\(\s*\)$/u;
const NON_PARTISAN = /^non[\s-]?partisan$/iu;
const WRITE_IN_PARTY = /^write[\s-]?in\s*\((.*)\)$/iu;
const FIRST_EXCEL_SERIAL = 36_526; // 2000-01-01
const LAST_EXCEL_SERIAL = 73_050; // 2099-12-31

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function decode(raw: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

function validCalendarDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Resolves the election date and kind from an Indiana workbook banner such as
 * `2026 PRIMARY ELECTION - 5/5/2026` or `2026 GENERAL ELECTION - 11/3/2026 11:59:00 PM`, or a
 * standard written election label.
 */
export function inElectionOfLabel(label: string): { date: string; kind: ElectionKind } | null {
  const trimmed = clean(label);
  if (trimmed === '') {
    return null;
  }
  const slash = SLASH_DATE.exec(trimmed);
  if (slash !== null) {
    const date = validCalendarDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
    if (date === null) {
      return null;
    }
    if (/\bspecial\b/iu.test(trimmed)) {
      return { date, kind: 'special' };
    }
    if (/\bprimary\b/iu.test(trimmed)) {
      return { date, kind: 'primary' };
    }
    if (/\b(?:general|municipal)\b/iu.test(trimmed)) {
      return { date, kind: 'general' };
    }
    return null;
  }
  return electionOfLabel(trimmed);
}

/**
 * Parses an Indiana `DATE FILED` / `FILED DATE` cell: an Excel 1900 serial date number (as used in
 * the primary workbook), a `M/D/YYYY` date string (as used in the general workbook), or an ISO
 * date. Returns `null` when invalid.
 */
export function inFiledOn(text: string): string | null {
  const trimmed = clean(text);
  if (trimmed === '') {
    return null;
  }
  if (EXCEL_SERIAL.test(trimmed)) {
    const serial = Math.floor(Number(trimmed));
    if (serial < FIRST_EXCEL_SERIAL || serial > LAST_EXCEL_SERIAL) {
      return null;
    }
    const date = new Date(Date.UTC(1899, 11, 30 + serial));
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/u.exec(trimmed);
  if (slash !== null) {
    return validCalendarDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
  }
  const iso = ISO_DATE.exec(trimmed);
  if (iso !== null) {
    return validCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  return null;
}

/**
 * Normalises an Indiana party label: empty cells, `(  )` placeholders and `Non Partisan` map to
 * null; `Write-In (<party>)` unwraps the inner party label.
 */
export function inParty(label: string): string | null {
  const trimmed = clean(label);
  if (trimmed === '' || EMPTY_PARENS.test(trimmed) || NON_PARTISAN.test(trimmed)) {
    return null;
  }
  const writeIn = WRITE_IN_PARTY.exec(trimmed);
  if (writeIn?.[1] !== undefined) {
    const inner = clean(writeIn[1]);
    if (
      inner === '' ||
      EMPTY_PARENS.test(inner) ||
      NON_PARTISAN.test(inner) ||
      /^other$/iu.test(inner)
    ) {
      return null;
    }
    return filingParty(inner);
  }
  return filingParty(trimmed);
}

function findElectionBanner(rows: readonly (string | null)[][], fallback: string | null): string {
  for (const row of rows.slice(0, 6)) {
    for (const cellValue of row) {
      const text = clean(cellValue);
      if (BANNER_ELECTION.test(text)) {
        return text;
      }
    }
  }
  return clean(fallback);
}

function matchesPrefix(row: readonly (string | null)[], expected: readonly string[]): boolean {
  return expected.every((heading, index) => clean(row[index]).toUpperCase() === heading);
}

function parsePrimarySheet(
  rows: readonly (string | null)[][],
  headerIndex: number,
  label: string,
): { readonly label: string; readonly cells: string[] }[] {
  const out: { readonly label: string; readonly cells: string[] }[] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const officeCategory = clean(row[0]);
    const candidateName = clean(row[1]);
    const party = clean(row[2]);
    const district = clean(row[3]);
    const dateFiled = clean(row[4]);
    if (officeCategory === '' && candidateName === '' && district === '') {
      continue;
    }
    out.push({
      label,
      cells: [officeCategory, '', district, candidateName, party, dateFiled],
    });
  }
  return out;
}

function parseGeneralSheet(
  rows: readonly (string | null)[][],
  startIndex: number,
  label: string,
): { readonly label: string; readonly cells: string[] }[] {
  const out: { readonly label: string; readonly cells: string[] }[] = [];
  let currentCategory = '';
  let seenSectionHeader = false;
  for (const row of rows.slice(startIndex)) {
    const first = clean(row[0]);
    const second = clean(row[1]);
    const third = clean(row[2]);
    const fourth = clean(row[3]);
    if (first === '' && second === '' && third === '' && fourth === '') {
      continue;
    }
    if (first.toUpperCase() === 'OFFICE CATEGORY:') {
      currentCategory = second;
      continue;
    }
    if (matchesPrefix(row, IN_GENERAL_COLUMNS)) {
      seenSectionHeader = true;
      continue;
    }
    // Above the first header stand titles and notes, which name no candidate.
    if (!seenSectionHeader && third === '') {
      continue;
    }
    out.push({
      label,
      cells: [currentCategory, third, '', first, second, fourth],
    });
  }
  if (!seenSectionHeader) {
    throw new FilingFormatError('a general workbook part has no candidate section header');
  }
  return out;
}

function partRows(part: RawPart): { readonly label: string; readonly cells: string[] }[] {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(part.body);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new FilingFormatError('a part is not a readable workbook');
    }
    throw error;
  }
  const label = findElectionBanner(rows, part.label);
  const primaryHeaderIndex = rows.findIndex((row) => matchesPrefix(row, IN_PRIMARY_COLUMNS));
  if (primaryHeaderIndex >= 0) {
    return parsePrimarySheet(rows, primaryHeaderIndex, label);
  }
  const generalStartIndex = rows.findIndex(
    (row) =>
      clean(row[0]).toUpperCase() === 'OFFICE CATEGORY:' || matchesPrefix(row, IN_GENERAL_COLUMNS),
  );
  if (generalStartIndex >= 0) {
    return parseGeneralSheet(rows, generalStartIndex, label);
  }
  throw new FilingFormatError('a workbook part does not match an Indiana candidate list layout');
}

/**
 * Combines one or more Indiana Election Division XLSX workbooks (primary and/or general formats)
 * into a single deterministic CSV carrying only the allow-listed columns.
 */
export function combineInParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of sorted) {
    for (const row of partRows(part)) {
      lines.push([part.url, row.label, ...row.cells].map(quoted).join(','));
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

function readRecord(record: readonly string[]): Read | 'skip' | null {
  if (record.length !== HEADER.length) {
    return null;
  }
  const name = cell(record, COLUMN.name);
  const officeCategory = cell(record, COLUMN.officeCategory);
  const officeTitle = cell(record, COLUMN.officeTitle);
  const district = cell(record, COLUMN.district);
  if (name === '' && officeCategory === '' && officeTitle === '' && district === '') {
    return 'skip';
  }
  let url: string;
  try {
    url = new URL(cell(record, COLUMN.url)).href;
  } catch {
    return null;
  }
  const election = inElectionOfLabel(cell(record, COLUMN.label));
  const officeText = officeTitle || district || officeCategory;
  if (
    name === '' ||
    officeText === '' ||
    election === null ||
    looksPersonal(name) ||
    looksPersonal(officeText)
  ) {
    return null;
  }
  const dateText = cell(record, COLUMN.dateFiled);
  const filed = dateText === '' ? null : inFiledOn(dateText);
  if (dateText !== '' && filed === null) {
    return null;
  }
  const districtText =
    district !== '' && !STATEWIDE.test(district)
      ? district
      : officeTitle !== '' &&
          officeCategory !== '' &&
          officeTitle.toLowerCase() !== officeCategory.toLowerCase()
        ? officeTitle
        : null;
  const row: AllowedFilingRow = {
    name,
    ...nameParts(name, 'first_last'),
    office_text: officeText,
    district_text: districtText,
    jurisdiction_text: null,
    party: inParty(cell(record, COLUMN.party)),
    filed_on: filed,
    status: 'filed',
    election_date: election.date,
    source_url: url,
  };
  return { row, electionKind: election.kind, officeHint: null };
}

/** Pure: parses the combined Indiana candidate CSV snapshot into allow-listed filing rows. */
export function parseInLists(raw: Uint8Array): ParseResult {
  const text = decode(raw);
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
    header?.length !== HEADER.length ||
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
    const read = readRecord(record);
    if (read === 'skip') {
      continue;
    }
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: IN_STATE,
      source: IN_SOS_SOURCE_ID,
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
    statusLabels: [],
  };
}

/** Extracts every unique `.xlsx` candidate-list link on `www.in.gov` whose text mentions "Candidate List". */
export function extractInCandidateListLinks(
  html: string,
  pageUrl: string,
): { readonly url: string; readonly label: string | null }[] {
  const $ = load(html);
  const byUrl = new Map<string, string | null>();
  for (const el of $('a[href]').toArray()) {
    const text = clean($(el).text());
    if (!/candidate\s+list/iu.test(text)) {
      continue;
    }
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (!IN_ALLOWED_HOSTS.has(resolved.hostname.toLowerCase())) {
      continue;
    }
    if (!/\.xlsx$/iu.test(resolved.pathname)) {
      continue;
    }
    if (!byUrl.has(resolved.href)) {
      byUrl.set(resolved.href, text === '' ? null : text);
    }
  }
  return [...byUrl.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([url, label]) => ({ url, label }));
}

function mapInRefusal(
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

/**
 * Reads both Indiana Election Division landing pages, follows every unique "Candidate List"
 * workbook link on `www.in.gov`, combines the workbooks, and writes one CSV snapshot to the bucket.
 */
export async function fetchInLists(ctx: AdapterContext): Promise<RawSnapshot> {
  const pages = [IN_SOS_ELECTIONS_URL, IN_SOS_PAGE_URL];
  const linksByUrl = new Map<string, string | null>();
  for (const pageUrl of pages) {
    const answer = await readInMemory(
      ctx.run.fetcher,
      {
        url: pageUrl,
        class: 'adapter',
        method: 'GET',
        state: IN_STATE,
        purpose: `snapshot:${IN_SOS_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (answer.kind !== 'read') {
      throw mapInRefusal(answer);
    }
    const html = Buffer.from(answer.bytes).toString('utf8');
    for (const link of extractInCandidateListLinks(html, pageUrl)) {
      if (!linksByUrl.has(link.url)) {
        linksByUrl.set(link.url, link.label);
      }
    }
  }
  const links = [...linksByUrl.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([url, label]) => ({ url, label }));
  if (links.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no Indiana candidate list workbook links found');
  }
  const parts: RawPart[] = [];
  for (const link of links) {
    const file = await readInMemory(
      ctx.run.fetcher,
      {
        url: link.url,
        class: 'adapter',
        method: 'GET',
        state: IN_STATE,
        purpose: `snapshot:${IN_SOS_SOURCE_ID}`,
      },
      IN_XLSX_MAX_BYTES,
    );
    if (file.kind !== 'read') {
      throw mapInRefusal(file);
    }
    parts.push({
      url: link.url,
      label: link.label,
      fetchedAt: ctx.run.now.toISOString(),
      body: file.bytes,
    });
  }
  let body: Uint8Array;
  try {
    body = combineInParts(parts);
  } catch {
    throw new FilingFetchError('fetch_failed', 'workbook does not match expected Indiana headers');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: IN_STATE,
    source: IN_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: IN_SOS_ELECTIONS_URL,
    status: 200,
    parts: [...pages, ...links.map((l) => l.url)],
  });
}

/** The Indiana Election Division candidate lists adapter. */
export const inSos: FilingAdapter & MultiPartSource = {
  id: IN_SOS_SOURCE_ID,
  state: IN_STATE,
  class: 'single_file',
  conditional: false,
  coversLocalOffices: true,
  fetch: fetchInLists,
  parse: parseInLists,
  combineParts: combineInParts,
};
