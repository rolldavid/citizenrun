// The Washington Secretary of State adapter: VoteWA's "Candidates Who Have Filed" list, one
// "Export to CSV" per election of the page's election list, combined into one body. The export lists
// every office filed for with the Secretary of State or a county auditor (federal, state, judicial,
// county, city, port, fire, utility and other districts). It carries each candidate's mailing
// address, email and phone (D-084): `combineParts` copies the cells into the snapshot body only, and
// `parse` reads each row by the indexes of its allow-listed columns, so none of those columns is
// ever read into a variable.
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession, SelectOption } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { UnmappedStatusError, combineStatuses, mapStatus } from '../../status-map.ts';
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
import { resolveOffice } from './contest-map.ts';
import { resolveWaElection } from './elections.ts';
import { WA_LIST_URL, WA_SOURCE_ID, WA_STATE, combineWaParts, fetchWaLists } from './export.ts';
import type { WaExportDeps } from './export.ts';
import { WA_ELECTION_STATUS_MAP, WA_STATUS_MAP, waParty } from './status-map.ts';

/** The portal's host, the only host the browser session reaches. */
export const WA_HOST = 'voter.votewa.gov';
/** The page's election select. */
export const WA_ELECTION_SELECT = '#ddlElection';

/** The export's header, in order, as the portal wrote it for the 2026 primary and general (read 2026-12-06). */
export const WA_SOS_COLUMNS: readonly string[] = [
  'District Type',
  'District',
  'Race',
  'Term Type',
  'Term Length',
  'Name',
  'Mailing Address',
  'Email',
  'Phone',
  'Filing Date',
  'Party Preference',
  'Status',
  'Election Status',
  'Ballot Order',
];

/** The export's contact columns: never read (D-084). */
export const WA_SOS_CONTACT_COLUMNS: readonly string[] = ['Mailing Address', 'Email', 'Phone'];

/** VoteWA writes a candidate's ballot name first name first. */
export const WA_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'first_last';

const HEADER: readonly string[] = ['ElectionId', 'ElectionLabel', ...WA_SOS_COLUMNS];

function at(column: string): number {
  return HEADER.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  label: 1,
  district: at('District'),
  race: at('Race'),
  name: at('Name'),
  filed: at('Filing Date'),
  party: at('Party Preference'),
  status: at('Status'),
  electionStatus: at('Election Status'),
} as const;

const BOM = String.fromCharCode(0xfeff);
/** `M/D/YYYY`, then an optional time of day. */
const FILED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?$/iu;

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').replace(/\s+/gu, ' ').trim();
}

