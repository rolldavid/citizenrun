// The House Clerk's roll-call XML (`house-clerk-votes`; PIPE-records-congress step 3): the
// official cross-check and the receipt of every House roll call. The motion as the Clerk wrote
// it, the result, the measure, the totals and the totals by party, and each member's vote by
// bioguide id. A member's name, state and party in `<legislator>` are never copied out.
import { rollCallKey } from '@citizenrun/shared/record';
import { XMLParser } from 'fast-xml-parser';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_ID = 'house-clerk-votes';

/** A full roll call is about 94 KB. */
const CLERK_MAX_BYTES = 2_000_000;

export type ClerkOption = 'yes' | 'no' | 'present' | 'not_voting';

/** A party's totals as the Clerk prints them, under the party name as printed. */
export type ClerkPartyTotals = {
  readonly party: string;
  readonly yes: number;
  readonly no: number;
  readonly present: number;
  readonly notVoting: number;
};

export type ClerkRollCall = {
  readonly congress: number;
  readonly session: 1 | 2;
  readonly rollNumber: number;
  /** `legis-num` without spaces or dots, upper-cased (`HR2102`); null for none or `QUORUM`. */
  readonly legisNum: string | null;
  readonly question: string;
  readonly description: string;
  readonly voteType: string;
  readonly result: string;
  /** `action-date` as YYYY-MM-DD. */
  readonly actionDate: string;
  readonly totals: {
    readonly yes: number;
    readonly no: number;
    readonly present: number;
    readonly notVoting: number;
  };
  readonly partyTotals: readonly ClerkPartyTotals[];
  readonly votes: readonly { readonly bioguide: string; readonly option: ClerkOption }[];
};

/** One candidate's total in an election-by-name roll call (such as election of the Speaker). */
export type ClerkCandidateTotal = {
  readonly candidate: string;
  readonly total: number;
};

/** One member's recorded choice in an election-by-name roll call. */
export type ClerkCandidateVote = {
  readonly bioguide: string;
  readonly candidate: string;
};

/** A House election-by-name roll call (for example, election of the Speaker). */
export type ClerkCandidateElection = {
  readonly congress: number;
  readonly session: 1 | 2;
  readonly rollNumber: number;
  readonly question: string;
  readonly description: string;
  readonly voteType: string;
  readonly result: string;
  /** `action-date` as YYYY-MM-DD. */
  readonly actionDate: string;
  readonly candidateTotals: readonly ClerkCandidateTotal[];
  readonly votes: readonly ClerkCandidateVote[];
};

export type ClerkParsedFile =
  | { readonly kind: 'roll_call'; readonly rollCall: ClerkRollCall }
  | { readonly kind: 'candidate_election'; readonly election: ClerkCandidateElection };

export type ClerkFetch =
  | { kind: 'ok'; rollCall: ClerkRollCall; xmlSha256: string }
  | { kind: 'candidate_election'; election: ClerkCandidateElection; xmlSha256: string }
  | { kind: 'not_yet' }
  | { kind: 'deferred' }
  | { kind: 'refused'; status: number | null }
  | { kind: 'fetch_error' };

/** A Clerk file the parser cannot read; the roll call keeps Voteview's values. */
export class ClerkParseError extends Error {
  override readonly name = 'ClerkParseError';
  readonly code = 'clerk_parse_error';
}

/** `https://clerk.house.gov/evs/<year>/roll<NNN>.xml`, the roll number padded to three digits. */
export function clerkUrl(congress: number, session: 1 | 2, rollNumber: number): string {
  const year = 1787 + 2 * congress + (session - 1);
  return `https://clerk.house.gov/evs/${String(year)}/roll${String(rollNumber).padStart(3, '0')}.xml`;
}

/** The answer the Clerk gives, with HTTP 200, for a roll number not yet published. */
const ERROR_BODY = /^\s*<xml>\s*Error sanitizing file/i;

