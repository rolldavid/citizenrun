// The pure half of PIPE-records-openstates: a state's decoded dump rows to roll calls, member
// votes, party tallies, service dates, measures, version dates, sponsors and source links. No
// clock, environment or network here; the stage passes `checkedAt`.
import { mississippiBillSourceUrl, newMexicoBillSourceUrl } from './openstates-history.ts';
import { marylandBillSourceUrl } from './openstates-maryland.ts';
import { oklahomaBillSourceUrl } from './openstates-oklahoma.ts';
import { vermontBillSourceUrl } from './openstates-vermont.ts';
import { createHash } from 'node:crypto';
import { SafeUrlSchema } from '@citizenrun/shared';
import {
  measureSponsorKey,
  memberVoteKey,
  openStatesMeasureKey,
  parseMeasureKey,
  parseRollCallKey,
} from '@citizenrun/shared/record';
import type { z } from 'zod';
import { normaliseParty } from '../lib/party.ts';
import type { PartyAliases } from '../lib/party.ts';
import { parsePgTextArray } from '../sources/openstates-dump/tables.ts';
import type {
  PartyTallySchema,
  RecordsMemberServiceRow,
  RecordsMemberVoteRowSchema,
  RecordsSponsorRowSchema,
} from './rows.ts';
import type { DatedVersion, IngestRollCall } from './types.ts';

type MemberVoteRow = z.infer<typeof RecordsMemberVoteRowSchema>;
type SponsorRow = z.infer<typeof RecordsSponsorRowSchema>;
type PartyTally = z.infer<typeof PartyTallySchema>;
type VoteOption = MemberVoteRow['option'];

// --- Decoded rows the extraction keeps per state ---

export type RawVote = {
  readonly option: string;
  readonly voterId: string | null;
  /** No voter id and a voter name that is an option word (PC12B-37). */
  readonly artefact: boolean;
};

export type RawEvent = {
  readonly id: string;
  readonly orgId: string;
  readonly bodyKey: string;
  readonly sessionId: string;
  readonly motionText: string | null;
  readonly motionClassification: string | null;
  /** The resolved vote date (`YYYY-MM-DD`), converted to local capital date for UTC-emitting states. */
  readonly voteDate: string;
  /** Full `start_date` from the dump when available, used for same-day chronological tie-breaking. */
  readonly startDateRaw?: string | null;
  /** Open States `identifier` column when present in the dump. */
  readonly identifier?: string | null;
  /** Open States `dedupe_key` column when present in the dump. */
  readonly dedupeKey?: string | null;
  readonly result: string | null;
  readonly billId: string | null;
  /** `opencivicdata_votecount`: option to value, summed. */
  readonly counts: Map<string, number>;
  readonly votes: RawVote[];
  /** `opencivicdata_votesource` URLs in table order. */
  readonly sources: string[];
};

export type RawBill = {
  readonly id: string;
  readonly identifier: string | null;
  readonly title: string | null;
  readonly classification: string | null;
  readonly subject: string | null;
  readonly sessionId: string | null;
  readonly fromOrgId: string | null;
  readonly latestActionDescription?: string | null;
  readonly latestActionDate?: string | null;
  readonly latestPassageDate?: string | null;
  readonly abstracts: { readonly id: string; readonly text: string }[];
  readonly versions: { readonly date: string | null; readonly note: string | null }[];
  readonly sponsors: { readonly primary: boolean; readonly personId: string | null }[];
  readonly sources: string[];
};

export type RawMembership = {
  readonly orgId: string;
  readonly start: string | null;
  readonly end: string | null;
};

/** Counts a builder adds to a state's report. */
export type Counts = Record<string, number>;

