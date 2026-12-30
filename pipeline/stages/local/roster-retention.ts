// Shared roster retention helpers: failed or unreadable directory fetches preserve last-good
// rows with their original check timestamp instead of erasing sitting officeholders, and age
// alone never removes a verified person row before term-end or replacement evidence arrives.
// Also provides California statutory handover-date guards (Elections Code §§ 10507, 10554 first
// Friday in December for special districts; Education Code § 5017 second Friday in December for
// school and community college boards) and seat-by-seat county-list date guards.
import { namesShareKey, parseName, type BResult } from '@citizenrun/shared';
import { z } from 'zod';
import type { DirectoryHolder, StoredDirectories } from './state.ts';
import {
  LOCAL_TERM_END_HOLD_DAYS,
  evaluateLocalTermHold,
  normalizeTermEndIso,
} from '../derive/local-term-hold.ts';
import { parseTermDate } from './term-dates.ts';

export {
  LOCAL_TERM_END_HOLD_DAYS,
  evaluateLocalTermHold,
  normalizeTermEndIso,
  normalizeTermEndWritten,
  resolveBareYearTermEndIso,
} from '../derive/local-term-hold.ts';
export type { BareYearTermContext, LocalTermHoldResult } from '../derive/local-term-hold.ts';

const DAY_MS = 86_400_000;
const IsoDateSchema = z.iso.date();

/** Days without a fresh read before a carried row is considered unconfirmed (never removed). */
export const ROSTER_UNCONFIRMED_DAYS = 21;

/**
 * Maximum days past a printed term end that a freshly re-read live directory row may remain
 * marked (`termEndedOn`) while waiting for the publisher's next edition or a certified winner.
 */
export const LOCAL_LIVE_LIST_TERM_END_MAX_DAYS = 180;

/** Lookback days before a printed term end when checking whether a certified election chose a successor. */
const CERTIFIED_SUCCESSOR_LOOKBACK_DAYS = 270;

export type DirectoryTermHoldResult =
  | { readonly status: 'current' }
  | {
      readonly status: 'held';
      readonly termEndedOn: string;
      readonly extendedByLiveList?: true;
    }
  | { readonly status: 'expired' };

/**
 * Evaluates a local directory row's printed term end during placement:
 * - While in term: `current`.
 * - Within `holdDays` (default 60) past the printed end: `held` with `termEndedOn`.
 * - Past day 60 (up to `LOCAL_LIVE_LIST_TERM_END_MAX_DAYS`): if `holdDays > 0`, the row is not
 *   carried from a failed fetch, and it was read again within `ROSTER_UNCONFIRMED_DAYS` (21 days),
 *   keep the `termEndedOn` mark so sitting members are not dropped while the live list still
 *   prints them and no successor is known. Never clears the mark without a changed list or result.
 */
export function evaluateDirectoryTermHold(input: {
  readonly termEnd: string | null;
  readonly today: string;
  readonly readOn: string;
  readonly holdDays?: number | undefined;
  readonly carried?: boolean | undefined;
  readonly context?: Parameters<typeof evaluateLocalTermHold>[3];
}): DirectoryTermHoldResult {
  const holdDays = input.holdDays ?? LOCAL_TERM_END_HOLD_DAYS;
  const base = evaluateLocalTermHold(input.termEnd, input.today, holdDays, input.context);
  if (base.status !== 'expired') return base;
  if (holdDays <= 0 || input.carried === true || input.termEnd === null) {
    return base;
  }
  if (
    !isRosterReadKept(input.readOn, input.today) ||
    isRosterAgeUnconfirmed(input.readOn, input.today)
  ) {
    return base;
  }
  const endedOn = normalizeTermEndIso(input.termEnd, input.context);
  if (endedOn === null || endedOn >= input.today) {
    return base;
  }
  const elapsed =
    (Date.parse(`${input.today}T00:00:00.000Z`) - Date.parse(`${endedOn}T00:00:00.000Z`)) / DAY_MS;
  if (elapsed > LOCAL_LIVE_LIST_TERM_END_MAX_DAYS) {
    return base;
  }
  return { status: 'held', termEndedOn: endedOn, extendedByLiveList: true };
}

/**
 * True when certified election winners exist for the office in the election cycle governing
 * `termEndedOn` (on or before `today` and within 270 days before `termEndedOn`).
 */
export function hasCertifiedSuccessorForTermEnd(
  winners: readonly { readonly electionDate: string }[] | undefined,
  termEndedOn: string,
  today: string,
): boolean {
  if (winners === undefined || winners.length === 0) return false;
  const minElectionDate = addDaysIso(termEndedOn, -CERTIFIED_SUCCESSOR_LOOKBACK_DAYS);
  return winners.some(
    (winner) => winner.electionDate >= minElectionDate && winner.electionDate <= today,
  );
}

/** Census unit key for the City of Charleston, West Virginia. */
export const WV_CHARLESTON_UNIT_KEY = 'census:176983';

/** General election date for Charleston's 29 quadrennial municipal seats. */
export const WV_CHARLESTON_ELECTION_DATE = '2026-11-03';

/** Final day of the 2023–2027 Charleston municipal term (hands over Monday, January 4, 2027). */
export const WV_CHARLESTON_TERM_END = '2027-01-03';

/** Handover day on which Charleston's 29 municipal seats turn over without a post-term hold. */
export const WV_CHARLESTON_TERM_STOP = '2027-01-04';

/** Total directly elected municipal seats in Charleston, WV (mayor, treasurer, judge, 26 council). */
export const WV_CHARLESTON_SEAT_COUNT = 29;

/** Maximum lookback (days) before a term end date for a certified election result electing that term. */
const CERTIFIED_TERM_RESULT_LOOKBACK_DAYS = 120;
export type RosterTurnoverDecision =
  | {
      readonly status: 'current';
      readonly reason:
        | 'in_term'
        | 'dated_after_term_end'
        | 'observed_after_term_end'
        | 'confirmed_by_result'
        | 'refreshed_list'
        | 'new_since_baseline';
    }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

export type CertifiedWinnerEntry = {
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  readonly electionDate: string;
};

export type CertifiedWinnersByOffice = ReadonlyMap<string, readonly CertifiedWinnerEntry[]>;

export type CertifiedTermEndMatch = 'confirmed' | 'contradicted' | 'none';

const CERTIFIED_TERM_RESULT_KINDS: ReadonlySet<BResult['kind']> = new Set([
  'general',
  'general_runoff',
  'special',
]);

const normTurnoverNameToken = (value: string): string =>
  value
    .toLowerCase()
    .replaceAll('\u2019', "'")
    .replace(/[^a-z0-9]/gu, '')
    .trim();

/**
 * Indexes certified general, runoff, and special election winners by office slug so post-turnover
 * directory rows can recognize re-elected incumbents and clear their `termEndedOn` hold mark.
 */
export function indexCertifiedWinnersByOffice(
  results: readonly Pick<
    BResult,
    'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
  >[],
): CertifiedWinnersByOffice {
  const byOffice = new Map<string, CertifiedWinnerEntry[]>();
  for (const result of results) {
    if (
      !result.certified ||
      !CERTIFIED_TERM_RESULT_KINDS.has(result.kind) ||
      result.candidates === null
    ) {
      continue;
    }
    for (const candidate of result.candidates) {
      if (!candidate.winner) continue;
      const parsed = parseName(candidate.name);
      if (parsed.first === null || parsed.last === null) continue;
      let list = byOffice.get(result.office_key);
      if (list === undefined) {
        list = [];
        byOffice.set(result.office_key, list);
      }
      list.push({
        first: parsed.first,
        middle: parsed.middle,
        last: parsed.last,
        suffix: parsed.suffix,
        electionDate: result.election_date,
      });
    }
  }
  return byOffice;
}

