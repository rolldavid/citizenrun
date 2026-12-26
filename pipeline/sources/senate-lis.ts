// The Senate's roll-call XML (`senate-lis-votes`; PIPE-records-congress step 4), tried on every
// run: when it answers it is the cross-check of Voteview and supplies the question, the result and
// the member votes by `lis_member_id`; when it is refused the Senate rests on Voteview alone. The
// receipt link of every Senate roll call is the Senate's vote page. Names, states and parties of
// members are never copied out.
import { parseRollCallKey } from '@citizenrun/shared/record';
import { XMLParser } from 'fast-xml-parser';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_ID = 'senate-lis-votes';

const SENATE_MAX_BYTES = 2_000_000;

function folder(congress: number, session: number): string {
  return `https://www.senate.gov/legislative/LIS/roll_call_votes/vote${String(congress)}${String(session)}`;
}

function base(congress: number, session: number, n: number): string {
  return `vote_${String(congress)}_${String(session)}_${String(n).padStart(5, '0')}`;
}

/** The roll call's XML file. */
export function senateXmlUrl(congress: number, session: number, n: number): string {
  return `${folder(congress, session)}/${base(congress, session, n)}.xml`;
}

/** The roll call's vote page: the receipt link of every Senate roll call. */
export function senatePageUrl(congress: number, session: number, n: number): string {
  return `${folder(congress, session)}/${base(congress, session, n)}.htm`;
}

export type SenateProbe = {
  readonly status: 'ok' | 'refused' | 'unavailable';
  readonly httpStatus: number | null;
  readonly xmlSha256: string | null;
};

/** A key of the form `senate:<congress>:<session>:<n>`. */
function senateKeyParts(key: string): { congress: number; session: number; number: number } {
  const parsed = parseRollCallKey(key);
  if (parsed === null || parsed.source !== 'congress' || parsed.chamber !== 'senate') {
    throw new RangeError('not a Senate roll-call key');
  }
  return { congress: parsed.congress, session: parsed.session, number: parsed.number };
}

/** True when the body starts as an XML document and not an HTML page. */
function looksLikeXml(body: string): boolean {
  const head = body
    .replace(/^\uFEFF/, '')
    .trimStart()
    .slice(0, 512);
  return /^<(\?xml\s|[A-Za-z_])/.test(head) && !/^<(!doctype\s+html|html[\s>])/i.test(head);
}

/**
 * One request (class `adapter`) for the newest Senate roll call's XML. An XML body with status 200
 * is `ok`, with the hash the fetcher stored it under in `cache/raw/`; a 403, a challenge or a body
 * that is not XML is `refused`; any other failure `unavailable`.
 */
export async function probeSenate(ctx: RunContext, newestKey: string): Promise<SenateProbe> {
  const { congress, session, number } = senateKeyParts(newestKey);
  const result = await ctx.fetcher.fetch({
    url: senateXmlUrl(congress, session, number),
    class: 'adapter',
    maxBytes: SENATE_MAX_BYTES,
  });
  if (result.kind === 'ok') {
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    const body = bytes === null ? '' : Buffer.from(bytes).toString('utf8');
    if (result.status === 200 && looksLikeXml(body)) {
      return { status: 'ok', httpStatus: result.status, xmlSha256: result.sha256 };
    }
    return { status: 'refused', httpStatus: result.status, xmlSha256: null };
  }
  if (result.kind === 'challenge') {
    return { status: 'refused', httpStatus: result.status, xmlSha256: null };
  }
  if (result.kind === 'error' && result.status === 403) {
    return { status: 'refused', httpStatus: 403, xmlSha256: null };
  }
  if (result.kind === 'disallowed' && result.reason === 'blocked_host') {
    return { status: 'refused', httpStatus: null, xmlSha256: null };
  }
  return {
    status: 'unavailable',
    httpStatus: result.kind === 'error' ? result.status : null,
    xmlSha256: null,
  };
}

export type SenateOption = 'yes' | 'no' | 'present' | 'not_voting';