export function bump(counts: Counts, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

// --- Small readers ---

/** Option words that, as a `voter_name` with no `voter_id`, mark a parser artefact (PC12B-37). */
export const ARTEFACT_VOTER_NAMES: ReadonlySet<string> = new Set([
  'present',
  'absent',
  'excused',
  'not voting',
  'yes',
  'no',
  'aye',
  'nay',
  'abstain',
]);

/** A member-vote row with no `voter_id` whose trimmed name is an option word, ignoring case. */
export function isArtefactRow(voterId: string | null, voterName: string | null): boolean {
  return voterId === null && ARTEFACT_VOTER_NAMES.has((voterName ?? '').trim().toLowerCase());
}

const OPTIONS: Readonly<Record<string, VoteOption>> = {
  yes: 'yes',
  no: 'no',
  present: 'present',
  abstain: 'abstain',
  absent: 'absent',
  excused: 'excused',
  'not voting': 'not_voting',
};

/** An Open States option as a member-vote option: `not voting` and every other to `not_voting`. */
export function memberOption(option: string): VoteOption {
  return OPTIONS[option] ?? 'not_voting';
}

const FULL_DATE = /^(\d{4})-(\d{2})-(\d{2})/;
const YEAR = /^(\d{4})$/;
const YEAR_MONTH = /^(\d{4})-(\d{2})$/;

function validDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A full `YYYY-MM-DD` date at the start of `value`, else null. */
export function fullDate(value: string | null): string | null {
  const match = value === null ? null : FULL_DATE.exec(value);
  if (match === null) return null;
  const date = match[0];
  return validDay(Number(match[1]), Number(match[2]), Number(match[3])) ? date : null;
}

/**
 * State-capital IANA time zones for the 10 states where Open States emits UTC (`+00:00` / `Z`)
 * roll-call timestamps. Other states (such as IA, whose `05:00+00:00` timestamps already carry the
 * intended calendar date, and states carrying local offsets) are left untouched.
 */
export const UTC_ROLL_CALL_TIMEZONES: Readonly<Record<string, string>> = {
  OH: 'America/New_York',
  RI: 'America/New_York',
  PA: 'America/New_York',
  WY: 'America/Denver',
  MT: 'America/Denver',
  ND: 'America/Chicago',
  OR: 'America/Los_Angeles',
  CA: 'America/Los_Angeles',
  UT: 'America/Denver',
  AR: 'America/Chicago',
};

const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|\+00:00)$/;
const localDateFormatters = new Map<string, Intl.DateTimeFormat>();

function formatDateInTimeZone(ms: number, timeZone: string): string {
  let formatter = localDateFormatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    localDateFormatters.set(timeZone, formatter);
  }
  return formatter.format(new Date(ms));
}

/**
 * Resolve a roll call's `YYYY-MM-DD` vote date from `start_date`. Converts full UTC timestamps
 * (`T\d{2}:\d{2}...+00:00` or `...Z`) to the state capital's local calendar date only for states in
 * `UTC_ROLL_CALL_TIMEZONES`. Bare dates, non-UTC local offsets, and all other states keep their
 * leading calendar date unchanged.
 */
