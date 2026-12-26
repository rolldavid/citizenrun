// The Nebraska Secretary of State's statewide candidate filing list: one workbook with a sheet of
// the general election's candidates, a sheet of the judges who filed for retention and a sheet of
// the candidates who circulated nominating petitions. The candidates sheet carries each candidate's
// city of residence, mailing address and phone or email (D-084): `combineParts` copies those cells
// into the snapshot body only, and `parse` reads allow-listed columns by index, never those.
//
// The Secretary of State's site policy forbids automated copying without written permission, so
// the adapter never requests the host: the list arrives only as a copy the owner saved and stored
// with `filings seed`, read by `filings --from-archive` (D-989).
import { parse as parseCsv } from 'csv-parse/sync';
import { nameKey } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { XlsxFormatError } from '../../../lib/xlsx.ts';
import { readSheetsSync } from '../../../lib/xlsx-sync.ts';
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
  UnstatedFiling,
} from '../../types.ts';
import { electionOfLabel } from '../election-label.ts';

export const NE_SOS_SOURCE_ID = 'ne-sos';
export const NE_STATE = 'NE';

/** The workbook's sheets, by name, as the list names them. */
export const NE_SHEETS = {
  candidates: 'General Election Candidates',
  retention: 'Judicial Retention',
  petitions: 'Candidate Petitions',
} as const;

/** The combined body's columns after PartUrl, PartLabel and Sheet; each sheet's headings map onto them. */
export const NE_SOS_COLUMNS: readonly string[] = [
  'Office',
  'District',
  'Term',
  'Vote For',
  'Party',
  'Candidate Name',
  'Status',
  'City of Residence',
  'Incumbency Status',
  'Mailing Address',
  'Phone/Email',
  'Start of Circulation Date',
  'Turn-In Deadline',
  'Ballot Question',
];

/** The columns holding personal data, never read by `parse`. */
export const NE_SOS_PERSONAL_COLUMNS: readonly string[] = [
  'City of Residence',
  'Mailing Address',
  'Phone/Email',
];

/** Each sheet heading, lower-cased, to its combined column. */
const HEADINGS: Readonly<Record<string, string>> = {
  office: 'Office',
  'district name (if applicable)': 'District',
  'district (if applicable)': 'District',
  term: 'Term',
  'vote for': 'Vote For',
  'party (if applicable)': 'Party',
  'candidate name': 'Candidate Name',
  'judge (ballot name)': 'Candidate Name',
  status: 'Status',
  'city of residence': 'City of Residence',
  'incumbency status': 'Incumbency Status',
  'mailing address': 'Mailing Address',
  'phone/email': 'Phone/Email',
  'start of circulation date': 'Start of Circulation Date',
  'turn-in deadline': 'Turn-In Deadline',
  'ballot question': 'Ballot Question',
};

const HEADER: readonly string[] = ['PartUrl', 'PartLabel', 'Sheet', ...NE_SOS_COLUMNS];
const at = (column: string): number => HEADER.indexOf(column);
const COLUMN = {
  url: 0,
  label: 1,
  sheet: 2,
  office: at('Office'),
  district: at('District'),
  party: at('Party'),
  name: at('Candidate Name'),
  status: at('Status'),
} as const;

/**
 * The petitions sheet's status labels, keyed lower-cased, mapped by meaning: a verified petition
 * puts the candidate on the ballot (`qualified`); a rejected petition is `disqualified`.
 */
export const NE_PETITION_STATUS: StatusMap = new Map([
  ['verified', 'qualified'],
  ['rejected - insufficient signatures', 'disqualified'],
  ['rejected - insufficient signatures and no filing fee submitted', 'disqualified'],
]);

/** A petition that was never filed: read, and no status means it. */
const NE_NOT_SUBMITTED = 'did not submit by deadline';

/** Party cells that name no party: a petition candidate's ballot designation. */
const NO_PARTY: ReadonlySet<string> = new Set(['by petition', 'n/a']);
/** District cells that name no district. */
const NO_DISTRICT = /^(?:n\/a|statewide)?$/iu;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

/** A part's rows in the combined columns, each with its sheet's name; FilingFormatError for a sheet or heading the list does not have. */
function partRows(part: RawPart): { sheet: string; cells: string[] }[] {
  let sheets;
  try {
    sheets = readSheetsSync(part.body);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new FilingFormatError('a part is not a readable workbook');
    }
    throw error;
  }
  const known: ReadonlySet<string> = new Set(Object.values(NE_SHEETS));
  const out: { sheet: string; cells: string[] }[] = [];
  for (const sheet of sheets) {
    if (!known.has(sheet.name)) {
      throw new FilingFormatError('a sheet is not one of the list');
    }
    const [header, ...data] = sheet.rows;
    const columns = (header ?? []).map((heading) => HEADINGS[clean(heading).toLowerCase()]);
    if (columns.length === 0 || columns.some((column) => column === undefined)) {
      throw new FilingFormatError('a sheet does not have the list headings');
    }
    for (const row of data) {
      if (row.length > columns.length) {
        throw new FilingFormatError('a row does not fit its sheet');
      }
      const cells = NE_SOS_COLUMNS.map((column) => {
        const index = columns.indexOf(column);
        return index === -1 ? '' : (row[index] ?? '');
      });
      out.push({ sheet: sheet.name, cells });
    }
  }
  return out;
}