/** The date part of a `Filing Date` cell as an ISO date, or null when it is not a real date. */
export function waFiledOn(text: string): string | null {
  const match = FILED_DATE.exec(text);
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
 * The place a `District` cell names: a `<name> County` phrase, or a `City of`/`Town of` phrase;
 * null for a bare "County", a numbered district or anything else.
 */
export function waJurisdiction(district: string): string | null {
  const place = /^(?:the )?((?:city|town) of .+)$/iu.exec(district);
  if (place?.[1] !== undefined) {
    return place[1].trim();
  }
  const county = /^([a-z][a-z .'-]*? county)$/iu.exec(district);
  return county?.[1] === undefined ? null : county[1].trim();
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** The row's status from its two status cells; null when a label is not mapped. */
function statusOf(record: readonly string[]): AllowedFilingRow['status'] | null {
  const labels: [typeof WA_STATUS_MAP, string][] = [
    [WA_STATUS_MAP, cell(record, COLUMN.status)],
    [WA_ELECTION_STATUS_MAP, cell(record, COLUMN.electionStatus)],
  ];
  const statuses: AllowedFilingRow['status'][] = [];
  for (const [map, label] of labels) {
    if (label === '') {
      continue;
    }
    try {
      statuses.push(mapStatus(map, label));
    } catch (error) {
      if (error instanceof UnmappedStatusError) {
        return null;
      }
      throw error;
    }
  }
  return statuses.length === 0 ? null : combineStatuses(statuses);
}

/** One record to its allow-listed fields, or null when it is short, a required field is empty, a status label is unmapped or its election cannot be placed. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length !== HEADER.length) {
    return null;
  }
  const label = cell(record, COLUMN.label);
  const race = cell(record, COLUMN.race);
  const name = cell(record, COLUMN.name);
  if (label === '' || race === '' || name === '') {
    return null;
  }
  const status = statusOf(record);
  if (status === null) {
    return null;
  }
  const election = resolveWaElection(label, parse);
  if (election === null) {
    return null;
  }
  const district = cell(record, COLUMN.district);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, WA_SOS_NAME_FORMAT),
    office_text: race,
    district_text: district === '' ? null : district,
    jurisdiction_text: district === '' ? null : waJurisdiction(district),
    party: waParty(cell(record, COLUMN.party)),
    filed_on: waFiledOn(cell(record, COLUMN.filed)),
    status,
    election_date: election.date,
    source_url: WA_LIST_URL,
  };
  return { row: draft, electionKind: election.kind, officeHint: resolveOffice(draft, parse) };
}

/** Pure: the combined body of the exports to allow-listed rows. */
function parseWaLists(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    header.length !== HEADER.length ||
    header.some((column, index) => column.replace(BOM, '').trim() !== HEADER[index])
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
    for (const index of [COLUMN.status, COLUMN.electionStatus]) {
      const label = cell(record, index);
      if (label !== '') {
        statusLabels.add(label);
      }
    }
    const read = readRecord(record, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: WA_STATE,
      source: WA_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    // The same candidate twice for one office and date is one filing; a copy that disagrees is counted.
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
  const order = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(order),
    statusLabels: [...statusLabels].sort(order),
  };
}

/** The election select's options as the one select `electionOptions` reads, each value and label escaped. */
export function optionsAsHtml(options: readonly SelectOption[]): string {
  const escape = (value: string): string =>
    value
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const items = options
    .map((option) => `<option value="${escape(option.value)}">${escape(option.label)}</option>`)
    .join('');
  return `<select>${items}</select>`;
}

/** A browser session for one fetch: the steps `exportLists` needs, and its close. */
export type WaSosSession = Pick<
  FormBrowserSession,
  'readSelectOptions' | 'exportDownload' | 'close'
>;

/**
 * What the adapter's fetch needs from outside: a browser session. Its route decision reads the
 * host's robots.txt for the record and refuses nothing for it (D-982); a challenge stops the host.
 */
export type WaSosDeps = {
  readonly openSession: (ctx: AdapterContext) => Promise<WaSosSession>;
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

/** The run's fetcher and a Playwright session of the fetch layer, only the portal's host reached. */
export const WA_SOS_LIVE_DEPS: WaSosDeps = {
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    return openBrowserSession(fetcher, ctx.run.log, { hosts: [WA_HOST] });
  },
};

/** The export steps over a session: the page's election list read from its select, each export pressed. */
export function exportDepsOf(session: WaSosSession): WaExportDeps {
  return {
    async pageHtml(pageUrl, state) {
      return optionsAsHtml(
        await session.readSelectOptions({ pageUrl, state, select: WA_ELECTION_SELECT }),
      );
    },
    exportDownload: (opts) => session.exportDownload(opts),
  };
}

/** The adapter's fetch: one session for every export, closed at the end. */
async function fetchWith(ctx: AdapterContext, deps: WaSosDeps): Promise<RawSnapshot> {
  let session: WaSosSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    if (error instanceof FilingFetchError) {
      throw error;
    }
    throw new FilingFetchError('fetch_failed');
  }
  try {
    return await fetchWaLists(ctx, exportDepsOf(session));
  } finally {
    await session.close();
  }
}

/** The adapter with its own session dependency. */
export function createWaSos(deps: WaSosDeps): FilingAdapter & MultiPartSource {
  return {
    id: WA_SOURCE_ID,
    state: WA_STATE,
    class: 'form_driven',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchWith(ctx, deps),
    parse: parseWaLists,
    combineParts: combineWaParts,
  };
}

/** The Washington adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const waSos: FilingAdapter & MultiPartSource = createWaSos(WA_SOS_LIVE_DEPS);
