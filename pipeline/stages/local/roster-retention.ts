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

function normalizeTermEndIso(termEnd: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(termEnd)) return termEnd;
  const ym = /^(\d{4})-(\d{2})$/u.exec(termEnd);
  if (ym !== null) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    }
    return null;
  }
  if (/^\d{4}$/u.test(termEnd)) return `${termEnd}-12-31`;
  return null;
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
