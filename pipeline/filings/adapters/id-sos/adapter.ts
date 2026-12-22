// The Idaho Secretary of State adapter: the candidate filing portal's "Search Filed Candidates", one
// workbook per election the portal offers (federal, statewide, legislative, judicial, county and
// precinct committee candidates, and the few local races entered there). Candidates for city,
// school and other district offices file with the county clerk and are not on it, so the list does
// not cover local offices. The workbook carries each candidate's mailing address (D-084):
// `combineIdParts` keeps only the allow-listed columns, and `parse` reads each row by the indexes of
// those columns.
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { filingKey, normaliseOfficeText } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  MultiPartSource,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';
import { electionOfLabel } from '../election-label.ts';
import { idOfficeText, resolveOffice } from './contest-map.ts';
import {
  ID_COMBINED_HEADER,
  ID_HOSTS,
  ID_LIST_URL,
  ID_SOURCE_ID,
  ID_STATE,
  asIdFetchError,
  combineIdParts,
  fetchIdLists,
} from './export.ts';
import type { IdSosExportDeps } from './export.ts';
import { ID_SOS_PRESENCE_STATUS, ID_SOS_WITHDRAWN_STATUS, idParty } from './status-map.ts';

export { ID_SOS_COLUMNS, ID_SOS_CONTACT_COLUMNS } from './export.ts';

/** The workbook's Ballot Name is the name as the ballot prints it, first name first (08 section 8.1). */
export const ID_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

function at(column: string): number {
  return ID_COMBINED_HEADER.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  label: 1,
  name: at('Ballot Name'),
  election: at('Election Date - Name'),
  districtType: at('District Type'),
  office: at('Office'),
  district: at('District'),
  seat: at('Seat/Zone'),
  party: at('Party Affiliation'),
  filed: at('Filing Date'),
  withdrawn: at('Withdrawal Date'),
} as const;

const BOM = String.fromCharCode(0xfeff);
const WORKBOOK_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s|$)/u;

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function cell(record: readonly string[], index: number): string {
  return clean(record[index] ?? '');
}