export function resolveRollCallVoteDate(
  state: string,
  startDateRaw: string | null,
): { readonly date: string | null; readonly shifted: boolean } {
  const trimmed = (startDateRaw ?? '').trim();
  const rawDate = fullDate(trimmed.slice(0, 10));
  if (rawDate === null) return { date: null, shifted: false };
  const timeZone = UTC_ROLL_CALL_TIMEZONES[state];
  if (timeZone === undefined || !UTC_TIMESTAMP.test(trimmed)) {
    return { date: rawDate, shifted: false };
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return { date: rawDate, shifted: false };
  const localDate = fullDate(formatDateInTimeZone(ms, timeZone));
  if (localDate === null) return { date: rawDate, shifted: false };
  return { date: localDate, shifted: localDate !== rawDate };
}

/** A membership start: `YYYY` reads as its first day, `YYYY-MM` as the month's; empty is null. */
export function startDay(value: string | null): string | null {
  const text = (value ?? '').trim();
  const year = YEAR.exec(text);
  if (year !== null) return `${text}-01-01`;
  const month = YEAR_MONTH.exec(text);
  if (month !== null) {
    return Number(month[2]) >= 1 && Number(month[2]) <= 12 ? `${text}-01` : null;
  }
  return fullDate(text);
}

/** A membership end: `YYYY` reads as its last day, `YYYY-MM` as the month's; empty is null. */
export function endDay(value: string | null): string | null {
  const text = (value ?? '').trim();
  const year = YEAR.exec(text);
  if (year !== null) return `${text}-12-31`;
  const month = YEAR_MONTH.exec(text);
  if (month !== null) {
    const m = Number(month[2]);
    if (m < 1 || m > 12) return null;
    return `${text}-${String(lastDayOfMonth(Number(month[1]), m)).padStart(2, '0')}`;
  }
  return fullDate(text);
}

/** True when a membership's dates contain `day`; an empty date is open. */
export function membershipContains(m: RawMembership, day: string): boolean {
  const empty = (value: string | null) => value === null || value.trim() === '';
  const start = startDay(m.start);
  const end = endDay(m.end);
  if (!empty(m.start) && start === null) return false;
  if (!empty(m.end) && end === null) return false;
  return (start === null || start <= day) && (end === null || day <= end);
}

/** Control characters to spaces, trimmed, NFC. */
export function cleanText(value: string): string {
  let out = '';
  for (const char of value.normalize('NFC')) {
    const code = char.codePointAt(0) ?? 0;
    out += code <= 0x1f || code === 0x7f ? ' ' : char;
  }
  return out.trim();
}

/** The first `max` code points of `value`. */
export function cutChars(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join('');
}

/** Length in code points. */
export function codePoints(value: string): number {
  return Array.from(value).length;
}

/** A PostgreSQL text array's elements with NULL and empty elements left out; `\N` gives []. */
export function arrayElements(value: string | null): string[] {
  if (value === null) return [];
  try {
    return parsePgTextArray(value).filter((element) => element !== '');
  } catch {
    return [];
  }
}

/** `bill`, `resolution`, `joint resolution` and `concurrent resolution`; anything else `other`. */
export function measureTypeOf(
  classification: string | null,
): NonNullable<IngestRollCall['measure_type']> {
  const first = arrayElements(classification)[0] ?? '';
  switch (first) {
    case 'bill':
      return 'bill';
    case 'resolution':
      return 'resolution';
    case 'joint resolution':
      return 'joint_resolution';
    case 'concurrent resolution':
      return 'concurrent_resolution';
    default:
      return 'other';
  }
}

function isSafe(url: string): boolean {
  return SafeUrlSchema.safeParse(url).success;
}

/** The https form of an `http` URL. */
function upgrade(url: string): string | null {
  return /^http:\/\//i.test(url) ? `https://${url.slice('http://'.length)}` : null;
}

/**
 * A vote event's link: its first https source in table order, else the https form of its first
 * `http` source (`upgraded`); null when it has neither.
 */
export function voteSourceUrl(urls: readonly string[]): { url: string; upgraded: boolean } | null {
  const https = urls.find((url) => /^https:\/\//i.test(url) && isSafe(url));
  if (https !== undefined) return { url: https, upgraded: false };
  for (const url of urls) {
    const upgraded = upgrade(url);
    if (upgraded !== null) {
      return isSafe(upgraded) ? { url: upgraded, upgraded: true } : null;
    }
  }
  return null;
}

/** A host pattern of `official_hosts`: a host name, or `*.<domain>` for its subdomains. */
export function hostMatches(host: string, patterns: readonly string[]): boolean {
  const name = host.toLowerCase();
  return patterns.some((pattern) => {
    const p = pattern.toLowerCase();
    return p.startsWith('*.') ? name.endsWith(p.slice(1)) : name === p;
  });
}

/**
 * A measure's `source_url` (PIPE-records-openstates): the bill's first https source in
 * table order whose host is one of `officialHosts`, else its first https source; null when none.
 */
export function billSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
): string | null {
  const https = urls.filter((url) => /^https:\/\//i.test(url) && isSafe(url));
  return https.find((url) => hostMatches(new URL(url).hostname, officialHosts)) ?? https[0] ?? null;
}

type MeasureIdentity = { state: string; session: string | undefined; identifier: string };

const IA_LEGISLATURE = 'www.legis.iowa.gov';

/** Computes Iowa's General Assembly number from a regular odd-even biennium (`2023-2024` -> `90`, `2027-2028` -> `92`). */
function iowaAssembly(session: string | undefined): string | null {
  const match = /^(20\d[13579])-(20\d{2})$/.exec(session ?? '');
  if (!match?.[1] || !match[2]) return null;
  const first = Number(match[1]);
  const second = Number(match[2]);
  if (first < 2023 || second !== first + 1) return null;
  return String((first - 1843) / 2);
}

/**
 * Iowa's bill history links in the dump contain one raw space in billName.
 * Encode only that space, only on the supplied HTTPS link for this bill and
 * General Assembly. Never construct a source when the dump omitted it.
 */
export function iowaBillSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
  bill: MeasureIdentity,
): string | null {
  if (bill.state !== 'IA' || !officialHosts.includes(IA_LEGISLATURE)) return null;
  const ga = iowaAssembly(bill.session);
  if (!ga || !/^[HS](?:F|R|JR|CR) [1-9][0-9]{0,3}$/.test(bill.identifier)) return null;
  const raw = urls.find(
    (url) =>
      url ===
      `https://${IA_LEGISLATURE}/legislation/billTracking/billHistory?billName=${bill.identifier}&ga=${ga}`,
  );
  if (raw === undefined) return null;
  const encoded = raw.replace(' ', '%20');
  return isSafe(encoded) ? encoded : null;
}

const BILL_SOURCE_REPAIRS = new Map([
  ['MD', marylandBillSourceUrl],
  ['MS', mississippiBillSourceUrl],
  ['NM', newMexicoBillSourceUrl],
  ['OK', oklahomaBillSourceUrl],
  ['VT', vermontBillSourceUrl],
]);

const CA_LEGISLATURE = 'leginfo.legislature.ca.gov';
const CA_BILL_PAGE =
  /^https?:\/\/leginfo\.legislature\.ca\.gov\/faces\/billNavClient\.xhtml(?:[?#]|$)/i;

/**
 * Prefer existing valid sources. Iowa's exact raw-space case is handled above.
 * California's regular-session AB and SB pages have the same bill_id over HTTPS
 * (e.g. 202320240AB37 and 202520260SB237). Only change the scheme of a supplied
 * source matching the session and bill exactly. Keep the original dump rows intact.
 */
export function measureSourceUrl(
  urls: readonly string[],
  officialHosts: readonly string[],
  bill: MeasureIdentity,
  counts: Counts,
): string | null {
  // URL parsing can silently remove a tab or newline. In Iowa, send any raw
  // whitespace through the exact source check instead.
  const existing = billSourceUrl(
    bill.state === 'IA' ? urls.filter((url) => !/\s/u.test(url)) : urls,
    officialHosts,
  );
  if (existing !== null) return existing;
  if (bill.state === 'IA') {
    const encoded = iowaBillSourceUrl(urls, officialHosts, bill);
    if (encoded !== null) bump(counts, 'bill_source_url_encoded');
    return encoded;
  }
  const repair = BILL_SOURCE_REPAIRS.get(bill.state);
  if (repair) {
    const secure = repair(urls, officialHosts, bill);
    if (secure !== null) bump(counts, 'bill_source_url_upgraded');
    return secure;
  }
  if (bill.state !== 'CA' || !officialHosts.includes(CA_LEGISLATURE)) return null;
  const session = bill.session;
  if (session === undefined || !/^20[0-9][13579]20[0-9]{2}$/.test(session)) return null;
  if (Number(session.slice(0, 4)) + 1 !== Number(session.slice(4))) return null;
  // Regular bienniums from 2025-26 onward also publish these resolutions and amendments.
  // This checks the source identity only. Classification stays with the original record.
  const otherMeasure =
    Number(session.slice(0, 4)) >= 2025 &&
    /^(ACR|SCR|AJR|SJR|ACA|SCA|HR|SR) [1-9][0-9]{0,3}$/.test(bill.identifier);
  if (!otherMeasure && !/^(AB|SB) [1-9][0-9]{0,3}$/.test(bill.identifier)) return null;
  const id = session + '0' + bill.identifier.replace(' ', '');
  const raw = urls.find(
    (url) => url === `http://${CA_LEGISLATURE}/faces/billNavClient.xhtml?bill_id=${id}`,
  );
  if (raw === undefined || urls.some((url) => CA_BILL_PAGE.test(url) && url !== raw)) return null;
  const upgraded = upgrade(raw);
  if (upgraded === null || !isSafe(upgraded)) return null;
  bump(counts, 'bill_source_url_upgraded');
  return upgraded;
}

/** The host of a link, lower case. */
export function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

// --- Version dates (PIPE-records-openstates) ---

const VERSIONS_KEPT = 100;
const NOTE_MAX = 200;

/**
 * A bill's `opencivicdata_billversion` rows as dated versions: a full `YYYY-MM-DD` date (the
 * column's first 10 characters) or the row is left out and counted `undated`; the note trimmed,
 * NFC and cut to 200 characters, null when empty, never classified here. Sorted by date, then note
 * (null first, then code-point order), then input order; past 100 the latest 100 are kept and the
 * rest counted `cut`.
 */
export function datedVersions(
  rows: readonly { readonly date: string | null; readonly note: string | null }[],
): { readonly versions: DatedVersion[]; readonly undated: number; readonly cut: number } {
  const dated: { date: string; note: string | null; at: number }[] = [];
  let undated = 0;
  rows.forEach((row, at) => {
    const date = fullDate((row.date ?? '').slice(0, 10));
    if (date === null || (row.date ?? '').slice(0, 10) !== date) {
      undated += 1;
      return;
    }
    const trimmed = (row.note ?? '').trim().normalize('NFC');
    const note = trimmed === '' ? null : cutChars(trimmed, NOTE_MAX);
    dated.push({ date, note, at });
  });
  dated.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.note !== b.note) {
      if (a.note === null) return -1;
      if (b.note === null) return 1;
      return codePointCompare(a.note, b.note);
    }
    return a.at - b.at;
  });
  const cut = Math.max(0, dated.length - VERSIONS_KEPT);
  return {
    versions: dated.slice(cut).map(({ date, note }) => ({ date, note })),
    undated,
    cut,
  };
}

