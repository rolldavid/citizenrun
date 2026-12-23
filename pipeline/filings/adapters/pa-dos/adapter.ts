// Pennsylvania Department of State ElectionInfo candidate database parser: reads owner-saved
// election exports in either JSON (the embedded dataJson rows) or XLSX (the two-header-row grid
// workbook). The public host sits behind an interstitial challenge, so this adapter never requests
// the host and reads only owner-saved copies.
//
// Candidate residence fields (Municipality, CountyName, County) and any contact fields are dropped
// in memory during part combination and never written to the combined snapshot or parsed rows.
import { parse as parseCsv } from 'csv-parse/sync';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { XlsxFormatError } from '../../../lib/xlsx.ts';
import { readFirstSheetSync } from '../../../lib/xlsx-sync.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { UnmappedStatusError, filingParty, mapStatus } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  FilingAdapter,
  MultiPartSource,
  ParseResult,
  ParsedFiling,
  RawPart,
  RawSnapshot,
} from '../../types.ts';
import { electionOfLabel } from '../election-label.ts';

export const PA_DOS_SOURCE_ID = 'pa-dos';
export const PA_STATE = 'PA';
export const PA_DOS_PAGE_URL = 'https://www.pavoterservices.pa.gov/ElectionInfo/ElectionInfo.aspx';

/** The allow-listed fields copied from each PA ElectionInfo export into the combined snapshot. */
export const PA_DOS_COLUMNS: readonly string[] = [
  'CandidateName',
  'OfficeName',
  'DistrictName',
  'PartyName',
  'CandidateStatusValue',
  'CandidateTypeValue',
  'ElectionName',
];

/** The XLSX grid export's header row (row 2 beneath the "Election Info" title row). */
export const PA_DOS_XLSX_COLUMNS: readonly string[] = [
  'Name',
  'Office',
  'District Name',
  'Party',
  'Municipality',
  'County',
  'Primary Win',
  'General Win',
  'View',
];

/** Candidate residence and contact fields that are always dropped in memory. */
export const PA_DOS_PERSONAL_COLUMNS: readonly string[] = [
  'Municipality',
  'CountyName',
  'County',
  'Address',
  'MailingAddress',
  'HomeAddress',
  'Email',
  'EmailAddress',
  'Phone',
  'PhoneNumber',
  'Zip',
  'ZipCode',
];

const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...PA_DOS_COLUMNS];
const COLUMN = {
  url: 0,
  label: 1,
  name: 2,
  office: 3,
  district: 4,
  party: 5,
  status: 6,
  type: 7,
  electionName: 8,
} as const;

/**
 * ElectionInfo candidate status labels, lower-cased. Approved means certified for the election;
 * Withdrawn, Declined Nomination and Inactive-CrossFiled are inactive candidacies.
 */
export const PA_DOS_STATUS_MAP: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['approved', 'qualified'],
  ['withdrawn', 'withdrawn'],
  ['declined nomination', 'withdrawn'],
  ['inactive-crossfiled', 'withdrawn'],
]);

const BOM = String.fromCharCode(0xfeff);
const STATEWIDE = /^statewide$/iu;
const RETENTION = /^retention$/iu;
const PAREN_SLASH_DATE = /\((\d{1,2})\/(\d{1,2})\/(\d{4})\)/u;
const PAREN_ISO_DATE = /\((\d{4}-\d{2}-\d{2})\)/u;
const ELECTION_YEAR = /\b((?:19|20)\d{2})\b/u;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function clean(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/gu, ' ').trim();
}

