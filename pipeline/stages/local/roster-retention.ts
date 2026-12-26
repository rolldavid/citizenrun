// Shared roster retention helpers: failed or unreadable directory fetches preserve last-good
// rows with their original check timestamp instead of erasing sitting officeholders, and age
// alone never removes a verified person row before term-end or replacement evidence arrives.
// Also provides California statutory handover-date guards (Elections Code §§ 10507, 10554 first
// Friday in December for special districts; Education Code § 5017 second Friday in December for
// school and community college boards) and seat-by-seat county-list date guards.
import { z } from 'zod';
import type { StoredDirectories } from './state.ts';
import { parseTermDate } from './term-dates.ts';

const DAY_MS = 86_400_000;
const IsoDateSchema = z.iso.date();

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
