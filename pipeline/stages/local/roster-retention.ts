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

export type RosterTurnoverDecision =
  | { readonly status: 'current'; readonly reason: 'in_term' | 'dated_after_term_end' }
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

export function normalizeTermEndIso(termEnd: string): string | null {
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
  if (/^\d{4}$/u.test(written)) return `${written}-12-31`;
  return null;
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
): LocalTermHoldResult {
  if (termEnd === null) return { status: 'current' };
  const endedOn = normalizeTermEndIso(termEnd);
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
 * Evaluates a local directory row across a statutory term boundary:
 * - In term (`today <= termEnd`): current.
 * - Explicitly dated after `termEnd` (`asOf > termEnd` and `asOf <= today`): current.
 * - Otherwise within the 60-day post-term hold: held with `termEndedOn`.
 * - Past the hold window without post-term dating: expired.
 */
export function evaluateRosterTurnover(input: {
  readonly termEnd: string | null;
  readonly today: string;
  readonly asOf?: string | null;
  readonly holdDays?: number;
}): RosterTurnoverDecision {
  const { termEnd, today, asOf = null, holdDays = LOCAL_TERM_END_HOLD_DAYS } = input;
  if (termEnd === null) return { status: 'current', reason: 'in_term' };
  const hold = evaluateLocalTermHold(termEnd, today, holdDays);
  if (hold.status === 'current') return { status: 'current', reason: 'in_term' };
  if (asOf !== null && /^\d{4}-\d{2}-\d{2}$/u.test(asOf) && asOf <= today) {
    const endedOn = normalizeTermEndIso(termEnd);
    if (endedOn !== null && asOf > endedOn) {
      return { status: 'current', reason: 'dated_after_term_end' };
    }
  }
  return hold;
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