function decode(raw: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(raw);
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

function isZipBytes(raw: Uint8Array): boolean {
  return (
    raw.byteLength >= 4 && raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04
  );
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

function kindOfElectionLabel(label: string): ElectionKind | null {
  if (/\bspecial\b/iu.test(label)) {
    return 'special';
  }
  if (/\bprimary\b/iu.test(label)) {
    return 'primary';
  }
  if (/\b(?:general|municipal|presidential)\b/iu.test(label)) {
    return 'general';
  }
  return null;
}

/**
 * Resolves the election date and kind from an ElectionInfo scope label such as
 * `2026 General Election (11/03/2026)`, a standard written label, or a bare November election name
 * such as `2026 General Election` / `2025 Municipal Election`.
 */
export function paElectionOfLabel(label: string): { date: string; kind: ElectionKind } | null {
  const trimmed = clean(label);
  if (trimmed === '') {
    return null;
  }
  const slash = PAREN_SLASH_DATE.exec(trimmed);
  if (slash !== null) {
    const date = validCalendarDate(Number(slash[3]), Number(slash[1]), Number(slash[2]));
    const kind = kindOfElectionLabel(trimmed);
    return date !== null && kind !== null ? { date, kind } : null;
  }
  const iso = PAREN_ISO_DATE.exec(trimmed);
  if (iso?.[1] !== undefined) {
    const [year, month, day] = iso[1].split('-').map(Number);
    const date = validCalendarDate(year ?? 0, month ?? 0, day ?? 0);
    const kind = kindOfElectionLabel(trimmed);
    return date !== null && kind !== null ? { date, kind } : null;
  }
  const written = electionOfLabel(trimmed);
  if (written !== null) {
    return written;
  }
  const yearMatch = ELECTION_YEAR.exec(trimmed);
  const kind = kindOfElectionLabel(trimmed);
  if (yearMatch?.[1] !== undefined && kind === 'general') {
    return { date: novemberElectionDay(Number(yearMatch[1])), kind: 'general' };
  }
  return null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function jsonPartRows(body: Uint8Array): string[][] {
  const text = decode(body).trim();
  if (text === '' || text.startsWith('<')) {
    throw new FilingFormatError('a part is not a JSON export');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new FilingFormatError('a part is not valid JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new FilingFormatError('a JSON part must be an array of candidate objects');
  }
  const out: string[][] = [];
  for (const item of parsed) {
    if (!isPlainRecord(item) || !('CandidateName' in item) || !('OfficeName' in item)) {
      throw new FilingFormatError('a JSON candidate record lacks required ElectionInfo keys');
    }
    out.push(PA_DOS_COLUMNS.map((column) => clean(item[column])));
  }
  return out;
}

function xlsxPartRows(body: Uint8Array): string[][] {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(body);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new FilingFormatError('a part is not a readable workbook');
    }
    throw error;
  }
  const headerIndex = rows.findIndex((row) => {
    const first = clean(row[0]).toLowerCase();
    const second = clean(row[1]).toLowerCase();
    return first === 'name' && second === 'office';
  });
  if (headerIndex < 0) {
    throw new FilingFormatError('a workbook part does not have the ElectionInfo header');
  }
  const header = (rows[headerIndex] ?? []).map((cellValue) => clean(cellValue).toLowerCase());
  const nameIdx = header.indexOf('name');
  const officeIdx = header.indexOf('office');
  const districtIdx = header.indexOf('district name');
  const partyIdx = header.indexOf('party');
  if (nameIdx < 0 || officeIdx < 0 || districtIdx < 0 || partyIdx < 0) {
    throw new FilingFormatError('a workbook part lacks required ElectionInfo columns');
  }
  const out: string[][] = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const name = clean(row[nameIdx]);
    const office = clean(row[officeIdx]);
    if (name === '' && office === '') {
      continue;
    }
    out.push([name, office, clean(row[districtIdx]), clean(row[partyIdx]), '', '', '']);
  }
  return out;
}

function partRows(part: RawPart): string[][] {
  return isZipBytes(part.body) ? xlsxPartRows(part.body) : jsonPartRows(part.body);
}

/**
 * Combines one or more ElectionInfo JSON or XLSX exports into a single deterministic CSV carrying
 * only the allow-listed columns; residence and contact columns are never copied.
 */
export function combinePaParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of sorted) {
    for (const row of partRows(part)) {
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

function readRecord(record: readonly string[]): Read | 'skip' | null {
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
  if (name === '' || office === '' || looksPersonal(name) || looksPersonal(office)) {
    return null;
  }
  const electionLabel = cell(record, COLUMN.label) || cell(record, COLUMN.electionName);
  const election = paElectionOfLabel(electionLabel);
  if (election === null) {
    return null;
  }
  const rawStatus = cell(record, COLUMN.status);
  let status: CandidacyStatusFromFiling;
  if (rawStatus === '') {
    status = 'filed';
  } else {
    try {
      status = mapStatus(PA_DOS_STATUS_MAP, rawStatus);
    } catch (error) {
      if (error instanceof UnmappedStatusError) {
        return null;
      }
      throw error;
    }
  }
  const rawDistrict = cell(record, COLUMN.district);
  const district = rawDistrict === '' || STATEWIDE.test(rawDistrict) ? null : rawDistrict;
  if (district !== null && looksPersonal(district)) {
    return null;
  }
  const officeText =
    district !== null && !office.toLowerCase().includes(district.toLowerCase())
      ? `${office}, ${district}`
      : office;
  const candidateType = cell(record, COLUMN.type);
  const electionKind: ElectionKind = RETENTION.test(candidateType) ? 'retention' : election.kind;
  const partyText = cell(record, COLUMN.party);
  const format = name.includes(',') ? 'last_first' : 'first_last';
  const row: AllowedFilingRow = {
    name,
    ...nameParts(name, format),
    office_text: officeText,
    district_text: district,
    jurisdiction_text: null,
    party: filingParty(partyText),
    filed_on: null,
    status,
    election_date: election.date,
    source_url: url,
  };
  return { row, electionKind, officeHint: null };
}

function isActiveStatus(status: CandidacyStatusFromFiling): boolean {
  return status !== 'withdrawn' && status !== 'disqualified';
}

/** Pure: parses the combined ElectionInfo CSV snapshot into allow-listed filing rows. */
export function parsePaLists(raw: Uint8Array): ParseResult {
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
  const statusLabels = new Set<string>();
  const byKey = new Map<string, { readonly read: Read; readonly plain: string; index: number }>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const status = cell(record, COLUMN.status);
    if (status !== '') {
      statusLabels.add(status);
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
      state: PA_STATE,
      source: PA_DOS_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    const plain = JSON.stringify(read);
    const existing = byKey.get(key);
    if (existing !== undefined) {
      if (existing.plain === plain) {
        continue;
      }
      // Cross-filed or re-filed candidates can appear with an inactive row (Withdrawn or
      // Inactive-CrossFiled) beside their active Approved filing for the same contest.
      const existingActive = isActiveStatus(existing.read.row.status);
      const nextActive = isActiveStatus(read.row.status);
      if (nextActive && !existingActive) {
        rows[existing.index] = { ...read, facts: [] };
        byKey.set(key, { read, plain, index: existing.index });
        continue;
      }
      if (existingActive && !nextActive) {
        continue;
      }
      // Pennsylvania permits cross-filing across parties in the same election; when two active
      // rows for one candidate and contest differ only by party (as in XLSX exports without a
      // status column), keep the combined cross-filed party label when present.
      const existingWithoutParty = JSON.stringify({
        ...existing.read,
        row: { ...existing.read.row, party: null },
      });
      const nextWithoutParty = JSON.stringify({
        ...read,
        row: { ...read.row, party: null },
      });
      if (existingActive && nextActive && existingWithoutParty === nextWithoutParty) {
        const existingCombined = (existing.read.row.party ?? '').includes('/');
        const nextCombined = (read.row.party ?? '').includes('/');
        if (nextCombined && !existingCombined) {
          rows[existing.index] = { ...read, facts: [] };
          byKey.set(key, { read, plain, index: existing.index });
        }
        continue;
      }
      errors += 1;
      continue;
    }
    byKey.set(key, { read, plain, index: rows.length });
    rows.push({ ...read, facts: [] });
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

/** Never makes live requests; the host is read only from owner-saved exports. */
export function fetchPaLists(): Promise<RawSnapshot> {
  return Promise.reject(
    new FilingFetchError('disallowed', 'the list is read only from owner-saved copies'),
  );
}

/** The Pennsylvania Department of State ElectionInfo candidate database adapter. */
export const paDos: FilingAdapter & MultiPartSource = {
  id: PA_DOS_SOURCE_ID,
  state: PA_STATE,
  class: 'form_driven',
  conditional: false,
  coversLocalOffices: false,
  fetch: fetchPaLists,
  parse: parsePaLists,
  combineParts: combinePaParts,
};