export type SenateRollCall = {
  readonly congress: number;
  readonly session: number;
  readonly voteNumber: number;
  /** `vote_date` as YYYY-MM-DD. */
  readonly voteDate: string;
  readonly question: string;
  readonly questionText: string;
  readonly result: string;
  readonly documentType: string | null;
  readonly documentNumber: string | null;
  readonly counts: {
    readonly yeas: number;
    readonly nays: number;
    readonly present: number;
    readonly absent: number;
  };
  /** Member votes by bioguide id; members whose `lis_member_id` maps to none are left out. */
  readonly votes: readonly { readonly bioguide: string; readonly option: SenateOption }[];
  /** Members whose `lis_member_id` the legislators file does not map. */
  readonly lisUnmapped: number;
};

/** A Senate file the parser cannot read; the roll call keeps Voteview's values. */
export class SenateParseError extends Error {
  override readonly name = 'SenateParseError';
  readonly code = 'senate_parse_error';
}

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => name === 'member',
});

type Node = Record<string, unknown>;

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (isNode(value) && typeof value['#text'] === 'string') return value['#text'].trim();
  return '';
}

function count(parent: Node, name: string): number {
  const value = textOf(parent[name]);
  if (value === '') return 0;
  if (!/^\d+$/.test(value)) throw new SenateParseError(`${name} is not a count`);
  return Number(value);
}

