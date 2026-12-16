// The Florida Division of Elections candidate list: the Candidate Tracking System's "Download
// Candidate List", a tab-delimited file of the candidates for federal, state and multicounty
// offices in the election the download form selects (D-325 class c: county and municipal
// candidates qualify with the 67 supervisors of elections and are crawler work). Each row carries
// its election id, office, district or circuit and group or seat numbers, status and party, and
// the candidate's voter id, mailing address, phone, email and treasurer's name (D-084): `parse`
// reads each row by the indexes of its allow-listed columns only, so none of those columns is
// ever read into a variable.
//
// The Department of State's terms of use forbid copying or republishing material from any site it
// operates, so the adapter never requests the host: the list arrives only as a copy the owner
// saved and stored with `filings seed`, read by `filings --from-archive` (D-1005, D-987).
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { UnmappedStatusError, mapStatus } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import { FL_ELECTIONS_STATUS, flParty } from './status-map.ts';

export const FL_SOURCE_ID = 'fl-elections';
export const FL_STATE = 'FL';
/** The list's download page, the proof URL of every row. */
export const FL_LIST_URL = 'https://dos.elections.myflorida.com/candidates/downloadcanlist.asp';

/** The file's header, in order, as the 2026 election's download writes it (read 2026-12-09). */
export const FL_ELECTIONS_COLUMNS: readonly string[] = [
  'AcctNum',
  'VoterID',
  'ElectionID',
  'OfficeCode',
  'OfficeDesc',
  'Juris1num',
  'Juris2num',
  'StatusCode',
  'StatusDesc',
  'PartyCode',
  'PartyDesc',
  'NameLast',
  'NameFirst',
  'NameMiddle',
  'SuppressAddress',
  'Addr1',
  'Addr2',
  'City',
  'State',
  'Zip',
  'County',
  'Phone',
  'TrsNameLast',
  'TrsNameFirst',
  'TrsNameMiddle',
  'Email',
];

/** The candidate's voter id, residence and contact columns and the treasurer's name: never read (D-084). */
export const FL_ELECTIONS_PERSONAL_COLUMNS: readonly string[] = [
  'VoterID',
  'Addr1',
  'Addr2',
  'City',
  'State',
  'Zip',
  'County',
  'Phone',
  'TrsNameLast',
  'TrsNameFirst',
  'TrsNameMiddle',
  'Email',
];

function at(column: string): number {
  return FL_ELECTIONS_COLUMNS.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  election: at('ElectionID'),
  officeCode: at('OfficeCode'),
  office: at('OfficeDesc'),
  juris1: at('Juris1num'),
  juris2: at('Juris2num'),
  status: at('StatusDesc'),
  party: at('PartyDesc'),
  last: at('NameLast'),
  first: at('NameFirst'),
  middle: at('NameMiddle'),
} as const;

/** Offices whose first number is a judicial circuit, not a district. */
const CIRCUIT_OFFICES: ReadonlySet<string> = new Set(['CTJ', 'STA', 'PUB']);
/** Offices whose second number is a judicial group. */
const GROUP_OFFICES: ReadonlySet<string> = new Set(['CTJ']);
/** Offices on a merit retention ballot (Art. V, s. 10, Fla. Const.): the justices and the district courts of appeal. */
const RETENTION_OFFICES: ReadonlySet<string> = new Set(['SCJ', 'DCA']);

/** An `ElectionID`'s date and type (`20261103-GEN`). */
const ELECTION_ID = /^(\d{4})(\d{2})(\d{2})-([A-Z]{3})$/u;
/** The election types the list's ids name, by kind; an id of another type is not read. */
const ELECTION_TYPES: Readonly<Record<string, ElectionKind>> = { GEN: 'general' };
/** A suffix the list writes after the last name (`SMITH JR.`). */
const LAST_NAME_SUFFIX = /^(.+?)\s+(jr\.?|sr\.?|ii|iii|iv|v)$/iu;

const BOM = String.fromCharCode(0xfeff);

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** An `ElectionID` as its date and kind; null for another form, a date that does not exist or a type the list's ids are not known to use. */
export function flElection(id: string): { date: string; kind: ElectionKind } | null {
  const match = ELECTION_ID.exec(id.trim());
  if (match === null) {
    return null;
  }
  const [, yyyy = '', mm = '', dd = '', type = ''] = match;
  const kind = ELECTION_TYPES[type];
  if (kind === undefined) {
    return null;
  }
  const [year, month, day] = [Number(yyyy), Number(mm), Number(dd)];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { date: `${yyyy}-${mm}-${dd}`, kind };
}

