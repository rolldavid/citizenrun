// Shared roster retention helpers: failed or unreadable directory fetches preserve last-good
// rows with their original check timestamp instead of erasing sitting officeholders, and age
// alone never removes a verified person row before term-end or replacement evidence arrives.
import type { StoredDirectories } from './state.ts';

const DAY_MS = 86_400_000;

/** Days without a fresh read before a carried row is considered unconfirmed (never removed). */
export const ROSTER_UNCONFIRMED_DAYS = 21;

/** Days past a printed or statutory term end during which a local holder is kept with `termEndedOn`. */
export const LOCAL_TERM_END_HOLD_DAYS = 60;

export type LocalTermHoldResult =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

/**
 * Parses a slash-delimited or ISO term-end string into normalized written precision
 * (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`). Recognizes `MM/YYYY` (e.g. `11/2024` -> `2024-11`)
 * and `M/D/YYYY` (`12/11/2026` -> `2026-12-11`) in addition to ISO forms.
 */
export function normalizeTermEndWritten(termEnd: string): string | null {
  const trimmed = termEnd.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
    const year = Number(trimmed.slice(0, 4));
    const month = Number(trimmed.slice(5, 7));
    const day = Number(trimmed.slice(8, 10));
    if (month < 1 || month > 12 || day < 1) return null;
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return day <= maxDay ? trimmed : null;
  }
  const isoYm = /^(\d{4})-(\d{2})$/u.exec(trimmed);
  if (isoYm !== null) {
    const month = Number(isoYm[2]);
    return month >= 1 && month <= 12 ? trimmed : null;
  }
  const slashMdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(trimmed);
  if (slashMdy !== null) {
    const month = Number(slashMdy[1]);
    const day = Number(slashMdy[2]);
    const year = Number(slashMdy[3]);
    if (month < 1 || month > 12 || day < 1) return null;
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day > maxDay) return null;
    return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const slashMy = /^(\d{1,2})\/(\d{4})$/u.exec(trimmed);
  if (slashMy !== null) {
    const month = Number(slashMy[1]);
    const year = Number(slashMy[2]);
    if (month < 1 || month > 12) return null;
    return `${String(year)}-${String(month).padStart(2, '0')}`;
  }
  if (/^\d{4}$/u.test(trimmed)) return trimmed;
  return null;
}

export type BareYearTermContext = {
  readonly state?: string;
  readonly unitKind?: string | null;
  /** Optional explicit MM-DD last day configured for this list and body kind (e.g. `05-31`). */
  readonly termEndDay?: string | null;
};

