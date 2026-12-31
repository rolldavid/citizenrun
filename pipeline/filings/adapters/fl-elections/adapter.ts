// The Florida Division of Elections candidate list: the Candidate Tracking System's "Download
// Candidate List", a tab-delimited file of the candidates for federal, state and multicounty
// offices in the election the download form selects (county and municipal candidates qualify with
// the 67 supervisors of elections and are crawler work). Each row carries its election id, office,
// district or circuit and group or seat numbers, status and party, and personal contact columns
// (`VoterID`, address, phone, email, treasurer): `combineFlParts` clears those personal columns
// before storing the raw snapshot, and `parse` reads each row by the indexes of its allow-listed
// columns only, so none of those columns is ever read into a variable.
import { load } from 'cheerio';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import type { FetchRequest } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostFailure } from '../../host-guard.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { UnmappedStatusError, mapStatus } from '../../status-map.ts';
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
import { FL_ELECTIONS_STATUS, flParty } from './status-map.ts';

export const FL_SOURCE_ID = 'fl-elections';
export const FL_STATE = 'FL';
/** The list's download page, the proof URL of every row. */
export const FL_LIST_URL = 'https://dos.elections.myflorida.com/candidates/downloadcanlist.asp';
/** The Candidate Tracking System direct extract endpoint for elected candidate TSV downloads. */
export const FL_EXTRACT_URL = 'https://dos.elections.myflorida.com/candidates/extractCanList.asp';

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

/** An `ElectionID`'s date and type (`20261103-GEN`, `20270406-S01`). */
const ELECTION_ID = /^(\d{4})(\d{2})(\d{2})-([A-Z]{3}|S\d{2})$/u;
/** The election types the list's ids name, by kind; special elections use numbered `S01`, `S02`, ... ids. */
const ELECTION_TYPES: Readonly<Record<string, ElectionKind>> = { GEN: 'general' };
const SPECIAL_ELECTION_CODE = /^S\d{2}$/u;
/** The personal-column indexes cleared when combining downloaded election parts. */
const PERSONAL_INDEXES: ReadonlySet<number> = new Set(
  FL_ELECTIONS_PERSONAL_COLUMNS.map((column) => at(column)),
);
const PAGE_MAX_BYTES = 2 * 1024 * 1024;
const LIST_MAX_BYTES = 20 * 1024 * 1024;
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
  const kind: ElectionKind | undefined = SPECIAL_ELECTION_CODE.test(type)
    ? 'special'
    : ELECTION_TYPES[type];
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

/**
 * Reads open election ids (`GEN` and `S01`, `S02`, ... specials) whose election date is on or
 * after `today` from the download form's `<select name="elecID">` control, in sorted byte order.
 */
export function parseFlElectionOptions(html: string, today: string): string[] {
  const $ = load(html);
  const found = new Set<string>();
  $('select').each((_, select) => {
    const name = ($(select).attr('name') ?? '').trim().toLowerCase();
    if (name !== 'elecid') {
      return;
    }
    $(select)
      .find('option')
      .each((__, option) => {
        const value = ($(option).attr('value') ?? '').trim();
        const parsed = flElection(value);
        if (parsed !== null && parsed.date >= today) {
          found.add(value);
        }
      });
  });
  return [...found].sort(byteOrder);
}

/**
 * Resolves the candidate download form's POST action URL (strictly on `dos.elections.myflorida.com`
 * over HTTPS), falling back to `FL_EXTRACT_URL` when the form omits an action.
 */
export function parseFlDownloadActionUrl(html: string, pageUrl: string = FL_LIST_URL): string {
  const $ = load(html);
  let action: string | undefined;
  $('form').each((_, form) => {
    if (action !== undefined) {
      return;
    }
    const name = ($(form).attr('name') ?? '').trim().toLowerCase();
    const hasElecId =
      $(form)
        .find('select')
        .toArray()
        .some((select) => ($(select).attr('name') ?? '').trim().toLowerCase() === 'elecid') ||
      name === 'candownload';
    if (hasElecId) {
      const candidate = ($(form).attr('action') ?? '').trim();
      if (candidate !== '') {
        action = candidate;
      }
    }
  });
  if (action === undefined) {
    return FL_EXTRACT_URL;
  }
  try {
    const resolved = new URL(action, pageUrl);
    if (
      resolved.protocol === 'https:' &&
      resolved.hostname.toLowerCase() === 'dos.elections.myflorida.com'
    ) {
      resolved.hash = '';
      return resolved.href;
    }
  } catch {
    // Fall back to the canonical extract endpoint.
  }
  return FL_EXTRACT_URL;
}

/** Form body for downloading one Florida state-level candidate list (`cantype=STA`). */
export function flDownloadFormBody(electionId: string): string {
  return new URLSearchParams({
    elecID: electionId,
    office: 'All',
    status: 'All',
    cantype: 'STA',
    FormSubmit: 'Download Candidate List',
  }).toString();
}

