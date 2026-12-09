// PIPE-dispute-loop step 3 for a `member_vote`: the member's recorded option on the page the
// reporter cites. A House Clerk roll-call file and a Senate vote file are read with their readers
// and must be the roll call disputed; any other page must name the measure, and then only one line
// holding the member's last name and exactly one option word gives an option. Nothing about a
// member but the option is read.
import { parseRollCallKey } from '@citizenrun/shared/record';
import { ClerkParseError, parseClerkRollCall } from '../sources/house-clerk.ts';
import type { ClerkRollCall } from '../sources/house-clerk.ts';
import { SenateParseError, parseSenateRollCall } from '../sources/senate-lis.ts';
import type { SenateRollCall } from '../sources/senate-lis.ts';
import { pageNamesMeasure } from './identifiers.ts';
import type { MeasureRow, MemberVoteRow, RollCallRow } from './records-types.ts';

export type OfficialOption = {
  option: MemberVoteRow['option'] | null;
  via: 'clerk_xml' | 'senate_xml' | 'text' | null;
};

const NONE: OfficialOption = { option: null, via: null };
const CLERK_HOST = 'clerk.house.gov';
const SENATE_HOST = 'www.senate.gov';
const CLERK_PATH = /^\/evs\/\d{4}\/roll\d{1,5}\.xml$/i;
const SENATE_FILE = /\/vote_\d+_\d+_\d+\.(xml|htm)$/i;
const BIOGUIDE_PREFIX = 'bioguide:';

/** The option words of a journal or vote page, each a whole word or phrase. */
const OPTION_WORDS: readonly (readonly [RegExp, MemberVoteRow['option']])[] = [
  [/(?<![\p{L}\p{N}])not\s+voting(?![\p{L}\p{N}])/giu, 'not_voting'],
  [/(?<![\p{L}\p{N}])(yea|aye|yes)(?![\p{L}\p{N}])/giu, 'yes'],
  [/(?<![\p{L}\p{N}])(nay|no)(?![\p{L}\p{N}])/giu, 'no'],
  [/(?<![\p{L}\p{N}])present(?![\p{L}\p{N}])/giu, 'present'],
  [/(?<![\p{L}\p{N}])excused(?![\p{L}\p{N}])/giu, 'excused'],
  [/(?<![\p{L}\p{N}])absent(?![\p{L}\p{N}])/giu, 'absent'],
  [/(?<![\p{L}\p{N}])abstain(?![\p{L}\p{N}])/giu, 'abstain'],
];

function urlParts(url: string): { host: string; path: string } | null {
  try {
    const parsed = new URL(url);
    return { host: parsed.hostname.toLowerCase(), path: parsed.pathname };
  } catch {
    return null;
  }
}

/** The `.xml` twin of a Senate vote page (`vote_<c>_<s>_<n>.htm`), on the same host and path; null for any other URL. */
export function senateXmlTwin(url: string): string | null {
  const parts = urlParts(url);
  if (parts?.host !== SENATE_HOST || !/\.htm$/i.test(parts.path) || !SENATE_FILE.test(parts.path)) {
    return null;
  }
  const parsed = new URL(url);
  parsed.pathname = parsed.pathname.replace(/\.htm$/i, '.xml');
  parsed.hash = '';
  return parsed.toString();
}

function bioguideOf(personKey: string): string | null {
  return personKey.startsWith(BIOGUIDE_PREFIX) ? personKey.slice(BIOGUIDE_PREFIX.length) : null;
}

function fromClerk(body: Uint8Array, rollCall: RollCallRow, personKey: string): OfficialOption {
  const key = parseRollCallKey(rollCall.source_key);
  const bioguide = bioguideOf(personKey);
  if (key?.source !== 'congress' || key.chamber !== 'house' || bioguide === null) {
    return NONE;
  }
  let parsed: ClerkRollCall;
  try {
    parsed = parseClerkRollCall(Buffer.from(body).toString('utf8'));
  } catch (error) {
    if (error instanceof ClerkParseError) return NONE;
    throw error;
  }
  if (
    parsed.congress !== key.congress ||
    parsed.session !== key.session ||
    parsed.rollNumber !== key.number
  ) {
    return NONE;
  }
  const vote = parsed.votes.find((v) => v.bioguide === bioguide);
  return vote === undefined ? NONE : { option: vote.option, via: 'clerk_xml' };
}

function fromSenate(
  body: Uint8Array,
  rollCall: RollCallRow,
  personKey: string,
  bioguideByLis: ReadonlyMap<string, string>,
): OfficialOption {
  const key = parseRollCallKey(rollCall.source_key);
  const bioguide = bioguideOf(personKey);
  if (key?.source !== 'congress' || key.chamber !== 'senate' || bioguide === null) {
    return NONE;
  }
  let parsed: SenateRollCall;
  try {
    parsed = parseSenateRollCall(Buffer.from(body).toString('utf8'), bioguideByLis);
  } catch (error) {
    if (error instanceof SenateParseError) return NONE;
    throw error;
  }
  if (
    parsed.congress !== key.congress ||
    parsed.session !== key.session ||
    parsed.voteNumber !== key.number
  ) {
    return NONE;
  }
  const vote = parsed.votes.find((v) => v.bioguide === bioguide);
  return vote === undefined ? NONE : { option: vote.option, via: 'senate_xml' };
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The option words of one line: each match, in any order. */
function optionsIn(line: string): MemberVoteRow['option'][] {
  const found: MemberVoteRow['option'][] = [];
  let rest = line;
  for (const [pattern, option] of OPTION_WORDS) {
    found.push(...Array.from(rest.matchAll(pattern), () => option));
    // "not voting" is one option; its words are not read again.
    rest = rest.replace(pattern, ' ');
  }
  return found;
}

function fromText(text: string, measure: MeasureRow, lastName: string | null): OfficialOption {
  if (lastName === null || lastName.trim() === '' || !pageNamesMeasure(text, measure)) {
    return NONE;
  }
  const name = new RegExp(
    `(?<![\\p{L}\\p{N}])${escape(lastName.trim().normalize('NFC'))}(?![\\p{L}\\p{N}])`,
    'iu',
  );
  const candidates = text
    .normalize('NFC')
    .split(/\r?\n|\f/)
    .filter((line) => name.test(line));
  if (candidates.length !== 1) {
    return NONE;
  }
  const options = optionsIn((candidates[0] ?? '').replace(name, ' '));
  return options.length === 1 && options[0] !== undefined
    ? { option: options[0], via: 'text' }
    : NONE;
}

/**
 * The member's option on the cited page: a House Clerk roll-call file (by `name-id`), a Senate vote
 * file (by `lis_member_id` through `bioguideByLis`), or any other page by its text. A file for
 * another roll call, a member not on it, or a page that does not name the measure gives none.
 */
export function readOfficialOption(
  page: { url: string; contentType: string | null; body: Uint8Array; text: string },
  rollCall: RollCallRow,
  measure: MeasureRow,
  personKey: string,
  lastName: string | null,
  bioguideByLis: ReadonlyMap<string, string> = new Map(),
): OfficialOption {
  const parts = urlParts(page.url);
  if (parts === null) {
    return NONE;
  }
  if (parts.host === CLERK_HOST && CLERK_PATH.test(parts.path)) {
    return fromClerk(page.body, rollCall, personKey);
  }
  if (parts.host === SENATE_HOST && SENATE_FILE.test(parts.path) && /\.xml$/i.test(parts.path)) {
    return fromSenate(page.body, rollCall, personKey, bioguideByLis);
  }
  return fromText(page.text, measure, lastName);
}
