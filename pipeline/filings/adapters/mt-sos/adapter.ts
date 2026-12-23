// The Montana Secretary of State's candidate list (the Online Candidate Portal): one list per
// election, each exported from the portal's ASP.NET WebForms grid as CSV over plain HTTP.
//
// The export carries the candidates' mailing addresses, email or web addresses and phone numbers.
// Every download is read in memory and `combineMtParts` keeps only the allow-listed columns,
// so the stored snapshot never holds personal contact data; the portal's own notice (MCA 2-6-1017)
// bars using the lists for mailings and calls.
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { findExportTarget } from '../../../collect/recipes/named/aspnet.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import {
  exportFields,
  formBody,
  pageHasTarget,
  readAspnetForm,
} from '../../../lib/fetch/recipes/aspnet-export.ts';
import { hostOf, readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import type { InMemoryAnswer } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { UnmappedStatusError, filingParty, mapStatus } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';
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
import { electionOptions } from '../wa-sos/export.ts';

export const MT_SOS_SOURCE_ID = 'mt-sos';
export const MT_STATE = 'MT';
export const MT_LIST_URL = 'https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx';
const MT_EXPORT_MAX_BYTES = 10_000_000;

/** The export's column headings, in file order. */
export const MT_SOS_COLUMNS: readonly string[] = [
  'Status',
  'District Type',
  'District',
  'Race',
  'Term Type',
  'Term Length',
  'Name',
  'Mailing Address',
  'Email/Web Address',
  'Phone',
  'Filing Date',
  'Party Preference',
  'Ballot Order',
];

/** The export's personal-data columns: never copied into the combined body. */
export const MT_SOS_PERSONAL_COLUMNS: readonly string[] = [
  'Mailing Address',
  'Email/Web Address',
  'Phone',
];

/** The export's columns the combined body keeps. */
const KEPT: readonly string[] = MT_SOS_COLUMNS.filter(
  (column) => !MT_SOS_PERSONAL_COLUMNS.includes(column),
);

/** The combined body's header: each row's export address and election label, then the kept columns. */
const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...KEPT];
const COLUMN = {
  url: 0,
  label: 1,
  status: 2,
  districtType: 3,
  district: 4,
  race: 5,
  name: 8,
  filingDate: 9,
  party: 10,
} as const;

/**
 * The portal's status labels. On the primary's list NOMINATED is a candidate who won the party's
 * nomination; FILED is a filing and nothing more (on either list); PENDING PETITION is a filing
 * whose petition was not yet certified; REMOVED is a candidate taken off the ballot.
 */
export const MT_SOS_STATUS_MAP: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['nominated', 'advanced'],
  ['filed', 'filed'],
  ['pending petition', 'filed'],
  ['withdrawn', 'withdrawn'],
  ['removed', 'disqualified'],
]);

/** A district cell that names no district: the office is statewide. */
const STATEWIDE = /^state$/iu;
/** The portal's mark before some names (an asterisk); it is not part of the name. */
const NAME_MARK = /^\*+\s*/u;
const FILING_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/u;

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

/** One export's rows with only the kept columns; FilingFormatError when it is not the export. */
function exportRows(part: RawPart): string[][] {
  const text = decode(part.body);
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('a part is a page, not the export');
  }
  const [header, ...data] = records(text);
  if (
    header?.length !== MT_SOS_COLUMNS.length ||
    header.some((column, index) => clean(column) !== MT_SOS_COLUMNS[index])
  ) {
    throw new FilingFormatError('a part does not have the export header');
  }
  const kept = KEPT.map((column) => MT_SOS_COLUMNS.indexOf(column));
  return data.map((record) => {
    if (record.length !== MT_SOS_COLUMNS.length) {
      throw new FilingFormatError('a row does not fit the header');
    }
    return kept.map((index) => clean(record[index] ?? ''));
  });
}

/**
 * One CSV from the exports, sorted by address, with the personal-data columns dropped: same
 * exports, same bytes. This is the body `filings seed` stores.
 */
