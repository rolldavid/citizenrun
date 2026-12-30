// The Texas Secretary of State's candidate-information application reads its lists from a public
// JSON interface that needs no key and no sign-in: the year's elections, then each election's
// qualified candidates. The adapter reads the same two answers the application's page reads,
// through the pipeline's fetcher (robots.txt read and recorded, the product-token user agent, the
// host's pace and day count; a challenge stops the host and is never worked around). Each
// candidate record carries a mailing address and an email address (D-084): the bodies are kept in
// memory and in the source's raw/filings/ key only, and `parse` reads allow-listed fields by name,
// never those two.
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import { loadSources, sourceHostRules } from '../../../lib/data-files.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import { readHostModes } from '../../../lib/fetch/host-modes.ts';
import { NO_MODE_RULES, effectiveMode, stricterMode } from '../../../lib/fetch/modes.ts';
import type { SourceMode } from '../../../lib/fetch/modes.ts';
import type { BrowserPath, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { UnmappedStatusError } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawPart,
  RawSnapshot,
} from '../../types.ts';
import { parseTxElectionLabel } from '../tx-common/election-label.ts';
import { resolveOffice } from './contest-map.ts';
import { TX_SOS_SOURCE_ID, TX_STATE } from './export.ts';
import { txSosParty, txSosStatus } from './status-map.ts';

/** The application's page, the list each row cites. */
export const TX_SOS_LIST_URL =
  'https://goelect.txelections.civixapps.com/ivis-cbp-ui/candidate-information';
/** The interface the page reads. */
export const TX_SOS_API = 'https://goelect.txelections.civixapps.com/api-ivis-cbp/api/cbp';
const ELECTIONS_PATH = '/api-ivis-cbp/api/cbp/getElectionsByYear/';
const CANDIDATES_PATH = '/api-ivis-cbp/api/cbp/findQualifiedCandidates';
/** The largest answer read: the 2026 Republican primary's list is 5.5 MB. */
export const TX_SOS_MAX_BYTES = 40_000_000;

/** The year's elections address. */
export function txElectionsUrl(year: number): string {
  return `${TX_SOS_API}/getElectionsByYear/${String(year)}`;
}

/** One election's part address: the candidates address, the election id in the fragment. */
export function txCandidatesPartUrl(electionId: number): string {
  return `${TX_SOS_API}/findQualifiedCandidates#electionId=${String(electionId)}`;
}

/** The candidates request's body, as the application's page sends it: only the election chosen. */
export function txCandidatesQuery(year: number, electionId: number): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      electionYear: year,
      electionId,
      party: null,
      officeId: null,
      officeType: null,
      status: null,
      countyId: null,
    }),
  );
}

/** One election of the year's list, as the combined body carries it. */
export type TxElection = {
  readonly id: number;
  readonly name: string;
  readonly date: string;
  readonly type: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The elections of a `getElectionsByYear` answer; FilingFormatError when it is not that list. */
export function readElections(body: Uint8Array): readonly TxElection[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    throw new FilingFormatError('the elections answer is not JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new FilingFormatError('the elections answer is not a list');
  }
  return parsed.map((item) => {
    const entry = record(item);
    const id = entry?.['idElection'];
    const name = entry?.['txElectionName'];
    const date = entry?.['dtElectionDate'];
    const type = entry?.['cdElectionType'];
    if (
      typeof id !== 'number' ||
      !Number.isInteger(id) ||
      typeof name !== 'string' ||
      typeof date !== 'string' ||
      !ISO_DATE.test(date) ||
      typeof type !== 'string'
    ) {
      throw new FilingFormatError('an election lacks its id, name, date or type');
    }
    return { id, name: name.replace(/\s+/gu, ' ').trim(), date, type };
  });
}

/** The candidate records of a `findQualifiedCandidates` answer; FilingFormatError when it is not a list of records. */
function readCandidates(body: Uint8Array): readonly Record<string, unknown>[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body).toString('utf8'));
  } catch {
    throw new FilingFormatError('a candidates answer is not JSON');
  }
  if (!Array.isArray(parsed)) {
    throw new FilingFormatError('a candidates answer is not a list');
  }
  return parsed.map((item) => {
    const entry = record(item);
    if (entry === null) {
      throw new FilingFormatError('a candidate is not a record');
    }
    return entry;
  });
}

function partPath(url: string): { path: string; electionId: number | null } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new FilingFormatError('a part has no address');
  }
  const match = /^#electionId=(\d{1,10})$/u.exec(parsed.hash);
  return { path: parsed.pathname, electionId: match?.[1] === undefined ? null : Number(match[1]) };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * One body from the parts, the same parts giving the same bytes: one JSON line per candidate,
 * `{"election":{id,name,date,type},"candidate":{...the record as answered...}}`, ordered by election
 * id, then candidate id, then the record's text. The elections parts give each election's name,
 * date and type; a candidates part whose election is in none of them, or no candidates part, is a
 * FilingFormatError.
 */
