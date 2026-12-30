// The Colorado Secretary of State's official candidate lists: one page per election (the primary's
// and the general's), each a table of the candidates certified to the counties, with an Excel copy
// of the same table linked beside it. The page is read rather than its Excel copy because the page
// marks a withdrawn candidate by striking the row through, which the parse keeps. The lists carry
// no contact column.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/json-export.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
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
import { electionOfLabel } from '../election-label.ts';
import { resolveOffice } from './contest-map.ts';
import { CO_SOS_PRESENCE, CO_SOS_WITHDRAWN, CO_SOS_WRITE_IN, coSosParty } from './status-map.ts';

export const CO_SOS_SOURCE_ID = 'co-sos';
export const CO_STATE = 'CO';
export const CO_SOS_GENERAL_URL =
  'https://www.coloradosos.gov/pubs/elections/vote/generalCandidates.html';
export const CO_SOS_PRIMARY_URL =
  'https://www.coloradosos.gov/pubs/elections/vote/primaryCandidates.html';

/** The lists' own column headings, in page order. */
export const CO_SOS_COLUMNS: readonly string[] = [
  'Candidate name',
  'Office',
  'District',
  'Party',
  'Write in?',
];

/** The lists write a name as it is spoken: `William W. Hood, III`. */
export const CO_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

/** The combined body's header: each row's page and label, the page's columns, then whether the page strikes the row through. */
const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...CO_SOS_COLUMNS, 'Struck'];
const COLUMN = {
  url: 0,
  label: 1,
  name: 2,
  office: 3,
  district: 4,
  party: 5,
  writeIn: 6,
  struck: 7,
} as const;

/** A judicial office on the general list: its judges stand for retention, not election. */
const COURT = /\bcourt\b/iu;
/** District cells that name no district: the office is statewide. */
const STATEWIDE = /^(?:state|statewide)$/iu;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** A page's rows: its table's cells and whether any cell is struck through; FilingFormatError when the table is not the list's. */
function pageRows(part: RawPart): { cells: string[]; struck: boolean }[] {
  const $ = load(Buffer.from(part.body).toString('utf8'));
  const tables = $('table');
  if (tables.length !== 1) {
    throw new FilingFormatError('a page does not hold one list table');
  }
  const heads = tables
    .find('thead tr')
    .first()
    .children('th,td')
    .toArray()
    .map((cell) => clean($(cell).text()));
  if (
    heads.length !== CO_SOS_COLUMNS.length ||
    heads.some((head, index) => head.toLowerCase() !== (CO_SOS_COLUMNS[index] ?? '').toLowerCase())
  ) {
    throw new FilingFormatError('a page does not have the list header');
  }
  const out: { cells: string[]; struck: boolean }[] = [];
  for (const row of tables.find('tbody tr').toArray()) {
    const cells = $(row).children('td').toArray();
    if (cells.length !== CO_SOS_COLUMNS.length) {
      throw new FilingFormatError('a row does not fit the header');
    }
    // Struck through: a cell whose text sits in an `s`, `strike` or `del` element, or in an
    // element (the row included) whose style draws a line through it.
    const struck =
      /line-through/iu.test($(row).attr('style') ?? '') ||
      cells.some((cell) => {
        if ($(cell).find('s,strike,del').length > 0) {
          return true;
        }
        const styled = [cell, ...$(cell).find('[style]').toArray()];
        return styled.some((element) => /line-through/iu.test($(element).attr('style') ?? ''));
      });
    out.push({ cells: cells.map((cell) => clean($(cell).text())), struck });
  }
  return out;
}

