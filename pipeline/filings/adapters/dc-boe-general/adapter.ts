// The District of Columbia Board of Elections' general election list of candidates in ballot order
// (D-325, class a): every office on the general election ballot but the Advisory Neighborhood
// Commissions, which the `dc-boe-anc` list holds. The list is one PDF table: office headings, then
// one row per candidate with the candidate's name and party, a contact person, street address, ZIP
// code, phone, email, pick-up date and filing date. Only the name and party, the heading and the
// filing date are read; the contact person, address, ZIP, phone and email cells are never read into
// a variable that leaves `parse` (D-084).
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFormatError } from '../../types.ts';
import type {
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
} from '../../types.ts';
import { resolveOffice } from './contest-map.ts';
import {
  DC_BOE_STATE,
  DC_JURISDICTION,
  bodyParts,
  columnText,
  combineDcBoeRawParts,
  fetchDcBoeList,
  isHeaderRow,
  isRunningTitle,
  listElection,
  slashDate,
} from './layout.ts';
import type { BodyPart, Cell, Column, DcBoeDeps, DcBoeList, HeaderCell } from './layout.ts';
import { DC_BOE_PRESENCE, dcBoeParty } from './status-map.ts';

export const DC_BOE_GENERAL_SOURCE_ID = 'dc-boe-general';

/** The list of the November 3, 2026 general election, as the snapshot entry fetches it. */
export const DC_BOE_GENERAL_LIST: DcBoeList = {
  source: DC_BOE_GENERAL_SOURCE_ID,
  url: 'https://dcboe.org/getContentAsset/1029b813-fb27-4055-9218-fbe40360aacb/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2026-General-CANDIDATES-07152026.pdf?language=en',
  label: 'General Election Candidates in Ballot Order',
};

/** The candidate's name is written first name first (`Brian L. Schwalb`). */
export const DC_BOE_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The list's header row as the saved copy prints it (each cell's left edge in PDF points). */
export const DC_BOE_GENERAL_HEADER: readonly HeaderCell[] = [
  { text: "Candidate's Name", x: 97 },
  { text: 'Contact Person / Slate (if any)', x: 213 },
  { text: "Candidate or Campaign's Street Address", x: 307 },
  { text: 'Zip Code', x: 424 },
  { text: 'Phone Number', x: 470 },
  { text: 'Email Address', x: 560 },
  { text: 'Pick-up Date', x: 639 },
  { text: 'Date Filed', x: 689 },
];

/** Where each column's cells start, from the saved copy's rows (a cell belongs to the last column whose edge is at or left of it). */
export const DC_BOE_GENERAL_COLUMNS: readonly Column[] = [
  { name: 'name', from: 0 },
  { name: 'contact', from: 195 },
  { name: 'address', from: 295 },
  { name: 'zip', from: 420 },
  { name: 'phone', from: 465 },
  { name: 'email', from: 530 },
  { name: 'pickup', from: 635 },
  { name: 'filed', from: 680 },
];

/** The line after each office's candidates. */
const WRITE_IN = 'Write-In, if any';

/** A candidate whom a party's message put on the ballot: the note stands in the pick-up and filing columns. */
const FILED_BY_MESSAGE = /^Filed by message on (?<date>\d{1,2}\/\d{1,2}\/\d{2,4})$/u;

/** The ward of a ward office's heading, kept as the row's district text. */
const WARD = /^Ward (\d) /u;

/** The name and party label of a candidate cell: `<name> - <party>`; a nonpartisan candidate has no label. */
function nameAndLabel(text: string): { name: string; label: string | null } {
  const at = text.lastIndexOf(' - ');
  if (at === -1) {
    return { name: text.trim(), label: null };
  }
  return { name: text.slice(0, at).trim(), label: text.slice(at + 3).trim() };
}

/** The filing date of a candidate row: its `Date Filed` cell, or the date of a filed-by-message note. */
function filedOn(row: readonly Cell[]): string | null {
  const filed = columnText(row, DC_BOE_GENERAL_COLUMNS, 'filed');
  if (filed !== null) {
    return slashDate(filed);
  }
  const note = FILED_BY_MESSAGE.exec(columnText(row, DC_BOE_GENERAL_COLUMNS, 'pickup') ?? '');
  return note === null ? null : slashDate(note.groups?.['date'] ?? '');
}

type Read = { row: AllowedFilingRow; electionKind: ElectionKind; officeHint: string | null };

/** Options for reusing the DC BOE general-layout table parser on another election list. */
export type ParseDcBoeGeneralOptions = {
  readonly sourceId?: string;
  readonly presenceStatus?: CandidacyStatusFromFiling;
  readonly defaultElection?: {
    readonly electionDate: string;
    readonly kind: ElectionKind;
  } | null;
};