/**
 * Strict first-and-last name agreement between a directory holder and a certified election winner
 * (rejecting conflicting suffixes or conflicting full middle names while allowing middle initials).
 */
export function certifiedWinnerMatchesHolder(
  holder: {
    readonly first: string | null;
    readonly middle: string | null;
    readonly last: string | null;
    readonly suffix: string | null;
  },
  winner: {
    readonly first: string | null;
    readonly middle: string | null;
    readonly last: string | null;
    readonly suffix: string | null;
  },
): boolean {
  if (
    holder.first === null ||
    holder.last === null ||
    winner.first === null ||
    winner.last === null
  ) {
    return false;
  }
  if (!namesShareKey(holder, winner)) return false;
  if (holder.suffix !== null && winner.suffix !== null) {
    if (normTurnoverNameToken(holder.suffix) !== normTurnoverNameToken(winner.suffix)) {
      return false;
    }
  }
  if (holder.middle !== null && winner.middle !== null) {
    const a = normTurnoverNameToken(holder.middle);
    const b = normTurnoverNameToken(winner.middle);
    if (a !== '' && b !== '' && a !== b) {
      const initialMatches = (a.length === 1 || b.length === 1) && a[0] === b[0];
      if (!initialMatches) return false;
    }
  }
  return true;
}

/**
 * Compares a directory holder against certified election winners for `officeKey` from the election
 * cycle preceding `termEnd` (within 120 days on or before `termEnd`):
 * - `'confirmed'`: a certified winner for that office in that cycle matches `holder`.
 * - `'contradicted'`: certified winner(s) exist for that office in that cycle, none matching `holder`.
 * - `'none'`: no certified result exists for that office in that cycle.
 */
export function matchCertifiedWinnerForTermEnd(input: {
  readonly officeKey: string;
  readonly termEnd: string;
  readonly holder: {
    readonly first: string | null;
    readonly middle: string | null;
    readonly last: string | null;
    readonly suffix: string | null;
  };
  readonly certifiedWinners?: CertifiedWinnersByOffice | undefined;
}): CertifiedTermEndMatch {
  const all = input.certifiedWinners?.get(input.officeKey);
  if (all === undefined || all.length === 0) return 'none';
  const endedOn = normalizeTermEndIso(input.termEnd);
  if (endedOn === null) return 'none';
  const endMs = Date.parse(`${endedOn}T00:00:00.000Z`);
  if (!Number.isFinite(endMs)) return 'none';
  const relevant = all.filter((winner) => {
    const electionMs = Date.parse(`${winner.electionDate}T00:00:00.000Z`);
    if (!Number.isFinite(electionMs)) return false;
    const gapDays = (endMs - electionMs) / DAY_MS;
    return gapDays >= 0 && gapDays <= CERTIFIED_TERM_RESULT_LOOKBACK_DAYS;
  });
  if (relevant.length === 0) return 'none';
  return relevant.some((winner) => certifiedWinnerMatchesHolder(input.holder, winner))
    ? 'confirmed'
    : 'contradicted';
}

/**
 * True when a state directory list shows evidence of having updated into a fresh post-term edition
 * after `termEnd` (and on or before `today`): either an explicit `editionChangedOn` date recorded
 * when the list's holder set changed, or at least one row on the list explicitly dated (`as_of`)
 * or newly observed (`first_seen_on ?? read_on` on undated rows) after `termEnd`.
 */
export function isDirectoryListRefreshedAfter(input: {
  readonly termEnd: string;
  readonly today: string;
  readonly rows: readonly Pick<DirectoryHolder, 'first_seen_on' | 'as_of' | 'read_on'>[];
  readonly editionChangedOn?: string | null | undefined;
}): boolean {
  const endedOn = normalizeTermEndIso(input.termEnd);
  if (endedOn === null) return false;
  if (
    input.editionChangedOn !== null &&
    input.editionChangedOn !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/u.test(input.editionChangedOn) &&
    input.editionChangedOn > endedOn &&
    input.editionChangedOn <= input.today
  ) {
    return true;
  }
  for (const row of input.rows) {
    if (row.as_of !== undefined) {
      if (
        /^\d{4}-\d{2}-\d{2}$/u.test(row.as_of) &&
        row.as_of > endedOn &&
        row.as_of <= input.today
      ) {
        return true;
      }
      continue;
    }
    const observed = row.first_seen_on ?? row.read_on;
    if (/^\d{4}-\d{2}-\d{2}$/u.test(observed) && observed > endedOn && observed <= input.today) {
      return true;
    }
  }
  return false;
}

export type FixedStopTermResult = { readonly status: 'current' } | { readonly status: 'expired' };

export type CountyDirectoryRefreshReason =
  | 'deferred_effective_from'
  | 'initial_read'
  | 'content_changed'
  | 'january_turnover_round'
  | 'post_handover_round'
  | 'december_january_weekly'
  | 'unchanged_skip';

export type CountyDirectoryRefreshDecision = {
  readonly shouldRead: boolean;
  readonly reason: CountyDirectoryRefreshReason;
  readonly nextScheduledReadOn: string | null;
};

