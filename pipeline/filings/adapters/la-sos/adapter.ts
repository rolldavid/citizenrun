// The Louisiana Secretary of State adapter (PIPE-adapter-la): the candidate inquiry's statewide view
// (statewide and multi-parish races), one export per current election date, status `qualified`.
// The export carries each candidate's address, phone, email, race and gender (D-084): `combineParts`
// copies the cells into the snapshot body only, and `parse` reads each row by the indexes of its
// allow-listed columns, so none of those columns is ever read into a variable.
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession, RefusePath } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { RobotsRules } from '../../../lib/fetch/robots.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { UnmappedStatusError, mapStatus } from '../../status-map.ts';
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
import { resolveLaElection } from './elections.ts';
import {
  LA_HOST,
  LA_LIST_URL,
  LA_SOS_COLUMNS,
  LA_SOURCE_ID,
  LA_STATE,
  asLaFetchError,
  combineLaParts,
  fetchLaLists,
  laRefusePath,
} from './export.ts';
import type { LaSosExportDeps } from './export.ts';
import { LA_SOS_PRESENCE_STATUS, LA_SOS_STATUS, laParty } from './status-map.ts';

export { LA_SOS_COLUMNS, LA_SOS_CONTACT_COLUMNS } from './export.ts';

/**
 * The export gives the ballot name in parts (`BallotFirstName`, `BallotLastName`, `BallotSuffix`), so
 * the name is joined as `<last>, <first> <suffix>` and read last name first (08 section 8.1).
 */
export const LA_SOS_NAME_FORMAT: 'last_first' | 'first_last' = 'last_first';

const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...LA_SOS_COLUMNS];

function at(column: string): number {
  return HEADER.indexOf(column);
}

/** The indexes of the columns `parse` reads; nothing else of a row is read. */
const COLUMN = {
  label: 1,
  office: at('OfficeTitle'),
  district: at('OfficeTitleDescription'),
  first: at('BallotFirstName'),
  last: at('BallotLastName'),
  suffix: at('BallotSuffix'),
  party: at('Party'),
  filed: at('Filed Date'),
  outcome: at('Outcome'),
} as const;

const BOM = String.fromCharCode(0xfeff);
const FILED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').replace(/\s+/gu, ' ').trim();
}