export function combineTxParts(parts: readonly RawPart[]): Uint8Array {
  const elections = new Map<number, TxElection>();
  const lists: { electionId: number; body: Uint8Array }[] = [];
  for (const part of parts) {
    const { path, electionId } = partPath(part.url);
    if (path.startsWith(ELECTIONS_PATH)) {
      for (const election of readElections(part.body)) {
        elections.set(election.id, election);
      }
    } else if (path === CANDIDATES_PATH && electionId !== null) {
      lists.push({ electionId, body: part.body });
    } else {
      throw new FilingFormatError('a part is neither an elections nor a candidates answer');
    }
  }
  if (lists.length === 0) {
    throw new FilingFormatError('no candidates part');
  }
  const lines: { electionId: number; candidateId: number; text: string }[] = [];
  for (const list of lists) {
    const election = elections.get(list.electionId);
    if (election === undefined) {
      throw new FilingFormatError('a candidates part names an election the parts do not list');
    }
    for (const candidate of readCandidates(list.body)) {
      const id = candidate['idCandidate'];
      lines.push({
        electionId: election.id,
        candidateId: typeof id === 'number' ? id : -1,
        text: JSON.stringify({ election, candidate }),
      });
    }
  }
  lines.sort(
    (a, b) =>
      a.electionId - b.electionId || a.candidateId - b.candidateId || byteOrder(a.text, b.text),
  );
  return new TextEncoder().encode(lines.map((line) => `${line.text}\n`).join(''));
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.replace(/\s+/gu, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

type Read = {
  readonly row: AllowedFilingRow;
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null;
  readonly candidateId: number;
};

const ENDED: ReadonlySet<string> = new Set(['withdrawn', 'disqualified']);

/**
 * The one of two records of a name for one office and date that says how they stand: one that still
 * stands, whatever the other says (D-1147), then the one filed later.
 */
function standing(a: Read, b: Read): Read {
  const [aEnded, bEnded] = [ENDED.has(a.row.status), ENDED.has(b.row.status)];
  if (aEnded !== bEnded) {
    return aEnded ? b : a;
  }
  const order =
    byteOrder(a.row.filed_on ?? '', b.row.filed_on ?? '') || a.candidateId - b.candidateId;
  return order > 0 ? a : b;
}

/** The name on the ballot: as one text, else its first and last parts when both are given. */
function ballotName(candidate: Record<string, unknown>): string | null {
  const whole = text(candidate['txFullNameBallot']);
  if (whole !== null) {
    return whole;
  }
  const first = text(candidate['txFirstNameBallot']);
  const last = text(candidate['txLastNameBallot']);
  return first === null || last === null ? null : `${first} ${last}`;
}

/** Allow-listed fields extracted from a raw Civix candidate object, dropping all contact data. */
export type AllowListedCivixCandidate = {
  readonly county: string | null;
  readonly office: string | null;
  readonly name: string | null;
  readonly party: string | null;
  readonly filingStatus: string | null;
  readonly declarationStatus: string | null;
  readonly activeFlag: boolean | null;
};

/**
 * Extracts only the allow-listed public ballot fields from a Civix candidate object, immediately
 * discarding addresses, phone numbers, email addresses, and other private contact fields.
 */
export function extractAllowListedCivixCandidate(
  candidate: Record<string, unknown>,
): AllowListedCivixCandidate {
  const flActive = candidate['flActive'];
  return {
    county: text(candidate['txCountyName']),
    office: text(candidate['txOfficeName']),
    name: ballotName(candidate),
    party: text(candidate['cdParty']),
    filingStatus: text(candidate['cdFilingStatus']) ?? text(candidate['cdStatus']),
    declarationStatus: text(candidate['cdDeclarationStatus']),
    activeFlag: typeof flActive === 'boolean' ? flActive : null,
  };
}

/** One line's allow-listed fields, or null when a required field is missing, a code is unmapped or the election's kind cannot be read. */
function readLine(
  election: Record<string, unknown>,
  candidate: Record<string, unknown>,
  parse: ParseContext,
): Read | null {
  const label = parseTxElectionLabel(text(election['name']) ?? '');
  const date = text(election['date']);
  const name = ballotName(candidate);
  const office = text(candidate['txOfficeName']);
  if (label === null || date === null || !ISO_DATE.test(date) || name === null || office === null) {
    return null;
  }
  const filing = text(candidate['cdFilingStatus']);
  const declaration = text(candidate['cdDeclarationStatus']);
  let status;
  try {
    status = txSosStatus(filing, declaration, label.kind);
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return null;
    }
    throw error;
  }
  const filed = text(candidate['dtFiled']);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, 'first_last'),
    office_text: office,
    district_text: null,
    jurisdiction_text: text(candidate['txCountyName']),
    party: txSosParty(text(candidate['cdParty'])),
    filed_on: filed !== null && ISO_DATE.test(filed) ? filed : null,
    status,
    election_date: date,
    source_url: TX_SOS_LIST_URL,
  };
  const id = candidate['idCandidate'];
  return {
    row: draft,
    candidateId: typeof id === 'number' ? id : -1,
    electionKind: label.kind,
    officeHint:
      /\bprecinct chair\b/iu.test(office) &&
      ((label.party !== null && label.party !== draft.party) ||
        (label.date !== null && label.date !== date) ||
        label.year !== Number(date.slice(0, 4)))
        ? null
        : resolveOffice(draft, parse, label.kind),
  };
}