/** True when the body is the Clerk's "not yet" answer. */
export function isClerkErrorBody(body: string): boolean {
  return ERROR_BODY.test(body.replace(/^\uFEFF/, ''));
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => ['recorded-vote', 'totals-by-party', 'totals-by-candidate'].includes(name),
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

function node(parent: Node, name: string): Node {
  const value = parent[name];
  if (!isNode(value)) {
    throw new ClerkParseError(`no ${name} element`);
  }
  return value;
}

function count(parent: Node, name: string): number {
  const value = textOf(parent[name]);
  if (value === '') return 0;
  if (!/^\d+$/.test(value)) {
    throw new ClerkParseError(`${name} is not a count`);
  }
  return Number(value);
}

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

/** `12-Nov-2026` to `2026-11-12`. */
export function clerkDate(value: string): string {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value.trim());
  const month = match === null ? undefined : MONTHS[(match[2] ?? '').toLowerCase()];
  if (match === null || month === undefined) {
    throw new ClerkParseError('action-date is not a date');
  }
  return `${match[3] ?? ''}-${month}-${(match[1] ?? '').padStart(2, '0')}`;
}

/** `H R 2102` to `HR2102`; null for an empty value and `QUORUM`. */
export function normaliseLegisNum(value: string): string | null {
  const compact = value.replace(/[\s.]+/g, '').toUpperCase();
  return compact === '' || compact === 'QUORUM' ? null : compact;
}

const OPTIONS: Readonly<Record<string, ClerkOption>> = {
  Yea: 'yes',
  Aye: 'yes',
  Nay: 'no',
  No: 'no',
  Present: 'present',
  'Not Voting': 'not_voting',
};

/**
 * Parses one Clerk roll-call file, returning either a standard yes/no roll call or an
 * election-by-name roll call (such as election of the Speaker, which carries
 * `<totals-by-candidate>` instead of `<totals-by-vote>`). Throws ClerkParseError for any damaged
 * or unreadable file.
 */