function codePointCompare(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const p = x[i]?.codePointAt(0) ?? 0;
    const q = y[i]?.codePointAt(0) ?? 0;
    if (p !== q) return p - q;
  }
  return x.length - y.length;
}

// --- Roll calls, member votes, party tallies ---

const QUESTION_MAX = 300;
const MOTION_MAX = 1000;
const TITLE_MAX = 2000;
const RESULT_MAX = 200;

export type PartyLookup = {
  /** Party organization id to its name. */
  readonly partyOrgs: ReadonlyMap<string, string>;
  /** Person id to the memberships the dump holds for them (party and chamber). */
  readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
  readonly parties: PartyAliases;
};

/** The person's party key at `day`: the one party all their containing party memberships name. */
export function partyAt(lookup: PartyLookup, personId: string, day: string): string | null {
  const found = new Set<string>();
  for (const m of lookup.memberships.get(personId) ?? []) {
    const name = lookup.partyOrgs.get(m.orgId);
    if (name === undefined || !membershipContains(m, day)) continue;
    const key = normaliseParty(name, lookup.parties);
    if (key !== null) found.add(key);
  }
  return found.size === 1 ? ([...found][0] ?? null) : null;
}

/**
 * Resolve each linked member once per event. A disagreement withholds the member for the
 * whole event, even if a later row repeats the first choice. Unlinked rows have no such key.
 */