const MONTHS: readonly string[] = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** `November 20, 2026,  04:49 PM` to `2026-11-20`. */
export function senateDate(value: string): string {
  const match = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/.exec(value.trim());
  const month = match === null ? -1 : MONTHS.indexOf((match[1] ?? '').toLowerCase());
  if (match === null || month < 0) {
    throw new SenateParseError('vote_date is not a date');
  }
  return `${match[3] ?? ''}-${String(month + 1).padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
}

const OPTIONS: Readonly<Record<string, SenateOption>> = {
  Yea: 'yes',
  Nay: 'no',
  Present: 'present',
  'Not Voting': 'not_voting',
};

function positive(value: string, name: string): number {
  if (!/^\d+$/.test(value) || Number(value) < 1) {
    throw new SenateParseError(`no ${name}`);
  }
  return Number(value);
}

/**
 * Parses one Senate roll-call file. Member votes map through `bioguideByLis` (the
 * congress-legislators `lis_id`); an unmapped member is counted, not invented. A vote value
 * other than Yea, Nay, Present and Not Voting throws SenateParseError.
 */
export function parseSenateRollCall(
  xml: string,
  bioguideByLis: ReadonlyMap<string, string>,
): SenateRollCall {
  if (!/<\/roll_call_vote>\s*$/.test(xml)) {
    throw new SenateParseError('not a whole roll-call file');
  }
  let doc: unknown;
  try {
    doc = parser.parse(xml) as unknown;
  } catch {
    throw new SenateParseError('not a well-formed roll-call file');
  }
  const root = isNode(doc) ? doc['roll_call_vote'] : undefined;
  if (!isNode(root)) {
    throw new SenateParseError('no roll_call_vote element');
  }
  const countNode = root['count'];
  if (!isNode(countNode)) {
    throw new SenateParseError('no count element');
  }
  const document = isNode(root['document']) ? root['document'] : {};
  const membersNode = isNode(root['members']) ? root['members'] : {};
  const votes: { bioguide: string; option: SenateOption }[] = [];
  let lisUnmapped = 0;
  for (const member of (membersNode['member'] as unknown[] | undefined) ?? []) {
    if (!isNode(member)) continue;
    const option = OPTIONS[textOf(member['vote_cast'])];
    if (option === undefined) {
      throw new SenateParseError('a vote value the parser does not know');
    }
    const lis = textOf(member['lis_member_id']);
    const bioguide = bioguideByLis.get(lis);
    if (bioguide === undefined) {
      lisUnmapped += 1;
      continue;
    }
    votes.push({ bioguide, option });
  }
  const type = textOf(document['document_type']);
  const number = textOf(document['document_number']);
  const counts = {
    yeas: count(countNode, 'yeas'),
    nays: count(countNode, 'nays'),
    present: count(countNode, 'present'),
    absent: count(countNode, 'absent'),
  };
  if (votes.length + lisUnmapped !== counts.yeas + counts.nays + counts.present + counts.absent) {
    throw new SenateParseError('the members do not add up to the counts');
  }
  return {
    congress: positive(textOf(root['congress']), 'congress'),
    session: positive(textOf(root['session']), 'session'),
    voteNumber: positive(textOf(root['vote_number']), 'vote_number'),
    voteDate: senateDate(textOf(root['vote_date'])),
    question: textOf(root['question']),
    questionText: textOf(root['vote_question_text']),
    result: textOf(root['vote_result']),
    documentType: type === '' ? null : type,
    documentNumber: number === '' ? null : number,
    counts,
    votes,
    lisUnmapped,
  };
}

export type SenateFetch =
  { kind: 'ok'; rollCall: SenateRollCall } | { kind: 'refused' } | { kind: 'unavailable' };

/**
 * One Senate roll call's XML (class `adapter`), parsed. A 403 or a challenge is `refused` (the
 * caller stops the host for the run); any other failure, a body that is not XML or a file for
 * another roll call is `unavailable`. A file that fails to parse throws SenateParseError.
 */
export async function fetchSenateRollCall(
  ctx: RunContext,
  key: string,
  bioguideByLis: ReadonlyMap<string, string>,
): Promise<SenateFetch> {
  const { congress, session, number } = senateKeyParts(key);
  const result = await ctx.fetcher.fetch({
    url: senateXmlUrl(congress, session, number),
    class: 'adapter',
    maxBytes: SENATE_MAX_BYTES,
  });
  if (result.kind === 'challenge' || (result.kind === 'error' && result.status === 403)) {
    return { kind: 'refused' };
  }
  if (result.kind === 'disallowed' && result.reason === 'blocked_host') {
    return { kind: 'refused' };
  }
  if (result.kind !== 'ok') {
    return { kind: 'unavailable' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  const body = bytes === null ? '' : Buffer.from(bytes).toString('utf8');
  if (!looksLikeXml(body)) {
    return { kind: 'refused' };
  }
  const rollCall = parseSenateRollCall(body, bioguideByLis);
  if (
    rollCall.congress !== congress ||
    rollCall.session !== session ||
    rollCall.voteNumber !== number
  ) {
    return { kind: 'unavailable' };
  }
  return { kind: 'ok', rollCall };
}

// Tie-breaking votes (PIPE-records-executive) ------------------------------------------------

/**
 * The element paths the tie-breaker read takes, beside the roll call's own, verified on the saved
 * file of roll call 372 of the 119th Congress, first session.
 */
export const SENATE_TIE_BREAKER_PATHS: readonly string[] = [
  'roll_call_vote/tie_breaker/by_whom',
  'roll_call_vote/tie_breaker/tie_breaker_vote',
];

export type SenateTieBreaker = {
  readonly congress: number;
  readonly session: number;
  readonly voteNumber: number;
  /** `vote_date` as YYYY-MM-DD. */
  readonly voteDate: string;
  readonly question: string;
  readonly questionText: string;
  /** `tie_breaker/by_whom` as written; null when empty (no tie was broken). */
  readonly byWhom: string | null;
  /** `tie_breaker/tie_breaker_vote` as written; null when empty. */
  readonly vote: string | null;
};

const tieParser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  processEntities: true,
  htmlEntities: true,
});

/**
 * The tie-breaker of one Senate roll-call file: the roll call's number, date and question and the
 * `tie_breaker` element's two values as written. Member votes are not read. A file without its
 * `tie_breaker` element, or one that is not a whole roll-call file, throws SenateParseError.
 */
export function parseSenateTieBreaker(xml: string): SenateTieBreaker {
  if (!/<\/roll_call_vote>\s*$/.test(xml)) {
    throw new SenateParseError('not a whole roll-call file');
  }
  let doc: unknown;
  try {
    doc = tieParser.parse(xml) as unknown;
  } catch {
    throw new SenateParseError('not a well-formed roll-call file');
  }
  const root = isNode(doc) ? doc['roll_call_vote'] : undefined;
  if (!isNode(root)) {
    throw new SenateParseError('no roll_call_vote element');
  }
  if (!('tie_breaker' in root)) {
    throw new SenateParseError('no tie_breaker element');
  }
  const tie = isNode(root['tie_breaker']) ? root['tie_breaker'] : {};
  const byWhom = textOf(tie['by_whom']);
  const vote = textOf(tie['tie_breaker_vote']);
  return {
    congress: positive(textOf(root['congress']), 'congress'),
    session: positive(textOf(root['session']), 'session'),
    voteNumber: positive(textOf(root['vote_number']), 'vote_number'),
    voteDate: senateDate(textOf(root['vote_date'])),
    question: textOf(root['question']),
    questionText: textOf(root['vote_question_text']),
    byWhom: byWhom === '' ? null : byWhom,
    vote: vote === '' ? null : vote,
  };
}

export type SenateTieBreakerFetch =
  { kind: 'ok'; tieBreaker: SenateTieBreaker } | { kind: 'refused' } | { kind: 'unavailable' };

/**
 * One Senate roll call's tie-breaker (class `adapter`), with the answers of fetchSenateRollCall:
 * a 403, a challenge, a blocked host or a body that is not XML is `refused`; any other failure or
 * a file for another roll call is `unavailable`. A file that fails to parse throws SenateParseError.
 */
export async function fetchSenateTieBreaker(
  ctx: RunContext,
  key: string,
): Promise<SenateTieBreakerFetch> {
  const { congress, session, number } = senateKeyParts(key);
  const result = await ctx.fetcher.fetch({
    url: senateXmlUrl(congress, session, number),
    class: 'adapter',
    maxBytes: SENATE_MAX_BYTES,
  });
  if (result.kind === 'challenge' || (result.kind === 'error' && result.status === 403)) {
    return { kind: 'refused' };
  }
  if (result.kind === 'disallowed' && result.reason === 'blocked_host') {
    return { kind: 'refused' };
  }
  if (result.kind !== 'ok') {
    return { kind: 'unavailable' };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  const body = bytes === null ? '' : Buffer.from(bytes).toString('utf8');
  if (!looksLikeXml(body)) {
    return { kind: 'refused' };
  }
  const tieBreaker = parseSenateTieBreaker(body);
  if (
    tieBreaker.congress !== congress ||
    tieBreaker.session !== session ||
    tieBreaker.voteNumber !== number
  ) {
    return { kind: 'unavailable' };
  }
  return { kind: 'ok', tieBreaker };
}

/** The tie-breakers of several roll calls, or `refused` at the first refusal (keeping prior answers). */
export type SenateTieBreakersRead =
  | {
      readonly status: 'ok';
      readonly tieBreakers: readonly SenateTieBreaker[];
      /** Roll calls whose file did not answer, or failed to parse. */
      readonly unavailable: number;
    }
  | {
      readonly status: 'refused';
      /** Answers already read before the refusal. */
      readonly tieBreakers?: readonly SenateTieBreaker[];
      /** Roll calls before the refusal whose file did not answer, or failed to parse. */
      readonly unavailable?: number;
    };

/**
 * The tie-breakers of `keys` (Senate roll-call keys), one request each in the given order. The
 * first refusal stops the host for the run and returns `refused` along with every answer already
 * read before it.
 */
export async function readSenateTieBreakers(
  ctx: RunContext,
  keys: readonly string[],
): Promise<SenateTieBreakersRead> {
  const tieBreakers: SenateTieBreaker[] = [];
  let unavailable = 0;
  for (const key of new Set(keys)) {
    let got: SenateTieBreakerFetch;
    try {
      got = await fetchSenateTieBreaker(ctx, key);
    } catch (error) {
      if (!(error instanceof SenateParseError)) throw error;
      unavailable += 1;
      continue;
    }
    if (got.kind === 'refused') {
      return { status: 'refused', tieBreakers, unavailable };
    }
    if (got.kind === 'unavailable') {
      unavailable += 1;
      continue;
    }
    tieBreakers.push(got.tieBreaker);
  }
  return { status: 'ok', tieBreakers, unavailable };
}