/** The rows and unparsed lines of one part (the reader of the saved list's layout). */
function parsePart(
  part: BodyPart,
  parse: ParseContext,
  partyLabels: Set<string>,
  opts: Required<ParseDcBoeGeneralOptions>,
): { rows: Read[]; errors: number } {
  // The running title heads the first page; it could share a row with a page's first candidate.
  const [header, ...rest] = part.rows
    .map((row) => row.filter((cell) => !isRunningTitle(cell.text)))
    .filter((row) => row.length > 0);
  if (header === undefined || !isHeaderRow(header, DC_BOE_GENERAL_HEADER)) {
    throw new FilingFormatError('the list header changed');
  }
  const election = listElection(part.rows) ?? opts.defaultElection;
  const rows: Read[] = [];
  let errors = 0;
  let office: string | null = null;
  for (const row of rest) {
    const nameCell = columnText(row, DC_BOE_GENERAL_COLUMNS, 'name');
    if (nameCell === null) {
      errors += 1;
      continue;
    }
    const others = row.filter((cell) => cell.x >= (DC_BOE_GENERAL_COLUMNS[1]?.from ?? 0));
    if (others.length === 0) {
      if (nameCell !== WRITE_IN) {
        office = nameCell;
      }
      continue;
    }
    if (office === null || election === null) {
      errors += 1;
      continue;
    }
    const { name, label } = nameAndLabel(nameCell);
    if (name === '') {
      errors += 1;
      continue;
    }
    if (label !== null) {
      partyLabels.add(label);
    }
    const ward = WARD.exec(office);
    const draft: AllowedFilingRow = {
      name,
      ...nameParts(name, DC_BOE_NAME_FORMAT),
      office_text: office,
      district_text: ward === null ? null : `Ward ${ward[1] ?? ''}`,
      jurisdiction_text: DC_JURISDICTION,
      party: label === null ? null : dcBoeParty(label),
      filed_on: filedOn(row),
      status: opts.presenceStatus,
      election_date: election.electionDate,
      source_url: part.url,
    };
    rows.push({ row: draft, electionKind: election.kind, officeHint: resolveOffice(draft, parse) });
  }
  return { rows, errors };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Pure: parses any DC BOE general-layout candidate list text layer into allow-listed rows. */
export function parseDcBoeGeneralList(
  raw: Uint8Array,
  parse: ParseContext,
  opts: ParseDcBoeGeneralOptions = {},
): ParseResult {
  const resolved: Required<ParseDcBoeGeneralOptions> = {
    sourceId: opts.sourceId ?? DC_BOE_GENERAL_SOURCE_ID,
    presenceStatus: opts.presenceStatus ?? DC_BOE_PRESENCE,
    defaultElection: opts.defaultElection ?? null,
  };
  const partyLabels = new Set<string>();
  const filings = new Map<string, ParsedFiling>();
  let errors = 0;
  for (const part of bodyParts(raw)) {
    const result = parsePart(part, parse, partyLabels, resolved);
    errors += result.errors;
    for (const read of result.rows) {
      const key = filingKey({
        state: DC_BOE_STATE,
        source: resolved.sourceId,
        electionDate: read.row.election_date,
        officeText: read.row.office_text,
        rawName: read.row.name,
      });
      if (filings.has(key)) {
        errors += 1;
        continue;
      }
      filings.set(key, { ...read, facts: [] });
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}

/** Pure: the combined body of the general list to allow-listed rows. */
function parseDcBoeGeneral(raw: Uint8Array, parse: ParseContext): ParseResult {
  return parseDcBoeGeneralList(raw, parse);
}

/** The adapter with its own fetcher (the run's when null). */
export function createDcBoeGeneral(deps: DcBoeDeps): FilingAdapter & MultiPartSource {
  return {
    id: DC_BOE_GENERAL_SOURCE_ID,
    state: DC_BOE_STATE,
    class: 'single_file',
    // The Board answers ETag and Last-Modified for the list (the archiver's sidecars record both).
    conditional: true,
    // The State Board of Education's ward members are elected in the city's wards.
    coversLocalOffices: true,
    fetch: (ctx) => fetchDcBoeList(ctx, deps, DC_BOE_GENERAL_LIST),
    parse: parseDcBoeGeneral,
    combineParts: combineDcBoeRawParts,
  };
}

/** The District's general list adapter; its fetch uses the run's fetcher. */
export const dcBoeGeneral: FilingAdapter & MultiPartSource = createDcBoeGeneral({ fetcher: null });
