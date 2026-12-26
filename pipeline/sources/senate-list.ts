// The Senate's roll-call list for one session (`senate-list`; PIPE-records-congress step 7): the
// vote numbers and dates of the session, newest first in the file, read so the same-day run knows
// which votes' XML to request. The issue, question, result and title of each vote are not copied
// out; each vote's own XML (`senate-lis.ts`) is the row's source.
import { XMLParser } from 'fast-xml-parser';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_ID = 'senate-list';

/** The whole session's list is about 200 KB late in a session. */
const MENU_MAX_BYTES = 5_000_000;

/** `https://www.senate.gov/legislative/LIS/roll_call_lists/vote_menu_<congress>_<session>.xml`. */
export function voteMenuUrl(congress: number, session: number): string {
  return `https://www.senate.gov/legislative/LIS/roll_call_lists/vote_menu_${String(congress)}_${String(session)}.xml`;
}

export type VoteMenuEntry = {
  readonly number: number;
  /** YYYY-MM-DD from `vote_date` (`09-Dec`) and the list's `congress_year`; null when unreadable. */
  readonly date: string | null;
};

export type VoteMenu = {
  readonly congress: number;
  readonly session: number;
  /** Every vote of the list once, by number, lowest first. */
  readonly votes: readonly VoteMenuEntry[];
};

/** A list the parser cannot read. */
export class VoteMenuParseError extends Error {
  override readonly name = 'VoteMenuParseError';
  readonly code = 'senate_list_parse_error';
}

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => name === 'vote',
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

function positive(value: string, name: string): number {
  if (!/^\d+$/.test(value) || Number(value) < 1 || !Number.isSafeInteger(Number(value))) {
    throw new VoteMenuParseError(`no ${name}`);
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

/** `09-Dec` in `2026` to `2026-12-09`; null when it is not such a day. */
export function menuDate(value: string, year: string): string | null {
  const match = /^(\d{1,2})-([A-Za-z]{3})$/.exec(value.trim());
  const month = match === null ? undefined : MONTHS[(match[2] ?? '').toLowerCase()];
  if (match === null || month === undefined || !/^\d{4}$/.test(year)) return null;
  const day = `${year}-${month}-${(match[1] ?? '').padStart(2, '0')}`;
  return Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? null : day;
}

function looksLikeXml(body: string): boolean {
  const head = body
    .replace(/^\uFEFF/, '')
    .trimStart()
    .slice(0, 512);
  return /^<(\?xml\s|[A-Za-z_])/.test(head) && !/^<(!doctype\s+html|html[\s>])/i.test(head);
}

const SENATE_NOT_AVAILABLE_HTML =
  /\b(?:roll\s+call\s+vote\s+unavailable|not\s+available|page\s+not\s+found|cannot\s+be\s+found|no\s+votes?\s+(?:available|recorded))\b/i;
const REFUSAL_HTML =
  /\b(?:access\s+denied|pardon\s+our\s+interruption|forbidden|captcha|cloudflare|bot\s+detected|request\s+blocked)\b/i;

/**
 * True when an HTML 200 answer from senate.gov is its standard "not available" placeholder before
 * a new session's first roll call, rather than a refusal or bot challenge.
 */
export function isSenateListNotAvailableHtml(body: string): boolean {
  return SENATE_NOT_AVAILABLE_HTML.test(body) && !REFUSAL_HTML.test(body);
}

/**
 * Parses one session's list; throws VoteMenuParseError for a body that is not one. A list with no
 * `votes` element (a session with no vote yet) has no votes.
 */
export function parseVoteMenu(xml: string): VoteMenu {
  if (!looksLikeXml(xml) || !/<\/vote_summary>\s*$/.test(xml)) {
    throw new VoteMenuParseError('not a whole vote list');
  }
  let doc: unknown;
  try {
    doc = parser.parse(xml) as unknown;
  } catch {
    throw new VoteMenuParseError('not a well-formed vote list');
  }
  const root = isNode(doc) ? doc['vote_summary'] : undefined;
  if (!isNode(root)) {
    throw new VoteMenuParseError('no vote_summary element');
  }
  const congress = positive(textOf(root['congress']), 'congress');
  const session = positive(textOf(root['session']), 'session');
  const year = textOf(root['congress_year']);
  const holder = isNode(root['votes']) ? root['votes'] : {};
  const byNumber = new Map<number, VoteMenuEntry>();
  for (const vote of (holder['vote'] as unknown[] | undefined) ?? []) {
    if (!isNode(vote)) {
      throw new VoteMenuParseError('a vote without its elements');
    }
    const number = positive(textOf(vote['vote_number']), 'vote_number');
    if (!byNumber.has(number)) {
      byNumber.set(number, { number, date: menuDate(textOf(vote['vote_date']), year) });
    }
  }
  return {
    congress,
    session,
    votes: [...byNumber.values()].sort((a, b) => a.number - b.number),
  };
}

export type VoteMenuFetch =
  | { readonly kind: 'ok'; readonly menu: VoteMenu }
  | { readonly kind: 'refused'; readonly status: number | null }
  | { readonly kind: 'unavailable'; readonly status: number | null };

/**
 * The session's list (class `adapter`). A 403, a challenge, a blocked host or an HTML body in
 * place of the XML is `refused` (12b 1.7 rule 2: the caller leaves the Senate to Voteview for the
 * run); any other failure, a body that does not parse, or a list for another session is
 * `unavailable`.
 */
export async function readVoteMenu(
  ctx: RunContext,
  congress: number,
  session: number,
): Promise<VoteMenuFetch> {
  const result = await ctx.fetcher.fetch({
    url: voteMenuUrl(congress, session),
    class: 'adapter',
    maxBytes: MENU_MAX_BYTES,
  });
  if (result.kind === 'challenge') {
    return { kind: 'refused', status: result.status };
  }
  if (result.kind === 'error' && result.status === 403) {
    return { kind: 'refused', status: 403 };
  }
  if (result.kind === 'disallowed' && result.reason === 'blocked_host') {
    return { kind: 'refused', status: null };
  }
  if (result.kind !== 'ok') {
    return { kind: 'unavailable', status: result.kind === 'error' ? result.status : null };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  const body = bytes === null ? '' : Buffer.from(bytes).toString('utf8');
  if (!looksLikeXml(body)) {
    if (isSenateListNotAvailableHtml(body)) {
      return { kind: 'ok', menu: { congress, session, votes: [] } };
    }
    return { kind: 'refused', status: result.status };
  }
  let menu: VoteMenu;
  try {
    menu = parseVoteMenu(body);
  } catch (error) {
    if (!(error instanceof VoteMenuParseError)) throw error;
    return { kind: 'unavailable', status: result.status };
  }
  if (menu.congress !== congress || menu.session !== session) {
    return { kind: 'unavailable', status: result.status };
  }
  return { kind: 'ok', menu };
}