/** One CSV from the pages, sorted by url: same pages, same bytes. */
export function combineCoParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const lines = [HEADER.map(quoted).join(',')];
  for (const part of [...parts].sort((a, b) => byteOrder(a.url, b.url))) {
    for (const row of pageRows(part)) {
      lines.push(
        [part.url, part.label ?? '', ...row.cells, row.struck ? 'Y' : ''].map(quoted).join(','),
      );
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
 * One record to its allow-listed fields; `skip` for an empty table row; null when it cannot be read.
 * A struck row is `withdrawn`; a write-in candidate is `qualified` (certified as a write-in, not
 * printed on the ballot); every other row is `on_ballot` (the lists are the ballot content certified
 * to the counties). A judge on the general list stands for retention.
 */
function readRecord(record: readonly string[], parse: ParseContext): Read | 'skip' | null {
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
  const kind: ElectionKind =
    election.kind === 'general' && COURT.test(office) ? 'retention' : election.kind;
  const district = cell(record, COLUMN.district);
  const party = cell(record, COLUMN.party);
  const status =
    cell(record, COLUMN.struck) === 'Y'
      ? CO_SOS_WITHDRAWN
      : cell(record, COLUMN.writeIn).toUpperCase() === 'Y'
        ? CO_SOS_WRITE_IN
        : CO_SOS_PRESENCE;
  const row: AllowedFilingRow = {
    name,
    ...nameParts(name, CO_SOS_NAME_FORMAT),
    office_text: office,
    district_text: district === '' || STATEWIDE.test(district) ? null : district,
    // A county court's district cell is its county.
    jurisdiction_text: /\bcounty court\b/iu.test(office) && district !== '' ? district : null,
    party: party === '' ? null : coSosParty(party),
    filed_on: null,
    status,
    election_date: election.date,
    source_url: url,
  };
  return { row, electionKind: kind, officeHint: resolveOffice(row, parse) };
}

const BOM = String.fromCharCode(0xfeff);

/** Pure: the combined body of the lists to allow-listed rows, each placed by the contest map. */
export function parseCoLists(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    const writeIn = cell(record, COLUMN.writeIn);
    if (writeIn !== '') {
      statusLabels.add(`write in:${writeIn}`);
    }
    const read = readRecord(record, parse);
    if (read === 'skip') {
      continue;
    }
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: CO_STATE,
      source: CO_SOS_SOURCE_ID,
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

const CO_WRITTEN_DATE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})\b/iu;

/**
 * Extracts a written election label (`<Month> <Day>, <Year> <Primary|General> Election`) from a
 * Colorado Secretary of State candidate list page so `electionOfLabel` dates every row cleanly.
 */
export function extractCoElectionLabel(html: string, kind: 'primary' | 'general'): string | null {
  const $ = load(html);
  const kindWord = kind === 'primary' ? 'Primary Election' : 'General Election';
  const candidates = [
    ...$('h1,h2,h3,title,p')
      .toArray()
      .map((el) => clean($(el).text())),
    clean($.root().text()),
  ];
  for (const text of candidates) {
    if (text === '') continue;
    if (electionOfLabel(text) !== null) {
      return text;
    }
    const match = CO_WRITTEN_DATE.exec(text);
    if (match !== null) {
      const synthesized = `${match[1] ?? ''} ${match[2] ?? ''}, ${match[3] ?? ''} ${kindWord}`;
      if (electionOfLabel(synthesized) !== null) {
        return synthesized;
      }
    }
  }
  return null;
}

function mapCoRefusal(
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
 * Fetches the Colorado Secretary of State primary and general candidate list pages, labels each
 * with its written election day, combines them into one CSV snapshot, and stores it in the bucket.
 */
export async function fetchCoLists(ctx: AdapterContext): Promise<RawSnapshot> {
  const targets: readonly { readonly url: string; readonly kind: 'primary' | 'general' }[] = [
    { url: CO_SOS_GENERAL_URL, kind: 'general' },
    { url: CO_SOS_PRIMARY_URL, kind: 'primary' },
  ];
  const parts: RawPart[] = [];
  for (const target of targets) {
    const answer = await readInMemory(
      ctx.run.fetcher,
      {
        url: target.url,
        class: 'adapter',
        method: 'GET',
        state: CO_STATE,
        purpose: `snapshot:${CO_SOS_SOURCE_ID}`,
      },
      PAGE_MAX_BYTES,
    );
    if (answer.kind !== 'read') {
      throw mapCoRefusal(answer);
    }
    const html = Buffer.from(answer.bytes).toString('utf8');
    const label = extractCoElectionLabel(html, target.kind);
    if (label === null) {
      throw new FilingFetchError('fetch_failed', 'the page does not state an election date');
    }
    parts.push({
      url: target.url,
      label,
      fetchedAt: ctx.run.now.toISOString(),
      body: answer.bytes,
    });
  }
  let body: Uint8Array;
  try {
    body = combineCoParts(parts);
  } catch {
    throw new FilingFetchError('fetch_failed', 'a page does not hold the candidate list table');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: CO_STATE,
    source: CO_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body,
    url: CO_SOS_GENERAL_URL,
    status: 200,
    parts: targets.map((t) => t.url),
  });
}

/** The Colorado adapter. */
export const coSos: FilingAdapter & MultiPartSource = {
  id: CO_SOS_SOURCE_ID,
  state: CO_STATE,
  class: 'single_file',
  conditional: false,
  // The state lists name state, district and judicial offices only; county offices are the counties'.
  coversLocalOffices: false,
  fetch: fetchCoLists,
  parse: parseCoLists,
  combineParts: combineCoParts,
};