function addDaysIso(isoDay: string, days: number): string {
  const ms = Date.parse(`${isoDay}T00:00:00.000Z`);
  return new Date(ms + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Evaluates whether a county local directory should be re-read on `today`:
 * - Defers future editions until `effectiveFrom` arrives.
 * - Always reads immediately on initial read or when the landing link or file hash changed.
 * - Runs an initial post-turnover pass between January 6 and January 31, 2027.
 * - Reads weekly (every 7 days) during January and December, and on change only in February-November.
 */
export function evaluateCountyDirectoryRefreshSchedule(input: {
  readonly today: string;
  readonly lastReadOn: string | null;
  readonly effectiveFrom?: string | null;
  readonly turnoverHoldOn?: string | null;
  readonly contentChanged?: boolean;
  readonly linkChanged?: boolean;
  readonly turnoverRoundStart?: string;
  readonly turnoverRoundEnd?: string;
}): CountyDirectoryRefreshDecision {
  const {
    today,
    lastReadOn,
    effectiveFrom = null,
    turnoverHoldOn = null,
    contentChanged = false,
    linkChanged = false,
    turnoverRoundStart = '2027-01-06',
    turnoverRoundEnd = '2027-01-31',
  } = input;

  if (effectiveFrom !== null && today < effectiveFrom) {
    return {
      shouldRead: false,
      reason: 'deferred_effective_from',
      nextScheduledReadOn: effectiveFrom,
    };
  }

  if (lastReadOn === null) {
    return { shouldRead: true, reason: 'initial_read', nextScheduledReadOn: today };
  }

  if (contentChanged || linkChanged) {
    return { shouldRead: true, reason: 'content_changed', nextScheduledReadOn: today };
  }

  if (turnoverHoldOn !== null) {
    const postHandoverEnd = addDaysIso(turnoverHoldOn, 30);
    if (today >= turnoverHoldOn && today <= postHandoverEnd && lastReadOn < turnoverHoldOn) {
      return { shouldRead: true, reason: 'post_handover_round', nextScheduledReadOn: today };
    }
  }

  if (today >= turnoverRoundStart && today <= turnoverRoundEnd && lastReadOn < turnoverRoundStart) {
    return { shouldRead: true, reason: 'january_turnover_round', nextScheduledReadOn: today };
  }

  const month = Number(today.slice(5, 7));
  if (month === 1 || month === 12) {
    const todayMs = Date.parse(`${today}T00:00:00.000Z`);
    const lastMs = Date.parse(`${lastReadOn}T00:00:00.000Z`);
    const elapsedDays = Math.floor((todayMs - lastMs) / DAY_MS);
    if (elapsedDays >= 7) {
      return { shouldRead: true, reason: 'december_january_weekly', nextScheduledReadOn: today };
    }
    return {
      shouldRead: false,
      reason: 'unchanged_skip',
      nextScheduledReadOn: addDaysIso(lastReadOn, 7),
    };
  }

  const year = today.slice(0, 4);
  return {
    shouldRead: false,
    reason: 'unchanged_skip',
    nextScheduledReadOn: `${year}-12-01`,
  };
}

/**
 * True when a directory edition date is not strictly older than the office's last election date.
 * Returns false (fail closed) whenever `editionDate` predates `lastElectionDate`.
 */
export function isDirectoryEditionCurrent(
  editionDate: string | null,
  lastElectionDate: string | null,
): boolean {
  if (lastElectionDate === null || editionDate === null) return true;
  const editionEnd = normalizeTermEndIso(editionDate);
  const electionIso = normalizeTermEndIso(lastElectionDate);
  if (editionEnd === null || electionIso === null) return false;
  return editionEnd >= electionIso;
}

const POST_ELECTION_HANDOVER_DAYS = 90;

/**
 * Filters directory rows when an edition predates `lastElectionDate`
 * (`!isDirectoryEditionCurrent(editionDate, lastElectionDate)`):
 * - Current editions pass all rows through unchanged.
 * - Pre-election editions hold undated rows (`termEnd === null`) and seats whose `termEnd`
 *   falls on/before `lastElectionDate` or within the 90-day post-election handover window
 *   (covering November/December/January term transitions), while keeping staggered seats whose
 *   explicit `termEnd` extends strictly past that handover window.
 */
export function filterRowsForStaleDirectoryEdition<T extends { readonly termEnd: string | null }>(
  rows: readonly T[],
  editionDate: string | null,
  lastElectionDate: string | null,
): readonly T[] {
  if (isDirectoryEditionCurrent(editionDate, lastElectionDate)) {
    return rows;
  }
  const electionIso = lastElectionDate !== null ? normalizeTermEndIso(lastElectionDate) : null;
  if (electionIso === null) return [];
  const handoverCutoff = addDaysIso(electionIso, POST_ELECTION_HANDOVER_DAYS);
  return rows.filter((row) => {
    if (row.termEnd === null) return false;
    const termEndIso = normalizeTermEndIso(row.termEnd);
    if (termEndIso === null) return false;
    return termEndIso > handoverCutoff;
  });
}

/**
 * True when an individual holder's printed term end (supporting `MM/YYYY` such as `11/2024`,
 * `M/D/YYYY`, and ISO dates) is neither expired before `today` nor ended at/before the office's
 * last election date.
 */
export function isTermCurrentForElection(
  termEnd: string | null,
  lastElectionDate: string | null,
  today: string,
): boolean {
  if (termEnd === null) return true;
  const endedOn = normalizeTermEndIso(termEnd);
  if (endedOn === null) return false;
  if (endedOn < today) return false;
  if (lastElectionDate !== null) {
    const electionIso = normalizeTermEndIso(lastElectionDate);
    if (electionIso === null) return false;
    if (endedOn <= electionIso) return false;
  }
  return true;
}

/**
 * Evaluates a local directory row across a statutory term boundary per row:
 * - In term (`today <= termEnd`): current (`in_term`).
 * - Explicitly dated after `termEnd` (`asOf > termEnd` and `asOf <= today`): current (`dated_after_term_end`).
 * - Confirmed re-elected by a certified election result for the new term: current (`confirmed_by_result`).
 * - Undated row newly observed after `termEnd` (`firstSeenOn ?? readOn > termEnd`, not contradicted
 *   by a certified result): current (`observed_after_term_end`).
 * - Re-read after `termEnd` on a state roster list that has changed since `termEnd` (not
 *   contradicted by a certified result): current (`refreshed_list`).
 * - Otherwise within the 60-day post-term hold: held with `termEndedOn`.
 * - Past the hold window without post-term dating, confirmation, or refresh: expired.
 */
export function evaluateRosterTurnover(input: {
  readonly termEnd: string | null;
  readonly today: string;
  readonly asOf?: string | null;
  readonly firstSeenOn?: string | null;
  readonly readOn?: string | null;
  readonly confirmedByResult?: boolean;
  readonly contradictedByResult?: boolean;
  readonly listRefreshedAfterTermEnd?: boolean;
  /** True when the holder's name is new since the pre-turnover baseline list (not ended by calendar alone). */
  readonly isNewSinceBaseline?: boolean;
  readonly holdDays?: number;
}): RosterTurnoverDecision {
  const {
    termEnd,
    today,
    asOf = null,
    firstSeenOn = null,
    readOn = null,
    confirmedByResult = false,
    contradictedByResult = false,
    listRefreshedAfterTermEnd = false,
    isNewSinceBaseline = false,
    holdDays = LOCAL_TERM_END_HOLD_DAYS,
  } = input;
  if (termEnd === null) return { status: 'current', reason: 'in_term' };
  const hold = evaluateLocalTermHold(termEnd, today, holdDays);
  if (hold.status === 'current') return { status: 'current', reason: 'in_term' };
  const endedOn = normalizeTermEndIso(termEnd);
  if (endedOn === null) return hold;
  if (asOf !== null && /^\d{4}-\d{2}-\d{2}$/u.test(asOf) && asOf <= today && asOf > endedOn) {
    return { status: 'current', reason: 'dated_after_term_end' };
  }
  if (confirmedByResult) {
    return { status: 'current', reason: 'confirmed_by_result' };
  }
  if (isNewSinceBaseline && !contradictedByResult) {
    return { status: 'current', reason: 'new_since_baseline' };
  }
  if (asOf === null && !contradictedByResult) {
    const observed = firstSeenOn ?? readOn;
    if (
      observed !== null &&
      /^\d{4}-\d{2}-\d{2}$/u.test(observed) &&
      observed <= today &&
      observed > endedOn
    ) {
      return { status: 'current', reason: 'observed_after_term_end' };
    }
  }
  if (
    listRefreshedAfterTermEnd &&
    !contradictedByResult &&
    readOn !== null &&
    /^\d{4}-\d{2}-\d{2}$/u.test(readOn) &&
    readOn <= today &&
    readOn > endedOn
  ) {
    return { status: 'current', reason: 'refreshed_list' };
  }
  return hold;
}

/**
 * True when a unit identifies the City of Charleston, West Virginia (`census:176983`).
 * Strictly excludes South Charleston and municipalities in other states.
 */
export function isWvCharlestonUnit(input: {
  readonly state: string | null | undefined;
  readonly unitKey?: string | null | undefined;
  readonly unitName?: string | null | undefined;
}): boolean {
  if (input.state !== 'WV') return false;
  if (input.unitKey === WV_CHARLESTON_UNIT_KEY) return true;
  if (input.unitName === null || input.unitName === undefined) return false;
  const normalized = input.unitName.trim().toLowerCase().replace(/\s+/gu, ' ');
  return (
    normalized === 'charleston' ||
    normalized === 'charleston city' ||
    normalized === 'city of charleston'
  );
}

/**
 * Evaluates Charleston, West Virginia's January 4, 2027 handover stop across its 29 elected seats
 * (mayor, city treasurer, municipal judge, 6 at-large council members, and 20 ward council members).
 *
 * - Through `2027-01-03`, outgoing terms ending on `2027-01-04` (or undated council rows) remain
 *   current, while any earlier expired term standing beside them on the same page is dropped.
 * - From `2027-01-04` onward, outgoing rows (`termEnd <= 2027-01-04` or undated pre-handover rows)
 *   expire immediately with zero hold days so outgoing officers never linger past handover.
 * - Any row carrying a running term strictly past `2027-01-04` (e.g. a 2027–2031 term) or matching
 *   a certified November 2026 winner remains current.
 */
export function evaluateWvCharlestonTermStop(input: {
  readonly termEnd: string | null;
  readonly readOn?: string | null | undefined;
  readonly today: string;
  readonly certifiedWinnerMatch?: boolean | undefined;
}): FixedStopTermResult {
  const { termEnd, today } = input;
  if (termEnd !== null) {
    const endedOn = normalizeTermEndIso(termEnd);
    if (endedOn === null) return { status: 'expired' };
    if (today < WV_CHARLESTON_TERM_STOP) {
      return endedOn >= today ? { status: 'current' } : { status: 'expired' };
    }
    return endedOn > WV_CHARLESTON_TERM_STOP && endedOn >= today
      ? { status: 'current' }
      : { status: 'expired' };
  }
  if (today < WV_CHARLESTON_TERM_STOP) {
    return { status: 'current' };
  }
  if (input.certifiedWinnerMatch === true) {
    return { status: 'current' };
  }
  return { status: 'expired' };
}

export type AuditRosterPartition<T> = {
  readonly running: readonly T[];
  readonly ended: readonly T[];
};

/**
 * Partitions rows read from an audit or roster page where ended terms stand beside running ones.
 * Evaluates each row individually so ended officers drop without ever discarding sibling officers
 * whose printed terms are still running on `today`.
 */
export function partitionAuditRosterRowsByTerm<T>(
  rows: readonly T[],
  options: {
    readonly today: string;
    readonly getTermEnd: (row: T) => string | null;
    readonly getReadOn?: ((row: T) => string | null) | undefined;
    readonly isCharlestonRow?: ((row: T) => boolean) | undefined;
    readonly isCertifiedWinner?: ((row: T) => boolean) | undefined;
  },
): AuditRosterPartition<T> {
  const running: T[] = [];
  const ended: T[] = [];
  for (const row of rows) {
    const termEnd = options.getTermEnd(row);
    if (options.isCharlestonRow?.(row) === true) {
      const verdict = evaluateWvCharlestonTermStop({
        termEnd,
        readOn: options.getReadOn?.(row) ?? null,
        today: options.today,
        certifiedWinnerMatch: options.isCertifiedWinner?.(row),
      });
      if (verdict.status === 'current') {
        running.push(row);
      } else {
        ended.push(row);
      }
      continue;
    }
    if (termEnd === null) {
      running.push(row);
      continue;
    }
    const endedOn = normalizeTermEndIso(termEnd);
    if (endedOn !== null && endedOn >= options.today) {
      running.push(row);
    } else {
      ended.push(row);
    }
  }
  return { running, ended };
}

/**
 * Non-ok directory outcomes that must carry forward previously stored good rows with their
 * original check timestamp rather than erasing them.
 */
export const CARRIED_DIRECTORY_OUTCOMES: ReadonlySet<string> = new Set([
  'failed',
  'fetch_error',
  'deferred',
  'refused',
  'format',
  'not_found',
  'terms_refused',
]);

/**
 * True when a stored roster read date is valid and not in the future relative to `today`.
 * Age alone does not drop an existing officeholder row; term-end and replacement rules govern removal.
 */
export function isRosterReadKept(readOn: string, today: string): boolean {
  const readMs = Date.parse(readOn);
  const todayMs = Date.parse(today);
  return Number.isFinite(readMs) && Number.isFinite(todayMs) && readOn <= today;
}

/** True when a carried read is older than `ROSTER_UNCONFIRMED_DAYS` relative to `today`. */
export function isRosterAgeUnconfirmed(readOn: string, today: string): boolean {
  const readMs = Date.parse(readOn);
  const todayMs = Date.parse(today);
  if (!Number.isFinite(readMs) || !Number.isFinite(todayMs)) return true;
  return todayMs - readMs > ROSTER_UNCONFIRMED_DAYS * DAY_MS;
}

/**
 * True when a fresh `ok` directory read returned empty or collapsed to less than half of a
 * substantial previously stored roster, so the last good stored rows should be preserved.
 */
export function shouldKeepPreviousDirectoryRows(
  previousCount: number,
  acceptedCount: number,
): boolean {
  if (previousCount <= 0) return false;
  if (acceptedCount === 0) return true;
  return previousCount >= 10 && acceptedCount * 2 < previousCount;
}

export type BodyEditionReduction = {
  readonly bodyKey: string;
  readonly previousCount: number;
  readonly currentCount: number;
  readonly retainedPrevious: boolean;
};

export type BodyEditionComparison<T> = {
  readonly merged: readonly T[];
  readonly retainedBodies: readonly string[];
  readonly reducedBodies: readonly BodyEditionReduction[];
  readonly addedBodies: readonly string[];
};

/**
 * Compares two editions of a directory body by body so a single board or unit disappearing from a
 * multi-hundred-row county directory is retained on its own and surfaced for alerting rather than
 * masked by whole-list row counts.
 */
export function compareDirectoryEditionsByBody<T>(
  previousRows: readonly T[],
  currentRows: readonly T[],
  bodyKeyOf: (row: T) => string,
): BodyEditionComparison<T> {
  const prevByBody = new Map<string, T[]>();
  for (const row of previousRows) {
    const key = bodyKeyOf(row);
    const list = prevByBody.get(key) ?? [];
    list.push(row);
    prevByBody.set(key, list);
  }

  const currByBody = new Map<string, T[]>();
  for (const row of currentRows) {
    const key = bodyKeyOf(row);
    const list = currByBody.get(key) ?? [];
    list.push(row);
    currByBody.set(key, list);
  }

  const merged: T[] = [];
  const retainedBodies: string[] = [];
  const reducedBodies: BodyEditionReduction[] = [];
  const addedBodies: string[] = [];

  const allBodyKeys = [...new Set([...prevByBody.keys(), ...currByBody.keys()])].sort();
  for (const bodyKey of allBodyKeys) {
    const prev = prevByBody.get(bodyKey) ?? [];
    const curr = currByBody.get(bodyKey) ?? [];
    if (prev.length === 0) {
      merged.push(...curr);
      addedBodies.push(bodyKey);
      continue;
    }
    const keepPrev = shouldKeepPreviousDirectoryRows(prev.length, curr.length);
    if (keepPrev) {
      merged.push(...prev);
      retainedBodies.push(bodyKey);
      reducedBodies.push({
        bodyKey,
        previousCount: prev.length,
        currentCount: curr.length,
        retainedPrevious: true,
      });
    } else {
      merged.push(...curr);
      if (curr.length < prev.length) {
        reducedBodies.push({
          bodyKey,
          previousCount: prev.length,
          currentCount: curr.length,
          retainedPrevious: false,
        });
      }
    }
  }

  return { merged, retainedBodies, reducedBodies, addedBodies };
}

export type ResolvedDirectoryCheck = {
  readonly at: string;
  readonly day: string;
  readonly carried: boolean;
};

type DirectoryReadLike = {
  readonly read_at: string;
  readonly payload: Pick<StoredDirectories, 'outcomes' | 'attempted_at' | 'retained_checks'>;
};

/**
 * Resolves the authoritative check timestamp for a directory key in a stored batch.
 * Accepts both fresh `ok`/`ok_partly_refused` reads and failed/interrupted reads that carry a
 * verified `retained_checks[key]` timestamp, rejecting future or inconsistent timestamps.
 */
export function resolveDirectoryCheck(
  read: DirectoryReadLike,
  key: string,
  nowMs: number,
  options: { readonly requireExplicitAttemptedAt?: boolean } = {},
): ResolvedDirectoryCheck | null {
  const { payload } = read;
  const status = payload.outcomes[key];
  const readAtMs = Date.parse(read.read_at);
  if (!Number.isFinite(readAtMs) || readAtMs > nowMs) return null;

  if (status === 'ok' || status === 'ok_partly_refused') {
    if (payload.retained_checks?.[key] !== undefined) return null;
    const at =
      options.requireExplicitAttemptedAt === true && payload.attempted_at !== undefined
        ? payload.attempted_at[key]
        : (payload.attempted_at?.[key] ?? read.read_at);
    if (at === undefined) return null;
    const atMs = Date.parse(at);
    if (!Number.isFinite(atMs) || atMs > readAtMs || atMs > nowMs) return null;
    return { at, day: at.slice(0, 10), carried: false };
  }

  if (status !== undefined && CARRIED_DIRECTORY_OUTCOMES.has(status)) {
    const retained = payload.retained_checks?.[key];
    if (retained === undefined) return null;
    const retainedMs = Date.parse(retained);
    const attempted = payload.attempted_at?.[key] ?? read.read_at;
    const attemptedMs = Date.parse(attempted);
    if (
      !Number.isFinite(retainedMs) ||
      !Number.isFinite(attemptedMs) ||
      retainedMs > attemptedMs ||
      attemptedMs > readAtMs ||
      retainedMs > nowMs
    ) {
      return null;
    }
    return { at: retained, day: retained.slice(0, 10), carried: true };
  }

  return null;
}

/** Date-based variant of `resolveDirectoryCheck` for placers that receive ISO `today` instead of `Date`. */
export function resolveDirectoryCheckOnDay(
  read: DirectoryReadLike,
  key: string,
  today: string,
): ResolvedDirectoryCheck | null {
  if (read.read_at.slice(0, 10) > today) return null;
  const endOfTodayMs = Date.parse(`${today}T23:59:59.999Z`);
  if (!Number.isFinite(endOfTodayMs)) return null;
  const resolved = resolveDirectoryCheck(read, key, endOfTodayMs);
  if (resolved === null || resolved.day > today) return null;
  return resolved;
}

// ---------------------------------------------------------------------------------------------
// Future-edition source deferrals (e.g., 2027 county directories published before January 1)

/**
 * Earliest ISO date (`YYYY-MM-DD`) on which a future-edition county or local directory source may
 * be read. Clinton and Warren County, New York publish 2027 editions ahead of term handover and
 * must not be read before January 1, 2027.
 */
export const DEFERRED_EDITION_EFFECTIVE_DATES: Readonly<Record<string, string>> = {
  'ny-clinton-officials': '2027-01-01',
  'ny-clinton-county-directory': '2027-01-01',
  'ny-warren-officials': '2027-01-01',
  'ny-warren-county-directory': '2027-01-01',
};

const DEFERRED_NY_COUNTY_EDITIONS: Readonly<Record<string, string>> = {
  clinton: '2027-01-01',
  warren: '2027-01-01',
};

/**
 * True when `sourceKey` (or an explicit `effectiveOn` date) belongs to a future edition whose
 * terms have not yet taken effect on `today` (`YYYY-MM-DD`).
 */
export function isSourceDeferredByEditionDate(
  sourceKey: string,
  today: string,
  explicitEffectiveOn?: string | null,
): boolean {
  const effectiveOn = explicitEffectiveOn ?? DEFERRED_EDITION_EFFECTIVE_DATES[sourceKey] ?? null;
  if (effectiveOn === null) return false;
  return today < effectiveOn;
}

/**
 * True when a New York county directory edition (currently Clinton or Warren County 2027
 * editions) must be held until its effective date rather than read early on `today`.
 */
export function isDeferredNyCountyEdition(county: string, today: string): boolean {
  const normalized = county
    .toLowerCase()
    .replace(/\bcounty\b/gu, '')
    .replace(/[^a-z]+/gu, '')
    .trim();
  const effectiveOn = DEFERRED_NY_COUNTY_EDITIONS[normalized];
  return effectiveOn !== undefined && today < effectiveOn;
}

// ---------------------------------------------------------------------------------------------
// Special-district change-day retention guards (NY, NJ, VT, ME, NH)

/** Default turnover hold window (days) when a printed term end passes without a published winner. */
export const DISTRICT_TERM_END_HOLD_DAYS = 60;

export type SpecialDistrictGuardState = 'NY' | 'NJ' | 'VT' | 'ME' | 'NH';

export type SpecialDistrictElectionSchedule =
  | 'ny_district_fire'
  | 'ny_district_fire_july'
  | 'ny_district_fire_november'
  | 'ny_district_fire_belfast'
  | 'nj_district_fire_february'
  | 'nj_district_fire_november'
  | 'nj_district_fire_unknown'
  | 'vt_district_fire_meeting'
  | 'vt_district_efud_meeting'
  | 'vt_district_other'
  | 'me_district_local'
  | 'nh_district_village_meeting';

export type SpecialDistrictChangeDaySpec = {
  readonly state: SpecialDistrictGuardState;
  readonly schedule?: SpecialDistrictElectionSchedule | null;
  /**
   * District-specific change/meeting date or month printed on the district or host page
   * (`YYYY-MM-DD` or `YYYY-MM`, e.g., `'2027-05'` for Dorset VT, `'2027-07'` for East Dorset VT,
   * `'2026-12-01'` for Hopewell Twp FD 1 NJ, `'2027-01-01'` for Lambertville FD 1 NJ).
   */
  readonly printedChangeDate?: string | null;
};

export type ResolvedDistrictChangeDay = {
  /** Change date (`YYYY-MM-DD`) or month (`YYYY-MM`), or `null` when no fixed statutory/printed day exists. */
  readonly date: string | null;
  readonly precision: 'day' | 'month' | null;
  /** Short statutory or source basis explaining why this day applies (or why none is fabricated). */
  readonly basis: string;
};

function nthWeekdayIso(year: number, month: number, weekday: number, nth: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizePrintedChangeDate(
  raw: string | null | undefined,
): { readonly date: string; readonly precision: 'day' | 'month' } | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === trimmed) {
      return { date: trimmed, precision: 'day' };
    }
    return null;
  }
  if (/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(trimmed)) {
    return { date: trimmed, precision: 'month' };
  }
  return null;
}