/** Pure: the combined body to allow-listed rows. */
export function parseTxLists(raw: Uint8Array, parse: ParseContext): ParseResult {
  const body = Buffer.from(raw).toString('utf8');
  if (body.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  let errors = 0;
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const filings = new Map<string, Read>();
  for (const line of body.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new FilingFormatError('a line is not JSON');
    }
    const election = record(record(parsed)?.['election']);
    const candidate = record(record(parsed)?.['candidate']);
    if (election === null || candidate === null) {
      throw new FilingFormatError('a line is not an election and a candidate');
    }
    const party = text(candidate['cdParty']);
    if (party !== null) {
      partyLabels.add(party);
    }
    for (const field of ['cdFilingStatus', 'cdDeclarationStatus']) {
      const code = text(candidate[field]);
      if (code !== null) {
        statusLabels.add(`${field === 'cdFilingStatus' ? 'filing' : 'declaration'}:${code}`);
      }
    }
    const read = readLine(election, candidate, parse);
    if (read === null) {
      errors += 1;
      continue;
    }
    const key = filingKey({
      state: TX_STATE,
      source: TX_SOS_SOURCE_ID,
      electionDate: read.row.election_date,
      officeText: read.row.office_text,
      rawName: read.row.name,
    });
    // One candidate twice for one office and date is one filing.
    const before = filings.get(key);
    filings.set(key, before === undefined ? read : standing(before, read));
  }
  const rows: ParsedFiling[] = [];
  for (const { row, electionKind, officeHint } of filings.values()) {
    rows.push({ row, electionKind, officeHint, facts: [] });
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}

/** The adapter's error for a request the fetch layer refused or that failed. */
function fetchError(result: Exclude<FetchResult, { kind: 'ok' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/** One request of the interface, as the application's page makes it. */
export type TxRequest = { url: string; method: 'GET' | 'POST'; body?: Uint8Array };

/** Reads one answer of the interface into memory; throws FilingFetchError when there is none. */
export type TxReader = (request: TxRequest) => Promise<Uint8Array>;

/** One answer's bytes, kept in memory only (never the fetch cache: a list holds contact data). */
async function readAnswer(fetcher: Fetcher, request: TxRequest): Promise<Uint8Array> {
  const kept: { bytes: Uint8Array | null } = { bytes: null };
  const result = await fetcher.stream(
    {
      url: request.url,
      class: 'adapter',
      method: request.method,
      state: TX_STATE,
      purpose: `snapshot:${TX_SOS_SOURCE_ID}`,
      maxBytes: TX_SOS_MAX_BYTES,
      headers: {
        accept: 'application/json',
        ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(request.body === undefined ? {} : { body: request.body }),
    },
    async (stream, meta) => {
      if (meta.status !== 200) {
        return 'abort';
      }
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
      kept.bytes = new Uint8Array(Buffer.concat(chunks));
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw fetchError(result);
  }
  if (result.aborted || result.status !== 200 || kept.bytes === null) {
    throw new FilingFetchError('fetch_failed');
  }
  return kept.bytes;
}

/**
 * The browser transport (D-1005 item 1), used when the interface's host is a `browser` source: the
 * application's page is loaded once in the shared browser path, and each request is made by that
 * page itself (`page_request`). An answer is held at a raw/filings part key of the source while it
 * is read, then deleted: a list never reaches the cache. A challenge to the page or to a request
 * ends the fetch as a challenge, and the path has already reported it.
 */
export function browserTxReader(
  path: BrowserPath,
  bucket: DataBucket,
  run: Pick<RunContext, 'today' | 'now'>,
): TxReader {
  let opened: Promise<Exclude<FetchResult, { kind: 'ok' }> | null> | null = null;
  let held = 0;
  const purpose = `snapshot:${TX_SOS_SOURCE_ID}`;
  return async (request) => {
    opened ??= path
      .render({ url: TX_SOS_LIST_URL, class: 'adapter', state: TX_STATE, purpose })
      .then((result) => (result.kind === 'ok' ? null : result));
    const failed = await opened;
    if (failed !== null) {
      throw fetchError(failed);
    }
    held += 1;
    const holdKey = bucketKeys.rawFilings(
      TX_STATE,
      run.today,
      TX_SOS_SOURCE_ID,
      run.now.toISOString().slice(11, 19).replaceAll(':', ''),
      'txt',
      String(held),
    );
    const result = await path.download(
      {
        url: request.url,
        class: 'adapter',
        method: request.method,
        state: TX_STATE,
        purpose,
        maxBytes: TX_SOS_MAX_BYTES,
        headers: {
          accept: 'application/json',
          ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(request.body === undefined ? {} : { body: request.body }),
        from: 'page_request',
      },
      holdKey,
    );
    if (result.kind !== 'ok') {
      throw fetchError(result);
    }
    const bytes = await bucket.getBytes(result.cacheKey);
    await bucket.delete([result.cacheKey]);
    if (result.status !== 200 || bytes === null) {
      throw new FilingFetchError('fetch_failed');
    }
    return bytes;
  };
}

/** What chooses the transport; a test gives its own. */
export type TxTransportDeps = {
  /** The interface's effective collection mode; from the register and the host modes by default. */
  readonly modeOf?: (url: string) => Promise<SourceMode>;
  /** The job's browser path, or null when the job has none. */
  readonly browser?: (() => Promise<BrowserPath>) | null;
};

async function registerMode(run: RunContext, url: string): Promise<SourceMode> {
  const rules = sourceHostRules(await loadSources()).modeRules ?? NO_MODE_RULES;
  return effectiveMode(url, rules, await readHostModes(run.bucket)).mode;
}

function jobBrowser(run: RunContext): (() => Promise<BrowserPath>) | null {
  const fetcher = run.fetcher as Partial<PipelineFetcher>;
  const open = fetcher.browserPath;
  return run.env.PIPELINE_BROWSER === true && open !== undefined ? () => open() : null;
}

/**
 * The HTTP path, or the browser transport when the interface's host is a `browser` source (the
 * stricter of the interface's and the application page's effective modes: they share the host) and
 * the job has a browser. Without one, a `browser` interface is refused by the fetcher
 * (`needs_browser`).
 */
export async function txReader(run: RunContext, deps: TxTransportDeps = {}): Promise<TxReader> {
  const modeOf = deps.modeOf ?? ((url: string) => registerMode(run, url));
  const mode = stricterMode(
    await modeOf(`${TX_SOS_API}/findQualifiedCandidates`),
    await modeOf(TX_SOS_LIST_URL),
  );
  const browser = deps.browser === undefined ? jobBrowser(run) : deps.browser;
  if (mode === 'browser' && browser !== null) {
    return browserTxReader(await browser(), run.bucket, run);
  }
  return (request) => readAnswer(run.fetcher, request);
}

/**
 * Every current election's list as parts: the elections of this year and the next (each year's
 * answer a part), then, for each election dated from 60 days before today on, its candidates.
 * Merges each part's label into the source's parts.json.
 */
export async function fetchTxParts(
  ctx: AdapterContext,
  deps: TxTransportDeps = {},
): Promise<readonly RawPart[]> {
  const read = await txReader(ctx.run, deps);
  const fetchedAt = ctx.run.now.toISOString();
  const year = Number(ctx.run.today.slice(0, 4));
  const earliest = new Date(Date.parse(`${ctx.run.today}T00:00:00Z`) - 60 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const parts: RawPart[] = [];
  const elections: TxElection[] = [];
  for (const y of [year, year + 1]) {
    const url = txElectionsUrl(y);
    const body = await read({ url, method: 'GET' });
    elections.push(...readElections(body));
    parts.push({ url, label: null, fetchedAt, body });
  }
  for (const election of elections) {
    if (election.date < earliest) {
      continue;
    }
    const body = await read({
      url: `${TX_SOS_API}/findQualifiedCandidates`,
      method: 'POST',
      body: txCandidatesQuery(Number(election.date.slice(0, 4)), election.id),
    });
    parts.push({ url: txCandidatesPartUrl(election.id), label: election.name, fetchedAt, body });
  }
  await mergeParts(
    ctx.run.bucket,
    TX_SOS_SOURCE_ID,
    parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
  );
  return parts;
}

/** The adapter's fetch: fetchTxParts, combineTxParts, then putRawSnapshot. Never null (the interface answers no conditional request). */
export async function fetchTxLists(
  ctx: AdapterContext,
  deps: TxTransportDeps = {},
): Promise<RawSnapshot> {
  const parts = await fetchTxParts(ctx, deps);
  if (!parts.some((part) => part.label !== null)) {
    throw new FilingFetchError('fetch_failed', 'no election in range');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: TX_STATE,
    source: TX_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: combineTxParts(parts),
    url: TX_SOS_LIST_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}