/** Computes the Nth occurrence (1-indexed) of `weekday` (0=Sun..5=Fri..6=Sat) in `year`-`month` (1..12). */
function nthWeekdayOfMonthIso(year: number, month: number, weekday: number, nth: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function clampMonthDayIso(year: number, mmDd: string): string | null {
  const m = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u.exec(mmDd.trim());
  if (m?.[1] === undefined || m[2] === undefined) return null;
  const month = Number(m[1]);
  const rawDay = Number(m[2]);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(rawDay, maxDay);
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Resolves a bare 4-digit term-end year to its statutory last-day ISO date (`YYYY-MM-DD`) using an
 * explicit `MM-DD` override or the state and body-kind turnover rule. Returns null when no rule
 * applies so callers can preserve the bare year instead of assuming December 31.
 */
export function resolveBareYearTermEndIso(
  year: number,
  state?: string,
  unitKind?: string | null,
  termEndDay?: string | null,
): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (termEndDay !== undefined && termEndDay !== null && termEndDay !== '') {
    return clampMonthDayIso(year, termEndDay);
  }
  const st = state?.toUpperCase();
  if (!st) return null;
  const kind = unitKind ?? null;

  switch (st) {
    case 'CA':
      if (kind === 'school_district') return nthWeekdayOfMonthIso(year, 12, 5, 2);
      if (kind === 'special_district') return nthWeekdayOfMonthIso(year, 12, 5, 1);
      return nthWeekdayOfMonthIso(year, 12, 5, 2);
    case 'CO':
      if (kind === 'special_district') return `${String(year)}-05-31`;
      if (kind === 'school_district') return `${String(year)}-11-30`;
      return null;
    case 'TX':
      if (
        kind === 'city' ||
        kind === 'town' ||
        kind === 'village' ||
        kind === 'municipality' ||
        kind === 'school_district' ||
        kind === 'special_district'
      ) {
        return `${String(year)}-05-31`;
      }
      return null;
    case 'NJ':
      if (
        kind === 'city' ||
        kind === 'borough' ||
        kind === 'town' ||
        kind === 'township' ||
        kind === 'village' ||
        kind === 'municipality' ||
        kind === 'school_district'
      ) {
        return `${String(year)}-01-07`;
      }
      return null;
    case 'WI':
      if (
        kind === 'town' ||
        kind === 'village' ||
        kind === 'city' ||
        kind === 'municipality' ||
        kind === 'county'
      ) {
        return nthWeekdayOfMonthIso(year, 4, 2, 3);
      }
      return null;
    case 'MN':
      // Minnesota town general elections fall on the second Tuesday in March (Minn. Stat. 205.075);
      // city council/mayoral terms turn over on the first Monday in January (Minn. Stat. 412.02).
      if (kind === 'township' || kind === 'town') return nthWeekdayOfMonthIso(year, 3, 2, 2);
      if (kind === 'city') return nthWeekdayOfMonthIso(year, 1, 1, 1);
      return null;
    case 'MI':
      // Michigan township terms begin and end November 20 at noon (MCL 168.362).
      if (kind === 'township') return `${String(year)}-11-20`;
      return null;
    case 'IL':
      // Illinois township terms begin the third Monday in May (60 ILCS 1/50-15); municipal,
      // school, and special district terms follow the April consolidated election (first Monday in May).
      if (kind === 'township') return nthWeekdayOfMonthIso(year, 5, 1, 3);
      if (
        kind === 'city' ||
        kind === 'village' ||
        kind === 'town' ||
        kind === 'municipality' ||
        kind === 'school_district' ||
        kind === 'special_district'
      ) {
        return nthWeekdayOfMonthIso(year, 5, 1, 1);
      }
      return null;
    case 'NY':
      if (kind === 'school_district') return `${String(year)}-06-30`;
      if (kind === 'village') return nthWeekdayOfMonthIso(year, 4, 1, 1);
      if (kind === 'town' || kind === 'city' || kind === 'county') return `${String(year)}-12-31`;
      return null;
    case 'OR':
      if (kind === 'school_district' || kind === 'special_district') return `${String(year)}-06-30`;
      if (kind === 'city' || kind === 'town') return `${String(year)}-12-31`;
      return null;
    case 'MT':
      if (kind === 'school_district' || kind === 'special_district') return `${String(year)}-05-31`;
      if (kind === 'city' || kind === 'town') return `${String(year)}-12-31`;
      return null;
    case 'WA':
    case 'VA':
    case 'AZ':
    case 'GA':
    case 'ID':
    case 'SC':
    case 'WY':
      return `${String(year)}-12-31`;
    default:
      return null;
  }
}

export function normalizeTermEndIso(termEnd: string, context?: BareYearTermContext): string | null {
  const written = normalizeTermEndWritten(termEnd);
  if (written === null) return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(written)) return written;
  const ym = /^(\d{4})-(\d{2})$/u.exec(written);
  if (ym !== null) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    }
    return null;
  }
  if (/^\d{4}$/u.test(written)) {
    if (context !== undefined) {
      const resolved = resolveBareYearTermEndIso(
        Number(written),
        context.state,
        context.unitKind,
        context.termEndDay,
      );
      if (resolved !== null) return resolved;
    }
    return `${written}-12-31`;
  }
  return null;
}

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
 * Evaluates whether a local holder's printed or statutory term end is still current,
 * within the shared 60-day turnover hold (setting `termEndedOn`), or expired.
 */
export function evaluateLocalTermHold(
  termEnd: string | null,
  today: string,
  holdDays: number = LOCAL_TERM_END_HOLD_DAYS,
  context?: BareYearTermContext,
): LocalTermHoldResult {
  if (termEnd === null) return { status: 'current' };
  const endedOn = normalizeTermEndIso(termEnd, context);
  if (endedOn === null) {
    return termEnd < today.slice(0, termEnd.length) ? { status: 'expired' } : { status: 'current' };
  }
  if (endedOn >= today) return { status: 'current' };
  const elapsed =
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${endedOn}T00:00:00.000Z`)) / 86_400_000;
  if (elapsed <= holdDays) {
    return { status: 'held', termEndedOn: endedOn };
  }
  return { status: 'expired' };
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