/** `MM/DD/YYYY` (a time after it allowed) as an ISO date, or null when it is not a real date. */
function isoDate(text: string): string | null {
  const match = WORKBOOK_DATE.exec(text);
  if (match === null) {
    return null;
  }
  const [year, month, day] = [Number(match[3]), Number(match[1]), Number(match[2])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

/**
 * The place a row's office belongs to, from its District Type and District cells: a county office's
 * `<county> County`, a precinct committee seat's county (the words before ` - `), a local race's
 * district as written; null for a federal, statewide, legislative or judicial office.
 */
export function idJurisdiction(districtType: string, district: string): string | null {
  if (district === '') {
    return null;
  }
  switch (districtType.toLowerCase()) {
    case 'county':
      return `${district} County`;
    case 'precinct committeemen': {
      const county = clean(district.split(' - ')[0] ?? '');
      return county === '' ? null : `${county} County`;
    }
    case 'local':
      return district;
    default:
      return null;
  }
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  /** The party label as the row writes it, for a primary pair's suffix. */
  readonly partyLabel: string;
};

/** One record to its allow-listed fields, or null when it is short, a required field is empty, a date is not one or its election cannot be read. */
function readRecord(record: readonly string[]): Read | null {
  if (record.length !== ID_COMBINED_HEADER.length) {
    return null;
  }
  const name = cell(record, COLUMN.name);
  const office = cell(record, COLUMN.office);
  if (name === '' || office === '') {
    return null;
  }
  const election =
    electionOfLabel(cell(record, COLUMN.election)) ?? electionOfLabel(cell(record, COLUMN.label));
  if (election === null) {
    return null;
  }
  const filedText = cell(record, COLUMN.filed);
  const filed = filedText === '' ? null : isoDate(filedText);
  const withdrawnText = cell(record, COLUMN.withdrawn);
  if (
    (filedText !== '' && filed === null) ||
    (withdrawnText !== '' && isoDate(withdrawnText) === null)
  ) {
    return null;
  }
  const status: CandidacyStatusFromFiling =
    withdrawnText === '' ? ID_SOS_PRESENCE_STATUS : ID_SOS_WITHDRAWN_STATUS;
  const district = cell(record, COLUMN.district);
  const partyLabel = cell(record, COLUMN.party);
  return {
    row: {
      name,
      ...nameParts(name, ID_SOS_NAME_FORMAT),
      office_text: idOfficeText(office, district, cell(record, COLUMN.seat)),
      district_text: district === '' ? null : district,
      jurisdiction_text: idJurisdiction(cell(record, COLUMN.districtType), district),
      party: idParty(partyLabel),
      filed_on: filed,
      status,
      election_date: election.date,
      source_url: ID_LIST_URL,
    },
    electionKind: election.kind,
    partyLabel,
  };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The key two rows of one candidate for one office on one date share. */
function pairKey(read: Read): string {
  return [read.row.election_date, normaliseOfficeText(read.row.office_text), read.row.name].join(
    '|',
  );
}

/**
 * The reads with each pair suffixed: when one candidate is listed for one office on one date under
 * more than one party label (two parties' primaries, or one name on several lines), each such row's
 * office text ends with ` (<the party label as the list writes it>)` (08 section 3.3), so the rows
 * keep distinct filing keys; the contest map strips the suffix.
 */
function withPairSuffixes(reads: readonly Read[]): Read[] {
  const labels = new Map<string, Set<string>>();
  for (const read of reads) {
    const key = pairKey(read);
    const seen = labels.get(key) ?? new Set<string>();
    seen.add(read.partyLabel);
    labels.set(key, seen);
  }
  return reads.map((read) =>
    (labels.get(pairKey(read))?.size ?? 0) > 1 && read.partyLabel !== ''
      ? {
          ...read,
          row: { ...read.row, office_text: `${read.row.office_text} (${read.partyLabel})` },
        }
      : read,
  );
}

/** Pure: the combined body of the workbooks to allow-listed rows. */
function parseIdLists(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== ID_COMBINED_HEADER.length ||
    header.some((column, index) => column.trim() !== ID_COMBINED_HEADER[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  let errors = 0;
  const partyLabels = new Set<string>();
  const reads: Read[] = [];
  for (const record of data) {
    const party = cell(record, COLUMN.party);
    if (party !== '') {
      partyLabels.add(party);
    }
    const read = readRecord(record);
    if (read === null) {
      errors += 1;
      continue;
    }
    reads.push(read);
  }
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  for (const read of withPairSuffixes(reads)) {
    const key = filingKey({
      state: ID_STATE,
      source: ID_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    const filing: ParsedFiling = {
      row: read.row,
      electionKind: read.electionKind,
      officeHint: resolveOffice(read.row, parse, read.electionKind),
      facts: [],
    };
    // The same candidate twice for one office and date is one filing; a copy that disagrees is counted.
    const plain = JSON.stringify(filing);
    const before = seen.get(key);
    if (before !== undefined) {
      if (before !== plain) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, plain);
    rows.push(filing);
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    // No status column: a row's status is its presence or its Withdrawal Date.
    statusLabels: [],
  };
}

/** A browser session for one fetch: the export steps and its close. */
export type IdSosSession = IdSosExportDeps & Pick<FormBrowserSession, 'close'>;

/**
 * What the adapter's fetch needs from outside: a browser session. Its route decision reads the
 * host's robots.txt for the record and refuses nothing for it (D-982); a challenge stops the host.
 */
export type IdSosDeps = {
  readonly openSession: (ctx: AdapterContext) => Promise<IdSosSession>;
};

/** The run's fetcher when it is the pipeline's (it is for every command that fetches), else null. */
function pipelineFetcher(fetcher: Fetcher): PipelineFetcher | null {
  const candidate = fetcher as Partial<PipelineFetcher>;
  return typeof candidate.robotsFor === 'function' &&
    typeof candidate.acquireHostSlot === 'function' &&
    typeof candidate.isForbidden === 'function'
    ? (fetcher as PipelineFetcher)
    : null;
}

/** The run's fetcher and a Playwright session of the fetch layer, only the portal's hosts reached. */
export const ID_SOS_LIVE_DEPS: IdSosDeps = {
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    return openBrowserSession(fetcher, ctx.run.log, { hosts: ID_HOSTS });
  },
};

/** The adapter's fetch: one session for every export, closed at the end. */
async function fetchWith(ctx: AdapterContext, deps: IdSosDeps): Promise<RawSnapshot> {
  let session: IdSosSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    throw asIdFetchError(error);
  }
  try {
    return await fetchIdLists(ctx, session);
  } finally {
    await session.close();
  }
}

/** The adapter with its own session dependency. */
export function createIdSos(deps: IdSosDeps): FilingAdapter & MultiPartSource {
  return {
    id: ID_SOURCE_ID,
    state: ID_STATE,
    class: 'fragmented',
    conditional: false,
    // City, school and other district candidates file with the county clerk (Idaho Code 34-1404).
    coversLocalOffices: false,
    fetch: (ctx) => fetchWith(ctx, deps),
    parse: parseIdLists,
    combineParts: combineIdParts,
  };
}

/** The Idaho adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const idSos: FilingAdapter & MultiPartSource = createIdSos(ID_SOS_LIVE_DEPS);