/**
 * Combines downloaded Florida election parts into one tab-delimited candidate list, validating each
 * part's header and blanking every personal-data column before the combined body is stored.
 */
export function combineFlParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no Florida candidate list parts');
  }
  const ordered = [...parts].sort((a, b) => byteOrder(a.url, b.url));
  const combined: string[][] = [];
  for (const part of ordered) {
    const data = records(part.body);
    for (const record of data) {
      combined.push(record.map((value, index) => (PERSONAL_INDEXES.has(index) ? '' : value)));
    }
  }
  const lines = [FL_ELECTIONS_COLUMNS, ...combined].map((row) => `${row.join('\t')}\r\n`);
  return new TextEncoder().encode(lines.join(''));
}

async function readFl(
  ctx: AdapterContext,
  req: FetchRequest,
  maxBytes: number,
): Promise<Uint8Array> {
  assertHostAvailable(ctx.run, req.url);
  const answer = await readInMemory(ctx.run.fetcher, req, maxBytes);
  if (answer.kind !== 'read') {
    throw answer.kind === 'not_modified'
      ? new FilingFetchError('fetch_failed')
      : recordHostFailure(ctx.run, req.url, answer);
  }
  return answer.bytes;
}

/**
 * Fetches the Florida Division of Elections download form, discovers every open state general and
 * special election (`elecID`), posts the download form to the form's extract endpoint
 * (`extractCanList.asp`, `cantype=STA`) for each, skips any individual future election whose
 * download is not yet a valid candidate list while failing loudly if no election yields a valid
 * list, combines the tab-delimited lists with personal columns cleared, and stores one raw
 * snapshot.
 */
export async function fetchFlList(ctx: AdapterContext): Promise<RawSnapshot> {
  const formBytes = await readFl(
    ctx,
    {
      url: FL_LIST_URL,
      class: 'adapter',
      method: 'GET',
      state: FL_STATE,
      purpose: `snapshot:${FL_SOURCE_ID}`,
    },
    PAGE_MAX_BYTES,
  );
  const formHtml = new TextDecoder('utf-8').decode(formBytes);
  const elections = parseFlElectionOptions(formHtml, ctx.run.today);
  if (elections.length === 0) {
    throw new FilingFetchError('fetch_failed', 'the download form lists no open election');
  }
  const actionUrl = parseFlDownloadActionUrl(formHtml, FL_LIST_URL);
  const fetchedAt = ctx.run.now.toISOString();
  const parts: RawPart[] = [];
  for (const electionId of elections) {
    const bytes = await readFl(
      ctx,
      {
        url: actionUrl,
        class: 'adapter',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new TextEncoder().encode(flDownloadFormBody(electionId)),
        state: FL_STATE,
        purpose: `snapshot:${FL_SOURCE_ID}`,
      },
      LIST_MAX_BYTES,
    );
    try {
      records(bytes);
    } catch (error) {
      if (error instanceof FilingFormatError) {
        ctx.run.log.warn('fl_elections.election_skipped', { electionId });
        continue;
      }
      throw error;
    }
    parts.push({
      url: `${actionUrl}?elecID=${encodeURIComponent(electionId)}`,
      label: electionId,
      fetchedAt,
      body: bytes,
    });
  }
  if (parts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'an election download is not the candidate list');
  }
  let body: Uint8Array;
  try {
    body = combineFlParts(parts);
  } catch {
    throw new FilingFetchError('fetch_failed', 'an election download is not the candidate list');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: FL_STATE,
    source: FL_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: FL_LIST_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** The Florida adapter. */
export const flElections: FilingAdapter & MultiPartSource = {
  id: FL_SOURCE_ID,
  state: FL_STATE,
  class: 'fragmented',
  conditional: false,
  coversLocalOffices: false,
  fetch: fetchFlList,
  parse: parseFlList,
  combineParts: combineFlParts,
};

export {
  DEFAULT_PASCO_COLUMN_BANDS,
  PASCO_2027_ELECTION_DATE,
  PASCO_2027_QUALIFYING_CLOSES,
  PASCO_2027_QUALIFYING_OPENS,
  PASCO_MUNICIPAL_ELECTIONS_URL,
  PASCO_MUNICIPAL_PDF_URL,
  matchPascoMunicipality,
  mergePascoMunicipalEditions,
  parsePascoMunicipalPdfPages,
  validateZephyrhillsPetitionWindow,
  zephyrhillsVacancyClock,
} from './pasco-municipal.ts';
export type {
  MergePascoEditionsResult,
  MergedPascoCandidate,
  ParsePascoMunicipalOptions,
  ParsePascoMunicipalResult,
  PascoCandidateRow,
  PascoColumnBands,
  PascoMunicipalEdition,
  PascoMunicipalEvent,
  PascoMunicipality,
  PascoNoCandidateWatch,
  PascoNoElectionNotice,
  ZephyrhillsPetitionWindowCheck,
  ZephyrhillsPetitionWindowInput,
  ZephyrhillsVacancyClock,
  ZephyrhillsVacancyInput,
} from './pasco-municipal.ts';