export function parseClerkFile(xml: string): ClerkParsedFile {
  if (isClerkErrorBody(xml) || !/<\/rollcall-vote>\s*$/.test(xml)) {
    throw new ClerkParseError('not a whole roll-call file');
  }
  let doc: unknown;
  try {
    doc = parser.parse(xml) as unknown;
  } catch {
    throw new ClerkParseError('not a well-formed roll-call file');
  }
  if (!isNode(doc)) {
    throw new ClerkParseError('no document');
  }
  const root = node(doc, 'rollcall-vote');
  const meta = node(root, 'vote-metadata');
  const congress = Number(textOf(meta['congress']));
  const sessionText = textOf(meta['session']);
  const session = sessionText === '1st' ? 1 : sessionText === '2nd' ? 2 : null;
  const rollNumber = Number(textOf(meta['rollcall-num']));
  if (!Number.isSafeInteger(congress) || congress < 1 || session === null) {
    throw new ClerkParseError('no congress or session');
  }
  if (!Number.isSafeInteger(rollNumber) || rollNumber < 1) {
    throw new ClerkParseError('no roll number');
  }
  const totals = node(meta, 'vote-totals');
  const data = isNode(root['vote-data']) ? root['vote-data'] : {};

  // Speaker elections and similar elections by name report `<totals-by-candidate>` instead of
  // `<totals-by-vote>`. Parse member choices by name and verify counts against the candidate totals.
  const rawCandidateTotals = totals['totals-by-candidate'];
  if (!isNode(totals['totals-by-vote']) && Array.isArray(rawCandidateTotals)) {
    const candidateTotals: ClerkCandidateTotal[] = [];
    for (const row of rawCandidateTotals) {
      if (!isNode(row)) {
        throw new ClerkParseError('a candidate total without its elements');
      }
      const candidate = textOf(row['candidate']);
      if (candidate === '') {
        throw new ClerkParseError('a candidate total without a name');
      }
      candidateTotals.push({ candidate, total: count(row, 'candidate-total') });
    }
    if (candidateTotals.length === 0) {
      throw new ClerkParseError('no totals-by-candidate entries');
    }
    const votes: ClerkCandidateVote[] = [];
    for (const row of (data['recorded-vote'] as unknown[] | undefined) ?? []) {
      if (!isNode(row)) {
        throw new ClerkParseError('a recorded vote without its elements');
      }
      const legislator = row['legislator'];
      const id = isNode(legislator) ? legislator['@_name-id'] : undefined;
      if (typeof id !== 'string' || id.trim() === '') {
        throw new ClerkParseError('a recorded vote without name-id');
      }
      const candidate = textOf(row['vote']);
      if (candidate === '') {
        throw new ClerkParseError('a recorded vote without a choice');
      }
      votes.push({ bioguide: id.trim(), candidate });
    }
    const recordedByCandidate = new Map<string, number>();
    for (const vote of votes) {
      recordedByCandidate.set(vote.candidate, (recordedByCandidate.get(vote.candidate) ?? 0) + 1);
    }
    const expectedByCandidate = new Map<string, number>();
    for (const entry of candidateTotals) {
      expectedByCandidate.set(
        entry.candidate,
        (expectedByCandidate.get(entry.candidate) ?? 0) + entry.total,
      );
    }
    // Every declared candidate total must match the recorded votes for that name.
    for (const [candidate, expected] of expectedByCandidate) {
      if ((recordedByCandidate.get(candidate) ?? 0) !== expected) {
        throw new ClerkParseError('the recorded votes do not add up to the candidate totals');
      }
    }
    for (const [candidate, observed] of recordedByCandidate) {
      if (
        !expectedByCandidate.has(candidate) &&
        candidate !== 'Present' &&
        candidate !== 'Not Voting' &&
        observed > 0
      ) {
        throw new ClerkParseError('a recorded vote names an unlisted candidate');
      }
    }
    return {
      kind: 'candidate_election',
      election: {
        congress,
        session,
        rollNumber,
        question: textOf(meta['vote-question']),
        description: textOf(meta['vote-desc']),
        voteType: textOf(meta['vote-type']),
        result: textOf(meta['vote-result']),
        actionDate: clerkDate(textOf(meta['action-date'])),
        candidateTotals,
        votes,
      },
    };
  }

  const byVote = node(totals, 'totals-by-vote');
  const partyTotals: ClerkPartyTotals[] = [];
  for (const row of (totals['totals-by-party'] as unknown[] | undefined) ?? []) {
    if (!isNode(row)) continue;
    partyTotals.push({
      party: textOf(row['party']),
      yes: count(row, 'yea-total'),
      no: count(row, 'nay-total'),
      present: count(row, 'present-total'),
      notVoting: count(row, 'not-voting-total'),
    });
  }
  const votes: { bioguide: string; option: ClerkOption }[] = [];
  for (const row of (data['recorded-vote'] as unknown[] | undefined) ?? []) {
    if (!isNode(row)) {
      throw new ClerkParseError('a recorded vote without its elements');
    }
    const legislator = row['legislator'];
    const id = isNode(legislator) ? legislator['@_name-id'] : undefined;
    if (typeof id !== 'string' || id.trim() === '') {
      throw new ClerkParseError('a recorded vote without name-id');
    }
    const option = OPTIONS[textOf(row['vote'])];
    if (option === undefined) {
      throw new ClerkParseError('a vote value the parser does not know');
    }
    votes.push({ bioguide: id.trim(), option });
  }
  const totalsByVote = {
    yes: count(byVote, 'yea-total'),
    no: count(byVote, 'nay-total'),
    present: count(byVote, 'present-total'),
    notVoting: count(byVote, 'not-voting-total'),
  };
  const recorded = { yes: 0, no: 0, present: 0, notVoting: 0 };
  for (const vote of votes) {
    if (vote.option === 'not_voting') recorded.notVoting += 1;
    else recorded[vote.option] += 1;
  }
  if (
    recorded.yes !== totalsByVote.yes ||
    recorded.no !== totalsByVote.no ||
    recorded.present !== totalsByVote.present ||
    recorded.notVoting !== totalsByVote.notVoting
  ) {
    throw new ClerkParseError('the recorded votes do not add up to the totals');
  }
  return {
    kind: 'roll_call',
    rollCall: {
      congress,
      session,
      rollNumber,
      legisNum: normaliseLegisNum(textOf(meta['legis-num'])),
      question: textOf(meta['vote-question']),
      description: textOf(meta['vote-desc']),
      voteType: textOf(meta['vote-type']),
      result: textOf(meta['vote-result']),
      actionDate: clerkDate(textOf(meta['action-date'])),
      totals: totalsByVote,
      partyTotals,
      votes,
    },
  };
}