export function combineMtParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of [...parts].sort((a, b) => byteOrder(a.url, b.url))) {
    for (const row of exportRows(part)) {
      lines.push([part.url, part.label ?? '', ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index] ?? '');
}

/** `M/D/YYYY h:mm:ss AM` to its date; null when it is not one. */
function filedOn(text: string): string | null {
  const match = FILING_DATE.exec(text);
  if (match === null) {
    return null;
  }
  const [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields; `skip` for an empty row; null when it cannot be read. */
function readRecord(record: readonly string[]): Read | 'skip' | null {
  if (record.length !== HEADER.length) {
    return null;
  }
  const name = cell(record, COLUMN.name).replace(NAME_MARK, '');
  const race = cell(record, COLUMN.race);
  if (name === '' && race === '') {
    return 'skip';
  }
  const election = electionOfLabel(cell(record, COLUMN.label));
  let url: string;
  try {
    url = new URL(cell(record, COLUMN.url)).href;
  } catch {
    return null;
  }
  if (name === '' || race === '' || election === null) {
    return null;
  }
  let status: CandidacyStatusFromFiling;
  try {
    status = mapStatus(MT_SOS_STATUS_MAP, cell(record, COLUMN.status));
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return null;
    }
    throw error;
  }
  const dateText = cell(record, COLUMN.filingDate);
  const filed = dateText === '' ? null : filedOn(dateText);
  if (dateText !== '' && filed === null) {
    return null;
  }
  const district = cell(record, COLUMN.district);
  const row: AllowedFilingRow = {
    name,
    ...nameParts(name, 'first_last'),
    office_text: race,
    district_text: district === '' || STATEWIDE.test(district) ? null : district,
    jurisdiction_text: null,
    party: filingParty(cell(record, COLUMN.party)),
    filed_on: filed,
    status,
    election_date: election.date,
    source_url: url,
  };
  // No contest map yet: the worker's matcher takes the rows.
  return { row, electionKind: election.kind, officeHint: null };
}

/** Pure: the combined body of the exports to allow-listed rows. */
export function parseMtLists(raw: Uint8Array): ParseResult {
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
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const label = cell(record, COLUMN.status);
    if (label !== '') {
      statusLabels.add(label);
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
      state: MT_STATE,
      source: MT_SOS_SOURCE_ID,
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
  };
}

/** One election's candidate list URL on the Montana portal. */
export function mtPartUrl(electionId: string): string {
  return `${MT_LIST_URL}?e=${encodeURIComponent(electionId)}`;
}

function asFetchError(answer: Exclude<InMemoryAnswer, { kind: 'read' }>): FilingFetchError {
  switch (answer.kind) {
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'not_modified':
    case 'error':
      return new FilingFetchError('fetch_failed');
  }
}

/**
 * Fetches every listed election from the Montana Online Candidate Portal via stateless HTTP
 * WebForms CSV postback in memory, strips all personal contact columns through `combineMtParts`,
 * and stores only the contact-free combined CSV snapshot.
 */
export async function fetchMtLists(ctx: AdapterContext): Promise<RawSnapshot> {
  const purpose = `filings:${MT_SOS_SOURCE_ID}`;
  const landing = await readInMemory(
    ctx.run.fetcher,
    { url: MT_LIST_URL, class: 'adapter', method: 'GET', state: MT_STATE, purpose },
    PAGE_MAX_BYTES,
  );
  if (landing.kind !== 'read') {
    throw asFetchError(landing);
  }
  const landingHtml = Buffer.from(landing.bytes).toString('utf8');
  const elections = electionOptions(landingHtml).filter(
    (option) => electionOfLabel(option.label) !== null,
  );
  if (elections.length === 0) {
    throw new FilingFormatError('no recognized elections on the Montana candidate list page');
  }
  const fetchedAt = ctx.run.now.toISOString();
  const parts: RawPart[] = [];
  for (const option of elections) {
    const url = mtPartUrl(option.id);
    const page = await readInMemory(
      ctx.run.fetcher,
      { url, class: 'adapter', method: 'GET', state: MT_STATE, purpose },
      PAGE_MAX_BYTES,
    );
    if (page.kind !== 'read') {
      throw asFetchError(page);
    }
    const pageHtml = Buffer.from(page.bytes).toString('utf8');
    const target = findExportTarget(pageHtml);
    if (target === null || !pageHasTarget(pageHtml, target)) {
      throw new FilingFormatError('Montana candidate list page lacks the CSV export control');
    }
    const form = readAspnetForm(pageHtml, page.finalUrl);
    if (form === null || hostOf(form.action) !== hostOf(page.finalUrl)) {
      throw new FilingFormatError('Montana candidate list page lacks a valid same-host form');
    }
    const exported = await readInMemory(
      ctx.run.fetcher,
      {
        url: form.action,
        class: 'adapter',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody(exportFields(form, target, 'grid')),
        state: MT_STATE,
        purpose,
      },
      MT_EXPORT_MAX_BYTES,
    );
    if (exported.kind !== 'read') {
      throw asFetchError(exported);
    }
    parts.push({ url, label: option.label, fetchedAt, body: exported.bytes });
  }

  await mergeParts(
    ctx.run.bucket,
    MT_SOS_SOURCE_ID,
    parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
  );

  return putRawSnapshot(ctx.run.bucket, {
    state: MT_STATE,
    source: MT_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combineMtParts(parts),
    url: MT_LIST_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}

/** The Montana adapter. */
export const mtSos: FilingAdapter & MultiPartSource = {
  id: MT_SOS_SOURCE_ID,
  state: MT_STATE,
  class: 'form_driven',
  conditional: false,
  // Statewide, legislative, judicial and federal offices; county and municipal candidates file
  // with the county election administrator (MCA 13-10-201(2)(b)).
  coversLocalOffices: false,
  fetch: fetchMtLists,
  parse: parseMtLists,
  combineParts: combineMtParts,
};