/** `MM/DD/YYYY` as an ISO date, or null when it is not a real date. */
function isoDate(text: string): string | null {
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
 * The place an office description names: its trailing `City of`, `Town of` or `Village of` phrase,
 * else a `<name> Parish` phrase; null for a district that spans parishes (a congressional, senatorial
 * or judicial district).
 */
export function laJurisdiction(description: string): string | null {
  const place = /(?:^|,\s*)((?:city|town|village) of [^,]+)$/iu.exec(description);
  if (place?.[1] !== undefined) {
    return place[1].trim();
  }
  const parish = /(?:^|[\s,])([a-z][a-z .'-]*? parish)\b/iu.exec(description);
  return parish?.[1] === undefined ? null : parish[1].trim();
}

/** `<last>, <first> <suffix>`, empty parts left out; '' when there is no last or first name. */
function joinedName(first: string, last: string, suffix: string): string {
  if (first === '' || last === '') {
    return '';
  }
  return `${last}, ${[first, suffix].filter((part) => part !== '').join(' ')}`;
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
};

/** One record to its allow-listed fields, or null when it is short, a required field is empty, its status label is unmapped or its election cannot be placed. */
function readRecord(record: readonly string[], parse: ParseContext): Read | null {
  if (record.length !== HEADER.length) {
    return null;
  }
  const label = cell(record, COLUMN.label);
  const office = cell(record, COLUMN.office);
  const name = joinedName(
    cell(record, COLUMN.first),
    cell(record, COLUMN.last),
    cell(record, COLUMN.suffix),
  );
  if (label === '' || office === '' || name === '') {
    return null;
  }
  const outcome = cell(record, COLUMN.outcome);
  let status = LA_SOS_PRESENCE_STATUS;
  if (outcome !== '') {
    try {
      status = mapStatus(LA_SOS_STATUS, outcome);
    } catch (error) {
      if (error instanceof UnmappedStatusError) {
        return null;
      }
      throw error;
    }
  }
  const party = laParty(cell(record, COLUMN.party));
  const first = resolveLaElection(label, null, party, parse);
  if (first === null) {
    return null;
  }
  const district = cell(record, COLUMN.district);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, LA_SOS_NAME_FORMAT),
    office_text: office,
    district_text: district === '' ? null : district,
    jurisdiction_text: district === '' ? null : laJurisdiction(district),
    party,
    filed_on: isoDate(cell(record, COLUMN.filed)),
    status,
    election_date: first.date,
    source_url: LA_LIST_URL,
  };
  const officeHint = resolveOffice(draft, parse);
  const election = resolveLaElection(label, officeHint, party, parse) ?? first;
  return {
    row: { ...draft, election_date: election.date },
    electionKind: election.kind,
    officeHint,
  };
}

/** Pure: the combined body of the exports to allow-listed rows. */
function parseLaLists(raw: Uint8Array, parse: ParseContext): ParseResult {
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
    header.some((column, index) => column.trim() !== HEADER[index])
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
    const outcome = cell(record, COLUMN.outcome);
    if (outcome !== '') {
      statusLabels.add(outcome);
    }
    const read = readRecord(record, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: LA_STATE,
      source: LA_SOURCE_ID,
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

/** A browser session for one fetch: the export steps and its close. */
export type LaSosSession = LaSosExportDeps & Pick<FormBrowserSession, 'close'>;

/** What the adapter's fetch needs from outside: the host's robots.txt rules and a browser session. */
export type LaSosDeps = {
  /** The host's robots.txt rules; null when they cannot be read (the fetch is then refused). */
  readonly robots: (ctx: AdapterContext) => Promise<RobotsRules | null>;
  /** Opens a browser session whose requests also pass `refusePath`. */
  readonly openSession: (ctx: AdapterContext, refusePath: RefusePath) => Promise<LaSosSession>;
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
export const LA_SOS_LIVE_DEPS: LaSosDeps = {
  async robots(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    const { verdict, decision } = await fetcher.robotsFor(LA_LIST_URL);
    if (decision === 'disallowed') {
      throw new FilingFetchError(verdict.kind === 'challenge' ? 'challenge' : 'disallowed');
    }
    return verdict.kind === 'rules' ? verdict.rules : { groups: [] };
  },
  async openSession(ctx, refusePath) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    return openBrowserSession(fetcher, ctx.run.log, { refusePath, hosts: [LA_HOST] });
  },
};

/** The adapter's fetch: the host's rules, one session for every export, closed at the end. */
async function fetchWith(ctx: AdapterContext, deps: LaSosDeps): Promise<RawSnapshot> {
  let rules: RobotsRules | null;
  try {
    rules = await deps.robots(ctx);
  } catch (error) {
    throw asLaFetchError(error);
  }
  if (rules === null) {
    throw new FilingFetchError('disallowed', 'robots.txt could not be read');
  }
  let session: LaSosSession;
  try {
    session = await deps.openSession(ctx, laRefusePath(rules));
  } catch (error) {
    throw asLaFetchError(error);
  }
  try {
    return await fetchLaLists(ctx, session);
  } finally {
    await session.close();
  }
}

/** The adapter with its own robots and session dependencies. */
export function createLaSos(deps: LaSosDeps): FilingAdapter & MultiPartSource {
  return {
    id: LA_SOURCE_ID,
    state: LA_STATE,
    class: 'form_driven',
    conditional: false,
    // The statewide view lists the local races of places that span parishes (a city's mayor and
    // council); a race within one parish is only on the inquiry's parish tab, not read here.
    coversLocalOffices: true,
    fetch: (ctx) => fetchWith(ctx, deps),
    parse: parseLaLists,
    combineParts: combineLaParts,
  };
}

/** The Louisiana adapter; its fetch uses the run's fetcher and the fetch layer's browser. */
export const laSos: FilingAdapter & MultiPartSource = createLaSos(LA_SOS_LIVE_DEPS);