/** One CSV from the workbooks, sorted by url, sheets in workbook order: same parts, same bytes. */
export function combineNeParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of [...parts].sort((a, b) => byteOrder(a.url, b.url))) {
    for (const row of partRows(part)) {
      lines.push([part.url, part.label ?? '', row.sheet, ...row.cells].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index]);
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
  /** Of a petition that was never filed: the row's status says nothing. */
  readonly notSubmitted: boolean;
};

/**
 * One record to its allow-listed fields: a general election candidate is `on_ballot` (the list is
 * the general election's filed and certified candidates); a judge who filed for retention is
 * `on_ballot` on the retention question; a petition candidate takes the petitions map. `skip` for
 * an empty row and for a petition candidate the candidates sheet already lists; null when it
 * cannot be read or its status is unmapped.
 */
function readRecord(
  record: readonly string[],
  candidatesSheetNames: ReadonlySet<string>,
): Read | 'skip' | null {
  if (record.length !== HEADER.length) {
    return null;
  }
  const name = cell(record, COLUMN.name);
  const office = cell(record, COLUMN.office);
  if (name === '' && office === '') {
    return 'skip';
  }
  const election = electionOfLabel(cell(record, COLUMN.label));
  let url: string;
  try {
    url = new URL(cell(record, COLUMN.url)).href;
  } catch {
    return null;
  }
  if (name === '' || office === '' || election === null) {
    return null;
  }
  const sheet = cell(record, COLUMN.sheet);
  const parts = nameParts(name, 'first_last');
  let status: CandidacyStatusFromFiling = 'on_ballot';
  let kind: ElectionKind = election.kind;
  let notSubmitted = false;
  if (sheet === NE_SHEETS.retention) {
    kind = 'retention';
  } else if (sheet === NE_SHEETS.petitions) {
    const key = nameKey(parts.first_name, parts.last_name);
    if (key !== null && candidatesSheetNames.has(key)) {
      return 'skip';
    }
    const label = cell(record, COLUMN.status);
    notSubmitted = label.toLowerCase() === NE_NOT_SUBMITTED;
    try {
      status = notSubmitted ? 'filed' : mapStatus(NE_PETITION_STATUS, label);
    } catch (error) {
      if (error instanceof UnmappedStatusError) {
        return null;
      }
      throw error;
    }
  }
  const party = cell(record, COLUMN.party);
  const district = cell(record, COLUMN.district);
  const row: AllowedFilingRow = {
    name,
    ...parts,
    office_text: office,
    district_text: NO_DISTRICT.test(district) ? null : district,
    jurisdiction_text: null,
    party: party === '' || NO_PARTY.has(party.toLowerCase()) ? null : filingParty(party),
    filed_on: null,
    status,
    election_date: election.date,
    source_url: url,
  };
  // No contest map yet: the worker's matcher places Nebraska's rows.
  return { row, electionKind: kind, officeHint: null, notSubmitted };
}

const BOM = String.fromCharCode(0xfeff);

/** Pure: the combined body of the list to allow-listed rows. */
export function parseNeLists(raw: Uint8Array): ParseResult {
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
  const candidatesSheetNames = new Set<string>();
  for (const record of data) {
    if (cell(record, COLUMN.sheet) === NE_SHEETS.candidates) {
      const parts = nameParts(cell(record, COLUMN.name), 'first_last');
      const key = nameKey(parts.first_name, parts.last_name);
      if (key !== null) {
        candidatesSheetNames.add(key);
      }
    }
  }
  let errors = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  const unstated: UnstatedFiling[] = [];
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const label = cell(record, COLUMN.status);
    if (label !== '') {
      statusLabels.add(label);
    }
    const read = readRecord(record, candidatesSheetNames);
    if (read === 'skip') {
      continue;
    }
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: NE_STATE,
      source: NE_SOS_SOURCE_ID,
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
    const { notSubmitted, ...filing } = read;
    if (notSubmitted) {
      unstated.push({
        electionDate: read.row.election_date,
        officeText: read.row.office_text,
        rawName: read.row.name,
        reason: 'not_submitted',
      });
    } else {
      rows.push({ ...filing, facts: [] });
    }
  }
  return {
    rows,
    unstated,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

/** The adapter's fetch: never a request. The host's policy forbids automated copying (D-989). */
export function fetchNeLists(): Promise<RawSnapshot> {
  return Promise.reject(
    new FilingFetchError('disallowed', 'the host is read only from owner-saved copies'),
  );
}

/** The Nebraska adapter. */
export const neSos: FilingAdapter & MultiPartSource = {
  id: NE_SOS_SOURCE_ID,
  state: NE_STATE,
  class: 'single_file',
  conditional: false,
  // The statewide list names the natural resources, public power, community college and
  // educational service unit boards elected across counties, besides the state offices.
  coversLocalOffices: true,
  fetch: fetchNeLists,
  parse: parseNeLists,
  combineParts: combineNeParts,
};
