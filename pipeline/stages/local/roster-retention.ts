// Shared roster retention helpers: failed or unreadable directory fetches preserve last-good
// rows with their original check timestamp instead of erasing sitting officeholders, and age
// alone never removes a verified person row before term-end or replacement evidence arrives.
import type { StoredDirectories } from './state.ts';

const DAY_MS = 86_400_000;

/** Days without a fresh read before a carried row is considered unconfirmed (never removed). */
export const ROSTER_UNCONFIRMED_DAYS = 21;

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