/**
 * Parses one Clerk yes/no roll-call file; throws ClerkParseError for anything it cannot read
 * (including election-by-name files — use `parseClerkFile` to handle both).
 */
export function parseClerkRollCall(xml: string): ClerkRollCall {
  const parsed = parseClerkFile(xml);
  if (parsed.kind !== 'roll_call') {
    throw new ClerkParseError('no totals-by-vote element');
  }
  return parsed.rollCall;
}

/** The roll-call key a parsed file is for. */
export function clerkRollCallKey(rollCall: ClerkRollCall): string {
  return rollCallKey({
    chamber: 'house',
    congress: rollCall.congress,
    session: rollCall.session,
    number: rollCall.rollNumber,
  });
}

/**
 * One House roll call from the Clerk (class `adapter`). The body is read before the status: the
 * Clerk's error body is `not_yet` whatever the status. A daily cap is `deferred`; a challenge or a
 * 403 is `refused` (the caller stops the host for the run, as the crawl policy says); any other failure is
 * `fetch_error`. A file that fails to parse, or that is for another roll call, throws
 * ClerkParseError.
 */
export async function fetchClerkRollCall(
  ctx: RunContext,
  key: { congress: number; session: 1 | 2; rollNumber: number },
): Promise<ClerkFetch> {
  const url = clerkUrl(key.congress, key.session, key.rollNumber);
  const result = await ctx.fetcher.fetch({ url, class: 'adapter', maxBytes: CLERK_MAX_BYTES });
  if (result.kind === 'ok') {
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    if (bytes === null) {
      return { kind: 'fetch_error' };
    }
    const body = Buffer.from(bytes).toString('utf8');
    if (isClerkErrorBody(body)) {
      return { kind: 'not_yet' };
    }
    const parsed = parseClerkFile(body);
    if (parsed.kind === 'candidate_election') {
      const { election } = parsed;
      if (
        election.congress !== key.congress ||
        election.session !== key.session ||
        election.rollNumber !== key.rollNumber
      ) {
        throw new ClerkParseError('the file is for another roll call');
      }
      return { kind: 'candidate_election', election, xmlSha256: result.sha256 };
    }
    const { rollCall } = parsed;
    if (
      rollCall.congress !== key.congress ||
      rollCall.session !== key.session ||
      rollCall.rollNumber !== key.rollNumber
    ) {
      throw new ClerkParseError('the file is for another roll call');
    }
    return { kind: 'ok', rollCall, xmlSha256: result.sha256 };
  }
  if (result.kind === 'disallowed') {
    if (result.reason === 'daily_cap') return { kind: 'deferred' };
    return result.reason === 'blocked_host'
      ? { kind: 'refused', status: null }
      : { kind: 'fetch_error' };
  }
  if (result.kind === 'challenge') {
    return { kind: 'refused', status: result.status };
  }
  if (result.kind === 'error' && result.status === 403) {
    return { kind: 'refused', status: 403 };
  }
  return { kind: 'fetch_error' };
}