export function resolveMemberVotes(votes: readonly RawVote[]) {
  const linked = new Map<string, VoteOption>();
  const disputed = new Set<string>();
  const fallback = { yes: 0, no: 0, present: 0, notVoting: 0 };
  const count = (option: VoteOption) => {
    if (option === 'yes' || option === 'no') fallback[option] += 1;
    else if (option === 'present' || option === 'abstain') fallback.present += 1;
    else fallback.notVoting += 1;
  };
  let artefacts = 0;
  let unlinked = 0;
  let duplicates = 0;
  for (const { voterId, artefact, option } of votes) {
    if (artefact) {
      artefacts += 1;
      continue;
    }
    const choice = memberOption(option);
    if (voterId === null) {
      unlinked += 1;
      count(choice);
      continue;
    }
    const previous = linked.get(voterId);
    if (previous === undefined && !disputed.has(voterId)) {
      linked.set(voterId, choice);
      continue;
    }
    duplicates += 1;
    if (previous !== undefined && previous !== choice) {
      linked.delete(voterId);
      disputed.add(voterId);
    }
  }
  for (const option of linked.values()) count(option);
  return { linked, unlinked, artefacts, duplicates, conflicts: disputed.size, fallback };
}

export type BuiltRollCall = {
  readonly rollCall: IngestRollCall;
  readonly memberVotes: readonly MemberVoteRow[];
};

function bodyByteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const RI_VOTE_REPORT_ID = /\/[HS]Votes\/votereport\.asp\?id=(\d+)/i;
const VT_ROLL_CALL_ID = /\/loadBillRollCallDetails\/\d{4}\/(\d+)/i;
const PA_ROLL_CALL_ID = /(?:^RC#|[?&]rcNum=)(\d+)/i;
const WHOLE_NUMBER = /^(\d{1,12})$/;
const ISO_TIME_WITH_CLOCK =
  /^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Deterministic roll-call ordering key for `decideRollCalls` (DL-S21-C3):
 * 1. Explicit monotonic source sequence number (RI votereport.asp id, VT loadBillRollCallDetails,
 *    PA RC#/rcNum, or pure numeric dedupe_key/identifier such as NE) so `compareRollNumbers`
 *    compares them numerically.
 * 2. Normalized UTC instant when `start_date` carries an explicit clock (OR, WY, PA, etc.) so
 *    an evening UTC vote that crossed midnight UTC sorts after an afternoon vote on the same
 *    local calendar day.
 * 3. Fallback to the vote event id's last 12 characters.
 */
export function extractRollNumber(
  event: Pick<RawEvent, 'id' | 'startDateRaw' | 'identifier' | 'dedupeKey' | 'sources'>,
): string {
  const candidates = [event.identifier ?? '', event.dedupeKey ?? '', ...event.sources].filter(
    (value) => value !== '',
  );
  for (const text of candidates) {
    const ri = RI_VOTE_REPORT_ID.exec(text);
    if (ri?.[1] !== undefined) return ri[1];
    const vt = VT_ROLL_CALL_ID.exec(text);
    if (vt?.[1] !== undefined) return vt[1];
    const pa = PA_ROLL_CALL_ID.exec(text);
    if (pa?.[1] !== undefined) return pa[1];
  }
  const numericKey = (event.dedupeKey ?? '').trim();
  if (WHOLE_NUMBER.test(numericKey)) return numericKey;
  const numericId = (event.identifier ?? '').trim();
  if (WHOLE_NUMBER.test(numericId)) return numericId;

  const rawDate = (event.startDateRaw ?? '').trim();
  if (rawDate !== '' && ISO_TIME_WITH_CLOCK.test(rawDate)) {
    const ms = Date.parse(rawDate);
    if (Number.isFinite(ms)) {
      const iso = new Date(ms).toISOString();
      return `${iso.slice(0, 19)}Z|${event.id.slice(-8)}`;
    }
  }
  return event.id.slice(-12);
}

const ACTION_TEXT_BODIES: ReadonlySet<string> = new Set([
  'or-house',
  'or-senate',
  'wy-house',
  'wy-senate',
  'ne-legislature',
]);

const EXPLICIT_FAIL_TEXT =
  /\b(?:bill failed|failed to (?:pass|adopt|advance|concur|override)|do pass failed|failed introduction|refused to concur|motion failed|did not pass|not adopted|indefinitely postponed|failed\b\s*[:\d])/i;
const EXPLICIT_PASS_TEXT =
  /\b(?:passed on final reading|3rd reading:\s*passed|bill passed|adopted|advanced to|readvanced to|concurred in|concur:\s*passed)\b/i;

/**
 * Resolve `passed` for chambers where Open States dump `result` disagrees with the chamber's own
 * action text (DL-S21-C4: OR, WY, NE). Explicit unambiguous action text wins over a disagreeing
 * dump flag; conflicting pass/fail wording yields null rather than guessing.
 */
export function resolveRollCallPassed(
  bodyKey: string,
  motion: string,
  dumpResult: string,
): { readonly passed: boolean | null; readonly corrected: boolean } {
  const dumpPassed = dumpResult === 'pass' ? true : dumpResult === 'fail' ? false : null;
  if (!ACTION_TEXT_BODIES.has(bodyKey)) {
    return { passed: dumpPassed, corrected: false };
  }
  const hasFail = EXPLICIT_FAIL_TEXT.test(motion);
  const hasPass = !hasFail && EXPLICIT_PASS_TEXT.test(motion);
  if (hasFail && EXPLICIT_PASS_TEXT.test(motion)) {
    // Both fail and pass markers appear (e.g. "failed to adopt ... and repass bill"):
    // "failed to adopt" is explicitly negated; confirm whether a standalone pass also exists.
    const stripped = motion.replace(/\bfailed to (?:pass|adopt|advance|concur|override)\b/gi, '');
    if (EXPLICIT_PASS_TEXT.test(stripped)) {
      return { passed: null, corrected: dumpPassed !== null };
    }
    return { passed: false, corrected: dumpPassed !== false };
  }
  if (hasFail) {
    return { passed: false, corrected: dumpPassed !== false };
  }
  if (hasPass) {
    return { passed: true, corrected: dumpPassed !== true };
  }
  return { passed: dumpPassed, corrected: false };
}

/**
 * One vote event as a roll call and its linked member votes, or null when it is
 * skipped (counted). Rows without a `voter_id` are never written and no voter name is kept.
 */
export function buildRollCall(
  event: RawEvent,
  ctx: {
    readonly sessionIdentifier: string;
    readonly bill: RawBill | null;
    readonly lookup: PartyLookup;
    readonly checkedAt: string;
  },
  counts: Counts,
): BuiltRollCall | null {
  const sourceKey = `openstates:${event.id}`;
  if (parseRollCallKey(sourceKey) === null) {
    bump(counts, 'vote_events_bad_id');
    return null;
  }
  const link = voteSourceUrl(event.sources);
  if (link === null) {
    bump(counts, 'vote_events_no_source');
    return null;
  }
  const motion = cleanText(event.motionText ?? '');
  if (motion === '') {
    bump(counts, 'vote_events_no_motion');
    return null;
  }
  const result = cleanText(event.result ?? '');
  if (result === '') {
    bump(counts, 'vote_events_no_result');
    return null;
  }
  if (link.upgraded) bump(counts, 'source_url_upgraded');

  const { linked, unlinked, artefacts, duplicates, conflicts, fallback } = resolveMemberVotes(
    event.votes,
  );
  if (duplicates) bump(counts, 'duplicate_member_rows', duplicates);
  if (conflicts) bump(counts, 'conflicting_member_votes', conflicts);
  bump(counts, 'member_rows', event.votes.length);
  bump(counts, 'linked_rows', event.votes.length - unlinked - artefacts);
  bump(counts, 'unlinked_rows', unlinked);
  bump(counts, 'artefact_rows', artefacts);

  // Counts: votecount, else the member rows that are not artefacts.
  let yes: number;
  let no: number;
  let present: number | null;
  let notVoting: number | null;
  const c = event.counts;
  const statedYes = c.get('yes') ?? null;
  const statedNo = c.get('no') ?? null;
  if (c.has('yes') || c.has('no')) {
    const sum = (keys: readonly string[]): number | null =>
      keys.some((key) => c.has(key)) ? keys.reduce((s, key) => s + (c.get(key) ?? 0), 0) : null;
    yes = c.get('yes') ?? 0;
    no = c.get('no') ?? 0;
    present = sum(['present', 'abstain']);
    notVoting = sum(['absent', 'excused', 'not voting', 'other']);
  } else {
    bump(counts, 'counts_from_member_rows');
    ({ yes, no, present, notVoting } = fallback);
  }

  // Hold back any roll call where named votes disagree with the stated official tally:
  // - If named rows exceed the stated total (or raw yes/no rows exceed stated yes/no) AND any
  //   linked member has two conflicting vote choices (e.g. merged roll calls), hold back.
  // - Otherwise compare distinct linked voters only, so an unlinked name split across two rows
  //   does not hold back a valid call while states that record absent linked members as `no`
  //   stay held. Fewer named votes than stated is allowed, and omitted stated counts are skipped.
  let linkedYes = 0;
  let linkedNo = 0;
  for (const option of linked.values()) {
    if (option === 'yes') linkedYes += 1;
    else if (option === 'no') linkedNo += 1;
  }
  let rawYes = 0;
  let rawNo = 0;
  for (const { artefact, option } of event.votes) {
    if (artefact) continue;
    const choice = memberOption(option);
    if (choice === 'yes') rawYes += 1;
    else if (choice === 'no') rawNo += 1;
  }
  const namedRows = event.votes.length - artefacts;
  const statedTotal = yes + no + (present ?? 0) + (notVoting ?? 0);
  const rowsExceedStated =
    (statedYes !== null && rawYes > statedYes) ||
    (statedNo !== null && rawNo > statedNo) ||
    (statedYes !== null && statedNo !== null && namedRows > statedTotal);
  const linkedExceedsStated =
    (statedYes !== null && linkedYes > statedYes) || (statedNo !== null && linkedNo > statedNo);
  const tallyOverflow = (rowsExceedStated && conflicts > 0) || linkedExceedsStated;
  if (tallyOverflow) {
    bump(counts, 'roll_calls_held_back_tally_overflow');
  }

  const tallyOnly = event.votes.length === 0;
  if (tallyOnly) bump(counts, 'roll_calls_tally_only');
  let partyTallies: PartyTally[] | null = null;
  if (linked.size > 0 && unlinked === 0 && conflicts === 0) {
    const byParty = new Map<string, PartyTally>();
    let known = true;
    for (const [voterId, option] of linked) {
      const party = partyAt(ctx.lookup, voterId, event.voteDate);
      if (party === null) {
        known = false;
        break;
      }
      const tally = byParty.get(party) ?? { party, yes: 0, no: 0, other: 0 };
      byParty.set(party, {
        party,
        yes: tally.yes + (option === 'yes' ? 1 : 0),
        no: tally.no + (option === 'no' ? 1 : 0),
        other: tally.other + (option === 'yes' || option === 'no' ? 0 : 1),
      });
    }
    if (known) {
      partyTallies = [...byParty.values()].sort((a, b) => bodyByteOrder(a.party, b.party));
    }
  }
  if (partyTallies === null) bump(counts, 'no_party_tallies');

  const bill = ctx.bill;
  const measureKey =
    event.billId !== null && parseMeasureKey(`openstates:${event.billId}`) !== null
      ? openStatesMeasureKey(event.billId)
      : null;
  if (event.billId !== null && bill === null) bump(counts, 'vote_events_bill_missing');
  const title = bill === null ? '' : cleanText(bill.title ?? '');
  const resolved = resolveRollCallPassed(event.bodyKey, motion, result);
  if (resolved.corrected) bump(counts, 'roll_call_passed_from_action_text');
  const rollCall: IngestRollCall = {
    source_key: sourceKey,
    body_key: event.bodyKey,
    session: ctx.sessionIdentifier,
    roll_number: extractRollNumber(event),
    vote_date: event.voteDate,
    motion_text: cutChars(motion, MOTION_MAX),
    question: cutChars(motion, QUESTION_MAX),
    procedure: arrayElements(event.motionClassification),
    measure_key: measureKey,
    measure_type: measureKey === null || bill === null ? null : measureTypeOf(bill.classification),
    measure_title: measureKey === null || title === '' ? null : cutChars(title, TITLE_MAX),
    yes_count: yes,
    no_count: no,
    present_count: present,
    not_voting_count: notVoting,
    party_tallies: partyTallies,
    tally_only: tallyOnly,
    result: cutChars(result, RESULT_MAX),
    passed: resolved.passed,
    source_url: link.url,
    cross_check: 'openstates',
    checked_at: ctx.checkedAt,
    ...(tallyOverflow ? { held_back: true, held_back_reason: 'tally_mismatch' as const } : {}),
  };
  const memberVotes: MemberVoteRow[] = [...linked].map(([voterId, option]) => {
    const personKey = `openstates:${voterId}`;
    return {
      source_key: memberVoteKey({ rollCallKey: sourceKey, personKey }),
      roll_call_key: sourceKey,
      person_key: personKey,
      option,
    };
  });
  return { rollCall, memberVotes };
}

// --- Service dates (PC12B-39) ---

/**
 * Each linked member's service in a body: the chamber memberships' dates when the dump has a
 * readable start (`chamber_membership`; an empty end is open), else the first and last linked
 * roll call (`linked_roll_calls`).
 */
export function serviceRows(
  bodyKey: string,
  chamberOrgs: ReadonlySet<string>,
  linkedDays: ReadonlyMap<string, readonly string[]>,
  memberships: ReadonlyMap<string, readonly RawMembership[]>,
): RecordsMemberServiceRow[] {
  const rows: RecordsMemberServiceRow[] = [];
  for (const [personId, days] of [...linkedDays].sort((a, b) => bodyByteOrder(a[0], b[0]))) {
    const personKey = `openstates:${personId}`;
    const chamber = (memberships.get(personId) ?? []).filter(
      (m) => chamberOrgs.has(m.orgId) && startDay(m.start) !== null,
    );
    if (chamber.length > 0) {
      const first = chamber.map((m) => startDay(m.start) ?? '').sort()[0] ?? '';
      const open = chamber.some((m) => (m.end ?? '').trim() === '');
      const ends = chamber
        .map((m) => endDay(m.end))
        .filter((d): d is string => d !== null)
        .sort();
      rows.push({
        body_key: bodyKey,
        person_key: personKey,
        first_day: first,
        last_day: open ? null : (ends.at(-1) ?? null),
        basis: 'chamber_membership',
      });
      continue;
    }
    const sorted = [...days].sort();
    rows.push({
      body_key: bodyKey,
      person_key: personKey,
      first_day: sorted[0] ?? '',
      last_day: sorted.at(-1) ?? null,
      basis: 'linked_roll_calls',
    });
  }
  return rows;
}

// --- Sponsors ---

/** Rows with a `person_id` as sponsor rows (`primary` or `co`); the rest counted `sponsors_unlinked`. */
export function sponsorRows(
  measureKey: string,
  sponsors: RawBill['sponsors'],
  counts: Counts,
): SponsorRow[] {
  const byPerson = new Map<string, SponsorRow>();
  for (const sponsor of sponsors) {
    if (sponsor.personId === null || sponsor.personId === '') {
      bump(counts, 'sponsors_unlinked');
      continue;
    }
    const personKey = `openstates:${sponsor.personId}`;
    const role = sponsor.primary ? 'primary' : 'co';
    const existing = byPerson.get(personKey);
    if (existing !== undefined && (existing.role === 'primary' || role === 'co')) continue;
    byPerson.set(personKey, {
      source_key: measureSponsorKey({ measureKey, personKey }),
      measure_key: measureKey,
      person_key: personKey,
      role,
    });
  }
  return [...byPerson.values()].sort((a, b) => bodyByteOrder(a.source_key, b.source_key));
}

/** The abstract with the lowest id among a bill's non-empty abstracts, NFC; null when none. */
export function billAbstract(abstracts: RawBill['abstracts']): string | null {
  const numeric = (id: string) => /^\d+$/.test(id);
  const sorted = abstracts
    .filter((a) => a.text.trim() !== '')
    .sort((a, b) =>
      numeric(a.id) && numeric(b.id) ? Number(a.id) - Number(b.id) : bodyByteOrder(a.id, b.id),
    );
  const first = sorted[0];
  return first === undefined ? null : first.text.normalize('NFC');
}

/** Lower-case hex SHA-256 of a text's UTF-8 bytes. */
export function sha256Of(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