/**
 * Resolves the handover/change day for a special district board in `year` without applying a
 * single blanket date across states or districts whose election calendars differ (such as New
 * Jersey November vs. February fire districts or Vermont fire districts with alternate meeting
 * months like May or July).
 */
export function resolveSpecialDistrictChangeDay(
  spec: SpecialDistrictChangeDaySpec,
  year: number,
): ResolvedDistrictChangeDay {
  const printed = normalizePrintedChangeDate(spec.printedChangeDate);
  if (printed !== null) {
    return {
      date: printed.date,
      precision: printed.precision,
      basis: 'printed district meeting or handover date',
    };
  }

  switch (spec.state) {
    case 'NY':
      // Public Officers Law § 4(1): fire district commissioners take office January 1 next after
      // election (whether voted in December, July on Fire Island, November in Salisbury, or
      // first Tuesday in December in Belfast).
      return {
        date: `${String(year)}-01-01`,
        precision: 'day',
        basis: 'N.Y. Public Officers Law § 4(1) (January 1)',
      };

    case 'NJ':
      if (spec.schedule === 'nj_district_fire_february') {
        // N.J.S.A. 40A:14-70(c)(2): terms expire at 12:00 noon on the first Tuesday in March.
        return {
          date: nthWeekdayIso(year, 3, 2, 1),
          precision: 'day',
          basis: 'N.J.S.A. 40A:14-70(c)(2) (first Tuesday in March at noon)',
        };
      }
      // November-election NJ fire districts (N.J.S.A. 40A:14-72.1) change in December or January,
      // and districts with an unconfirmed election schedule must never inherit the March date.
      return {
        date: null,
        precision: null,
        basis: 'N.J.S.A. 40A:14-72.1 (district-specific handover; March rule does not apply)',
      };

    case 'VT':
      if (spec.schedule === 'vt_district_efud_meeting') {
        // 24 V.S.A. App. ch. 705, § 8(a): second Wednesday in May.
        return {
          date: nthWeekdayIso(year, 5, 3, 2),
          precision: 'day',
          basis: '24 V.S.A. App. ch. 705, § 8(a) (second Wednesday in May)',
        };
      }
      if (spec.schedule === 'vt_district_fire_meeting') {
        // 20 V.S.A. § 2483: second Monday in January ONLY when no alternate meeting date is printed.
        return {
          date: nthWeekdayIso(year, 1, 1, 2),
          precision: 'day',
          basis:
            '20 V.S.A. § 2483 default (second Monday in January; overridden by any printed date)',
        };
      }
      return {
        date: null,
        precision: null,
        basis: 'Vermont charter district with no single statewide handover day',
      };

    case 'ME':
      return {
        date: null,
        precision: null,
        basis: 'Maine special districts set their own annual election or meeting day',
      };

    case 'NH':
      return {
        date: null,
        precision: null,
        basis: 'RSA 670:1-2 (village district annual meeting between January 1 and May 1)',
      };
  }
}

