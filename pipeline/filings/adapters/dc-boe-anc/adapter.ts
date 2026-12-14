// The District of Columbia Board of Elections' list of Advisory Neighborhood Commission candidates in
// ballot order (D-325, class a), the second part of the general election list beside `dc-boe-general`.
// The list is one PDF table, a page header on every page, then one row per single member district:
// its id alone when no one filed, or with the candidate's name, street address, ZIP code, phone,
// pick-up date, filing date and email. Only the district, the name and the filing date are read;
// the address, ZIP, phone and email cells are never read into a variable that leaves `parse`
// (D-084).
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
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
import {
  DC_BOE_STATE,
  DC_JURISDICTION,
  bodyParts,
  columnOf,
  columnText,
  combineDcBoeRawParts,
  fetchDcBoeList,
  isHeaderRow,
  listElection,
  longDate,
  slashDate,
} from '../dc-boe-general/layout.ts';
import type {
  BodyPart,
  Cell,
  Column,
  DcBoeDeps,
  DcBoeList,
  HeaderCell,
} from '../dc-boe-general/layout.ts';
import { resolveOffice } from './contest-map.ts';
import { DC_BOE_ANC_PRESENCE } from './status-map.ts';

export const DC_BOE_ANC_SOURCE_ID = 'dc-boe-anc';

/** The ANC list of the November 3, 2026 general election, as the snapshot entry fetches it. */
export const DC_BOE_ANC_LIST: DcBoeList = {
  source: DC_BOE_ANC_SOURCE_ID,
  url: 'https://dcboe.org/getContentAsset/5532a17e-37dc-4d52-a54b-a6ce21fdbe4b/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2026-General-CANDIDATES-07162026.pdf?language=en',
  label: 'Advisory Neighborhood Commission (ANC) Candidates in Ballot Order',
};

/** The candidate's name is written first name first (`James D. Gaston II`). */
export const DC_BOE_ANC_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The page header's main row as the saved copy prints it (each cell's left edge in PDF points). */
export const DC_BOE_ANC_HEADER: readonly HeaderCell[] = [
  { text: 'ANC-SMD', x: 14 },
  { text: 'Name', x: 123 },
  { text: 'Address', x: 272 },
  { text: 'Zip', x: 376 },
  { text: 'Phone', x: 430 },
  { text: 'Date Filed', x: 534 },
  { text: 'Email Address', x: 641 },
];

/** Where each column's cells start, from the saved copy's rows. */
export const DC_BOE_ANC_COLUMNS: readonly Column[] = [
  { name: 'smd', from: 0 },
  { name: 'name', from: 45 },
  { name: 'address', from: 205 },
  { name: 'zip', from: 365 },
  { name: 'phone', from: 410 },
  { name: 'pickup', from: 480 },
  { name: 'filed', from: 530 },
  { name: 'email', from: 580 },
];

/** The office the list is of, from its title. */
const OFFICE = 'Advisory Neighborhood Commissioner';

/** A single member district id as the list writes it: `1A01`, or `3/4G01` for a commission across two wards. */
const SMD = /^[1-8](?:\/[1-8])?[A-Z][0-9]{2}$/u;

/** The page furniture: the title, the header's two-line `Date of Pick-up` cell and the footer. */
function isFurniture(row: readonly Cell[]): boolean {
  if (isHeaderRow(row, DC_BOE_ANC_HEADER)) {
    return true;
  }
  const [only] = row;
  if (row.length !== 1 || only === undefined) {
    return false;
  }
  const text = only.text;
  return (
    text === 'List of Advisory Neighborhood Commissioner Candidates' ||
    /^(?:General|Primary|Special) Election$/u.test(text) ||
    longDate(text) !== null ||
    text === 'Date of Pick-' ||
    text === 'up' ||
    /^\d{1,2}\/\d{1,2}\/\d{4}$/u.test(text) ||
    /^\d{1,2}:\d{2} [AP]M$/u.test(text) ||
    /^Page \d+$/u.test(text)
  );
}

type Read = { row: AllowedFilingRow; electionKind: ElectionKind; officeHint: string | null };

/** The rows and unparsed lines of one part (the reader of the saved list's layout). */
function parsePart(part: BodyPart, parse: ParseContext): { rows: Read[]; errors: number } {
  const headerAt = part.rows.findIndex((row) => isHeaderRow(row, DC_BOE_ANC_HEADER));
  const firstDistrict = part.rows.findIndex((row) => SMD.test(row[0]?.text ?? ''));
  if (headerAt === -1 || (firstDistrict !== -1 && firstDistrict < headerAt)) {
    throw new FilingFormatError('the list header changed');
  }
  const election = listElection(part.rows);
  const rows: Read[] = [];
  let errors = 0;
  for (const row of part.rows) {
    if (isFurniture(row)) {
      continue;
    }
    const [first] = row;
    if (
      first === undefined ||
      columnOf(first.x, DC_BOE_ANC_COLUMNS) !== 'smd' ||
      !SMD.test(first.text)
    ) {
      errors += 1;
      continue;
    }
    if (row.length === 1) {
      // A single member district no one filed for.
      continue;
    }
    const name = columnText(row, DC_BOE_ANC_COLUMNS, 'name');
    if (name === null || election === null) {
      errors += 1;
      continue;
    }
    const filed = columnText(row, DC_BOE_ANC_COLUMNS, 'filed');
    const draft: AllowedFilingRow = {
      name,
      ...nameParts(name, DC_BOE_ANC_NAME_FORMAT),
      office_text: `${OFFICE} ${first.text}`,
      district_text: first.text,
      jurisdiction_text: DC_JURISDICTION,
      // The commissions are nonpartisan.
      party: null,
      filed_on: filed === null ? null : slashDate(filed),
      status: DC_BOE_ANC_PRESENCE,
      election_date: election.electionDate,
      source_url: part.url,
    };
    rows.push({ row: draft, electionKind: election.kind, officeHint: resolveOffice(draft, parse) });
  }
  return { rows, errors };
}

/** Pure: the combined body of the ANC list to allow-listed rows. */
function parseDcBoeAnc(raw: Uint8Array, parse: ParseContext): ParseResult {
  const filings = new Map<string, ParsedFiling>();
  let errors = 0;
  for (const part of bodyParts(raw)) {
    const result = parsePart(part, parse);
    errors += result.errors;
    for (const read of result.rows) {
      const key = filingKey({
        state: DC_BOE_STATE,
        source: DC_BOE_ANC_SOURCE_ID,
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
  return { rows: [...filings.values()], errors, partyLabels: [], statusLabels: [] };
}

/** The adapter with its own fetcher (the run's when null). */
export function createDcBoeAnc(deps: DcBoeDeps): FilingAdapter & MultiPartSource {
  return {
    id: DC_BOE_ANC_SOURCE_ID,
    state: DC_BOE_STATE,
    class: 'single_file',
    // The Board answers ETag and Last-Modified for the list (the archiver's sidecars record both).
    conditional: true,
    // The commissioners are offices of the city's single member districts.
    coversLocalOffices: true,
    fetch: (ctx) => fetchDcBoeList(ctx, deps, DC_BOE_ANC_LIST),
    parse: parseDcBoeAnc,
    combineParts: combineDcBoeRawParts,
  };
}

/** The District's ANC list adapter; its fetch uses the run's fetcher. */
export const dcBoeAnc: FilingAdapter & MultiPartSource = createDcBoeAnc({ fetcher: null });