/** A number cell less its leading zeros (`053` as `53`); the cell as written when it is not digits; null when empty. */
function numberCell(text: string): string | null {
  if (text === '') {
    return null;
  }
  return /^\d+$/u.test(text) ? String(Number(text)) : text;
}

/** The office's district or circuit and group or seat parts (`District 53`, `Circuit 20, Group 20`); null when it has none. */
export function flDistrictText(officeCode: string, juris1: string, juris2: string): string | null {
  const first = numberCell(juris1);
  const second = numberCell(juris2);
  const parts = [
    first === null ? null : `${CIRCUIT_OFFICES.has(officeCode) ? 'Circuit' : 'District'} ${first}`,
    second === null ? null : `${GROUP_OFFICES.has(officeCode) ? 'Group' : 'Group/Seat'} ${second}`,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(', ');
}

/** The office text: the office description, then its district and group parts. */
export function flOfficeText(
  officeCode: string,
  office: string,
  juris1: string,
  juris2: string,
): string {
  const district = flDistrictText(officeCode, juris1, juris2);
  return district === null ? office : `${office}, ${district}`;
}

/** The `NameLast` cell as the last name and the suffix the list writes after it. */
export function flLastName(text: string): { last: string; suffix: string | null } {
  const match = LAST_NAME_SUFFIX.exec(text);
  return match === null
    ? { last: text, suffix: null }
    : { last: match[1] ?? text, suffix: match[2] ?? null };
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields, or null when it is short, a required field is empty, its election cannot be read or its status is unmapped. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length !== FL_ELECTIONS_COLUMNS.length) {
    return null;
  }
  const office = cell(record, COLUMN.office);
  const name = joinNameColumns({
    first: cell(record, COLUMN.first),
    middle: cell(record, COLUMN.middle),
    ...flLastName(cell(record, COLUMN.last)),
  });
  const election = flElection(cell(record, COLUMN.election));
  if (office === '' || name === null || election === null) {
    return null;
  }
  let status;
  try {
    status = mapStatus(FL_ELECTIONS_STATUS, cell(record, COLUMN.status));
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return null;
    }
    throw error;
  }
  const officeCode = cell(record, COLUMN.officeCode);
  const juris1 = cell(record, COLUMN.juris1);
  const juris2 = cell(record, COLUMN.juris2);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, 'last_first'),
    office_text: flOfficeText(officeCode, office, juris1, juris2),
    district_text: flDistrictText(officeCode, juris1, juris2),
    jurisdiction_text: null,
    party: flParty(cell(record, COLUMN.party)),
    filed_on: null,
    status,
    election_date: election.date,
    source_url: FL_LIST_URL,
  };
  return {
    row: draft,
    electionKind: RETENTION_OFFICES.has(officeCode) ? 'retention' : election.kind,
    officeHint: resolveOffice(draft, parse),
  };
}

/** The body's records, header checked; FilingFormatError for a page or another header. */
function records(raw: Uint8Array): string[][] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the candidate list');
  }
  const lines = text.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const [header, ...data] = lines.map((line) => line.split('\t'));
  if (
    header === undefined ||
    header.length !== FL_ELECTIONS_COLUMNS.length ||
    header.some((column, index) => column.trim() !== FL_ELECTIONS_COLUMNS[index])
  ) {
    throw new FilingFormatError('the header is not the candidate list layout');
  }
  return data;
}

/** Pure: the tab-delimited candidate list to allow-listed rows. */
export function parseFlList(raw: Uint8Array, parse: ParseContext): ParseResult {
  const data = records(raw);
  let errors = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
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
    const read = readRecord(record, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: FL_STATE,
      source: FL_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    // The same candidate twice for one office and election is one filing; a copy that disagrees is counted.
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
    ...(rows.length === 0 && data.length === 0 ? { listedEmpty: true } : {}),
  };
}

/** The adapter's fetch: never a request. The Department's terms forbid automated copying (D-1005). */
export function fetchFlList(): Promise<RawSnapshot> {
  return Promise.reject(
    new FilingFetchError('disallowed', 'the host is read only from owner-saved copies'),
  );
}

/** The Florida adapter. */
export const flElections: FilingAdapter = {
  id: FL_SOURCE_ID,
  state: FL_STATE,
  class: 'fragmented',
  conditional: false,
  coversLocalOffices: false,
  fetch: fetchFlList,
  parse: parseFlList,
};