/**
 * Extracts the latest explicit calendar year from a board/roster heading such as
 * `"Commissioners 2025"`, `"2025/2026 Board"`, or `"2024 Officers"`. Returns `null` when the
 * heading carries no year.
 */
export function parseRosterHeadingEndYear(heading: string | null | undefined): number | null {
  if (heading === null || heading === undefined) return null;
  const trimmed = heading.trim();
  if (trimmed === '') return null;
  const span = /\b(20\d{2})\s*[/–-]\s*(20\d{2}|\d{2})\b/u.exec(trimmed);
  if (span?.[1] !== undefined && span[2] !== undefined) {
    const startYear = Number(span[1]);
    const endYear =
      span[2].length === 2 ? Number(`${span[1].slice(0, 2)}${span[2]}`) : Number(span[2]);
    if (endYear >= startYear && endYear <= startYear + 2) {
      return endYear;
    }
  }
  const years = [...trimmed.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
  if (years.length === 0) return null;
  return Math.max(...years);
}

/**
 * True when a board/roster page heading explicitly marks an older edition year that has already
 * elapsed relative to `today` (and, for split-year headings like `2025/2026`, past the edition's
 * change day in the ending year).
 */
export function isStaleRosterHeading(
  heading: string | null | undefined,
  today: string,
  changeDayInHeadingEndYear?: string | null,
): boolean {
  const endYear = parseRosterHeadingEndYear(heading);
  if (endYear === null) return false;
  const currentYear = Number(today.slice(0, 4));
  if (!Number.isInteger(currentYear)) return false;
  if (endYear < currentYear) return true;
  // A split-year heading like "2025/2026" is stale once the 2026 election handover has passed.
  const isSplitYear =
    heading !== null &&
    heading !== undefined &&
    /\b20\d{2}\s*[/–-]\s*(?:20\d{2}|\d{2})\b/u.test(heading);
  if (isSplitYear && endYear === currentYear) {
    if (changeDayInHeadingEndYear !== null && changeDayInHeadingEndYear !== undefined) {
      const prefix = today.slice(0, changeDayInHeadingEndYear.length);
      return prefix >= changeDayInHeadingEndYear;
    }
    return true;
  }
  return false;
}

function normalizeWrittenTermEndIso(termEnd: string): string | null {
  const trimmed = termEnd.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  const ym = /^(\d{4})-(\d{2})$/u.exec(trimmed);
  if (ym?.[1] !== undefined && ym[2] !== undefined) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    }
    return null;
  }
  if (/^\d{4}$/u.test(trimmed)) return `${trimmed}-12-31`;
  return null;
}

export type SpecialDistrictRetentionInput = SpecialDistrictChangeDaySpec & {
  /** ISO date (`YYYY-MM-DD`) when the roster/page was last read. */
  readonly readOn: string;
  /** Evaluation date (`YYYY-MM-DD`). */
  readonly today: string;
  /** Optional printed term start (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`). */
  readonly termStart?: string | null;
  /** Optional printed term end (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`). */
  readonly termEnd?: string | null;
  /** Optional board/section heading text for stale-edition refusal (e.g., `"Commissioners 2025"`). */
  readonly pageHeading?: string | null;
  /** True when an official winner for the seat is already printed and verified. */
  readonly hasPrintedWinner?: boolean;
  /** Override for the post-term-end hold window in days (default: 60). */
  readonly holdDays?: number;
};

export type SpecialDistrictRetentionDecision =
  | { readonly action: 'refuse'; readonly reason: 'stale_heading_year' | 'future_read_date' }
  | { readonly action: 'defer_until_start'; readonly termStart: string }
  | { readonly action: 'hold_term_ended'; readonly termEndedOn: string }
  | { readonly action: 'expire'; readonly termEndedOn: string }
  | {
      readonly action: 'keep_pending_reread';
      readonly readOn: string;
      readonly changeDay: string;
      readonly basis: string;
    }
  | { readonly action: 'keep_current'; readonly readOn: string };

/**
 * Evaluates a special-district board member on `today` across change days:
 * - Refuses pages headed with an expired year (`2025`, expired `2025/2026`).
 * - Defers incoming election winners whose `termStart` lies in the future (never seats early).
 * - Holds seats whose printed `termEnd` has passed without a published winner (`hold_term_ended`)
 *   for up to `holdDays` instead of blindly emptying or presenting the prior holder as current.
 * - Keeps undated boards read before the district's statutory/printed change day with their
 *   original `readOn` timestamp (`keep_pending_reread`) until a post-change-day read arrives,
 *   never emptying seats blindly on the wrong day.
 */
export function evaluateSpecialDistrictSeatRetention(
  input: SpecialDistrictRetentionInput,
): SpecialDistrictRetentionDecision {
  if (!isRosterReadKept(input.readOn, input.today)) {
    return { action: 'refuse', reason: 'future_read_date' };
  }

  const headingEndYear = parseRosterHeadingEndYear(input.pageHeading);
  const headingChangeDay =
    headingEndYear === null ? null : resolveSpecialDistrictChangeDay(input, headingEndYear).date;
  if (isStaleRosterHeading(input.pageHeading, input.today, headingChangeDay)) {
    return { action: 'refuse', reason: 'stale_heading_year' };
  }

  const termStart = input.termStart?.trim() ?? null;
  if (
    termStart !== null &&
    termStart !== '' &&
    termStart > input.today.slice(0, termStart.length)
  ) {
    return { action: 'defer_until_start', termStart };
  }

  const holdDays = input.holdDays ?? DISTRICT_TERM_END_HOLD_DAYS;
  const termEnd = input.termEnd?.trim() ?? null;
  if (termEnd !== null && termEnd !== '') {
    const endedOn = normalizeWrittenTermEndIso(termEnd);
    if (endedOn !== null && endedOn < input.today) {
      if (input.hasPrintedWinner === true) {
        return { action: 'expire', termEndedOn: endedOn };
      }
      const elapsed =
        (Date.parse(`${input.today}T00:00:00.000Z`) - Date.parse(`${endedOn}T00:00:00.000Z`)) /
        DAY_MS;
      if (elapsed <= holdDays) {
        return { action: 'hold_term_ended', termEndedOn: endedOn };
      }
      return { action: 'expire', termEndedOn: endedOn };
    }
    return { action: 'keep_current', readOn: input.readOn };
  }

  // No printed term end: check whether a resolved statutory or printed change day fell between
  // `readOn` and `today`. Keep the board with its read date pending reread rather than emptying it.
  const todayYear = Number(input.today.slice(0, 4));
  const resolved = resolveSpecialDistrictChangeDay(input, todayYear);
  if (resolved.date !== null) {
    const readSlice = input.readOn.slice(0, resolved.date.length);
    const todaySlice = input.today.slice(0, resolved.date.length);
    if (readSlice < resolved.date && todaySlice >= resolved.date) {
      return {
        action: 'keep_pending_reread',
        readOn: input.readOn,
        changeDay: resolved.date,
        basis: resolved.basis,
      };
    }
  }

  return { action: 'keep_current', readOn: input.readOn };
}

// --- California December handover & seat-by-seat county-list date guards ---

/**
 * California local governing-body term category:
 * - `special_district`: Uniform District Election Law terms end/begin at noon on the first
 *   Friday in December (Cal. Elections Code §§ 10507, 10554; Water Code §§ 21101, 71253;
 *   Gov. Code § 61042(a)) — e.g. 2026-12-04.
 * - `school_board`: School district, community college district, and county board of education
 *   terms end/begin on the second Friday in December (Cal. Education Code §§ 5017, 1007) —
 *   e.g. 2026-12-11.
 */
export type CaliforniaTermCategory = 'special_district' | 'school_board';

export type ElectionCycleParity = 'even' | 'odd' | 'any';

/**
 * Computes the ISO date (`YYYY-MM-DD`) of the `n`th occurrence of `weekday` (0 = Sun .. 5 = Fri .. 6 = Sat)
 * in the given 1-indexed calendar `month` of `year`. Returns null when inputs are out of range.
 */
export function nthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: number,
  n: number,
): string | null {
  if (
    !Number.isInteger(year) ||
    year < 1700 ||
    year > 2200 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(weekday) ||
    weekday < 0 ||
    weekday > 6 ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > 5
  ) {
    return null;
  }
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (n - 1) * 7;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > lastDay) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * California special-district statutory handover date: first Friday in December of `year`
 * (Cal. Elections Code §§ 10507, 10554 — e.g. `2026-12-04`, `2028-12-01`).
 */
export function californiaSpecialDistrictHandoverDate(year: number): string {
  const iso = nthWeekdayOfMonth(year, 12, 5, 1);
  if (iso === null) {
    throw new RangeError(`invalid California special-district handover year: ${String(year)}`);
  }
  return iso;
}

/**
 * California school and community-college board statutory handover date: second Friday in
 * December of `year` (Cal. Education Code § 5017 — e.g. `2026-12-11`, `2028-12-08`).
 */
export function californiaSchoolBoardHandoverDate(year: number): string {
  const iso = nthWeekdayOfMonth(year, 12, 5, 2);
  if (iso === null) {
    throw new RangeError(`invalid California school-board handover year: ${String(year)}`);
  }
  return iso;
}

/** Statutory California December handover date for `year` and `category`. */
export function californiaHandoverDate(year: number, category: CaliforniaTermCategory): string {
  return category === 'special_district'
    ? californiaSpecialDistrictHandoverDate(year)
    : californiaSchoolBoardHandoverDate(year);
}

/**
 * Resolves a written term-end date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) to its California
 * statutory end-of-term boundary without stretching year-only (`2026`) or December (`2026-12`)
 * dates to December 31:
 * - exact `YYYY-MM-DD` dates stay verbatim;
 * - `YYYY` and `YYYY-12` resolve to the first Friday in December (`2026-12-04`) for special
 *   districts and the second Friday in December (`2026-12-11`) for school/college boards;
 * - non-December `YYYY-MM` resolves to that month's last calendar day.
 */
export function californiaTermEndBoundary(
  termEnd: string | null | undefined,
  category: CaliforniaTermCategory,
): string | null {
  const parsed = parseTermDate(termEnd);
  if (parsed === null) return null;
  if (parsed.precision === 'day') return parsed.value;
  if (parsed.precision === 'year') {
    return californiaHandoverDate(parsed.year, category);
  }
  const month = Number(parsed.value.slice(5, 7));
  if (month === 12) {
    return californiaHandoverDate(parsed.year, category);
  }
  return new Date(Date.UTC(parsed.year, month, 0)).toISOString().slice(0, 10);
}

function matchesCycleParity(year: number, parity: ElectionCycleParity): boolean {
  if (parity === 'any') return true;
  return parity === 'even' ? year % 2 === 0 : year % 2 !== 0;
}

/**
 * Returns the most recent California statutory December handover date on or before `today`
 * (`YYYY-MM-DD`) matching `cycleParity` (`'even'` by default, matching California's general
 * district and school board election consolidation).
 */
export function mostRecentCaliforniaHandoverOnOrBefore(
  today: string,
  category: CaliforniaTermCategory,
  cycleParity: ElectionCycleParity = 'even',
): string | null {
  if (!IsoDateSchema.safeParse(today).success) return null;
  const startYear = Number(today.slice(0, 4));
  for (let year = startYear; year >= startYear - 4; year -= 1) {
    if (!matchesCycleParity(year, cycleParity)) continue;
    const handover = californiaHandoverDate(year, category);
    if (handover <= today) return handover;
  }
  return null;
}

function validIsoDate(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return IsoDateSchema.safeParse(trimmed).success ? trimmed : null;
}

function resolveAuthoritativeProofDate(
  listMadeOn: string | null | undefined,
  readOn: string | null | undefined,
): string | null {
  const made = validIsoDate(listMadeOn);
  const read = validIsoDate(readOn);
  if (made !== null && read !== null) {
    return made < read ? made : read;
  }
  return made ?? read;
}

export type CaliforniaTermGuardInput = {
  readonly category: CaliforniaTermCategory;
  readonly today: string;
  readonly termStart?: string | null | undefined;
  readonly termEnd?: string | null | undefined;
  /** Date the source list/edition was made or last updated (`as_of`), when known. */
  readonly listMadeOn?: string | null | undefined;
  /** Date the roster row was read (`read_on`). */
  readonly readOn?: string | null | undefined;
  /** Explicit election date for this specific seat (e.g. `2026-11-03`), when known. */
  readonly seatElectionDate?: string | null | undefined;
  /** Optional not-before activation date for a list awaiting post-handover publication. */
  readonly notBefore?: string | null | undefined;
  /** Election cycle parity for implicit handover checks (defaults to `'even'`). */
  readonly cycleParity?: ElectionCycleParity | undefined;
};

export type CaliforniaTermGuardReason =
  | 'invalid_today'
  | 'before_not_before'
  | 'future_term_start'
  | 'term_ended'
  | 'pre_handover_without_proof';

export type CaliforniaTermGuardResult =
  | { readonly allow: true; readonly effectiveTermEnd: string | null }
  | {
      readonly allow: false;
      readonly reason: CaliforniaTermGuardReason;
      readonly effectiveTermEnd: string | null;
      readonly handoverDate: string | null;
    };

/**
 * Guards a California special-district or school/community-college board roster row against
 * seating ended-term or pre-handover names past the first Friday in December (Dec 4, 2026) or
 * second Friday in December (Dec 11, 2026) without post-handover proof.
 *
 * Rows on the same list whose printed term ends in a later cycle (e.g. 2028 or 2030) continue to
 * load, while rows whose printed term ended before `today` or undated rows from a pre-handover
 * edition are refused.
 */
export function evaluateCaliforniaTermGuard(
  input: CaliforniaTermGuardInput,
): CaliforniaTermGuardResult {
  const today = validIsoDate(input.today);
  if (today === null) {
    return { allow: false, reason: 'invalid_today', effectiveTermEnd: null, handoverDate: null };
  }
  const notBefore = validIsoDate(input.notBefore);
  if (notBefore !== null && today < notBefore) {
    return {
      allow: false,
      reason: 'before_not_before',
      effectiveTermEnd: californiaTermEndBoundary(input.termEnd, input.category),
      handoverDate: null,
    };
  }
  const parsedStart = parseTermDate(input.termStart);
  if (parsedStart !== null && parsedStart.value > today.slice(0, parsedStart.value.length)) {
    return {
      allow: false,
      reason: 'future_term_start',
      effectiveTermEnd: californiaTermEndBoundary(input.termEnd, input.category),
      handoverDate: null,
    };
  }

  const effectiveTermEnd = californiaTermEndBoundary(input.termEnd, input.category);
  if (effectiveTermEnd !== null && effectiveTermEnd < today) {
    return {
      allow: false,
      reason: 'term_ended',
      effectiveTermEnd,
      handoverDate: effectiveTermEnd,
    };
  }

  const proofDate = resolveAuthoritativeProofDate(input.listMadeOn, input.readOn);
  const seatElection = validIsoDate(input.seatElectionDate);
  if (seatElection !== null && seatElection <= today) {
    const seatYear = Number(seatElection.slice(0, 4));
    const seatHandover = californiaHandoverDate(seatYear, input.category);
    const termSurvivesHandover = effectiveTermEnd !== null && effectiveTermEnd > seatHandover;
    if (!termSurvivesHandover) {
      if (proofDate === null || proofDate < seatElection) {
        return {
          allow: false,
          reason: 'pre_handover_without_proof',
          effectiveTermEnd,
          handoverDate: seatHandover,
        };
      }
      if (seatHandover <= today && proofDate < seatHandover) {
        return {
          allow: false,
          reason: 'pre_handover_without_proof',
          effectiveTermEnd,
          handoverDate: seatHandover,
        };
      }
    }
  }

  if (effectiveTermEnd === null) {
    const handoverDate = mostRecentCaliforniaHandoverOnOrBefore(
      today,
      input.category,
      input.cycleParity ?? 'even',
    );
    if (handoverDate !== null && (proofDate === null || proofDate < handoverDate)) {
      return {
        allow: false,
        reason: 'pre_handover_without_proof',
        effectiveTermEnd: null,
        handoverDate,
      };
    }
  }

  return { allow: true, effectiveTermEnd };
}

/**
 * Date-guard metadata carried by a county or local directory list entry: when the list was made,
 * how that date is proved, when it may first load, and when the next term handover occurs.
 */
export const CountyListDateMetadataSchema = z.strictObject({
  made_on: IsoDateSchema.nullable(),
  made_on_proof: z.string().min(1).max(400).nullable(),
  not_before: IsoDateSchema.nullable().optional(),
  next_change: IsoDateSchema.nullable().optional(),
});
export type CountyListDateMetadata = z.infer<typeof CountyListDateMetadataSchema>;

export type CountyListSeatGuardInput = {
  readonly today: string;
  readonly listMadeOn?: string | null | undefined;
  readonly readOn?: string | null | undefined;
  readonly notBefore?: string | null | undefined;
  readonly seatLastElectionDate?: string | null | undefined;
  readonly termStart?: string | null | undefined;
  readonly termEnd?: string | null | undefined;
  readonly californiaCategory?: CaliforniaTermCategory | null | undefined;
  readonly cycleParity?: ElectionCycleParity | undefined;
};

export type CountyListSeatGuardReason = CaliforniaTermGuardReason | 'voted_after_list_made';

export type CountyListSeatGuardResult =
  | { readonly allow: true; readonly effectiveTermEnd: string | null }
  | {
      readonly allow: false;
      readonly reason: CountyListSeatGuardReason;
      readonly effectiveTermEnd: string | null;
    };

function genericTermEndBoundary(termEnd: string | null | undefined): string | null {
  const parsed = parseTermDate(termEnd);
  if (parsed === null) return null;
  if (parsed.precision === 'day') return parsed.value;
  if (parsed.precision === 'year') return `${String(parsed.year)}-12-31`;
  const month = Number(parsed.value.slice(5, 7));
  return new Date(Date.UTC(parsed.year, month, 0)).toISOString().slice(0, 10);
}

/**
 * Seat-by-seat date guard for county and local directories across states:
 * - refuses rows before `notBefore`;
 * - refuses rows whose printed term start is after `today` or printed term end is before `today`;
 * - applies California's Dec 4 (special district) / Dec 11 (school board) rules when
 *   `californiaCategory` is specified;
 * - refuses seats voted on after `listMadeOn` while allowing other seats on the same list whose
 *   terms were not up in that election and still run past `today`.
 */
export function evaluateCountyListSeatGuard(
  input: CountyListSeatGuardInput,
): CountyListSeatGuardResult {
  if (input.californiaCategory !== undefined && input.californiaCategory !== null) {
    const ca = evaluateCaliforniaTermGuard({
      category: input.californiaCategory,
      today: input.today,
      termStart: input.termStart,
      termEnd: input.termEnd,
      listMadeOn: input.listMadeOn,
      readOn: input.readOn,
      seatElectionDate: input.seatLastElectionDate,
      notBefore: input.notBefore,
      cycleParity: input.cycleParity,
    });
    if (!ca.allow) {
      return { allow: false, reason: ca.reason, effectiveTermEnd: ca.effectiveTermEnd };
    }
    return { allow: true, effectiveTermEnd: ca.effectiveTermEnd };
  }

  const today = validIsoDate(input.today);
  if (today === null) {
    return { allow: false, reason: 'invalid_today', effectiveTermEnd: null };
  }
  const notBefore = validIsoDate(input.notBefore);
  if (notBefore !== null && today < notBefore) {
    return {
      allow: false,
      reason: 'before_not_before',
      effectiveTermEnd: genericTermEndBoundary(input.termEnd),
    };
  }
  const parsedStart = parseTermDate(input.termStart);
  if (parsedStart !== null && parsedStart.value > today.slice(0, parsedStart.value.length)) {
    return {
      allow: false,
      reason: 'future_term_start',
      effectiveTermEnd: genericTermEndBoundary(input.termEnd),
    };
  }

  const effectiveTermEnd = genericTermEndBoundary(input.termEnd);
  if (effectiveTermEnd !== null && effectiveTermEnd < today) {
    return { allow: false, reason: 'term_ended', effectiveTermEnd };
  }

  const seatElection = validIsoDate(input.seatLastElectionDate);
  const proofDate = resolveAuthoritativeProofDate(input.listMadeOn, input.readOn);
  if (seatElection !== null && seatElection <= today) {
    if (proofDate === null || proofDate < seatElection) {
      return { allow: false, reason: 'voted_after_list_made', effectiveTermEnd };
    }
  }

  return { allow: true, effectiveTermEnd };
}

function normalizeEditionName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * True when a post-election edition carries the exact same set of names as the pre-handover
 * edition for a body that voted prior to handover, so the edition should be refused until
 * updated or corroborated by certified election results.
 */
export function isUnchangedEditionAfterElection(input: {
  readonly bodyVoted: boolean;
  readonly previousEditionNames: readonly string[];
  readonly currentEditionNames: readonly string[];
  readonly allIncumbentsConfirmedReelected?: boolean | undefined;
}): boolean {
  if (!input.bodyVoted || input.allIncumbentsConfirmedReelected === true) return false;
  const prev = new Set(
    input.previousEditionNames.map(normalizeEditionName).filter((n) => n !== ''),
  );
  const curr = new Set(input.currentEditionNames.map(normalizeEditionName).filter((n) => n !== ''));
  if (prev.size === 0 || prev.size !== curr.size) return false;
  for (const name of prev) {
    if (!curr.has(name)) return false;
  }
  return true;
}
